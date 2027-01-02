from __future__ import annotations

import asyncio
from dataclasses import replace
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from google.genai import errors, types

from mikasa.config import Config
from mikasa.gemini import (
    Attachment,
    GeminiAuthError,
    GeminiBlockedError,
    GeminiError,
    GeminiImageError,
    GeminiModelError,
    GeminiRateLimitError,
    GeminiService,
    ImageResult,
)


def make_config(tmp_path, **overrides: Any) -> Config:
    base = Config(
        telegram_bot_token="123456:AAFake",
        gemini_api_key="fake-key",
        db_path=tmp_path / "mikasa.db",
    )
    return replace(base, **overrides)


def api_error(code: int, status: str, message: str) -> errors.APIError:
    return errors.APIError(code, {"error": {"code": code, "message": message, "status": status}})


def make_chunk(
    text: str | None = None,
    *,
    thought: bool = False,
    finish_reason: Any = None,
    block_reason: Any = None,
) -> Any:
    parts = []
    if text is not None:
        parts.append(SimpleNamespace(text=text, thought=thought))
    candidates = []
    if text is not None or finish_reason is not None:
        candidates.append(SimpleNamespace(content=SimpleNamespace(parts=parts), finish_reason=finish_reason))
    feedback = SimpleNamespace(block_reason=block_reason) if block_reason is not None else None
    return SimpleNamespace(candidates=candidates, prompt_feedback=feedback)


class FakeModels:
    def __init__(
        self,
        *,
        stream_chunks: list[Any] | None = None,
        stream_error: Exception | None = None,
        stream_error_after: Exception | None = None,
        stream_delay: float = 0.0,
        response: Any = None,
        response_error: Exception | None = None,
    ):
        self.stream_chunks = stream_chunks or []
        self.stream_error = stream_error
        self.stream_error_after = stream_error_after
        self.stream_delay = stream_delay
        self.response = response
        self.response_error = response_error
        self.calls: list[dict[str, Any]] = []

    async def generate_content_stream(self, *, model, contents, config):
        self.calls.append({"model": model, "contents": contents, "config": config})
        if self.stream_delay:
            await asyncio.sleep(self.stream_delay)
        if self.stream_error is not None:
            raise self.stream_error
        chunks = list(self.stream_chunks)

        async def generator():
            for chunk in chunks:
                yield chunk
            if self.stream_error_after is not None:
                raise self.stream_error_after

        return generator()

    async def generate_content(self, *, model, contents, config):
        self.calls.append({"model": model, "contents": contents, "config": config})
        if self.stream_delay:
            await asyncio.sleep(self.stream_delay)
        if self.response_error is not None:
            raise self.response_error
        return self.response


class FakeAio:
    def __init__(self, models: FakeModels):
        self.models = models
        self.closed = False

    async def aclose(self) -> None:
        self.closed = True


class FakeClient:
    def __init__(self, models: FakeModels):
        self.aio = FakeAio(models)


def make_service(tmp_path, models: FakeModels, **overrides: Any) -> tuple[GeminiService, FakeClient]:
    config = make_config(tmp_path, **overrides)
    client = FakeClient(models)
    return GeminiService(config, client=client), client  # type: ignore[arg-type]


async def collect(stream) -> str:
    parts = []
    async for piece in stream:
        parts.append(piece)
    return "".join(parts)


# ------------------------------------------------------------------- chat
async def test_stream_reply_basic_and_request_shape(tmp_path):
    models = FakeModels(
        stream_chunks=[
            make_chunk("Halo "),
            make_chunk("ini pikiran", thought=True),
            make_chunk("dunia!"),
            make_chunk(finish_reason=types.FinishReason.STOP),
        ]
    )
    service, _ = make_service(tmp_path, models)
    history = [("user", "Halo"), ("model", "Hai!"), ("user", "   ")]

    result = await collect(
        service.stream_reply(
            model="gemini-3.5-flash-lite",
            history=history,
            prompt="Apa kabar?",
            attachments=[Attachment(data=b"IMG", mime_type="image/jpeg")],
        )
    )
    assert result == "Halo dunia!"

    call = models.calls[0]
    assert call["model"] == "gemini-3.5-flash-lite"
    config = call["config"]
    assert isinstance(config, types.GenerateContentConfig)
    assert "Mikasa" in config.system_instruction
    assert "Asia/Jakarta" in config.system_instruction
    assert config.tools is None
    assert config.thinking_config is None
    assert config.max_output_tokens is None

    contents = call["contents"]
    assert [c.role for c in contents] == ["user", "model", "user"]
    assert contents[0].parts[0].text == "Halo"
    assert contents[1].parts[0].text == "Hai!"
    final_parts = contents[-1].parts
    assert final_parts[0].inline_data.data == b"IMG"
    assert final_parts[0].inline_data.mime_type == "image/jpeg"
    assert final_parts[1].text == "Apa kabar?"


async def test_stream_reply_without_attachments_or_history(tmp_path):
    models = FakeModels(stream_chunks=[make_chunk("Oke")])
    service, _ = make_service(tmp_path, models)
    result = await collect(service.stream_reply(model="m", history=[], prompt="Tes"))
    assert result == "Oke"
    contents = models.calls[0]["contents"]
    assert len(contents) == 1
    assert contents[0].role == "user"
    assert len(contents[0].parts) == 1
    assert contents[0].parts[0].text == "Tes"


async def test_generation_config_options(tmp_path):
    models = FakeModels(stream_chunks=[make_chunk("ok")])
    service, _ = make_service(
        tmp_path,
        models,
        enable_google_search=True,
        thinking_level="low",
        max_output_tokens=256,
        system_prompt="Prompt khusus.",
    )
    await collect(service.stream_reply(model="gemini-3.5-flash", history=[], prompt="Hai"))
    config = models.calls[0]["config"]
    assert config.max_output_tokens == 256
    assert config.thinking_config.thinking_level == types.ThinkingLevel.LOW
    assert config.tools and config.tools[0].google_search is not None
    assert config.system_instruction.startswith("Prompt khusus.")
    assert "Konteks waktu saat ini" in config.system_instruction


async def test_empty_stream_raises(tmp_path):
    service, _ = make_service(tmp_path, FakeModels(stream_chunks=[]))
    with pytest.raises(GeminiError) as excinfo:
        await collect(service.stream_reply(model="m", history=[], prompt="Hai"))
    assert not isinstance(excinfo.value, GeminiRateLimitError)
    assert "tidak menerima jawaban" in excinfo.value.user_message


async def test_only_thought_chunks_is_empty_response(tmp_path):
    models = FakeModels(stream_chunks=[make_chunk("berpikir...", thought=True)])
    service, _ = make_service(tmp_path, models)
    with pytest.raises(GeminiError):
        await collect(service.stream_reply(model="m", history=[], prompt="Hai"))


async def test_blocked_finish_reason_raises_blocked(tmp_path):
    models = FakeModels(stream_chunks=[make_chunk(finish_reason=types.FinishReason.SAFETY)])
    service, _ = make_service(tmp_path, models)
    with pytest.raises(GeminiBlockedError):
        await collect(service.stream_reply(model="m", history=[], prompt="Hai"))


async def test_blocked_prompt_raises_blocked(tmp_path):
    models = FakeModels(stream_chunks=[make_chunk(block_reason="SAFETY")])
    service, _ = make_service(tmp_path, models)
    with pytest.raises(GeminiBlockedError):
        await collect(service.stream_reply(model="m", history=[], prompt="Hai"))


async def test_stream_error_is_translated(tmp_path):
    models = FakeModels(stream_error=api_error(429, "RESOURCE_EXHAUSTED", "Quota exceeded"))
    service, _ = make_service(tmp_path, models)
    with pytest.raises(GeminiRateLimitError) as excinfo:
        await collect(service.stream_reply(model="m", history=[], prompt="Hai"))
    assert "rate limit" in excinfo.value.user_message


async def test_error_after_partial_text(tmp_path):
    models = FakeModels(
        stream_chunks=[make_chunk("Sebagian")],
        stream_error_after=api_error(503, "UNAVAILABLE", "down"),
    )
    service, _ = make_service(tmp_path, models)
    received = []
    with pytest.raises(GeminiError):
        async for piece in service.stream_reply(model="m", history=[], prompt="Hai"):
            received.append(piece)
    assert received == ["Sebagian"]


async def test_timeout_is_translated(tmp_path):
    models = FakeModels(stream_chunks=[make_chunk("lambat")], stream_delay=0.2)
    service, _ = make_service(tmp_path, models, request_timeout_seconds=0.05)
    with pytest.raises(GeminiError) as excinfo:
        await collect(service.stream_reply(model="m", history=[], prompt="Hai"))
    assert "timeout" in excinfo.value.user_message.lower()


# ------------------------------------------------------------------ image
def image_response(*, image: bytes | None = b"PNGDATA", mime: str = "image/png", text: str | None = "Ini gambarnya", finish_reason: Any = None):
    parts = []
    if text is not None:
        parts.append(SimpleNamespace(text=text, thought=False, inline_data=None))
    if image is not None:
        parts.append(
            SimpleNamespace(
                text=None,
                thought=False,
                inline_data=SimpleNamespace(data=image, mime_type=mime),
            )
        )
    candidate = SimpleNamespace(content=SimpleNamespace(parts=parts), finish_reason=finish_reason)
    return SimpleNamespace(candidates=[candidate], prompt_feedback=None)


async def test_generate_image_success(tmp_path):
    models = FakeModels(response=image_response())
    service, _ = make_service(tmp_path, models, image_model="gemini-3.1-flash-image")
    result = await service.generate_image(prompt="kucing astronot")
    assert isinstance(result, ImageResult)
    assert result.image == b"PNGDATA"
    assert result.mime_type == "image/png"
    assert result.text == "Ini gambarnya"

    call = models.calls[0]
    assert call["model"] == "gemini-3.1-flash-image"
    assert call["contents"] == ["kucing astronot"]
    assert call["config"].response_modalities == ["TEXT", "IMAGE"]


async def test_generate_image_with_reference(tmp_path):
    models = FakeModels(response=image_response(mime="image/jpeg"))
    service, _ = make_service(tmp_path, models)
    result = await service.generate_image(
        prompt="buat jadi malam", reference=Attachment(data=b"REF", mime_type="image/png")
    )
    assert result.mime_type == "image/jpeg"
    contents = models.calls[0]["contents"]
    assert len(contents) == 2
    assert contents[0].inline_data.data == b"REF"
    assert contents[0].inline_data.mime_type == "image/png"
    assert contents[1] == "buat jadi malam"


async def test_generate_image_text_only_falls_back_to_error_with_text(tmp_path):
    models = FakeModels(response=image_response(image=None, text="Maaf, aku tidak bisa membuat itu."))
    service, _ = make_service(tmp_path, models)
    with pytest.raises(GeminiImageError) as excinfo:
        await service.generate_image(prompt="sesuatu")
    assert "Gambar tidak jadi dibuat" in excinfo.value.user_message
    assert "Maaf" in excinfo.value.user_message


async def test_generate_image_no_image_no_text(tmp_path):
    models = FakeModels(response=image_response(image=None, text=None))
    service, _ = make_service(tmp_path, models)
    with pytest.raises(GeminiImageError) as excinfo:
        await service.generate_image(prompt="sesuatu")
    assert "tidak mengembalikan gambar" in excinfo.value.user_message


async def test_generate_image_blocked(tmp_path):
    models = FakeModels(response=image_response(image=None, text=None, finish_reason=types.FinishReason.IMAGE_SAFETY))
    service, _ = make_service(tmp_path, models)
    with pytest.raises(GeminiBlockedError):
        await service.generate_image(prompt="sesuatu")


async def test_generate_image_api_error(tmp_path):
    models = FakeModels(response_error=api_error(429, "RESOURCE_EXHAUSTED", "Quota exceeded"))
    service, _ = make_service(tmp_path, models)
    with pytest.raises(GeminiImageError) as excinfo:
        await service.generate_image(prompt="sesuatu")
    assert "gambar" in excinfo.value.user_message.lower()


# ----------------------------------------------------------------- errors
@pytest.mark.parametrize(
    ("error", "expected_cls", "fragment"),
    [
        (api_error(429, "RESOURCE_EXHAUSTED", "Quota exceeded"), GeminiRateLimitError, "rate limit"),
        (api_error(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key."), GeminiAuthError, "API key"),
        (api_error(401, "UNAUTHENTICATED", "Request had invalid authentication credentials."), GeminiAuthError, "API key"),
        (api_error(404, "NOT_FOUND", "models/xyz is not found"), GeminiModelError, "tidak ditemukan"),
        (api_error(429, "RESOURCE_EXHAUSTED", "billing"), GeminiRateLimitError, "rate limit"),
        (api_error(503, "UNAVAILABLE", "The service is currently unavailable."), GeminiError, "sibuk"),
        (api_error(500, "INTERNAL", "Internal error"), GeminiError, "sibuk"),
        (api_error(400, "INVALID_ARGUMENT", "Invalid JSON payload received"), GeminiError, "ditolak"),
        (api_error(403, "PERMISSION_DENIED", "This model is only available on the paid tier"), GeminiModelError, "tidak bisa dipakai"),
        (api_error(403, "PERMISSION_DENIED", "Permission denied"), GeminiAuthError, "tidak punya akses"),
        (api_error(418, "TEAPOT", "weird"), GeminiError, "kendala"),
        (httpx.ConnectError("boom"), GeminiError, "Koneksi"),
        (TimeoutError(), GeminiError, "timeout"),
        (ValueError("aneh"), GeminiError, "tak terduga"),
    ],
)
def test_error_translation(tmp_path, error, expected_cls, fragment):
    service, _ = make_service(tmp_path, FakeModels())
    translated = service._translate_error(error, model="gemini-3.5-flash-lite")
    assert isinstance(translated, expected_cls)
    assert fragment.lower() in translated.user_message.lower()


@pytest.mark.parametrize(
    ("error", "fragment"),
    [
        (api_error(429, "RESOURCE_EXHAUSTED", "Quota exceeded"), "kuota"),
        (api_error(404, "NOT_FOUND", "not found"), "Model gambar"),
        (api_error(403, "PERMISSION_DENIED", "billing account required"), "billing"),
        (api_error(403, "PERMISSION_DENIED", "Permission denied"), "tidak punya akses"),
        (api_error(400, "INVALID_ARGUMENT", "bad image"), "ditolak"),
    ],
)
def test_image_error_translation(tmp_path, error, fragment):
    service, _ = make_service(tmp_path, FakeModels())
    translated = service._translate_error(error, model="gemini-3.1-flash-image", image=True)
    assert isinstance(translated, GeminiImageError)
    assert fragment.lower() in translated.user_message.lower()


async def test_aclose_closes_client(tmp_path):
    models = FakeModels()
    service, client = make_service(tmp_path, models)
    await service.aclose()
    assert client.aio.closed is True


async def test_stream_reply_injects_system_context(tmp_path):
    models = FakeModels(stream_chunks=[make_chunk("Oke")])
    service, _ = make_service(tmp_path, models)
    result = await collect(
        service.stream_reply(
            model="m",
            history=[],
            prompt="Tes",
            system_context="MEMORI: @budi suka kopi",
        )
    )
    assert result == "Oke"
    instruction = models.calls[0]["config"].system_instruction
    assert "MEMORI: @budi suka kopi" in instruction
    assert "Asia/Jakarta" in instruction
