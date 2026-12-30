"""Klien Agnes AI (OpenAI-compatible chat completions) untuk Mikasa Bot.

Memakai ulang alur streaming, tool web, dan lampiran gambar milik NvidiaService.
"""

from __future__ import annotations

import httpx

from .config import Config
from .nvidia import NvidiaService, ProviderSettings


class AgnesService(NvidiaService):
    def __init__(self, config: Config, client: httpx.AsyncClient | None = None):
        super().__init__(
            config,
            client,
            provider=ProviderSettings(
                name="Agnes AI",
                key_env="AGNES_API_KEY",
                api_key=config.agnes_api_key,
                api_base=config.agnes_api_base,
                default_model=config.agnes_model,
                timeout_seconds=config.agnes_timeout_seconds,
                enable_thinking=config.agnes_enable_thinking,
            ),
        )
