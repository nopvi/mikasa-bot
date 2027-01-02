"""Pemilih model otomatis: coba provider/model sesuai prioritas dan pindah ke
kandidat berikutnya selama belum ada teks jawaban yang dikirim ke pengguna.
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator, Callable, Sequence
from dataclasses import dataclass
from typing import Any, Protocol

from .agnes import AgnesService
from .config import Config
from .gemini import Attachment, GeminiError, GeminiService, ImageResult
from .nvidia import NvidiaError, NvidiaService

log = logging.getLogger(__name__)


class ChatService(Protocol):
    def stream_reply(
        self,
        *,
        model: str,
        history: Sequence[tuple[str, str]],
        prompt: str,
        attachments: Sequence[Attachment] | None = None,
        system_context: str | None = None,
    ) -> AsyncIterator[str]: ...

    async def generate_image(
        self, *, prompt: str, reference: Attachment | None = None
    ) -> ImageResult: ...

    async def aclose(self) -> None: ...


@dataclass
class ModelCandidate:
    provider: str
    model: str
    client: Any
    supports: Callable[[Sequence[Attachment]], bool]


def _is_image_attachment(attachment: Attachment) -> bool:
    return attachment.mime_type.lower().startswith("image/")


class ModelRouter:
    """Antarmuka yang sama dengan GeminiService, tapi mencoba beberapa model."""

    def __init__(self, candidates: Sequence[ModelCandidate], image_client: Any):
        self._candidates = list(candidates)
        self._image_client = image_client

    async def stream_reply(
        self,
        *,
        model: str = "",
        history: Sequence[tuple[str, str]],
        prompt: str,
        attachments: Sequence[Attachment] | None = None,
        system_context: str | None = None,
    ) -> AsyncIterator[str]:
        items = list(attachments or ())
        eligible = [candidate for candidate in self._candidates if candidate.supports(items)]
        if not eligible:
            raise GeminiError(
                "Tidak ada model yang bisa memproses lampiran jenis ini. "
                "Coba kirim gambar, pesan suara, atau PDF ya."
            )

        last_error: GeminiError | None = None
        index = 0
        while index < len(eligible):
            candidate = eligible[index]
            emitted = False
            try:
                async for piece in candidate.client.stream_reply(
                    model=candidate.model,
                    history=history,
                    prompt=prompt,
                    attachments=attachments,
                    system_context=system_context,
                ):
                    if not piece:
                        continue
                    emitted = True
                    yield piece
                return
            except GeminiError as exc:
                normalized = exc
            except Exception as exc:  # noqa: BLE001
                normalized = GeminiError(
                    "Terjadi kendala tak terduga saat membuat jawaban. Coba lagi ya.",
                    detail=str(exc),
                )
            last_error = normalized
            if emitted:
                raise normalized
            next_index = index + 1
            # Timeout/network/auth biasanya berlaku untuk seluruh penyedia;
            # langsung lompat ke penyedia berikutnya (Gemini) daripada
            # menunggu beberapa timeout beruntun.
            if isinstance(normalized, NvidiaError) and normalized.kind in {
                "timeout",
                "network",
                "auth",
            }:
                while (
                    next_index < len(eligible)
                    and eligible[next_index].provider == candidate.provider
                ):
                    next_index += 1
            if next_index >= len(eligible):
                raise normalized
            next_candidate = eligible[next_index]
            log.warning(
                "%s:%s gagal sebelum ada jawaban (%s); mencoba %s:%s",
                candidate.provider,
                candidate.model,
                normalized.detail or normalized.user_message,
                next_candidate.provider,
                next_candidate.model,
            )
            index = next_index
        raise last_error or GeminiError(
            "Tidak ada model yang bisa memberi jawaban. Coba lagi beberapa saat lagi ya."
        )

    async def generate_image(
        self, *, prompt: str, reference: Attachment | None = None
    ) -> ImageResult:
        return await self._image_client.generate_image(prompt=prompt, reference=reference)

    async def aclose(self) -> None:
        seen: set[int] = set()
        targets: list[Any] = [self._image_client, *(candidate.client for candidate in self._candidates)]
        for target in targets:
            if id(target) in seen:
                continue
            seen.add(id(target))
            close = getattr(target, "aclose", None)
            if close is None:
                continue
            try:
                await close()
            except Exception as exc:  # noqa: BLE001
                log.debug("Gagal menutup client: %s", exc)


def build_provider_chain(
    config: Config,
    *,
    gemini: GeminiService | None = None,
    nvidia: NvidiaService | None = None,
    agnes: AgnesService | None = None,
) -> ModelRouter:
    gemini_service = gemini or GeminiService(config)
    candidates: list[ModelCandidate] = []

    if config.agnes_api_key:
        agnes_service = agnes or AgnesService(config)
        # Model Agnes bisa membaca teks maupun gambar.
        for agnes_model in (config.agnes_model, *config.agnes_fallback_models):
            candidates.append(
                ModelCandidate(
                    provider="agnes",
                    model=agnes_model,
                    client=agnes_service,
                    supports=lambda attachments: all(
                        _is_image_attachment(item) for item in attachments
                    ),
                )
            )

    if config.nvidia_api_key:
        nvidia_service = nvidia or NvidiaService(config)
        # Model utama bisa membaca gambar (vision-language); model fallback khusus teks.
        candidates.append(
            ModelCandidate(
                provider="nvidia",
                model=config.nvidia_model,
                client=nvidia_service,
                supports=lambda attachments: all(_is_image_attachment(item) for item in attachments),
            )
        )
        for fallback_model in config.nvidia_fallback_models:
            candidates.append(
                ModelCandidate(
                    provider="nvidia",
                    model=fallback_model,
                    client=nvidia_service,
                    supports=lambda attachments: len(attachments) == 0,
                )
            )

    candidates.append(
        ModelCandidate(
            provider="gemini",
            model=config.gemini_model,
            client=gemini_service,
            supports=lambda attachments: True,
        )
    )
    return ModelRouter(candidates, gemini_service)
