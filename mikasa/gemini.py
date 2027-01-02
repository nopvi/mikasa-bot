"""Pembungkus Google Gen AI SDK (Gemini) untuk Mikasa Bot."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

import httpx
from google import genai
from google.genai import errors, types

from .config import Config

log = logging.getLogger(__name__)


class GeminiError(Exception):
    """Kesalahan Gemini dengan pesan ramah pengguna (Bahasa Indonesia)."""

    def __init__(self, user_message: str, *, detail: str = ""):
        super().__init__(detail or user_message)
        self.user_message = user_message
        self.detail = detail


class GeminiRateLimitError(GeminiError):
    """Kuota / rate limit Gemini habis."""


class GeminiAuthError(GeminiError):
    """API key tidak valid atau tidak punya akses."""


class GeminiModelError(GeminiError):
    """Model tidak ditemukan / tidak bisa dipakai."""


class GeminiBlockedError(GeminiError):
    """Permintaan atau jawaban ditolak filter keamanan."""


class GeminiImageError(GeminiError):
    """Kegagalan spesifik fitur pembuatan gambar."""


@dataclass(frozen=True)
class Attachment:
    data: bytes
    mime_type: str


@dataclass(frozen=True)
class ImageResult:
    image: bytes
    mime_type: str
    text: str = ""


def _finish_reason_set() -> set[Any]:
    names = ("SAFETY", "PROHIBITED_CONTENT", "RECITATION", "BLOCKLIST", "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT")
    return {getattr(types.FinishReason, name) for name in names if hasattr(types.FinishReason, name)}


_BLOCKED_FINISH_REASONS = _finish_reason_set()


def _extract_text(chunk: Any) -> str:
    """Ambil teks jawaban dari satu chunk stream (tanpa bagian 'thought')."""
    texts: list[str] = []
    candidates = getattr(chunk, "candidates", None) or []
    for candidate in candidates[:1]:
        content = getattr(candidate, "content", None)
        parts = getattr(content, "parts", None) or []
        for part in parts:
            if getattr(part, "thought", False):
                continue
            text = getattr(part, "text", None)
            if text:
                texts.append(text)
    return "".join(texts)


class GeminiService:
    """Antarmuka async ke Gemini: chat streaming (multimodal) & pembuatan gambar."""

    def __init__(self, config: Config, client: genai.Client | None = None):
        self._config = config
        self._client = client or genai.Client(api_key=config.gemini_api_key)
        self._semaphore = asyncio.Semaphore(max(1, config.max_concurrent_requests))

    async def aclose(self) -> None:
        try:
            await self._client.aio.aclose()
        except Exception as exc:  # noqa: BLE001  # pragma: no cover - tergantung SDK
            log.debug("Gagal menutup client Gemini: %s", exc)

    # ------------------------------------------------------------------ config
    def _system_instruction(self, system_context: str | None = None) -> str:
        now = datetime.now(ZoneInfo(self._config.timezone))
        base = (
            f"{self._config.system_prompt}\n\n"
            f"Konteks waktu saat ini: {now.strftime('%A, %d %B %Y, %H:%M')} ({self._config.timezone})."
        )
        extra = (system_context or "").strip()
        return f"{base}\n\n{extra}" if extra else base

    def _generation_config(
        self, model: str, system_context: str | None = None
    ) -> types.GenerateContentConfig:
        kwargs: dict[str, Any] = {"system_instruction": self._system_instruction(system_context)}
        if self._config.max_output_tokens:
            kwargs["max_output_tokens"] = self._config.max_output_tokens
        if self._config.thinking_level:
            kwargs["thinking_config"] = types.ThinkingConfig(thinking_level=self._config.thinking_level)
        if self._config.enable_google_search and model != self._config.image_model:
            kwargs["tools"] = [types.Tool(google_search=types.GoogleSearch())]
        return types.GenerateContentConfig(**kwargs)

    @staticmethod
    def _history_to_contents(history: Sequence[tuple[str, str]]) -> list[types.Content]:
        contents: list[types.Content] = []
        for role, text in history:
            if not text or not text.strip():
                continue
            gemini_role = "user" if role == "user" else "model"
            contents.append(types.Content(role=gemini_role, parts=[types.Part.from_text(text=text)]))
        return contents

    def _build_contents(
        self,
        history: Sequence[tuple[str, str]],
        prompt: str,
        attachments: Sequence[Attachment] | None,
    ) -> list[types.Content]:
        contents = self._history_to_contents(history)
        parts: list[types.Part] = []
        for attachment in attachments or ():
            parts.append(types.Part.from_bytes(data=attachment.data, mime_type=attachment.mime_type))
        parts.append(types.Part.from_text(text=prompt))
        contents.append(types.Content(role="user", parts=parts))
        return contents

    # ------------------------------------------------------------------- chat
    async def stream_reply(
        self,
        *,
        model: str,
        history: Sequence[tuple[str, str]],
        prompt: str,
        attachments: Sequence[Attachment] | None = None,
        system_context: str | None = None,
    ) -> AsyncIterator[str]:
        """Stream potongan jawaban teks dari Gemini."""
        contents = self._build_contents(history, prompt, attachments)
        config = self._generation_config(model, system_context)
        produced = False
        finish_reason: Any = None
        block_reason: Any = None

        async with self._semaphore:
            try:
                async with asyncio.timeout(self._config.request_timeout_seconds):
                    stream = await self._client.aio.models.generate_content_stream(
                        model=model, contents=contents, config=config
                    )
                    async for chunk in stream:
                        feedback = getattr(chunk, "prompt_feedback", None)
                        if feedback is not None and getattr(feedback, "block_reason", None):
                            block_reason = feedback.block_reason
                        candidates = getattr(chunk, "candidates", None) or []
                        for candidate in candidates[:1]:
                            reason = getattr(candidate, "finish_reason", None)
                            if reason:
                                finish_reason = reason
                        text = _extract_text(chunk)
                        if text:
                            produced = True
                            yield text
            except GeminiError:
                raise
            except Exception as exc:
                raise self._translate_error(exc, model=model) from exc

        if not produced:
            if block_reason is not None or finish_reason in _BLOCKED_FINISH_REASONS:
                raise GeminiBlockedError(
                    "Maaf, permintaan atau jawabannya ditolak oleh filter keamanan Gemini. "
                    "Coba ubah pertanyaanmu ya."
                )
            raise GeminiError("Mikasa tidak menerima jawaban dari Gemini. Coba kirim ulang pesanmu ya.")

    # ------------------------------------------------------------------ image
    async def generate_image(self, *, prompt: str, reference: Attachment | None = None) -> ImageResult:
        """Buat (atau edit, bila ada `reference`) gambar dengan model gambar Gemini."""
        model = self._config.image_model
        contents: list[Any] = []
        if reference is not None:
            contents.append(types.Part.from_bytes(data=reference.data, mime_type=reference.mime_type))
        contents.append(prompt)
        config = types.GenerateContentConfig(response_modalities=["TEXT", "IMAGE"])

        async with self._semaphore:
            try:
                async with asyncio.timeout(self._config.request_timeout_seconds):
                    response = await self._client.aio.models.generate_content(
                        model=model, contents=contents, config=config
                    )
            except GeminiError:
                raise
            except Exception as exc:
                raise self._translate_error(exc, model=model, image=True) from exc

        image: bytes | None = None
        mime_type = "image/png"
        texts: list[str] = []
        block_reason = getattr(getattr(response, "prompt_feedback", None), "block_reason", None)
        finish_reason: Any = None

        for candidate in (getattr(response, "candidates", None) or [])[:1]:
            reason = getattr(candidate, "finish_reason", None)
            if reason:
                finish_reason = reason
            content = getattr(candidate, "content", None)
            for part in getattr(content, "parts", None) or []:
                inline = getattr(part, "inline_data", None)
                data = getattr(inline, "data", None) if inline is not None else None
                if data and image is None:
                    part_mime = getattr(inline, "mime_type", None) or "image/png"
                    if part_mime.startswith("image/"):
                        image = bytes(data)
                        mime_type = part_mime
                text = getattr(part, "text", None)
                if text and not getattr(part, "thought", False):
                    texts.append(text)

        if image is None:
            if block_reason is not None or finish_reason in _BLOCKED_FINISH_REASONS:
                raise GeminiBlockedError(
                    "Maaf, permintaan gambar ini ditolak oleh filter keamanan Gemini. "
                    "Coba ubah deskripsinya ya."
                )
            detail = " ".join(t.strip() for t in texts if t and t.strip())
            if detail:
                raise GeminiImageError(f"Gambar tidak jadi dibuat: {detail[:300]}", detail=detail)
            raise GeminiImageError(
                "Model gambar tidak mengembalikan gambar. Coba ubah deskripsi atau ganti model gambar lewat IMAGE_MODEL.",
                detail="no inline image data in response",
            )

        return ImageResult(
            image=image,
            mime_type=mime_type,
            text="\n".join(t.strip() for t in texts if t and t.strip()),
        )

    # ------------------------------------------------------------------ error
    def _translate_error(self, exc: Exception, *, model: str, image: bool = False) -> GeminiError:
        log.warning("Gemini API error (model=%s, image=%s): %s", model, image, exc)

        if isinstance(exc, errors.APIError):
            code = exc.code
            status = (exc.status or "").upper()
            message = (exc.message or "").lower()
            detail = f"code={code} status={exc.status} message={exc.message}"

            if status == "RESOURCE_EXHAUSTED" or code == 429:
                if image:
                    return GeminiImageError(
                        "Kuota model gambar sedang habis atau belum tersedia untuk API key ini "
                        "(model gambar Gemini umumnya butuh billing aktif). "
                        "Coba lagi nanti atau ganti IMAGE_MODEL ya.",
                        detail=detail,
                    )
                return GeminiRateLimitError(
                    "Mikasa lagi kebanjiran permintaan (kena rate limit Gemini). Tunggu sebentar lalu coba lagi ya.",
                    detail=detail,
                )

            if code == 401 or ("api key" in message and any(k in message for k in ("not valid", "invalid", "expired"))):
                return GeminiAuthError(
                    "API key Gemini ditolak. Periksa kembali GEMINI_API_KEY di file .env ya.",
                    detail=detail,
                )

            if status == "NOT_FOUND" or code == 404:
                if image:
                    return GeminiImageError(
                        f"Model gambar {model} tidak ditemukan atau tidak tersedia untuk API key ini. "
                        "Ganti IMAGE_MODEL di .env (misalnya gemini-3.1-flash-image).",
                        detail=detail,
                    )
                return GeminiModelError(
                    f"Model {model} tidak ditemukan atau tidak tersedia untuk API key ini.",
                    detail=detail,
                )

            if any(k in message for k in ("billing", "paid tier", "free tier")):
                if image:
                    return GeminiImageError(
                        f"Model gambar {model} butuh billing aktif di project Gemini kamu. "
                        "Aktifkan billing atau ganti IMAGE_MODEL ya.",
                        detail=detail,
                    )
                return GeminiModelError(
                    f"Model {model} tidak bisa dipakai untuk API key ini.",
                    detail=detail,
                )

            if code in (401, 403) or status in ("UNAUTHENTICATED", "PERMISSION_DENIED"):
                if image:
                    return GeminiImageError(
                        f"API key ini tidak punya akses ke model gambar {model}. "
                        "Periksa izin/billing project Gemini atau ganti IMAGE_MODEL ya.",
                        detail=detail,
                    )
                return GeminiAuthError(
                    f"API key Gemini tidak punya akses ke model {model}. "
                    "Periksa pengaturan API key/billing ya.",
                    detail=detail,
                )

            if code == 400 or status in ("INVALID_ARGUMENT", "FAILED_PRECONDITION"):
                if image:
                    return GeminiImageError(
                        "Permintaan gambar ditolak Gemini (format atau deskripsi tidak didukung). "
                        "Coba ubah deskripsinya ya.",
                        detail=detail,
                    )
                return GeminiError(
                    "Permintaan ditolak oleh Gemini. Coba ubah atau perpendek pesanmu ya.",
                    detail=detail,
                )

            if code >= 500 or status in ("UNAVAILABLE", "INTERNAL", "DEADLINE_EXCEEDED"):
                return GeminiError(
                    "Server Gemini sedang sibuk atau bermasalah. Coba lagi beberapa saat lagi ya.",
                    detail=detail,
                )

            return GeminiError(
                "Terjadi kendala saat menghubungi Gemini. Coba lagi beberapa saat lagi ya.",
                detail=detail,
            )

        if isinstance(exc, (TimeoutError, httpx.TimeoutException)):
            return GeminiError("Gemini terlalu lama merespons (timeout). Coba lagi ya.", detail=repr(exc))
        if isinstance(exc, httpx.HTTPError):
            return GeminiError(
                "Koneksi ke Gemini sedang bermasalah. Coba lagi beberapa saat lagi ya.",
                detail=repr(exc),
            )
        return GeminiError(
            "Terjadi kendala tak terduga saat menghubungi Gemini. Coba lagi ya.",
            detail=repr(exc),
        )
