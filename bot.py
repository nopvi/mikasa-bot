#!/usr/bin/env python3
"""Titik masuk Mikasa Bot — asisten AI Telegram bertenaga Gemini."""

from __future__ import annotations

import logging
import sys

from telegram.error import Conflict, InvalidToken, NetworkError, TimedOut
from telegram.ext import Application, ApplicationBuilder

from mikasa.config import Config, ConfigError
from mikasa.db import Database
from mikasa.gemini import GeminiService
from mikasa.handlers import MikasaBot

log = logging.getLogger("mikasa")


def setup_logging(level: str) -> None:
    logging.basicConfig(
        format="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
        level=getattr(logging, level.upper(), logging.INFO),
    )
    # Jangan sampai URL request (yang memuat token bot / API key) ikut tercetak di log.
    for noisy in ("httpx", "httpcore", "httpx2", "google_genai", "google.genai"):
        logging.getLogger(noisy).setLevel(logging.WARNING)


def main() -> int:
    try:
        config = Config.from_env()
    except ConfigError as exc:
        print(f"[Mikasa] Konfigurasi bermasalah: {exc}", file=sys.stderr)
        return 1

    setup_logging(config.log_level)
    log.info("Menjalankan Mikasa Bot (model default: %s)", config.gemini_model)

    db = Database(config.db_path)
    gemini = GeminiService(config)
    mikasa = MikasaBot(config, db, gemini)

    app: Application = (  # type: ignore[type-arg]
        ApplicationBuilder()
        .token(config.telegram_bot_token)
        .concurrent_updates(True)
        .post_init(mikasa.post_init)
        .post_shutdown(mikasa.post_shutdown)
        .build()
    )
    mikasa.register(app)

    try:
        app.run_polling(allowed_updates=["message"])
    except InvalidToken:
        log.error("TELEGRAM_BOT_TOKEN tidak valid. Periksa kembali token dari @BotFather di file .env.")
        return 1
    except Conflict:
        log.error(
            "Token ini sedang dipakai instance bot lain (polling bentrok). "
            "Hentikan instance lain atau pakai token yang berbeda."
        )
        return 1
    except (NetworkError, TimedOut) as exc:
        log.error("Gagal terhubung ke Telegram: %s", exc)
        return 1
    except KeyboardInterrupt:
        log.info("Dihentikan oleh pengguna.")
    finally:
        db.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
