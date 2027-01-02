from __future__ import annotations

import logging
from collections.abc import AsyncIterator, Callable, Sequence
from typing import Any

import pytest

from mikasa.config import (
    DEFAULT_AGNES_FALLBACK_MODELS,
    DEFAULT_AGNES_MODEL,
    DEFAULT_NVIDIA_FALLBACK_MODELS,
    DEFAULT_NVIDIA_MODEL,
    Config,
)
from mikasa.gemini import Attachment, GeminiError, ImageResult
from mikasa.nvidia import NvidiaError
from mikasa.router import ModelCandidate, ModelRouter, build_provider_chain


class FakeClient:
    def __init__(
        self,
        *,
        chunks: list[str] | None = None,
        error: Exception | None = None,
        image_result: ImageResult | None = None,
    ) -> None:
        self.chunks = list(chunks or [])
        self.error = error
        self.image_result = image_result or ImageResult(image=b"AAAA", mime_type="image/png", text="")
        self.calls: list[dict[str, Any]] = []
        self.image_calls: list[dict[str, Any]] = []
        self.closed = 0

    async def stream_reply(
        self,
        *,
        model: str,
        history: Sequence[tuple[str, str]],
        prompt: str,
        attachments: Sequence[Attachment] | None = None,
        system_context: str | None = None,
    ) -> AsyncIterator[str]:
        self.calls.append(
            {
                "model": model,
                "history": list(history),
                "prompt": prompt,
                "attachments": attachments,
                "system_context": system_context,
            }
        )
        for chunk in self.chunks:
            yield chunk
        if self.error is not None:
            raise self.error

    async def generate_image(
        self, *, prompt: str, reference: Attachment | None = None
    ) -> ImageResult:
        self.image_calls.append({"prompt": prompt, "reference": reference})
        return self.image_result

    async def aclose(self) -> None:
        self.closed += 1


def candidate(
    provider: str,
    model: str,
    client: Any,
    supports: Callable[[Sequence[Attachment]], bool] | None = None,
) -> ModelCandidate:
    return ModelCandidate(
        provider=provider,
        model=model,
        client=client,
        supports=supports or (lambda attachments: True),
    )


def make_config(**overrides: Any) -> Config:
    values: dict[str, Any] = {
        "telegram_bot_token": "123456:AAFakeTokenForTests",
        "gemini_api_key": "fake-gemini-key",
        "nvidia_api_key": "nvapi-x",
    }
    values.update(overrides)
    return Config(**values)


async def collect(stream: AsyncIterator[str]) -> str:
    return "".join([piece async for piece in stream])


async def test_router_tries_candidates_in_order_while_no_text_emitted(caplog):
    client = FakeClient()
    primary = FakeClient(error=NvidiaError("rate limit", "rate_limit"))
    fallback = FakeClient(error=NvidiaError("server sibuk", "server"))
    gemini = FakeClient(chunks=["Jawaban ", "Gemini"])
    router = ModelRouter(
        [
            candidate("nvidia", "nvidia/utama", primary),
            candidate("nvidia", "nvidia/fallback", fallback),
            candidate("gemini", "gemini-3.5-flash-lite", gemini),
        ],
        client,
    )
    with caplog.at_level(logging.WARNING, logger="mikasa.router"):
        text = await collect(router.stream_reply(model="diabaikan", history=[], prompt="Halo"))

    assert text == "Jawaban Gemini"
    assert primary.calls[0]["model"] == "nvidia/utama"
    assert fallback.calls[0]["model"] == "nvidia/fallback"
    assert gemini.calls[0]["model"] == "gemini-3.5-flash-lite"
    assert "nvidia:nvidia/utama" in caplog.text


async def test_router_skips_remaining_models_of_provider_after_timeout(caplog):
    primary = FakeClient(error=NvidiaError("timeout", "timeout"))
    fallback = FakeClient(error=NvidiaError("server sibuk", "server"))
    gemini = FakeClient(chunks=["Dari Gemini"])
    router = ModelRouter(
        [
            candidate("nvidia", "nvidia/utama", primary),
            candidate("nvidia", "nvidia/fallback", fallback),
            candidate("gemini", "gemini-3.5-flash-lite", gemini),
        ],
        FakeClient(),
    )
    with caplog.at_level(logging.WARNING, logger="mikasa.router"):
        text = await collect(router.stream_reply(model="x", history=[], prompt="Halo"))

    assert text == "Dari Gemini"
    assert len(primary.calls) == 1
    assert fallback.calls == []
    assert len(gemini.calls) == 1
    assert "mencoba gemini" in caplog.text


async def test_router_stops_trying_candidates_after_text_emitted():
    partial = FakeClient(chunks=["Sebagian "], error=GeminiError("putus"))
    next_client = FakeClient(chunks=["Tidak dipakai"])
    router = ModelRouter(
        [
            candidate("nvidia", "nvidia/utama", partial),
            candidate("gemini", "gemini-3.5-flash-lite", next_client),
        ],
        FakeClient(),
    )

    received: list[str] = []
    with pytest.raises(GeminiError, match="putus"):
        async for piece in router.stream_reply(model="x", history=[], prompt="Halo"):
            received.append(piece)
    assert received == ["Sebagian "]
    assert next_client.calls == []


async def test_router_filters_candidates_by_attachment_support():
    nvidia = FakeClient(chunks=["Jawaban NVIDIA"])
    gemini = FakeClient(chunks=["Jawaban Gemini"])
    router = ModelRouter(
        [
            candidate(
                "nvidia",
                "nvidia/utama",
                nvidia,
                lambda attachments: all(item.mime_type.startswith("image/") for item in attachments),
            ),
            candidate("gemini", "gemini-3.5-flash-lite", gemini),
        ],
        FakeClient(),
    )

    audio = [Attachment(data=b"ABC", mime_type="audio/ogg")]
    text = await collect(router.stream_reply(model="x", history=[], prompt="Hai", attachments=audio))
    assert text == "Jawaban Gemini"
    assert nvidia.calls == []
    assert gemini.calls[0]["attachments"] == audio

    empty_router = ModelRouter(
        [candidate("nvidia", "nvidia/utama", nvidia, lambda attachments: False)],
        FakeClient(),
    )
    with pytest.raises(GeminiError, match="Tidak ada model"):
        await collect(empty_router.stream_reply(model="x", history=[], prompt="Hai"))


async def test_router_delegates_image_generation_and_wraps_unexpected_errors():
    image_client = FakeClient(
        image_result=ImageResult(image=b"GAMBAR", mime_type="image/jpeg", text="kucing")
    )
    router = ModelRouter([], image_client)
    result = await router.generate_image(prompt="kucing")
    assert result == ImageResult(image=b"GAMBAR", mime_type="image/jpeg", text="kucing")
    assert image_client.image_calls == [{"prompt": "kucing", "reference": None}]

    class BrokenClient(FakeClient):
        async def stream_reply(self, **kwargs: Any) -> AsyncIterator[str]:
            raise RuntimeError("bukan GeminiError")
            yield ""  # pragma: no cover

    failing = ModelRouter([candidate("gemini", "x", BrokenClient())], image_client)
    with pytest.raises(GeminiError):
        await collect(failing.stream_reply(model="x", history=[], prompt="Hai"))


async def test_router_closes_shared_clients_once():
    gemini = FakeClient()
    nvidia = FakeClient()
    router = ModelRouter(
        [
            candidate("nvidia", "nvidia/a", nvidia),
            candidate("nvidia", "nvidia/b", nvidia),
            candidate("gemini", "gemini-3.5-flash-lite", gemini),
        ],
        gemini,
    )
    await router.aclose()
    assert nvidia.closed == 1
    assert gemini.closed == 1


def test_build_provider_chain_structure_with_nvidia_key():
    config = make_config()
    gemini = FakeClient()
    nvidia = FakeClient()
    router = build_provider_chain(config, gemini=gemini, nvidia=nvidia)  # type: ignore[arg-type]

    assert [(item.provider, item.model) for item in router._candidates] == [
        ("nvidia", DEFAULT_NVIDIA_MODEL),
        ("nvidia", DEFAULT_NVIDIA_FALLBACK_MODELS[0]),
        ("nvidia", DEFAULT_NVIDIA_FALLBACK_MODELS[1]),
        ("gemini", config.gemini_model),
    ]
    assert router._image_client is gemini

    primary, fallback_one, fallback_two, gemini_candidate = router._candidates
    image = [Attachment(data=b"ABC", mime_type="image/jpeg")]
    audio = [Attachment(data=b"ABC", mime_type="audio/ogg")]
    assert primary.supports([]) is True
    assert primary.supports(image) is True
    assert primary.supports(audio) is False
    assert fallback_one.supports([]) is True
    assert fallback_one.supports(image) is False
    assert fallback_two.supports([]) is True
    assert gemini_candidate.supports(audio) is True


def test_build_provider_chain_without_nvidia_key_only_uses_gemini():
    config = make_config(nvidia_api_key="")
    gemini = FakeClient()
    router = build_provider_chain(config, gemini=gemini)  # type: ignore[arg-type]
    assert [(item.provider, item.model) for item in router._candidates] == [
        ("gemini", config.gemini_model)
    ]


def test_build_provider_chain_puts_agnes_first_for_text_and_images():
    config = make_config(agnes_api_key="sk-agnes-x")
    gemini = FakeClient()
    nvidia = FakeClient()
    agnes = FakeClient()
    router = build_provider_chain(
        config,
        gemini=gemini,  # type: ignore[arg-type]
        nvidia=nvidia,  # type: ignore[arg-type]
        agnes=agnes,  # type: ignore[arg-type]
    )
    assert [(item.provider, item.model) for item in router._candidates] == [
        ("agnes", DEFAULT_AGNES_MODEL),
        ("agnes", DEFAULT_AGNES_FALLBACK_MODELS[0]),
        ("nvidia", DEFAULT_NVIDIA_MODEL),
        ("nvidia", DEFAULT_NVIDIA_FALLBACK_MODELS[0]),
        ("nvidia", DEFAULT_NVIDIA_FALLBACK_MODELS[1]),
        ("gemini", config.gemini_model),
    ]
    agnes_primary, agnes_fallback = router._candidates[:2]
    image = [Attachment(data=b"ABC", mime_type="image/jpeg")]
    audio = [Attachment(data=b"ABC", mime_type="audio/ogg")]
    assert agnes_primary.supports([]) is True
    assert agnes_primary.supports(image) is True
    assert agnes_primary.supports(audio) is False
    assert agnes_fallback.supports([]) is True
    assert agnes_fallback.supports(image) is True
    assert agnes_fallback.supports(audio) is False


async def test_provider_chain_falls_back_from_agnes_models_to_nvidia():
    config = make_config(agnes_api_key="sk-agnes-x")
    agnes = FakeClient(error=NvidiaError("rate limit", "rate_limit"))
    nvidia = ModelScriptedNvidia({})
    gemini = FakeClient(chunks=["Dari Gemini"])
    router = build_provider_chain(
        config,
        gemini=gemini,  # type: ignore[arg-type]
        nvidia=nvidia,  # type: ignore[arg-type]
        agnes=agnes,  # type: ignore[arg-type]
    )

    text = await collect(router.stream_reply(model="x", history=[], prompt="Halo"))

    assert text == "Halo dari NVIDIA"
    assert [call["model"] for call in agnes.calls] == [
        DEFAULT_AGNES_MODEL,
        DEFAULT_AGNES_FALLBACK_MODELS[0],
    ]
    assert nvidia.calls == [DEFAULT_NVIDIA_MODEL]
    assert gemini.calls == []


class ModelScriptedNvidia:
    def __init__(self, errors: dict[str, Exception]) -> None:
        self.errors = errors
        self.calls: list[str] = []
        self.closed = 0

    async def stream_reply(
        self,
        *,
        model: str,
        history: Sequence[tuple[str, str]],
        prompt: str,
        attachments: Sequence[Attachment] | None = None,
        system_context: str | None = None,
    ) -> AsyncIterator[str]:
        self.calls.append(model)
        error = self.errors.get(model)
        if error is not None:
            raise error
        yield "Halo dari NVIDIA"
        return

    async def generate_image(self, *, prompt: str, reference: Attachment | None = None) -> ImageResult:
        raise AssertionError("generate_image NVIDIA tidak dipakai")

    async def aclose(self) -> None:
        self.closed += 1


async def test_provider_chain_falls_back_through_nvidia_models_to_gemini():
    config = make_config()
    nvidia = ModelScriptedNvidia(
        {
            DEFAULT_NVIDIA_MODEL: NvidiaError("rate limit", "rate_limit"),
            DEFAULT_NVIDIA_FALLBACK_MODELS[0]: NvidiaError("server sibuk", "server"),
            DEFAULT_NVIDIA_FALLBACK_MODELS[1]: NvidiaError("server sibuk", "server"),
        }
    )
    gemini = FakeClient(chunks=["Dari Gemini"])
    router = build_provider_chain(config, gemini=gemini, nvidia=nvidia)  # type: ignore[arg-type]

    text = await collect(router.stream_reply(model="x", history=[], prompt="Halo"))

    assert text == "Dari Gemini"
    assert nvidia.calls == [
        DEFAULT_NVIDIA_MODEL,
        DEFAULT_NVIDIA_FALLBACK_MODELS[0],
        DEFAULT_NVIDIA_FALLBACK_MODELS[1],
    ]
    assert gemini.calls[0]["model"] == config.gemini_model


async def test_provider_chain_skips_nvidia_fallbacks_for_audio_and_images():
    config = make_config()
    nvidia = ModelScriptedNvidia(
        {
            DEFAULT_NVIDIA_MODEL: NvidiaError("server sibuk", "server"),
            DEFAULT_NVIDIA_FALLBACK_MODELS[0]: NvidiaError("server sibuk", "server"),
            DEFAULT_NVIDIA_FALLBACK_MODELS[1]: NvidiaError("server sibuk", "server"),
        }
    )
    gemini = FakeClient(chunks=["Dari Gemini"])
    router = build_provider_chain(config, gemini=gemini, nvidia=nvidia)  # type: ignore[arg-type]

    audio = [Attachment(data=b"ABC", mime_type="audio/ogg")]
    text = await collect(router.stream_reply(model="x", history=[], prompt="Transkrip", attachments=audio))
    assert text == "Dari Gemini"
    assert nvidia.calls == []
    assert gemini.calls[0]["attachments"] == audio

    nvidia.calls.clear()
    gemini.calls.clear()
    image = [Attachment(data=b"ABC", mime_type="image/jpeg")]
    text = await collect(router.stream_reply(model="x", history=[], prompt="Jelaskan", attachments=image))
    assert text == "Dari Gemini"
    assert nvidia.calls == [DEFAULT_NVIDIA_MODEL]
    assert gemini.calls[0]["attachments"] == image


async def test_provider_chain_uses_nvidia_primary_without_calling_gemini_and_delegates_images():
    config = make_config(nvidia_model="nvidia/utama")
    nvidia = ModelScriptedNvidia({})
    gemini = FakeClient(
        image_result=ImageResult(image=b"PNG", mime_type="image/png", text="kucing")
    )
    router = build_provider_chain(config, gemini=gemini, nvidia=nvidia)  # type: ignore[arg-type]

    assert await collect(router.stream_reply(model="x", history=[], prompt="Halo")) == "Halo dari NVIDIA"
    assert nvidia.calls == ["nvidia/utama"]
    assert gemini.calls == []

    result = await router.generate_image(prompt="kucing")
    assert result.image == b"PNG"
    assert gemini.image_calls == [{"prompt": "kucing", "reference": None}]
    await router.aclose()
    assert nvidia.closed == 1
    assert gemini.closed == 1
