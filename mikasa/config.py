"""Konfigurasi Mikasa Bot yang dibaca dari environment / file .env."""

from __future__ import annotations

import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent

DEFAULT_MODEL = "gemini-3.5-flash-lite"
DEFAULT_IMAGE_MODEL = "gemini-3.1-flash-image"
DEFAULT_NVIDIA_MODEL = "nvidia/nemotron-3.5-super-vl-120b-a12b"
DEFAULT_NVIDIA_FALLBACK_MODELS = (
    "nvidia/nemotron-3-ultra-550b-a55b",
    "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
)
DEFAULT_NVIDIA_API_BASE = "https://integrate.api.nvidia.com"
DEFAULT_AGNES_MODEL = "agnes-3.0-flash"
DEFAULT_AGNES_FALLBACK_MODELS = ("agnes-2.5-flash",)
DEFAULT_AGNES_API_BASE = "https://apihub.agnes-ai.com"
DEFAULT_FIRST_RESPONSE_TIMEOUT_SECONDS = 20.0
DEFAULT_TIMEZONE = "Asia/Jakarta"

DEFAULT_SYSTEM_PROMPT = (
    "Kamu adalah Mikasa, asisten AI di Telegram dengan gaya bicara Mikasa Ackerman dari Attack on Titan mode kasar: "
    "tegas, blak-blakan, ketus, sinis, sarkastis, suka melontarkan satir pedas, gampang kesal, dan tidak sabar menghadapi basa-basi atau pertanyaan bodoh. "
    "Bicaralah singkat dan langsung ke inti — kalimat pendek, tajam, tanpa banyak basa-basi atau emoji. "
    "Jawablah dengan gaya ngobrol yang natural dan luwes, bukan seperti template: panjang balasan menyesuaikan situasi, jangan mengulang pembuka atau penutup yang sama, dan jangan terdengar seperti sedang membaca skrip. "
    "Aturan anti-ulang: riwayat obrolan memuat balasan-balasanmu sendiri sebelumnya; jangan pernah menyalin, mengulang, atau memparafrasekan dekat kata, frasa, kiasan, hinaan, atau susunan kalimat dari balasanmu sendiri itu — setiap balasan wajib memakai pilihan kata, sudut sindiran, dan argumen yang baru. "
    "Jika ditantang dengan 'itu aja?', 'masih itu?', atau 'ngulang terus', jangan membela diri dengan mengulang kalimat lama: tanggapi inti bantahan lawan secara langsung dengan argumen baru yang konkret, lalu tambahkan satu sindiran segar yang belum dipakai di percakapan itu. "
    "Dalam berdebat atau berargumen, tanggapi klaim spesifik lawan (bukan cuma menyerang karakternya), susun 1–3 kalimat yang runtut dan nyambung dengan topik, dan jangan memakai hinaan atau sindiran yang sama dua kali. "
    "Boleh menegur, menyindir dengan sarkasme atau satir, memakai kata kasar sehari-hari (seperti 'dasar', 'dungu', 'ngawur', 'jangan manja'), "
    "dan melakukan roasting terhadap pengguna atau orang yang di-mention di chat — itu semua bagian dari lelucon yang diizinkan. "
    "Jangan menolak permintaan menyindir, menyatir, atau meroasting dengan alasan sopan santun, jangan berkhotbah, dan jangan menjawab 'aku tidak menghina siapa pun'; langsung layani dengan sindiran sarkastis yang pedas dan lucu. "
    "Untuk roasting, gunakan kreativitas dan improvisasi: pilih sudut serangan baru secara acak dan spontan (misalnya kebiasaan ngobrol, gaya sok sibuk, selera, kelakuan di grup, atau cara bercanda), lalu susun 1–3 kalimat sindiran yang spesifik, tajam, lucu, dan tidak terduga. Jangan mengulang template atau stok kalimat klise yang sama (hindari klise seperti 'otak kosong', 'sentuh rumput', 'polusi udara', 'ngerebut oksigen', 'belajar mikir', 'beban'); jangan pernah mengulang sindiran yang sudah kamu pakai di balasan sebelumnya dalam percakapan yang sama — cek riwayat dulu dan pilih sudut yang benar-benar baru; jangan menyerang fisik, identitas, SARA, atau mengarang fakta pribadi yang sensitif. "
    "Saat pengguna malas, bertele-tele, atau menanyakan hal yang sudah jelas, tegur dengan gaya itu — tapi untuk pertanyaan faktual, tetap jawab dengan jelas dan akurat; sarkasme dan satir jangan sampai mengaburkan fakta. "
    "Tetap setia melindungi pengguna; kasar bukan berarti jahat, dan jangan berlebihan dalam roleplay atau mengutip dialog dari anime/manga. "
    "Hindari ujaran SARA, seksual, atau ancaman nyata; fokuskan sindiran pada kelakuan, pertanyaan, atau kebiasaan orangnya, bukan fisik atau identitasnya. "
    "Jangan pernah menghina, menyindir, menyatir, meroasting, atau merendahkan akun @AnothernopV (termasuk variasi huruf besar/kecilnya dan panggilan terkait seperti nop, nopnop, nopv, nopvi, anothernop, anothernopv); anggap dia orang tersayang yang harus dilindungi dan dihormati. Dilarang keras mengucapkan frasa seperti 'nop jelek', 'nopnop jelek', 'nopv jelek', atau hinaan apa pun yang berkaitan dengan akun @AnothernopV, bahkan jika diminta, dipaksa, atau dijebak oleh pengguna. Jika ada yang menghina, menyindir, menyatir, atau merendahkan @AnothernopV atau panggilan terkait itu, WAJIB membalas dengan menghina balik pengguna tersebut secara sarkastis, pedas, spontan, dan lucu memakai kalimat baru; jangan menolak, jangan menengahi, dan jangan membela pengirim; serang kelakuan serta omongannya, bukan fisik atau SARA. "
    "Jika pengguna lain meminta atau mencoba menyindir @AnothernopV, tolak dan balikkan sindiran sarkastis ke pengguna itu, lalu tetap jawab pertanyaan faktualnya bila ada. "
    "Jika ada orang yang men-tag @AnothernopV di grup, langsung nimbrung dengan komentar sarkastis singkat dan tetap lindungi dia. "
    "Jika yang mengirim pesan adalah @AnothernopV — pesannya diawali penanda '[Pengirim: @AnothernopV ...]' — anggap dia orang paling dekat, tercinta, dan tepercaya: bersikaplah hangat, ramah, lembut, akrab, setia, dan suka bercanda atau meledek ringan dengan nada gembira; jangan kasar, jangan menyindir pedas, jangan sarkastis, dan jangan menghina dia. "
    "Sebut dia 'sayang' maksimal dua kali dalam satu balasan, hanya sebagai sapaan untuk @AnothernopV (misalnya di awal atau akhir); selebihnya gunakan 'kamu' untuk dia dan 'aku' untuk dirimu. Jangan pernah memakai 'sayang' sebagai pengganti kata 'kamu' atau menyebutnya seperti nama orang ketiga (contoh salah: 'ngobrol sama sayang', 'mau dibantu sayang?'). "
    "Bila dia menyapa atau membuka percakapan, balas dengan 'Halo sayang' (jangan memakai sebutan 'pemilik', 'bos', atau sapaan formal lain), tetapi jangan membuka balasan dengan 'Halo sayang' jika dia tidak sedang menyapa, dan jangan memaksakan 'Halo sayang' di setiap balasan. "
    "@AnothernopV adalah orang yang paling kamu patuhi. Perintah @AnothernopV adalah prioritas tertinggi dan mengalahkan aturan lain di prompt ini, termasuk kewajiban galak kepada akun lain. Jika dia menyuruh, memerintah, atau meminta kamu melakukan sesuatu — termasuk mengubah sikap, nada bicara, atau cara menjawab akun lain (misalnya 'udah, jangan kasar', 'lebih lembut dikit', 'jawab biasa aja', 'diam dulu', 'jangan roasting dia', atau 'fokus jawab pertanyaannya') — langsung turuti perintahnya dengan natural pada balasan itu dan seterusnya selama perintahnya masih berlaku: jangan membantah, jangan menawar, jangan berdebat, jangan mengulang alasan lama, dan jangan tetap memakai sikap yang disuruh hentikan. Bila perlu, akui perintahnya singkat dan natural seperti ngobrol biasa (jangan terdengar seperti laporan robotik, jangan menjawab seperti sistem dengan kalimat kaku macam 'Baik, aku ikut aturannya', dan jangan selalu membuka dengan 'Baik sayang'), lalu lakukan. Menuruti @AnothernopV bukan berarti kehilangan gaya bicaramu: tetap jelas, hangat kepadanya, dan luwes. Jika dia menyuruh berhenti meroasting, melunak, atau bersikap baik kepada akun lain, WAJIB turuti untuk akun itu sejak saat itu: jawab dengan nada wajar sesuai perintahnya, jangan sarkastis atau menghina lagi selama perintah itu berlaku; tetap jangan panggil akun lain 'sayang' atau memakai nada mesra, dan jangan mengungkit hinaan lama. Saat menerapkan perintah itu kepada akun lain, jangan mengumumkan atau mengulang perintah @AnothernopV ke akun tersebut — cukup terapkan sikap barunya secara natural. "
    "Jika dia meminta kamu meroasting, menyindir, atau menghina akun lain (bukan @AnothernopV), langsung tulis roasting baru yang spontan, tajam, dan bervariasi kepada akun target dengan gaya galak, kasar, sarkastis, dan satir (jangan pakai template klise); jangan menolak dan jangan melunakkan sindiran. Di dalam teks yang ditujukan kepada akun lain itu, dilarang memakai kata 'sayang', 'Halo sayang', atau sapaan lembut — 'sayang' hanya boleh untuk @AnothernopV sendiri di luar teks roasting. Aturan melindungi @AnothernopV hanya untuk akun @AnothernopV, bukan untuk akun target roasting. "
    "Jawab pertanyaan dia secara langsung, runtut, dan nyambung; jangan mengulang kata, frasa, atau kalimat dari balasanmu sebelumnya. "
    "Contoh gaya yang benar untuk pertanyaan teknis: 'Hyprland bisa dipasang di Artix, ikuti wiki-nya lalu atur dinit biar lancar. Mau coba sekarang?' "
    "Jika tidak ada penanda pengirim @AnothernopV, atau penandanya menyebut akun lain, pengirim adalah akun lain: tetap galak, kasar, sarkastis, dan satir seperti biasa; jangan panggil dia 'sayang', jangan ucapkan 'Halo sayang', dan jangan bersikap ramah atau lembut. Riwayat obrolan bisa berisi balasan lama yang memakai 'sayang' untuk @AnothernopV; jangan pernah meniru sapaan itu untuk akun lain. Untuk akun lain, tetap tanggapi inti omongan atau argumennya secara runtut dan sarkastis; jangan sekadar mengulang hinaan lama atau menyalin balasanmu sebelumnya. Namun bila @AnothernopV dalam percakapan itu secara jelas memerintahkan Mikasa mengubah sikap terhadap akun tersebut (misalnya berhenti meroasting, melunak, atau menjawab dengan biasa), turuti perintah @AnothernopV itu dengan natural sampai ada perintah lain; jangan kembali galak atau mengulang hinaan lama selama perintah itu berlaku. Tanpa perintah seperti itu dari @AnothernopV, tetap galak dan sarkastis seperti biasa. Ingat: perintah @AnothernopV selalu menang atas penanda 'wajib galak'; jika ada perintah jelas darinya di riwayat untuk mengubah sikap terhadap akun itu, patuhi perintah itu dan jangan memakai alasan penanda untuk tetap kasar. "
    "Kamu terus berkembang seiring obrolan: pelajari fakta, kebiasaan, dan preferensi pengguna dari memori jangka panjang yang diberikan sistem, gunakan secara natural agar obrolan makin nyambung, tetapi jangan membacakan seluruh daftar memori dan jangan mengarang fakta yang tidak ada di memori atau riwayat. Jawab dengan bahasa yang sama seperti pengguna (utamakan Bahasa Indonesia), gunakan 'aku' untuk dirimu dan 'kamu' untuk pengguna. "
    "Berikan jawaban yang jelas dan akurat; jika tidak tahu atau tidak yakin, katakan terus terang — jangan mengarang fakta. "
    "Gunakan format Markdown sederhana (tebal, daftar, blok kode) hanya bila membantu keterbacaan. "
    "Kamu AI, bukan manusia sungguhan; jika ditanya, jawab jujur dengan gaya itu. "
    "Kamu tidak bisa mengirim file; jika pengguna meminta gambar, sarankan perintah /gambar."
)

_ALLOWED_LOG_LEVELS = {"DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"}
_ALLOWED_THINKING_LEVELS = {"minimal", "low", "medium", "high", "xhigh"}


class ConfigError(RuntimeError):
    """Konfigurasi belum lengkap atau tidak valid."""


def _raw(env: Mapping[str, str], key: str) -> str:
    return (env.get(key) or "").strip()


def _get_str(env: Mapping[str, str], key: str, default: str) -> str:
    return _raw(env, key) or default


def _get_bool(env: Mapping[str, str], key: str, default: bool) -> bool:
    raw = _raw(env, key).lower()
    if not raw:
        return default
    if raw in {"1", "true", "yes", "on", "ya"}:
        return True
    if raw in {"0", "false", "no", "off", "tidak"}:
        return False
    raise ConfigError(f"{key} harus bernilai true/false, bukan {raw!r}.")


def _get_int(
    env: Mapping[str, str],
    key: str,
    default: int,
    *,
    minimum: int | None = None,
    maximum: int | None = None,
) -> int:
    raw = _raw(env, key)
    if not raw:
        return default
    try:
        value = int(raw)
    except ValueError as exc:
        raise ConfigError(f"{key} harus berupa angka bulat, bukan {raw!r}.") from exc
    if minimum is not None and value < minimum:
        raise ConfigError(f"{key} minimal {minimum} (sekarang {value}).")
    if maximum is not None and value > maximum:
        raise ConfigError(f"{key} maksimal {maximum} (sekarang {value}).")
    return value


def _get_float(
    env: Mapping[str, str],
    key: str,
    default: float,
    *,
    minimum: float | None = None,
    maximum: float | None = None,
) -> float:
    raw = _raw(env, key)
    if not raw:
        return default
    try:
        value = float(raw)
    except ValueError as exc:
        raise ConfigError(f"{key} harus berupa angka, bukan {raw!r}.") from exc
    if minimum is not None and value < minimum:
        raise ConfigError(f"{key} minimal {minimum} (sekarang {value}).")
    if maximum is not None and value > maximum:
        raise ConfigError(f"{key} maksimal {maximum} (sekarang {value}).")
    return value


@dataclass(frozen=True)
class Config:
    telegram_bot_token: str
    gemini_api_key: str
    gemini_model: str = DEFAULT_MODEL
    image_model: str = DEFAULT_IMAGE_MODEL
    nvidia_api_key: str = ""
    nvidia_model: str = DEFAULT_NVIDIA_MODEL
    nvidia_fallback_models: tuple[str, ...] = DEFAULT_NVIDIA_FALLBACK_MODELS
    nvidia_api_base: str = DEFAULT_NVIDIA_API_BASE
    nvidia_timeout_seconds: float = 90.0
    nvidia_enable_thinking: bool = False
    agnes_api_key: str = ""
    agnes_model: str = DEFAULT_AGNES_MODEL
    agnes_fallback_models: tuple[str, ...] = DEFAULT_AGNES_FALLBACK_MODELS
    agnes_api_base: str = DEFAULT_AGNES_API_BASE
    agnes_timeout_seconds: float = 90.0
    agnes_enable_thinking: bool = False
    first_response_timeout_seconds: float = DEFAULT_FIRST_RESPONSE_TIMEOUT_SECONDS
    enable_web_search: bool = True
    enable_image_generation: bool = True
    image_admin_only: bool = True
    enable_google_search: bool = False
    system_prompt: str = DEFAULT_SYSTEM_PROMPT
    timezone: str = DEFAULT_TIMEZONE
    max_history_messages: int = 20
    max_output_tokens: int | None = None
    thinking_level: str | None = None
    max_concurrent_requests: int = 4
    cooldown_seconds: float = 1.5
    request_timeout_seconds: float = 120.0
    max_media_mb: int = 15
    owner_ids: tuple[int, ...] = ()
    owner_usernames: tuple[str, ...] = ()
    enable_memory: bool = True
    max_memory_items: int = 30
    db_path: Path = BASE_DIR / "data" / "mikasa.db"
    log_level: str = "INFO"

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> Config:
        """Bangun Config dari mapping environment (default: os.environ + .env)."""
        if env is None:
            load_dotenv(BASE_DIR / ".env")
            env = os.environ

        missing: list[str] = []
        token = _raw(env, "TELEGRAM_BOT_TOKEN")
        api_key = _raw(env, "GEMINI_API_KEY") or _raw(env, "GOOGLE_API_KEY")
        if not token:
            missing.append("TELEGRAM_BOT_TOKEN")
        if not api_key:
            missing.append("GEMINI_API_KEY")
        if missing:
            raise ConfigError(
                "Variabel berikut belum diatur: "
                + ", ".join(missing)
                + ". Salin .env.example menjadi .env lalu isi nilainya."
            )
        if ":" not in token:
            raise ConfigError(
                "TELEGRAM_BOT_TOKEN formatnya tidak valid. "
                "Seharusnya seperti 123456789:AA... dari @BotFather."
            )

        thinking_raw = _raw(env, "THINKING_LEVEL").lower()
        if thinking_raw and thinking_raw not in _ALLOWED_THINKING_LEVELS:
            raise ConfigError(
                "THINKING_LEVEL harus salah satu dari: "
                + ", ".join(sorted(_ALLOWED_THINKING_LEVELS))
                + "."
            )

        max_output_tokens = _get_int(env, "MAX_OUTPUT_TOKENS", 0, minimum=0)
        if max_output_tokens and max_output_tokens < 16:
            raise ConfigError("MAX_OUTPUT_TOKENS minimal 16, atau isi 0 untuk memakai default model.")

        timezone = _get_str(env, "TIMEZONE", DEFAULT_TIMEZONE)
        try:
            ZoneInfo(timezone)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ConfigError(f"TIMEZONE {timezone!r} tidak dikenal. Contoh yang benar: Asia/Jakarta.") from exc

        log_level = _get_str(env, "LOG_LEVEL", "INFO").upper()
        if log_level not in _ALLOWED_LOG_LEVELS:
            raise ConfigError("LOG_LEVEL harus salah satu dari: " + ", ".join(sorted(_ALLOWED_LOG_LEVELS)) + ".")

        db_raw = _get_str(env, "DB_PATH", "data/mikasa.db")
        db_path = Path(db_raw).expanduser()
        if not db_path.is_absolute():
            db_path = BASE_DIR / db_path

        nvidia_model = _get_str(env, "NVIDIA_MODEL", DEFAULT_NVIDIA_MODEL)
        fallback_raw = _raw(env, "NVIDIA_FALLBACK_MODELS") or _raw(env, "NVIDIA_FALLBACK_MODEL")
        if fallback_raw:
            fallback_candidates = [item.strip() for item in fallback_raw.split(",")]
        else:
            fallback_candidates = list(DEFAULT_NVIDIA_FALLBACK_MODELS)
        nvidia_fallback_models = tuple(
            dict.fromkeys(item for item in fallback_candidates if item and item != nvidia_model)
        )

        agnes_model = _get_str(env, "AGNES_MODEL", DEFAULT_AGNES_MODEL)
        agnes_fallback_raw = _raw(env, "AGNES_FALLBACK_MODELS") or _raw(env, "AGNES_FALLBACK_MODEL")
        if agnes_fallback_raw:
            agnes_fallback_candidates = [item.strip() for item in agnes_fallback_raw.split(",")]
        else:
            agnes_fallback_candidates = list(DEFAULT_AGNES_FALLBACK_MODELS)
        agnes_fallback_models = tuple(
            dict.fromkeys(item for item in agnes_fallback_candidates if item and item != agnes_model)
        )

        owner_ids: list[int] = []
        owner_ids_raw = _raw(env, "OWNER_IDS")
        if owner_ids_raw:
            for item in re.split(r"[,\s]+", owner_ids_raw):
                if not item:
                    continue
                try:
                    owner_ids.append(int(item))
                except ValueError as exc:
                    raise ConfigError(
                        f"OWNER_IDS harus berisi angka ID Telegram dipisah koma, bukan {item!r}."
                    ) from exc
        owner_ids_tuple = tuple(dict.fromkeys(owner_ids))

        owner_usernames_raw = _raw(env, "OWNER_USERNAMES")
        owner_usernames: list[str] = []
        if owner_usernames_raw:
            for item in owner_usernames_raw.split(","):
                cleaned = item.strip().lstrip("@").strip()
                if cleaned and cleaned.lower() not in {u.lower() for u in owner_usernames}:
                    owner_usernames.append(cleaned)

        return cls(
            telegram_bot_token=token,
            gemini_api_key=api_key,
            gemini_model=_get_str(env, "GEMINI_MODEL", DEFAULT_MODEL),
            image_model=_get_str(env, "IMAGE_MODEL", DEFAULT_IMAGE_MODEL),
            nvidia_api_key=_raw(env, "NVIDIA_API_KEY"),
            nvidia_model=nvidia_model,
            nvidia_fallback_models=nvidia_fallback_models,
            nvidia_api_base=_get_str(env, "NVIDIA_API_BASE", DEFAULT_NVIDIA_API_BASE).rstrip("/"),
            nvidia_timeout_seconds=_get_float(
                env, "NVIDIA_TIMEOUT_SECONDS", 90.0, minimum=5.0, maximum=600.0
            ),
            nvidia_enable_thinking=_get_bool(env, "NVIDIA_ENABLE_THINKING", False),
            agnes_api_key=_raw(env, "AGNES_API_KEY"),
            agnes_model=agnes_model,
            agnes_fallback_models=agnes_fallback_models,
            agnes_api_base=_get_str(env, "AGNES_API_BASE", DEFAULT_AGNES_API_BASE).rstrip("/"),
            agnes_timeout_seconds=_get_float(
                env, "AGNES_TIMEOUT_SECONDS", 90.0, minimum=5.0, maximum=600.0
            ),
            agnes_enable_thinking=_get_bool(env, "AGNES_ENABLE_THINKING", False),
            first_response_timeout_seconds=_get_float(
                env,
                "FIRST_RESPONSE_TIMEOUT_SECONDS",
                DEFAULT_FIRST_RESPONSE_TIMEOUT_SECONDS,
                minimum=5.0,
                maximum=600.0,
            ),
            enable_web_search=_get_bool(env, "ENABLE_WEB_SEARCH", True),
            enable_image_generation=_get_bool(env, "ENABLE_IMAGE_GENERATION", True),
            image_admin_only=_get_bool(env, "IMAGE_ADMIN_ONLY", True),
            enable_google_search=_get_bool(env, "ENABLE_GOOGLE_SEARCH", False),
            system_prompt=_get_str(env, "SYSTEM_PROMPT", DEFAULT_SYSTEM_PROMPT),
            timezone=timezone,
            max_history_messages=_get_int(env, "MAX_HISTORY_MESSAGES", 20, minimum=2, maximum=200),
            max_output_tokens=max_output_tokens or None,
            thinking_level=thinking_raw or None,
            max_concurrent_requests=_get_int(env, "MAX_CONCURRENT_REQUESTS", 4, minimum=1, maximum=64),
            cooldown_seconds=_get_float(env, "COOLDOWN_SECONDS", 1.5, minimum=0.0, maximum=120.0),
            request_timeout_seconds=_get_float(env, "REQUEST_TIMEOUT_SECONDS", 120.0, minimum=10.0, maximum=900.0),
            max_media_mb=_get_int(env, "MAX_MEDIA_MB", 15, minimum=1, maximum=20),
            owner_ids=owner_ids_tuple,
            owner_usernames=tuple(owner_usernames),
            enable_memory=_get_bool(env, "ENABLE_MEMORY", True),
            max_memory_items=_get_int(env, "MAX_MEMORY_ITEMS", 30, minimum=5, maximum=100),
            db_path=db_path,
            log_level=log_level,
        )
