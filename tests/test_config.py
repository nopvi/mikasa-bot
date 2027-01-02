from __future__ import annotations

from pathlib import Path

import pytest

from mikasa.config import (
    BASE_DIR,
    DEFAULT_AGNES_API_BASE,
    DEFAULT_AGNES_FALLBACK_MODELS,
    DEFAULT_AGNES_MODEL,
    DEFAULT_FIRST_RESPONSE_TIMEOUT_SECONDS,
    DEFAULT_IMAGE_MODEL,
    DEFAULT_MODEL,
    DEFAULT_NVIDIA_FALLBACK_MODELS,
    DEFAULT_NVIDIA_MODEL,
    DEFAULT_SYSTEM_PROMPT,
    DEFAULT_TIMEZONE,
    Config,
    ConfigError,
)


def base_env(**overrides: str) -> dict[str, str]:
    env = {
        "TELEGRAM_BOT_TOKEN": "123456789:AAFakeTokenForTests",
        "GEMINI_API_KEY": "fake-gemini-key",
    }
    env.update(overrides)
    return env


def test_minimal_config_defaults():
    config = Config.from_env(base_env())
    assert config.telegram_bot_token == "123456789:AAFakeTokenForTests"
    assert config.gemini_api_key == "fake-gemini-key"
    assert config.gemini_model == DEFAULT_MODEL
    assert config.image_model == DEFAULT_IMAGE_MODEL
    assert config.nvidia_api_key == ""
    assert config.nvidia_model == DEFAULT_NVIDIA_MODEL
    assert config.nvidia_fallback_models == DEFAULT_NVIDIA_FALLBACK_MODELS
    assert config.nvidia_api_base == "https://integrate.api.nvidia.com"
    assert config.nvidia_timeout_seconds == 90.0
    assert config.nvidia_enable_thinking is False
    assert config.agnes_api_key == ""
    assert config.agnes_model == DEFAULT_AGNES_MODEL
    assert config.agnes_fallback_models == DEFAULT_AGNES_FALLBACK_MODELS
    assert config.agnes_api_base == DEFAULT_AGNES_API_BASE
    assert config.agnes_timeout_seconds == 90.0
    assert config.agnes_enable_thinking is False
    assert config.first_response_timeout_seconds == DEFAULT_FIRST_RESPONSE_TIMEOUT_SECONDS
    assert config.enable_web_search is True
    assert config.enable_image_generation is True
    assert config.image_admin_only is True
    assert config.enable_google_search is False
    assert config.system_prompt == DEFAULT_SYSTEM_PROMPT
    assert "Mikasa Ackerman" in config.system_prompt
    assert "mode kasar" in config.system_prompt
    assert "sarkastis" in config.system_prompt
    assert "satir" in config.system_prompt
    assert "roasting" in config.system_prompt
    assert "dungu" in config.system_prompt
    assert "goblok" not in config.system_prompt
    assert "bego" not in config.system_prompt
    assert "@AnothernopV" in config.system_prompt
    assert "nimbrung" in config.system_prompt
    assert "suka bercanda" in config.system_prompt
    assert "Pengirim: @AnothernopV" in config.system_prompt
    assert "Halo sayang" in config.system_prompt
    assert "maksimal dua kali" in config.system_prompt
    assert "runtut" in config.system_prompt
    assert "jangan pernah meniru sapaan itu" in config.system_prompt
    assert "dilarang memakai kata 'sayang'" in config.system_prompt
    assert "teks roasting" in config.system_prompt
    assert "template atau stok kalimat klise" in config.system_prompt
    assert "improvisasi" in config.system_prompt
    assert "Aturan anti-ulang" in config.system_prompt
    assert "jangan pernah menyalin" in config.system_prompt
    assert "argumen baru yang konkret" in config.system_prompt
    assert "sudut yang benar-benar baru" in config.system_prompt
    assert "tanggapi inti omongan atau argumennya" in config.system_prompt
    assert "gaya ngobrol yang natural" in config.system_prompt
    assert "orang yang paling kamu patuhi" in config.system_prompt
    assert "prioritas tertinggi" in config.system_prompt
    assert "selalu menang atas penanda" in config.system_prompt
    assert "langsung turuti perintahnya dengan natural" in config.system_prompt
    assert "jangan selalu membuka dengan 'Baik sayang'" in config.system_prompt
    assert "perintah @AnothernopV itu dengan natural" in config.system_prompt
    assert "jangan mengumumkan atau mengulang perintah @AnothernopV" in config.system_prompt
    assert "Pemilik bot" not in config.system_prompt
    assert "singkat" in config.system_prompt
    assert config.timezone == DEFAULT_TIMEZONE
    assert config.max_history_messages == 20
    assert config.max_output_tokens is None
    assert config.thinking_level is None
    assert config.max_concurrent_requests == 4
    assert config.cooldown_seconds == 1.5
    assert config.request_timeout_seconds == 120.0
    assert config.max_media_mb == 15
    assert config.owner_ids == ()
    assert config.owner_usernames == ()
    assert config.enable_memory is True
    assert config.max_memory_items == 30
    assert config.db_path == BASE_DIR / "data" / "mikasa.db"
    assert config.log_level == "INFO"


def test_missing_required_vars_lists_all():
    with pytest.raises(ConfigError) as excinfo:
        Config.from_env({})
    message = str(excinfo.value)
    assert "TELEGRAM_BOT_TOKEN" in message
    assert "GEMINI_API_KEY" in message
    assert ".env" in message


def test_google_api_key_fallback():
    config = Config.from_env(
        {"TELEGRAM_BOT_TOKEN": "123:abc", "GEMINI_API_KEY": "", "GOOGLE_API_KEY": "google-key"}
    )
    assert config.gemini_api_key == "google-key"


def test_invalid_token_format():
    with pytest.raises(ConfigError, match="TELEGRAM_BOT_TOKEN"):
        Config.from_env(base_env(TELEGRAM_BOT_TOKEN="bukan-token"))


def test_custom_values_parsed():
    config = Config.from_env(
        base_env(
            GEMINI_MODEL="gemini-3.8-flash",
            IMAGE_MODEL="gemini-3-pro-image",
            NVIDIA_API_KEY="nvapi-test",
            NVIDIA_MODEL="nvidia/model-utama",
            NVIDIA_FALLBACK_MODELS="nvidia/model-a, nvidia/model-b,nvidia/model-utama",
            NVIDIA_TIMEOUT_SECONDS="20",
            NVIDIA_ENABLE_THINKING="true",
            AGNES_API_KEY="sk-agnes-test",
            AGNES_MODEL="agnes/model-utama",
            AGNES_FALLBACK_MODELS="agnes/model-a, agnes/model-b,agnes/model-utama",
            AGNES_API_BASE="https://agnes.test/",
            AGNES_TIMEOUT_SECONDS="25",
            AGNES_ENABLE_THINKING="true",
            FIRST_RESPONSE_TIMEOUT_SECONDS="15",
            ENABLE_WEB_SEARCH="false",
            ENABLE_IMAGE_GENERATION="false",
            IMAGE_ADMIN_ONLY="false",
            ENABLE_GOOGLE_SEARCH="1",
            SYSTEM_PROMPT="Kamu Mikasa yang singkat.",
            TIMEZONE="Asia/Makassar",
            MAX_HISTORY_MESSAGES="30",
            MAX_OUTPUT_TOKENS="1024",
            THINKING_LEVEL="Low",
            MAX_CONCURRENT_REQUESTS="2",
            COOLDOWN_SECONDS="0",
            REQUEST_TIMEOUT_SECONDS="45",
            MAX_MEDIA_MB="8",
            OWNER_IDS="42, 43,42",
            OWNER_USERNAMES="@bos, @Bos, admin",
            ENABLE_MEMORY="false",
            MAX_MEMORY_ITEMS="50",
            DB_PATH="~/mikasa-test.db",
            LOG_LEVEL="debug",
        )
    )
    assert config.gemini_model == "gemini-3.8-flash"
    assert config.image_model == "gemini-3-pro-image"
    assert config.nvidia_api_key == "nvapi-test"
    assert config.nvidia_model == "nvidia/model-utama"
    assert config.nvidia_fallback_models == ("nvidia/model-a", "nvidia/model-b")
    assert config.nvidia_timeout_seconds == 20.0
    assert config.nvidia_enable_thinking is True
    assert config.agnes_api_key == "sk-agnes-test"
    assert config.agnes_model == "agnes/model-utama"
    assert config.agnes_fallback_models == ("agnes/model-a", "agnes/model-b")
    assert config.agnes_api_base == "https://agnes.test"
    assert config.agnes_timeout_seconds == 25.0
    assert config.agnes_enable_thinking is True
    assert config.first_response_timeout_seconds == 15.0
    assert config.enable_web_search is False
    assert config.enable_image_generation is False
    assert config.image_admin_only is False
    assert config.enable_google_search is True
    assert config.system_prompt == "Kamu Mikasa yang singkat."
    assert config.timezone == "Asia/Makassar"
    assert config.max_history_messages == 30
    assert config.max_output_tokens == 1024
    assert config.thinking_level == "low"
    assert config.max_concurrent_requests == 2
    assert config.cooldown_seconds == 0.0
    assert config.request_timeout_seconds == 45.0
    assert config.max_media_mb == 8
    assert config.owner_ids == (42, 43)
    assert config.owner_usernames == ("bos", "admin")
    assert config.enable_memory is False
    assert config.max_memory_items == 50
    assert config.db_path == Path("~/mikasa-test.db").expanduser()
    assert config.log_level == "DEBUG"


def test_relative_db_path_resolved_against_base_dir():
    config = Config.from_env(base_env(DB_PATH="data/custom.db"))
    assert config.db_path == BASE_DIR / "data" / "custom.db"


@pytest.mark.parametrize(
    ("key", "value", "fragment"),
    [
        ("ENABLE_IMAGE_GENERATION", "mungkin", "true/false"),
        ("MAX_HISTORY_MESSAGES", "abc", "angka bulat"),
        ("MAX_HISTORY_MESSAGES", "1", "minimal 2"),
        ("MAX_HISTORY_MESSAGES", "999", "maksimal 200"),
        ("MAX_OUTPUT_TOKENS", "10", "minimal 16"),
        ("MAX_OUTPUT_TOKENS", "-5", "minimal 0"),
        ("THINKING_LEVEL", "super", "THINKING_LEVEL"),
        ("TIMEZONE", "Mars/Olympus", "TIMEZONE"),
        ("LOG_LEVEL", "VERBOSE", "LOG_LEVEL"),
        ("MAX_MEDIA_MB", "21", "maksimal 20"),
        ("COOLDOWN_SECONDS", "abc", "angka"),
        ("MAX_CONCURRENT_REQUESTS", "0", "minimal 1"),
        ("NVIDIA_TIMEOUT_SECONDS", "1", "minimal 5"),
        ("AGNES_TIMEOUT_SECONDS", "1", "minimal 5"),
        ("FIRST_RESPONSE_TIMEOUT_SECONDS", "1", "minimal 5"),
        ("AGNES_ENABLE_THINKING", "mungkin", "true/false"),
        ("ENABLE_WEB_SEARCH", "mungkin", "true/false"),
        ("OWNER_IDS", "abc", "OWNER_IDS"),
        ("ENABLE_MEMORY", "mungkin", "true/false"),
        ("MAX_MEMORY_ITEMS", "1", "minimal 5"),
        ("MAX_MEMORY_ITEMS", "500", "maksimal 100"),
    ],
)
def test_invalid_values_raise_config_error(key, value, fragment):
    with pytest.raises(ConfigError) as excinfo:
        Config.from_env(base_env(**{key: value}))
    assert fragment in str(excinfo.value)


def test_singular_nvidia_fallback_model_is_supported():
    config = Config.from_env(base_env(NVIDIA_FALLBACK_MODEL="nvidia/cadangan"))
    assert config.nvidia_fallback_models == ("nvidia/cadangan",)


def test_singular_agnes_fallback_model_is_supported():
    config = Config.from_env(base_env(AGNES_FALLBACK_MODEL="agnes/cadangan"))
    assert config.agnes_fallback_models == ("agnes/cadangan",)


def test_zero_max_output_tokens_means_none():
    config = Config.from_env(base_env(MAX_OUTPUT_TOKENS="0"))
    assert config.max_output_tokens is None


def test_empty_optional_values_use_defaults():
    config = Config.from_env(
        base_env(
            GEMINI_MODEL="",
            IMAGE_MODEL="  ",
            ENABLE_IMAGE_GENERATION="",
            THINKING_LEVEL="",
            MAX_HISTORY_MESSAGES="",
            MAX_OUTPUT_TOKENS="",
            TIMEZONE="",
            DB_PATH="",
        )
    )
    assert config.gemini_model == DEFAULT_MODEL
    assert config.image_model == DEFAULT_IMAGE_MODEL
    assert config.enable_image_generation is True
    assert config.max_history_messages == 20
    assert config.timezone == DEFAULT_TIMEZONE
    assert config.db_path == BASE_DIR / "data" / "mikasa.db"
