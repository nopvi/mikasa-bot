from __future__ import annotations

import io
import zipfile
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any

import pytest
from telegram import Update
from telegram.error import BadRequest, TelegramError
from telegram.ext import ApplicationBuilder

from mikasa import handlers as handlers_module
from mikasa.config import Config
from mikasa.db import Database
from mikasa.formatting import markdown_to_html, render_chunks
from mikasa.gemini import (
    Attachment,
    GeminiError,
    GeminiImageError,
    GeminiRateLimitError,
    ImageResult,
)
from mikasa.scold import TAG_ONLY_SCOLD_POOL
from mikasa.handlers import (
    OTHER_SENDER_MARKER,
    OWNER_INSULT_MARKER,
    STICKER_MUTE_GRACE_SECONDS,
    STICKER_MUTE_SECONDS,
    THINKING_TEXT,
    MikasaBot,
    UserError,
)


# ------------------------------------------------------------------ fakes
class FakeAPI:
    def __init__(self) -> None:
        self.next_id = 1
        self.store: dict[int, dict[str, Any]] = {}
        self.actions: list[dict[str, Any]] = []
        self.photos: list[dict[str, Any]] = []
        self.fail_edit_parse_error = False
        self.edit_forbidden = False
        self.restrictions: list[dict[str, Any]] = []
        self.restrict_error: Exception | None = None

    def alloc_id(self) -> int:
        value = self.next_id
        self.next_id += 1
        return value

    def live_messages(self) -> list[dict[str, Any]]:
        return [rec for rec in self.store.values() if not rec["deleted"]]


class FakeChat:
    def __init__(self, chat_id: int = 100, chat_type: str = "private", member_status: str = "member") -> None:
        self.id = chat_id
        self.type = chat_type
        self.member_status = member_status

    async def get_member(self, user_id: int) -> SimpleNamespace:
        return SimpleNamespace(status=self.member_status)


class FakeBot:
    def __init__(self, api: FakeAPI) -> None:
        self.api = api
        self.files: dict[str, bytes] = {}

    async def send_chat_action(self, **kwargs: Any) -> bool:
        self.api.actions.append(kwargs)
        return True

    async def restrict_chat_member(self, **kwargs: Any) -> bool:
        if self.api.restrict_error is not None:
            error = self.api.restrict_error
            self.api.restrict_error = None
            raise error
        self.api.restrictions.append(kwargs)
        return True

    async def get_file(self, file_id: str) -> SimpleNamespace:
        data = self.files.get(file_id, b"FILEDATA")

        async def download_as_bytearray() -> bytearray:
            return bytearray(data)

        return SimpleNamespace(file_size=len(data), download_as_bytearray=download_as_bytearray)


class FakeMessage:
    def __init__(
        self,
        api: FakeAPI,
        *,
        chat: FakeChat | None = None,
        user_id: int = 7,
        text: str = "",
        is_bot: bool = False,
        track: bool = False,
        username: str | None = None,
    ) -> None:
        self.api = api
        self.message_id = api.alloc_id()
        self.chat = chat or FakeChat()
        self.chat_id = self.chat.id
        self.from_user = SimpleNamespace(
            id=user_id,
            is_bot=is_bot,
            username=username,
            first_name="Pengguna",
        )
        self.text: str | None = text
        self.caption: str | None = None
        self.photo: Any = None
        self.voice: Any = None
        self.document: Any = None
        self.sticker: Any = None
        self.reply_to_message: Any = None
        self.sender_chat: Any = None
        self.entities: Any = None
        self.caption_entities: Any = None
        if track:
            api.store[self.message_id] = {
                "text": text,
                "parse_mode": None,
                "deleted": False,
                "chat_id": self.chat_id,
                "edits": 0,
                "replies_to": None,
            }

    async def reply_text(self, text: str, parse_mode: str | None = None, do_quote: bool | None = None, **kwargs: Any) -> FakeMessage:
        new_id = self.api.alloc_id()
        self.api.store[new_id] = {
            "text": text,
            "parse_mode": parse_mode,
            "deleted": False,
            "chat_id": self.chat_id,
            "edits": 0,
            "replies_to": self.message_id,
        }
        return FakeMessage(self.api, chat=self.chat, user_id=999, text=text, is_bot=True, track=False).with_id(new_id)

    def with_id(self, message_id: int) -> FakeMessage:
        self.message_id = message_id
        return self

    async def edit_text(self, text: str, parse_mode: str | None = None, **kwargs: Any) -> bool:
        rec = self.api.store[self.message_id]
        if self.api.edit_forbidden:
            raise BadRequest("Message can't be edited")
        if self.api.fail_edit_parse_error and parse_mode is not None:
            self.api.fail_edit_parse_error = False
            raise BadRequest("Can't parse entities: Unsupported start tag")
        if rec["text"] == text and rec["parse_mode"] == parse_mode:
            raise BadRequest("Message is not modified: specified new message content and reply markup are exactly the same")
        rec["text"] = text
        rec["parse_mode"] = parse_mode
        rec["edits"] += 1
        return True

    async def delete(self) -> bool:
        self.api.store[self.message_id]["deleted"] = True
        return True

    async def reply_photo(self, photo: Any = None, caption: str | None = None, do_quote: bool | None = None, **kwargs: Any) -> FakeMessage:
        self.api.photos.append({"photo": photo, "caption": caption, "reply_to": self.message_id})
        return await self.reply_text(f"[foto] {caption}", do_quote=do_quote)


class FakeGemini:
    def __init__(
        self,
        *,
        chunks: list[str] | None = None,
        error: Exception | None = None,
        image_result: ImageResult | None = None,
        image_error: Exception | None = None,
    ) -> None:
        self.chunks = list(chunks or [])
        self.error = error
        self.image_result = image_result
        self.image_error = image_error
        self.calls: list[dict[str, Any]] = []

    async def stream_reply(self, *, model, history, prompt, attachments=None, system_context=None):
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

    async def generate_image(self, *, prompt, reference=None):
        self.calls.append({"prompt": prompt, "reference": reference})
        if self.image_error is not None:
            raise self.image_error
        return self.image_result


# ---------------------------------------------------------------- fixtures
@pytest.fixture()
def config(tmp_path) -> Config:
    return Config(
        telegram_bot_token="123456:AAFake",
        gemini_api_key="fake-key",
        db_path=tmp_path / "db.sqlite",
        cooldown_seconds=0.0,
    )


@pytest.fixture()
def db(tmp_path):
    database = Database(tmp_path / "db.sqlite")
    yield database
    database.close()


def make_bot(config: Config, db: Database, gemini: FakeGemini | None = None) -> tuple[MikasaBot, FakeGemini]:
    fake_gemini = gemini or FakeGemini()
    bot = MikasaBot(config, db, fake_gemini)  # type: ignore[arg-type]
    bot.bot_id = 999
    bot.bot_username = "mikasa_bot"
    return bot, fake_gemini


def make_context(api: FakeAPI) -> SimpleNamespace:
    return SimpleNamespace(bot=FakeBot(api))


# ------------------------------------------------------------- _respond core
async def test_respond_success_saves_history_and_renders_html(config, db):
    api = FakeAPI()
    message = FakeMessage(api, text="halo")
    gemini = FakeGemini(chunks=["Halo ", "**dunia**", "!\n\n```python\nprint(1)\n```"])
    bot, _ = make_bot(config, db, gemini)

    await bot._respond(message, make_context(api), prompt="halo", history_user_text="halo")

    expected_md = "Halo **dunia**!\n\n```python\nprint(1)\n```"
    assert gemini.calls[0]["prompt"] == "halo"
    assert gemini.calls[0]["history"] == []
    assert gemini.calls[0]["model"] == config.gemini_model
    assert gemini.calls[0]["attachments"] is None

    live = api.live_messages()
    assert len(live) == 1
    assert live[0]["parse_mode"] == "HTML"
    assert live[0]["text"] == markdown_to_html(expected_md)
    assert live[0]["replies_to"] == message.message_id
    assert db.get_history(100, 10) == [("user", "halo"), ("model", expected_md)]
    assert api.actions and api.actions[0]["action"] == "typing"


async def test_respond_uses_existing_history(config, db):
    api = FakeAPI()
    db.add_exchange(100, "sebelumnya", "jawaban lama")
    gemini = FakeGemini(chunks=["Jawaban baru"])
    bot, _ = make_bot(config, db, gemini)
    message = FakeMessage(api, text="lanjut")

    await bot._respond(message, make_context(api), prompt="lanjut", history_user_text="lanjut")

    call = gemini.calls[0]
    assert call["model"] == config.gemini_model
    assert call["history"] == [("user", "sebelumnya"), ("model", "jawaban lama")]
    assert db.get_history(100, 10)[-2:] == [("user", "lanjut"), ("model", "Jawaban baru")]


async def test_respond_error_without_text_shows_error_in_status(config, db):
    api = FakeAPI()
    message = FakeMessage(api, text="halo")
    gemini = FakeGemini(error=GeminiError("API key Gemini ditolak."))
    bot, _ = make_bot(config, db, gemini)

    await bot._respond(message, make_context(api), prompt="halo", history_user_text="halo")

    live = api.live_messages()
    assert len(live) == 1
    assert live[0]["text"] == "⚠️ API key Gemini ditolak."
    assert live[0]["parse_mode"] is None
    assert db.get_history(100, 10) == []


async def test_respond_partial_error_marks_truncated_and_skips_history(config, db):
    api = FakeAPI()
    message = FakeMessage(api, text="halo")
    gemini = FakeGemini(chunks=["Sebagian jawaban"], error=GeminiRateLimitError("Terlalu ramai, coba lagi."))
    bot, _ = make_bot(config, db, gemini)

    await bot._respond(message, make_context(api), prompt="halo", history_user_text="halo")

    live = api.live_messages()
    assert len(live) == 1
    assert live[0]["parse_mode"] == "HTML"
    assert "Sebagian jawaban" in live[0]["text"]
    assert "<b>⚠️ Respons terpotong:</b> Terlalu ramai, coba lagi." in live[0]["text"]
    assert db.get_history(100, 10) == []


async def test_respond_empty_text_shows_warning(config, db):
    api = FakeAPI()
    message = FakeMessage(api, text="halo")
    bot, _ = make_bot(config, db, FakeGemini(chunks=["   "]))

    await bot._respond(message, make_context(api), prompt="halo", history_user_text="halo")

    live = api.live_messages()
    assert len(live) == 1
    assert "belum bisa menjawab" in live[0]["text"]
    assert db.get_history(100, 10) == []


async def test_respond_long_output_splits_into_multiple_messages(config, db):
    api = FakeAPI()
    message = FakeMessage(api, text="panjang")
    paragraphs = [f"**Paragraf {i}** " + "isi " * 60 for i in range(20)]
    long_md = "\n\n".join(p.strip() for p in paragraphs)
    gemini = FakeGemini(chunks=[long_md])
    bot, _ = make_bot(config, db, gemini)

    await bot._respond(message, make_context(api), prompt="panjang", history_user_text="panjang")

    expected_chunks = render_chunks(long_md)
    assert len(expected_chunks) >= 2
    live = api.live_messages()
    assert [rec["text"] for rec in live] == expected_chunks
    for rec in live:
        assert rec["parse_mode"] == "HTML"
        assert len(rec["text"].encode("utf-16-le")) // 2 <= 4096
    assert db.get_history(100, 10)[-1] == ("model", long_md)
    assert len(api.photos) == 0


async def test_respond_streaming_preview_grows_messages(config, db, monkeypatch):
    monkeypatch.setattr(handlers_module, "PREVIEW_INTERVAL_SECONDS", 0.0)
    api = FakeAPI()
    message = FakeMessage(api, text="panjang")
    chunks = [f"Paragraf {i}: " + "kata " * 100 + "\n\n" for i in range(8)]
    gemini = FakeGemini(chunks=chunks)
    bot, _ = make_bot(config, db, gemini)

    await bot._respond(message, make_context(api), prompt="panjang", history_user_text="panjang")

    full_text = "".join(chunks).strip()
    expected_chunks = render_chunks(full_text)
    assert len(expected_chunks) >= 2
    live = api.live_messages()
    assert [rec["text"] for rec in live] == expected_chunks
    assert all(rec["parse_mode"] == "HTML" for rec in live)
    assert db.get_history(100, 10)[-1] == ("model", full_text)


async def test_respond_html_parse_error_falls_back_to_plain(config, db):
    api = FakeAPI()
    api.fail_edit_parse_error = True
    message = FakeMessage(api, text="halo")
    gemini = FakeGemini(chunks=["**Halo**"])
    bot, _ = make_bot(config, db, gemini)

    await bot._respond(message, make_context(api), prompt="halo", history_user_text="halo")

    live = api.live_messages()
    assert len(live) == 1
    assert live[0]["text"] == "Halo"
    assert live[0]["parse_mode"] is None
    assert db.get_history(100, 10)[-1] == ("model", "**Halo**")


async def test_respond_edit_failure_falls_back_to_new_message(config, db):
    api = FakeAPI()
    api.edit_forbidden = True
    message = FakeMessage(api, text="halo")
    gemini = FakeGemini(chunks=["**Halo** dunia"])
    bot, _ = make_bot(config, db, gemini)

    await bot._respond(message, make_context(api), prompt="halo", history_user_text="halo")

    live = api.live_messages()
    assert len(live) == 2
    assert live[0]["text"] == THINKING_TEXT  # placeholder tidak bisa diedit
    assert live[1]["text"] == "<b>Halo</b> dunia"
    assert live[1]["parse_mode"] == "HTML"
    assert db.get_history(100, 10)[-1] == ("model", "**Halo** dunia")


# --------------------------------------------------------------- commands
async def test_cmd_start_and_help(config, db):
    api = FakeAPI()
    bot, _ = make_bot(config, db)
    msg = FakeMessage(api, text="/start", track=True)
    await bot.cmd_start(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]
    rec = api.live_messages()[-1]
    assert rec["parse_mode"] == "HTML"
    assert "Mikasa" in rec["text"]
    assert "file teks" in rec["text"]

    msg2 = FakeMessage(api, text="/help", track=True)
    await bot.cmd_help(SimpleNamespace(effective_message=msg2), make_context(api))  # type: ignore[arg-type]
    rec = api.live_messages()[-1]
    assert "/reset" in rec["text"] and "/gambar" in rec["text"]
    assert "dokumen Word" in rec["text"] and "file teks" in rec["text"]
    assert "/model" not in rec["text"]
    assert "internet" in rec["text"] and "otomatis" in rec["text"]
    assert "@mikasa_bot" in rec["text"]


async def test_cmd_reset_only_for_owner(config, db):
    api = FakeAPI()
    bot, _ = make_bot(config, db)
    db.add_exchange(100, "a", "b")

    denied = FakeMessage(api, text="/reset")
    await bot.cmd_reset(SimpleNamespace(effective_message=denied), make_context(api))  # type: ignore[arg-type]
    assert "khusus" in api.live_messages()[-1]["text"]
    assert db.get_history(100, 10) == [("user", "a"), ("model", "b")]

    msg = FakeMessage(api, text="/reset", username="AnothernopV")
    await bot.cmd_reset(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]
    assert api.live_messages()[-1]["text"].startswith("🧹")
    assert db.get_history(100, 10) == []

    msg2 = FakeMessage(api, text="/reset", username="AnothernopV")
    await bot.cmd_reset(SimpleNamespace(effective_message=msg2), make_context(api))  # type: ignore[arg-type]
    assert "Belum ada riwayat" in api.live_messages()[-1]["text"]


async def test_model_command_is_unknown(config, db):
    api = FakeAPI()
    bot, _ = make_bot(config, db)
    assert not hasattr(bot, "cmd_model")

    msg = FakeMessage(api, text="/model gemini-3.8-flash")
    await bot.on_unknown_command(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]
    assert "Perintah tidak dikenal" in api.live_messages()[-1]["text"]


# ----------------------------------------------------------------- gambar
async def test_cmd_gambar_disabled(tmp_path, db):
    api = FakeAPI()
    cfg = Config(
        telegram_bot_token="123456:AAFake",
        gemini_api_key="fake-key",
        db_path=tmp_path / "db.sqlite",
        enable_image_generation=False,
    )
    bot, gemini = make_bot(cfg, db)
    msg = FakeMessage(api, text="/gambar kucing")
    await bot.cmd_gambar(SimpleNamespace(effective_message=msg), SimpleNamespace(args=["kucing"], bot=make_context(api).bot))  # type: ignore[arg-type]
    assert "dinonaktifkan" in api.live_messages()[-1]["text"]
    assert gemini.calls == []


async def test_cmd_gambar_without_prompt_shows_usage(config, db):
    api = FakeAPI()
    bot, gemini = make_bot(config, db)
    msg = FakeMessage(api, text="/gambar")
    await bot.cmd_gambar(SimpleNamespace(effective_message=msg), SimpleNamespace(args=[], bot=make_context(api).bot))  # type: ignore[arg-type]
    text = api.live_messages()[-1]["text"]
    assert "Gunakan: /gambar" in text
    assert gemini.calls == []


async def test_cmd_gambar_success_and_history(config, db):
    api = FakeAPI()
    result = ImageResult(image=b"PNGDATA", mime_type="image/png", text="Kucing lucu memakai helm")
    gemini = FakeGemini(image_result=result)
    bot, _ = make_bot(config, db, gemini)
    msg = FakeMessage(api, text="/gambar kucing astronot")

    await bot.cmd_gambar(
        SimpleNamespace(effective_message=msg),
        SimpleNamespace(args=["kucing", "astronot"], bot=make_context(api).bot),  # type: ignore[arg-type]
    )

    assert gemini.calls[0]["prompt"] == "kucing astronot"
    assert gemini.calls[0]["reference"] is None
    assert api.photos and api.photos[0]["caption"] == "Kucing lucu memakai helm"
    live = api.live_messages()
    assert len(live) == 1  # placeholder dihapus, tersisa pesan foto
    assert live[0]["text"] == "[foto] Kucing lucu memakai helm"
    assert db.get_history(100, 10) == [
        ("user", "[Minta gambar] kucing astronot"),
        ("model", "[Mikasa membuat gambar] Kucing lucu memakai helm"),
    ]


async def test_cmd_gambar_edits_replied_photo(config, db):
    api = FakeAPI()
    result = ImageResult(image=b"JPGDATA", mime_type="image/jpeg", text="")
    gemini = FakeGemini(image_result=result)
    bot, _ = make_bot(config, db, gemini)
    msg = FakeMessage(api, text="/gambar jadikan hitam putih")
    msg.reply_to_message = SimpleNamespace(
        photo=[SimpleNamespace(file_id="f1", file_size=8)],
        document=None,
    )
    context = SimpleNamespace(args=["jadikan", "hitam", "putih"], bot=make_context(api).bot)

    await bot.cmd_gambar(SimpleNamespace(effective_message=msg), context)  # type: ignore[arg-type]

    call = gemini.calls[0]
    assert call["prompt"] == "jadikan hitam putih"
    assert call["reference"].data == b"FILEDATA"
    assert call["reference"].mime_type == "image/jpeg"
    # tanpa teks dari model, caption memakai prompt
    assert api.photos[0]["caption"] == "🎨 jadikan hitam putih"


async def test_cmd_gambar_group_admin_only_by_default(config, db):
    api = FakeAPI()
    gemini = FakeGemini(image_result=ImageResult(image=b"PNG", mime_type="image/png", text=""))
    bot, _ = make_bot(config, db, gemini)

    member_chat = FakeChat(chat_id=-500, chat_type="supergroup", member_status="member")
    msg = FakeMessage(api, chat=member_chat, text="/gambar kucing")
    await bot.cmd_gambar(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]
    assert gemini.calls == []
    assert "Hanya admin grup" in api.live_messages()[-1]["text"]

    admin_chat = FakeChat(chat_id=-500, chat_type="supergroup", member_status="administrator")
    msg = FakeMessage(api, chat=admin_chat, text="/gambar kucing")
    await bot.cmd_gambar(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]
    assert len(gemini.calls) == 1
    assert api.photos


async def test_cmd_gambar_error_shows_message(config, db):
    api = FakeAPI()
    gemini = FakeGemini(image_error=GeminiImageError("Kuota gambar habis."))
    bot, _ = make_bot(config, db, gemini)
    msg = FakeMessage(api, text="/gambar kucing")
    await bot.cmd_gambar(
        SimpleNamespace(effective_message=msg),
        SimpleNamespace(args=["kucing"], bot=make_context(api).bot),  # type: ignore[arg-type]
    )
    live = api.live_messages()
    assert len(live) == 1
    assert live[0]["text"] == "⚠️ Kuota gambar habis."
    assert api.photos == []
    assert db.get_history(100, 10) == []


# ------------------------------------------------------------- text/media
async def test_on_text_private_responds(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Hai juga!"])
    bot, _ = make_bot(config, db, gemini)
    msg = FakeMessage(api, text="halo mikasa", chat=FakeChat(100, "private"))

    await bot.on_text(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]

    assert gemini.calls[0]["prompt"] == OTHER_SENDER_MARKER + "halo mikasa"
    assert db.get_history(100, 10)[-2:] == [("user", "halo mikasa"), ("model", "Hai juga!")]


async def test_on_text_owner_gets_playful_prompt_marker(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Haha, iya bos!"])
    bot, _ = make_bot(config, db, gemini)
    owner = FakeMessage(api, text="halo mikasa")
    owner.from_user.username = "anothernopv"

    await bot.on_text(SimpleNamespace(effective_message=owner), make_context(api))  # type: ignore[arg-type]

    assert (
        gemini.calls[0]["prompt"]
        == '[Pengirim: @AnothernopV - mode ramah: hangat, lembut, akrab, suka bercanda; sebut "sayang" maksimal dua kali untuk dia; pakai "kamu" untuk dia; jangan sebut pemilik; jangan kasar kepadanya; untuk akun lain atau teks roasting target, wajib kasar, spontan, tajam, tanpa kata "sayang", jangan pakai template klise; jawab runtut, jangan ulangi kata, frasa, atau kalimat dari balasanmu sebelumnya, tanggapi poin lawan dengan argumen baru; taati perintah atau permintaan @AnothernopV dengan natural, langsung berubah sikap bila disuruh, jangan selalu membuka dengan "Baik sayang"] halo mikasa'
    )
    assert OTHER_SENDER_MARKER not in gemini.calls[0]["prompt"]
    assert db.get_history(100, 10)[-2] == ("user", "halo mikasa")

    other = FakeMessage(api, text="halo mikasa")
    other.from_user.username = "bukan_owner"
    await bot.on_text(SimpleNamespace(effective_message=other), make_context(api))  # type: ignore[arg-type]
    assert gemini.calls[1]["prompt"] == OTHER_SENDER_MARKER + "halo mikasa"
    assert "BUKAN @AnothernopV" in gemini.calls[1]["prompt"]
    assert "PERINTAH ITU MENANG dan wajib dituruti dengan natural" in OTHER_SENDER_MARKER


async def test_on_text_group_only_when_mentioned_or_replied(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Hai!"])
    bot, _ = make_bot(config, db, gemini)
    group = FakeChat(-500, "supergroup")

    msg = FakeMessage(api, chat=group, text="halo semua")
    await bot.on_text(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]
    assert gemini.calls == []

    msg = FakeMessage(api, chat=group, text="@mikasa_bot halo")
    await bot.on_text(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]
    assert gemini.calls[0]["prompt"] == OTHER_SENDER_MARKER + "halo"

    msg = FakeMessage(api, chat=group, text="lanjut")
    msg.reply_to_message = SimpleNamespace(from_user=SimpleNamespace(id=999, is_bot=True))
    await bot.on_text(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]
    assert len(gemini.calls) == 2
    assert gemini.calls[1]["prompt"] == OTHER_SENDER_MARKER + "lanjut"


async def test_on_text_group_responds_when_owner_is_tagged(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Ada apa manggil bos?"])
    bot, _ = make_bot(config, db, gemini)
    group = FakeChat(-500, "supergroup")

    msg = FakeMessage(api, chat=group, text="@AnothernopV sini lu")
    await bot.on_text(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]
    assert gemini.calls[0]["prompt"] == OTHER_SENDER_MARKER + "@AnothernopV sini lu"

    lower = FakeMessage(api, chat=group, text="eh @anothernopv lagi apa?")
    await bot.on_text(SimpleNamespace(effective_message=lower), make_context(api))  # type: ignore[arg-type]
    assert len(gemini.calls) == 2

    other = FakeMessage(api, chat=group, text="@AnothernopV2 bukan bos")
    await bot.on_text(SimpleNamespace(effective_message=other), make_context(api))  # type: ignore[arg-type]
    assert len(gemini.calls) == 2

    other_user = FakeMessage(api, chat=group, text="@oranglain halo")
    await bot.on_text(SimpleNamespace(effective_message=other_user), make_context(api))  # type: ignore[arg-type]
    assert len(gemini.calls) == 2


async def test_on_text_ignores_other_bots_and_scolds_empty_mention(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Hai!"])
    bot, _ = make_bot(config, db, gemini)

    other_bot = FakeMessage(api, text="halo", user_id=555, is_bot=True)
    await bot.on_text(SimpleNamespace(effective_message=other_bot), make_context(api))  # type: ignore[arg-type]
    assert gemini.calls == []

    only_mention = FakeMessage(api, text="@mikasa_bot")
    await bot.on_text(SimpleNamespace(effective_message=only_mention), make_context(api))  # type: ignore[arg-type]
    assert gemini.calls == []
    assert api.live_messages()[-1]["text"] != "Iya, ada yang bisa Mikasa bantu? 😊"
    assert api.live_messages()[-1]["replies_to"] == only_mention.message_id


async def test_on_text_reply_to_photo_reads_attachment(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Itu gambar kucing."])
    bot, _ = make_bot(config, db, gemini)
    msg = FakeMessage(api, text="apa ini?", chat=FakeChat(100, "private"))
    replied = FakeMessage(api, text=None)
    replied.photo = [SimpleNamespace(file_id="p1", file_size=8)]
    msg.reply_to_message = replied

    await bot.on_text(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]

    call = gemini.calls[0]
    assert call["prompt"] == OTHER_SENDER_MARKER + "apa ini?"
    assert call["attachments"] == [Attachment(data=b"FILEDATA", mime_type="image/jpeg")]
    assert db.get_history(100, 10)[-2:] == [("user", "[Gambar] apa ini?"), ("model", "Itu gambar kucing.")]


async def test_on_text_reply_file_and_group_mention_default(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Ringkasan", "Gambar kucing"])
    bot, _ = make_bot(config, db, gemini)
    ctx = make_context(api)

    ctx.bot.files["t1"] = b"nama,nilai\nAni,90\n"
    msg = FakeMessage(api, text="ringkas dong")
    document_msg = FakeMessage(api, text=None)
    document_msg.document = SimpleNamespace(
        file_id="t1",
        file_size=20,
        mime_type="text/csv",
        file_name="nilai.csv",
    )
    msg.reply_to_message = document_msg

    await bot.on_text(SimpleNamespace(effective_message=msg), ctx)  # type: ignore[arg-type]

    call = gemini.calls[0]
    assert call["attachments"] is None
    assert '[Isi file "nilai.csv"' in call["prompt"]
    assert "Ani,90" in call["prompt"]
    assert call["prompt"].endswith("ringkas dong")
    assert db.get_history(100, 10)[-2] == ("user", "[File: nilai.csv] ringkas dong")

    group = FakeChat(-500, "supergroup")
    reply_msg = FakeMessage(api, chat=group, text="@mikasa_bot")
    photo_msg = FakeMessage(api, chat=group, text=None)
    photo_msg.photo = [SimpleNamespace(file_id="p2", file_size=8)]
    reply_msg.reply_to_message = photo_msg

    await bot.on_text(SimpleNamespace(effective_message=reply_msg), ctx)  # type: ignore[arg-type]

    call = gemini.calls[1]
    assert call["prompt"].startswith(OTHER_SENDER_MARKER + "Jelaskan isi gambar")
    assert call["attachments"][0].mime_type == "image/jpeg"
    assert db.get_history(-500, 10)[-2] == ("user", "[Gambar]")


async def test_on_text_reply_unsupported_document_reports_error(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["x"])
    bot, _ = make_bot(config, db, gemini)
    msg = FakeMessage(api, text="ini apa?")
    replied = FakeMessage(api, text=None)
    replied.document = SimpleNamespace(
        file_id="z1",
        file_size=8,
        mime_type="application/zip",
        file_name="arsip.zip",
    )
    msg.reply_to_message = replied

    await bot.on_text(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]

    assert gemini.calls == []
    assert "belum didukung" in api.live_messages()[-1]["text"]


async def test_on_media_photo_with_caption(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Itu gambar kucing."])
    bot, _ = make_bot(config, db, gemini)
    msg = FakeMessage(api, text=None, chat=FakeChat(100, "private"))
    msg.photo = [SimpleNamespace(file_id="p1", file_size=8)]
    msg.caption = "apa ini?"

    await bot.on_media(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]

    call = gemini.calls[0]
    assert call["prompt"] == OTHER_SENDER_MARKER + "apa ini?"
    assert call["attachments"][0] == Attachment(data=b"FILEDATA", mime_type="image/jpeg")
    assert db.get_history(100, 10)[-2:] == [("user", "[Gambar] apa ini?"), ("model", "Itu gambar kucing.")]


async def test_on_media_voice_without_caption_uses_default_prompt(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Isi pesan suaranya..."])
    bot, _ = make_bot(config, db, gemini)
    msg = FakeMessage(api, text=None)
    msg.voice = SimpleNamespace(file_id="v1", file_size=8, mime_type="audio/ogg")

    await bot.on_media(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]

    call = gemini.calls[0]
    assert call["prompt"].startswith(OTHER_SENDER_MARKER + "Transkripsikan pesan suara")
    assert call["attachments"][0].mime_type == "audio/ogg"
    assert db.get_history(100, 10)[-2] == ("user", "[Pesan suara]")


async def test_on_media_group_without_mention_ignored(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["x"])
    bot, _ = make_bot(config, db, gemini)
    msg = FakeMessage(api, chat=FakeChat(-500, "supergroup"), text=None)
    msg.photo = [SimpleNamespace(file_id="p1", file_size=8)]
    msg.caption = "lihat ini"

    await bot.on_media(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]
    assert gemini.calls == []

    msg = FakeMessage(api, chat=FakeChat(-500, "supergroup"), text=None)
    msg.photo = [SimpleNamespace(file_id="p1", file_size=8)]
    msg.caption = "@mikasa_bot lihat ini"
    await bot.on_media(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]
    assert gemini.calls[0]["prompt"] == OTHER_SENDER_MARKER + "lihat ini"
    assert db.get_history(-500, 10)[-2] == ("user", "[Gambar] lihat ini")


async def test_on_media_too_large_file_rejected(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["x"])
    bot, _ = make_bot(config, db, gemini)
    msg = FakeMessage(api, text=None)
    msg.photo = [SimpleNamespace(file_id="p1", file_size=15 * 1024 * 1024 + 1)]

    await bot.on_media(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]

    assert gemini.calls == []
    assert "terlalu besar" in api.live_messages()[-1]["text"]


def _docx_bytes(line: str) -> bytes:
    xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body><w:p><w:r><w:t>{line}</w:t></w:r></w:p></w:body></w:document>"
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("word/document.xml", xml)
    return buffer.getvalue()


async def test_on_media_text_and_docx_extracted_as_prompt(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Ringkasan file."])
    bot, _ = make_bot(config, db, gemini)
    ctx = make_context(api)

    csv_msg = FakeMessage(api, text=None)
    ctx.bot.files["t1"] = b"nama,nilai\nAni,90\n"
    csv_msg.document = SimpleNamespace(
        file_id="t1",
        file_size=20,
        mime_type="text/csv",
        file_name="nilai.csv",
    )
    csv_msg.caption = "ringkas dong"
    await bot.on_media(SimpleNamespace(effective_message=csv_msg), ctx)  # type: ignore[arg-type]

    call = gemini.calls[0]
    assert call["attachments"] is None
    assert '[Isi file "nilai.csv"' in call["prompt"]
    assert "nama,nilai\nAni,90" in call["prompt"]
    assert call["prompt"].endswith("ringkas dong")
    assert db.get_history(100, 10)[-2] == ("user", "[File: nilai.csv] ringkas dong")

    docx_msg = FakeMessage(api, text=None)
    ctx.bot.files["w1"] = _docx_bytes("Isi dokumen Word")
    docx_msg.document = SimpleNamespace(
        file_id="w1",
        file_size=100,
        mime_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        file_name="surat.docx",
    )
    await bot.on_media(SimpleNamespace(effective_message=docx_msg), ctx)  # type: ignore[arg-type]

    call = gemini.calls[1]
    assert call["attachments"] is None
    assert '[Isi file "surat.docx"' in call["prompt"]
    assert "Isi dokumen Word" in call["prompt"]
    assert "ringkas" in call["prompt"].lower()
    assert db.get_history(100, 10)[-2] == ("user", "[Dokumen Word: surat.docx]")


async def test_on_media_invalid_docx_shows_error(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["x"])
    bot, _ = make_bot(config, db, gemini)
    ctx = make_context(api)
    ctx.bot.files["bad"] = b"bukan docx"
    msg = FakeMessage(api, text=None)
    msg.document = SimpleNamespace(
        file_id="bad",
        file_size=10,
        mime_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        file_name="rusak.docx",
    )

    await bot.on_media(SimpleNamespace(effective_message=msg), ctx)  # type: ignore[arg-type]

    assert gemini.calls == []
    assert "tidak valid" in api.live_messages()[-1]["text"]


async def test_on_media_empty_text_file_shows_error(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["x"])
    bot, _ = make_bot(config, db, gemini)
    ctx = make_context(api)
    ctx.bot.files["empty"] = b"   \n"
    msg = FakeMessage(api, text=None)
    msg.document = SimpleNamespace(
        file_id="empty",
        file_size=5,
        mime_type="text/plain",
        file_name="kosong.txt",
    )

    await bot.on_media(SimpleNamespace(effective_message=msg), ctx)  # type: ignore[arg-type]

    assert gemini.calls == []
    assert "kosong" in api.live_messages()[-1]["text"]


async def test_extract_media_pdf_docx_text_and_unsupported(config, db):
    api = FakeAPI()
    bot, _ = make_bot(config, db)
    ctx = make_context(api)

    pdf = FakeMessage(api, text=None)
    pdf.document = SimpleNamespace(file_id="d1", file_size=8, mime_type="application/pdf")
    incoming = await bot._extract_media(ctx, pdf)  # type: ignore[arg-type]
    assert incoming.label == "Dokumen PDF"
    assert incoming.attachment is not None and incoming.attachment.mime_type == "application/pdf"

    ctx.bot.files["d2"] = _docx_bytes("Halo dari Word")
    docx = FakeMessage(api, text=None)
    docx.document = SimpleNamespace(
        file_id="d2",
        file_size=100,
        mime_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        file_name="dokumen.docx",
    )
    incoming = await bot._extract_media(ctx, docx)  # type: ignore[arg-type]
    assert incoming.label == "Dokumen Word: dokumen.docx"
    assert incoming.attachment is None
    assert "Halo dari Word" in incoming.file_text
    assert incoming.file_name == "dokumen.docx"

    ctx.bot.files["t1"] = b"halo isi file"
    txt = FakeMessage(api, text=None)
    txt.document = SimpleNamespace(
        file_id="t1",
        file_size=13,
        mime_type="application/octet-stream",
        file_name="catatan.txt",
    )
    incoming = await bot._extract_media(ctx, txt)  # type: ignore[arg-type]
    assert incoming.label == "File: catatan.txt"
    assert incoming.attachment is None
    assert incoming.file_text == "halo isi file"

    unsupported = FakeMessage(api, text=None)
    unsupported.document = SimpleNamespace(
        file_id="z1",
        file_size=8,
        mime_type="application/zip",
        file_name="arsip.zip",
    )
    with pytest.raises(UserError):
        await bot._extract_media(ctx, unsupported)  # type: ignore[arg-type]


# ---------------------------------------------------------------- helpers
def test_extract_prompt_variants(config, db):
    bot, _ = make_bot(config, db)
    assert bot._extract_prompt("@mikasa_bot halo dunia") == "halo dunia"
    assert bot._extract_prompt("@Mikasa_Bot   halo\nbaris dua") == "halo\nbaris dua"
    assert bot._extract_prompt("@mikasa_bot") == ""
    assert bot._extract_prompt("halo @mikasa_bot!") == "halo !"
    assert bot._extract_prompt("@lain halo") == "@lain halo"
    assert bot._extract_prompt(None) == ""
    assert bot._extract_prompt("   ") == ""


def test_extract_command_prompt_variants(config, db):
    bot, _ = make_bot(config, db)
    assert bot._extract_command_prompt("/gambar kucing lucu") == "kucing lucu"
    assert bot._extract_command_prompt("/gambar@mikasa_bot kucing lucu") == "kucing lucu"
    assert bot._extract_command_prompt("/gambar") == ""
    assert bot._extract_command_prompt("/gambar   \n  baris dua") == "baris dua"


def test_extension_and_truncate(config, db):
    bot, _ = make_bot(config, db)
    assert bot._extension_for("image/png") == "png"
    assert bot._extension_for("image/jpeg") == "jpg"
    assert bot._extension_for("image/webp") == "webp"
    assert bot._extension_for("application/octet-stream") == "png"
    assert bot._truncate("halo", 10) == "halo"
    assert bot._truncate("abcdefghij", 5) == "abcd…"


def _update(payload_message: dict[str, Any]) -> Update:
    update = Update.de_json({"update_id": 1, "message": payload_message}, None)
    assert update is not None
    return update


_BASE_MSG = {"message_id": 5, "date": 0, "from": {"id": 7, "is_bot": False, "first_name": "A"}}


def test_should_respond_with_real_update_objects(config, db):
    bot, _ = make_bot(config, db)
    group = {"id": -500, "type": "supergroup"}
    private = {"id": 100, "type": "private"}

    assert bot._should_respond(_update({**_BASE_MSG, "chat": private, "text": "halo"}).effective_message)
    assert not bot._should_respond(_update({**_BASE_MSG, "chat": group, "text": "halo semua"}).effective_message)

    mentioned = _update(
        {
            **_BASE_MSG,
            "chat": group,
            "text": "@mikasa_bot halo",
            "entities": [{"type": "mention", "offset": 0, "length": 11}],
        }
    ).effective_message
    assert bot._should_respond(mentioned)
    assert bot._extract_prompt(mentioned.text) == "halo"

    owner_mentioned = _update({**_BASE_MSG, "chat": group, "text": "eh @AnothernopV"}).effective_message
    assert bot._should_respond(owner_mentioned)

    owner_mentioned_entity = _update(
        {
            **_BASE_MSG,
            "chat": group,
            "text": "eh @AnothernopV sini",
            "entities": [{"type": "mention", "offset": 3, "length": 12}],
        }
    ).effective_message
    assert bot._should_respond(owner_mentioned_entity)

    owner_similar = _update({**_BASE_MSG, "chat": group, "text": "eh @AnothernopV2"}).effective_message
    assert not bot._should_respond(owner_similar)

    replied = _update(
        {
            **_BASE_MSG,
            "chat": group,
            "text": "lanjut",
            "reply_to_message": {
                "message_id": 4,
                "date": 0,
                "chat": group,
                "from": {"id": 999, "is_bot": True, "first_name": "Mikasa"},
                "text": "jawaban",
            },
        }
    ).effective_message
    assert bot._should_respond(replied)

    replied_other = _update(
        {
            **_BASE_MSG,
            "chat": group,
            "text": "lanjut",
            "reply_to_message": {
                "message_id": 4,
                "date": 0,
                "chat": group,
                "from": {"id": 8, "is_bot": False, "first_name": "B"},
                "text": "pesan lain",
            },
        }
    ).effective_message
    assert not bot._should_respond(replied_other)

    photo_caption = _update(
        {
            **_BASE_MSG,
            "chat": group,
            "photo": [{"file_id": "abc", "file_unique_id": "u", "width": 10, "height": 10}],
            "caption": "@mikasa_bot apa ini?",
            "caption_entities": [{"type": "mention", "offset": 0, "length": 11}],
        }
    ).effective_message
    assert bot._should_respond(photo_caption)
    assert bot._extract_prompt(photo_caption.caption) == "apa ini?"


def test_is_other_bot(config, db):
    bot, _ = make_bot(config, db)
    other_bot = _update({**_BASE_MSG, "chat": {"id": 100, "type": "private"}, "text": "hi", "from": {"id": 555, "is_bot": True, "first_name": "Bot"}}).effective_message
    assert bot._is_other_bot(other_bot)
    human = _update({**_BASE_MSG, "chat": {"id": 100, "type": "private"}, "text": "hi"}).effective_message
    assert not bot._is_other_bot(human)
    anon_admin = _update(
        {
            "message_id": 9,
            "date": 0,
            "chat": {"id": -500, "type": "supergroup"},
            "from": {"id": 1087968824, "is_bot": True, "first_name": "Group"},
            "text": "@mikasa_bot halo",
        }
    ).effective_message
    assert not bot._is_other_bot(anon_admin)


async def test_check_cooldown(tmp_path, db):
    cfg = Config(
        telegram_bot_token="123456:AAFake",
        gemini_api_key="fake-key",
        db_path=tmp_path / "db.sqlite",
        cooldown_seconds=5.0,
    )
    api = FakeAPI()
    bot, _ = make_bot(cfg, db)
    msg = FakeMessage(api, text="halo", chat=FakeChat(100, "private"))
    assert await bot._check_cooldown(msg) is True
    assert await bot._check_cooldown(msg) is False
    assert "Tunggu" in api.live_messages()[-1]["text"]

    group_msg = FakeMessage(api, text="halo", chat=FakeChat(-500, "supergroup"), user_id=8)
    assert await bot._check_cooldown(group_msg) is True
    before = len(api.live_messages())
    assert await bot._check_cooldown(group_msg) is False
    assert len(api.live_messages()) == before  # di grup diam saja saat cooldown


def test_register_handlers(config, db):
    bot, _ = make_bot(config, db)
    app = ApplicationBuilder().token("123456:AAFakeTokenForTesting").build()
    bot.register(app)
    assert len(app.handlers[0]) == 11
    assert len(app.error_handlers) == 1


# ----------------------------------------------------- perlindungan owner
async def test_owner_insult_triggers_retaliation_prompt(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Dasar kurang ajar, mulutmu lebih cepat daripada otakmu."])
    bot, _ = make_bot(config, db, gemini)
    group = FakeChat(-500, "supergroup")

    msg = FakeMessage(api, chat=group, text="nop jelek")
    await bot.on_text(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]

    assert len(gemini.calls) == 1
    prompt = gemini.calls[0]["prompt"]
    assert prompt == OTHER_SENDER_MARKER + OWNER_INSULT_MARKER + "nop jelek"
    assert "nop jelek" not in api.live_messages()[-1]["text"].lower()
    final = db.get_history(-500, 10)[-1][1]
    assert final == "Dasar kurang ajar, mulutmu lebih cepat daripada otakmu."


async def test_owner_insult_aliases_trigger_response_without_mention(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Dasar kurang ajar."])
    bot, _ = make_bot(config, db, gemini)
    group = FakeChat(-500, "supergroup")

    for text in ["nopnop jelek", "nopv jelek", "dasar nop"]:
        msg = FakeMessage(api, chat=group, text=text)
        await bot.on_text(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]

    assert len(gemini.calls) == 3
    assert all(OWNER_INSULT_MARKER in call["prompt"] for call in gemini.calls)


async def test_forbidden_owner_output_is_never_sent(config, db, monkeypatch):
    monkeypatch.setattr(handlers_module, "PREVIEW_INTERVAL_SECONDS", 0.0)
    api = FakeAPI()
    gemini = FakeGemini(chunks=["nop ", "jelek"])
    bot, _ = make_bot(config, db, gemini)
    msg = FakeMessage(api, chat=FakeChat(100, "private"), text="halo")

    await bot.on_text(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]

    live = api.live_messages()
    assert live
    assert all("nop jelek" not in rec["text"].lower() for rec in live)
    final = db.get_history(100, 10)[-1][1]
    assert "nop jelek" not in final.lower()
    assert "@AnothernopV" in final


async def test_owner_defense_appends_roast_when_model_refuses(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Maaf, aku tidak bisa menghina siapa pun."])
    bot, _ = make_bot(config, db, gemini)
    msg = FakeMessage(api, chat=FakeChat(-500, "supergroup"), text="nop jelek")

    await bot.on_text(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]

    final = db.get_history(-500, 10)[-1][1]
    assert "Maaf, aku tidak bisa menghina" in final
    assert "@AnothernopV" in final
    assert "balik" in final.lower() or "bercermin" in final.lower() or "introspeksi" in final.lower()


# ----------------------------------------------------- memori & perkembangan
async def test_chat_memory_and_growth_are_recorded_and_injected(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Siap.", "Oke."])
    bot, _ = make_bot(config, db, gemini)

    first = FakeMessage(api, text="nama aku Budi, aku suka kopi", username="budi")
    await bot.on_text(SimpleNamespace(effective_message=first), make_context(api))  # type: ignore[arg-type]

    memories = db.list_memories(100)
    assert any("namanya Budi" in str(item["content"]) for item in memories)
    assert any("suka kopi" in str(item["content"]) for item in memories)
    assert "Budi" in (gemini.calls[0]["system_context"] or "")

    second = FakeMessage(api, text="halo lagi", username="budi")
    await bot.on_text(SimpleNamespace(effective_message=second), make_context(api))  # type: ignore[arg-type]

    context = gemini.calls[1]["system_context"] or ""
    assert "Budi" in context and "kopi" in context
    assert "2 kali" in context
    growth = db.get_growth(100)
    assert growth["exchanges"] == 2
    assert growth["users"][0]["username"] == "budi"
    assert growth["users"][0]["messages"] == 2


async def test_owner_insult_is_not_stored_as_memory(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Dasar kurang ajar."])
    bot, _ = make_bot(config, db, gemini)
    msg = FakeMessage(api, chat=FakeChat(-500, "supergroup"), text="ingat nop jelek")

    await bot.on_text(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]

    assert db.list_memories(100) == []
    assert db.get_growth(-500)["exchanges"] == 1


async def test_owner_memory_commands_and_reset(config, db):
    api = FakeAPI()
    bot, _ = make_bot(config, db)

    denied = FakeMessage(api, text="/ingat panggil aku bos")
    await bot.cmd_ingat(SimpleNamespace(effective_message=denied), make_context(api))  # type: ignore[arg-type]
    assert "khusus" in api.live_messages()[-1]["text"]
    assert db.list_memories(100) == []

    owner = FakeMessage(api, text="/ingat panggil aku bos", username="AnothernopV")
    await bot.cmd_ingat(SimpleNamespace(effective_message=owner), make_context(api))  # type: ignore[arg-type]
    assert "Sudah kuingat" in api.live_messages()[-1]["text"]
    memories = db.list_memories(100)
    assert [item["content"] for item in memories] == ["panggil aku bos"]

    reject = FakeMessage(api, text="/ingat nop jelek", username="AnothernopV")
    await bot.cmd_ingat(SimpleNamespace(effective_message=reject), make_context(api))  # type: ignore[arg-type]
    assert "tidak akan menyimpannya" in api.live_messages()[-1]["text"]
    assert db.count_memories(100) == 1

    view_denied = FakeMessage(api, text="/memori")
    await bot.cmd_memori(SimpleNamespace(effective_message=view_denied), make_context(api))  # type: ignore[arg-type]
    assert "khusus" in api.live_messages()[-1]["text"]

    view = FakeMessage(api, text="/memori", username="AnothernopV")
    await bot.cmd_memori(SimpleNamespace(effective_message=view), make_context(api))  # type: ignore[arg-type]
    assert "panggil aku bos" in api.live_messages()[-1]["text"]
    assert "Memori &amp; perkembangan chat" in api.live_messages()[-1]["text"]

    forget = FakeMessage(api, text="/lupakan bos", username="AnothernopV")
    await bot.cmd_lupakan(SimpleNamespace(effective_message=forget), make_context(api))  # type: ignore[arg-type]
    assert "1 memori" in api.live_messages()[-1]["text"]
    assert db.count_memories(100) == 0

    db.add_memory(100, "fakta", "satu")
    db.add_memory(100, "fakta", "dua")
    db.add_exchange(100, "halo", "hai")
    db.record_activity(100, 7, "user", "User")
    reset = FakeMessage(api, text="/reset", username="AnothernopV")
    await bot.cmd_reset(SimpleNamespace(effective_message=reset), make_context(api))  # type: ignore[arg-type]
    assert "2 memori" in api.live_messages()[-1]["text"]
    assert db.get_history(100, 10) == []
    assert db.count_memories(100) == 0
    assert db.get_growth(100)["exchanges"] == 0


async def test_extra_owner_ids_and_usernames_can_use_owner_commands(tmp_path, db):
    api = FakeAPI()
    cfg = Config(
        telegram_bot_token="123456:AAFake",
        gemini_api_key="fake-key",
        db_path=tmp_path / "db.sqlite",
        cooldown_seconds=0.0,
        owner_ids=(42,),
        owner_usernames=("bos",),
    )
    bot, _ = make_bot(cfg, db)

    by_id = FakeMessage(api, text="/ingat dari id", user_id=42)
    await bot.cmd_ingat(SimpleNamespace(effective_message=by_id), make_context(api))  # type: ignore[arg-type]
    by_name = FakeMessage(api, text="/ingat dari username", user_id=7, username="bos")
    await bot.cmd_ingat(SimpleNamespace(effective_message=by_name), make_context(api))  # type: ignore[arg-type]

    contents = [item["content"] for item in db.list_memories(100)]
    assert "dari id" in contents
    assert "dari username" in contents


# ----------------------------------------------------- anti-spam stiker
def _sticker_message(api: FakeAPI, chat: FakeChat, *, user_id: int = 7, username: str = "spammer") -> FakeMessage:
    msg = FakeMessage(api, chat=chat, user_id=user_id, username=username)
    msg.sticker = SimpleNamespace(file_id="sticker-1")
    return msg


async def test_sticker_spam_mutes_member_for_30_seconds(config, db, monkeypatch):
    api = FakeAPI()
    bot, _ = make_bot(config, db)
    group = FakeChat(-500, "supergroup")
    now = [1000.0]
    monkeypatch.setattr(handlers_module.time, "time", lambda: now[0])

    for _ in range(4):
        msg = _sticker_message(api, group)
        await bot.on_sticker(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]
        now[0] += 1
    assert api.restrictions == []

    fifth = _sticker_message(api, group)
    await bot.on_sticker(SimpleNamespace(effective_message=fifth), make_context(api))  # type: ignore[arg-type]

    assert len(api.restrictions) == 1
    restriction = api.restrictions[0]
    assert restriction["chat_id"] == -500
    assert restriction["user_id"] == 7
    assert restriction["permissions"].can_send_messages is False
    assert restriction["permissions"].can_send_other_messages is False
    expected_until = datetime.fromtimestamp(now[0], tz=timezone.utc) + timedelta(
        seconds=STICKER_MUTE_SECONDS + STICKER_MUTE_GRACE_SECONDS
    )
    assert restriction["until_date"] == expected_until
    assert "di-mute 30 detik" in api.live_messages()[-1]["text"]
    assert "spam stiker" in api.live_messages()[-1]["text"]

    # Stiker tambahan saat masih di-mute tidak memicu mute ganda.
    sixth = _sticker_message(api, group)
    await bot.on_sticker(SimpleNamespace(effective_message=sixth), make_context(api))  # type: ignore[arg-type]
    assert len(api.restrictions) == 1


async def test_sticker_spam_ignored_for_owner_private_chat_and_old_events(config, db, monkeypatch):
    api = FakeAPI()
    bot, _ = make_bot(config, db)
    group = FakeChat(-500, "supergroup")
    private = FakeChat(100, "private")
    now = [2000.0]
    monkeypatch.setattr(handlers_module.time, "time", lambda: now[0])

    for _ in range(5):
        msg = _sticker_message(api, private)
        await bot.on_sticker(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]
    assert api.restrictions == []

    for _ in range(5):
        msg = _sticker_message(api, group, username="AnothernopV")
        await bot.on_sticker(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]
    assert api.restrictions == []

    for _ in range(4):
        msg = _sticker_message(api, group, user_id=8, username="lambat")
        await bot.on_sticker(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]
        now[0] += 1
    now[0] += 61
    for _ in range(4):
        msg = _sticker_message(api, group, user_id=8, username="lambat")
        await bot.on_sticker(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]
        now[0] += 1
    assert api.restrictions == []


async def test_sticker_mute_failure_is_handled_gracefully(config, db, monkeypatch):
    api = FakeAPI()
    api.restrict_error = TelegramError("Not enough rights to restrict chat member")
    bot, _ = make_bot(config, db)
    group = FakeChat(-500, "supergroup")
    now = [3000.0]
    monkeypatch.setattr(handlers_module.time, "time", lambda: now[0])

    for _ in range(5):
        msg = _sticker_message(api, group)
        await bot.on_sticker(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]
        now[0] += 1
    assert api.restrictions == []
    assert "di-mute" not in " ".join(rec["text"] for rec in api.live_messages())


# ----------------------------------------------------- balasan teks acak
RANDOM_TEXT = (
    "@()@)11/2)2)2($($($($(##-1:2;828!82;82;8#7#8#+2-27-27-82+32'91_01_/1'/7'/71'/72'/+:+/'+(@'9-@'08-208:28"
)


async def test_random_text_replies_o_without_calling_ai(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Seharusnya tidak dipakai."])
    bot, _ = make_bot(config, db, gemini)
    msg = FakeMessage(api, text=RANDOM_TEXT)

    await bot.on_text(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]

    assert gemini.calls == []
    assert api.live_messages()[-1]["text"] == "o"
    assert api.live_messages()[-1]["replies_to"] == msg.message_id
    assert db.get_history(100, 10) == []


async def test_random_text_in_group_replies_o_with_or_without_mention(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Seharusnya tidak dipakai."])
    bot, _ = make_bot(config, db, gemini)
    group = FakeChat(-500, "supergroup")

    for text in [RANDOM_TEXT, "asdfghjkl", "@mikasa_bot qwertyuiop", "1234567890123"]:
        msg = FakeMessage(api, chat=group, text=text)
        await bot.on_text(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]

    assert gemini.calls == []
    assert [rec["text"] for rec in api.live_messages()] == ["o", "o", "o", "o"]


async def test_owner_insult_takes_priority_over_random_text_reply(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Dasar kurang ajar."])
    bot, _ = make_bot(config, db, gemini)
    group = FakeChat(-500, "supergroup")
    msg = FakeMessage(api, chat=group, text="nop jelek")

    await bot.on_text(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]

    assert len(gemini.calls) == 1
    assert api.live_messages()[-1]["text"] != "o"


async def test_tag_only_mention_scolds_without_ai(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Seharusnya tidak dipakai."])
    bot, _ = make_bot(config, db, gemini)
    group = FakeChat(-500, "supergroup")

    for text in ["@mikasa_bot", "@mikasa_bot ?", "@mikasa_bot ..."]:
        msg = FakeMessage(api, chat=group, text=text)
        await bot.on_text(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]
        assert api.live_messages()[-1]["text"] in TAG_ONLY_SCOLD_POOL
        assert api.live_messages()[-1]["replies_to"] == msg.message_id

    assert gemini.calls == []
    assert db.get_history(-500, 10) == []


async def test_tag_only_mention_owner_is_not_scolded(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Seharusnya tidak dipakai."])
    bot, _ = make_bot(config, db, gemini)
    group = FakeChat(-500, "supergroup")
    owner = FakeMessage(api, chat=group, text="@mikasa_bot", username="anothernopv")

    await bot.on_text(SimpleNamespace(effective_message=owner), make_context(api))  # type: ignore[arg-type]

    text = api.live_messages()[-1]["text"]
    assert gemini.calls == []
    assert text not in TAG_ONLY_SCOLD_POOL
    assert "sayang" in text.lower()


async def test_mention_with_question_still_uses_ai(config, db):
    api = FakeAPI()
    gemini = FakeGemini(chunks=["Baik."])
    bot, _ = make_bot(config, db, gemini)
    group = FakeChat(-500, "supergroup")
    msg = FakeMessage(api, chat=group, text="@mikasa_bot apa kabar?")

    await bot.on_text(SimpleNamespace(effective_message=msg), make_context(api))  # type: ignore[arg-type]

    assert len(gemini.calls) == 1
    assert gemini.calls[0]["prompt"] == OTHER_SENDER_MARKER + "apa kabar?"
