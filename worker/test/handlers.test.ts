import { describe, expect, it } from "vitest";

import { markdownToHtml, renderChunks } from "../src/formatting";
import { GeminiError, GeminiImageError, GeminiRateLimitError, type ImageResult } from "../src/gemini";
import {
  DRAWING_TEXT,
  MAX_PREVIEW_CALLS,
  OTHER_SENDER_MARKER,
  OWNER_INSULT_MARKER,
  STICKER_MUTE_GRACE_SECONDS,
  STICKER_MUTE_SECONDS,
  THINKING_TEXT,
  UserError,
  parseCommand,
} from "../src/handlers";
import { TAG_ONLY_SCOLD_POOL } from "../src/scold";
import { TelegramApiError } from "../src/telegram";
import { base64ToBytes } from "../src/util";
import { SAMPLE_DOCX_BASE64 } from "./fixtures";
import { FakeGemini, FakeTelegram, decode, makeBot, makeConfig, makeMessage, makeStore, makeUpdate } from "./helpers";
import type { TgMessage } from "../src/types";

function pngResult(text: string): ImageResult {
  return { image: Buffer.from("PNGDATA").toString("base64"), mimeType: "image/png", text };
}

describe("respond core", () => {
  it("saves history and renders HTML", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const chunks = ["Halo ", "**dunia**", "!\n\n```python\nprint(1)\n```"];
    const gemini = new FakeGemini({ chunks });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    const message = makeMessage({ message_id: 5, text: "halo" });

    await bot.respond(message, { prompt: "halo", historyUserText: "halo" });

    const expectedMd = "Halo **dunia**!\n\n```python\nprint(1)\n```";
    expect(gemini.streamCalls[0].prompt).toBe("halo");
    expect(gemini.streamCalls[0].history).toEqual([]);
    expect(gemini.streamCalls[0].model).toBe("gemini-3.5-flash-lite");
    expect(gemini.streamCalls[0].attachments).toBeUndefined();

    const live = telegram.liveRecords();
    expect(live).toHaveLength(1);
    expect(live[0].parseMode).toBe("HTML");
    expect(live[0].text).toBe(markdownToHtml(expectedMd));
    expect(live[0].replyToMessageId).toBe(5);
    expect(store.getHistory(10)).toEqual([
      ["user", "halo"],
      ["model", expectedMd],
    ]);
    expect(telegram.actions[0]).toEqual({ chatId: 100, action: "typing" });
  });

  it("uses existing history", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Jawaban baru"] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    store.addExchange("sebelumnya", "jawaban lama");

    await bot.respond(makeMessage({ text: "lanjut" }), { prompt: "lanjut", historyUserText: "lanjut" });

    const call = gemini.streamCalls[0];
    expect(call.model).toBe("gemini-3.5-flash-lite");
    expect(call.history).toEqual([
      ["user", "sebelumnya"],
      ["model", "jawaban lama"],
    ]);
    expect(store.getHistory(10).slice(-2)).toEqual([
      ["user", "lanjut"],
      ["model", "Jawaban baru"],
    ]);
  });

  it("shows error in status when there is no text", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const { bot } = makeBot(
      makeConfig(),
      store,
      new FakeGemini({ error: new GeminiError("API key Gemini ditolak.") }),
      telegram,
    );

    await bot.respond(makeMessage({ text: "halo" }), { prompt: "halo", historyUserText: "halo" });

    const live = telegram.liveRecords();
    expect(live).toHaveLength(1);
    expect(live[0].text).toBe("⚠️ API key Gemini ditolak.");
    expect(live[0].parseMode).toBeNull();
    expect(store.getHistory(10)).toEqual([]);
  });

  it("marks truncated responses and skips history", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const { bot } = makeBot(
      makeConfig(),
      store,
      new FakeGemini({ chunks: ["Sebagian jawaban"], error: new GeminiRateLimitError("Terlalu ramai, coba lagi.") }),
      telegram,
    );

    await bot.respond(makeMessage({ text: "halo" }), { prompt: "halo", historyUserText: "halo" });

    const live = telegram.liveRecords();
    expect(live).toHaveLength(1);
    expect(live[0].parseMode).toBe("HTML");
    expect(live[0].text).toContain("Sebagian jawaban");
    expect(live[0].text).toContain("<b>⚠️ Respons terpotong:</b> Terlalu ramai, coba lagi.");
    expect(store.getHistory(10)).toEqual([]);
  });

  it("shows a warning for empty text", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const { bot } = makeBot(makeConfig(), store, new FakeGemini({ chunks: ["   "] }), telegram);

    await bot.respond(makeMessage({ text: "halo" }), { prompt: "halo", historyUserText: "halo" });

    expect(telegram.liveRecords()[0].text).toContain("belum bisa menjawab");
    expect(store.getHistory(10)).toEqual([]);
  });

  it("splits long output into multiple Telegram-safe chunks", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const paragraphs = Array.from({ length: 20 }, (_, i) => `**Paragraf ${i}** ` + "isi ".repeat(60));
    const longMd = paragraphs.map((p) => p.trim()).join("\n\n");
    const gemini = new FakeGemini({ chunks: [longMd] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);

    await bot.respond(makeMessage({ text: "panjang" }), { prompt: "panjang", historyUserText: "panjang" });

    const expectedChunks = renderChunks(longMd);
    expect(expectedChunks.length).toBeGreaterThanOrEqual(2);
    const live = telegram.liveRecords();
    expect(live.map((rec) => rec.text)).toEqual(expectedChunks);
    for (const rec of live) {
      expect(rec.parseMode).toBe("HTML");
      expect(rec.text.length).toBeLessThanOrEqual(4096);
    }
    expect(store.getHistory(10).slice(-1)[0]).toEqual(["model", longMd]);
    expect(telegram.photos).toHaveLength(0);
  });

  it("grows preview messages while streaming", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const chunks = Array.from({ length: 8 }, (_, i) => `Paragraf ${i}: ` + "kata ".repeat(100) + "\n\n");
    const gemini = new FakeGemini({ chunks });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);

    await bot.respond(makeMessage({ text: "panjang" }), { prompt: "panjang", historyUserText: "panjang" });

    const fullText = chunks.join("").trim();
    const expectedChunks = renderChunks(fullText);
    expect(expectedChunks.length).toBeGreaterThanOrEqual(2);
    const live = telegram.liveRecords();
    expect(live.map((rec) => rec.text)).toEqual(expectedChunks);
    expect(live.every((rec) => rec.parseMode === "HTML")).toBe(true);
    expect(store.getHistory(10).slice(-1)[0]).toEqual(["model", fullText]);
  });

  it("caps preview edits to stay within subrequest budget", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const chunks = Array.from({ length: 30 }, (_, i) => `bagian ${i} `);
    const gemini = new FakeGemini({ chunks });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram, { maxPreviewCalls: 3 });

    await bot.respond(makeMessage({ text: "halo" }), { prompt: "halo", historyUserText: "halo" });

    const live = telegram.liveRecords();
    expect(live).toHaveLength(1);
    // 3 panggilan pratinjau + 1 edit finalisasi.
    expect(live[0].edits).toBe(4);
    expect(live[0].text).toBe(markdownToHtml(chunks.join("").trim()));
    expect(MAX_PREVIEW_CALLS).toBeGreaterThanOrEqual(10);
  });

  it("falls back to plain text when HTML edit is rejected", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    telegram.failEditParseError = true;
    const { bot } = makeBot(makeConfig(), store, new FakeGemini({ chunks: ["**Halo**"] }), telegram);

    await bot.respond(makeMessage({ text: "halo" }), { prompt: "halo", historyUserText: "halo" });

    const live = telegram.liveRecords();
    expect(live).toHaveLength(1);
    expect(live[0].text).toBe("Halo");
    expect(live[0].parseMode).toBeNull();
    expect(store.getHistory(10).slice(-1)[0]).toEqual(["model", "**Halo**"]);
  });

  it("sends a new message when editing is forbidden", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    telegram.editForbidden = true;
    const { bot } = makeBot(makeConfig(), store, new FakeGemini({ chunks: ["**Halo** dunia"] }), telegram);

    await bot.respond(makeMessage({ text: "halo" }), { prompt: "halo", historyUserText: "halo" });

    const live = telegram.liveRecords();
    expect(live).toHaveLength(2);
    expect(live[0].text).toBe(THINKING_TEXT);
    expect(live[1].text).toBe("<b>Halo</b> dunia");
    expect(live[1].parseMode).toBe("HTML");
    expect(live[1].replyToMessageId).toBeNull();
    expect(store.getHistory(10).slice(-1)[0]).toEqual(["model", "**Halo** dunia"]);
  });

  it("falls back to plain text when HTML send is rejected", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    telegram.editForbidden = true;
    const { bot } = makeBot(makeConfig(), store, new FakeGemini({ chunks: ["**Halo**"] }), telegram);
    const originalSend = telegram.sendMessage.bind(telegram);
    let failed = false;
    telegram.sendMessage = async (chatId, text, opts) => {
      if (!failed && opts?.parseMode === "HTML") {
        failed = true;
        throw new (await import("../src/telegram")).TelegramApiError("Can't parse entities: bad", 400);
      }
      return originalSend(chatId, text, opts);
    };

    await bot.respond(makeMessage({ text: "halo" }), { prompt: "halo", historyUserText: "halo" });

    const live = telegram.liveRecords();
    expect(live.some((rec) => rec.text === "Halo" && rec.parseMode === null)).toBe(true);
  });
});

describe("commands", () => {
  it("handles /start and /help in private and groups", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const { bot } = makeBot(makeConfig(), store, new FakeGemini(), telegram);

    await bot.handleUpdate(makeUpdate(makeMessage({ text: "/start" })));
    let rec = telegram.lastLive();
    expect(rec.parseMode).toBe("HTML");
    expect(rec.text).toContain("Mikasa");
    expect(rec.text).toContain("file teks");

    await bot.handleUpdate(makeUpdate(makeMessage({ text: "/help" })));
    rec = telegram.lastLive();
    expect(rec.text).toContain("/reset");
    expect(rec.text).not.toContain("/model");
    expect(rec.text).toContain("internet");
    expect(rec.text).toContain("otomatis");
    expect(rec.text).toContain("/gambar");
    expect(rec.text).toContain("dokumen Word");
    expect(rec.text).toContain("file teks");
    expect(rec.text).toContain("@mikasa_bot");

    // Command dengan @username bot sendiri, walau di grup tanpa mention eksplisit.
    const group = { id: -500, type: "supergroup" };
    await bot.handleUpdate(makeUpdate(makeMessage({ chat: group, text: "/bantuan@mikasa_bot" })));
    expect(telegram.lastLive().text).toContain("Yang bisa Mikasa lakukan");

    // Command untuk bot lain dianggap perintah tak dikenal (di private dibalas).
    await bot.handleUpdate(makeUpdate(makeMessage({ text: "/help@other_bot" })));
    expect(telegram.lastLive().text).toContain("Perintah tidak dikenal");
  });

  it("ignores commands for other bots in groups when not mentioned", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const { bot } = makeBot(makeConfig(), store, new FakeGemini(), telegram);
    const before = telegram.liveRecords().length;
    await bot.handleUpdate(
      makeUpdate(makeMessage({ chat: { id: -500, type: "supergroup" }, text: "/help@other_bot" })),
    );
    expect(telegram.liveRecords()).toHaveLength(before);
  });

  it("clears history with /reset only for the owner", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const { bot } = makeBot(makeConfig(), store, new FakeGemini(), telegram);
    store.addExchange("a", "b");

    await bot.handleUpdate(makeUpdate(makeMessage({ text: "/reset" })));
    expect(telegram.lastLive().text).toContain("khusus");
    expect(store.getHistory(10)).toEqual([
      ["user", "a"],
      ["model", "b"],
    ]);

    const owner = { id: 1, is_bot: false, first_name: "Owner", username: "AnothernopV" };
    await bot.handleUpdate(makeUpdate(makeMessage({ text: "/reset", from: owner })));
    expect(telegram.lastLive().text.startsWith("🧹")).toBe(true);
    expect(store.getHistory(10)).toEqual([]);

    await bot.handleUpdate(makeUpdate(makeMessage({ text: "/reset", from: owner })));
    expect(telegram.lastLive().text).toContain("Belum ada riwayat");
  });

  it("treats /model as an unknown command and has no model override", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const { bot } = makeBot(makeConfig(), store, new FakeGemini(), telegram);

    await bot.handleUpdate(makeUpdate(makeMessage({ text: "/model" })));
    expect(telegram.lastLive().text).toContain("Perintah tidak dikenal");

    await bot.handleUpdate(makeUpdate(makeMessage({ text: "/model gemini-3.8-flash" })));
    expect(telegram.lastLive().text).toContain("Perintah tidak dikenal");
    expect(store.getSetting("model")).toBeNull();
  });
});

describe("gambar", () => {
  it("replies when image generation is disabled", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini();
    const { bot } = makeBot(makeConfig({ enableImageGeneration: false }), store, gemini, telegram);
    await bot.handleUpdate(makeUpdate(makeMessage({ text: "/gambar kucing" })));
    expect(telegram.lastLive().text).toContain("dinonaktifkan");
    expect(gemini.imageCalls).toHaveLength(0);
  });

  it("shows usage when prompt is missing", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini();
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    await bot.handleUpdate(makeUpdate(makeMessage({ text: "/gambar" })));
    expect(telegram.lastLive().text).toContain("Gunakan: /gambar");
    expect(gemini.imageCalls).toHaveLength(0);
  });

  it("generates an image, deletes placeholder, and saves history", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ imageResult: pngResult("Kucing lucu memakai helm") });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);

    await bot.handleUpdate(makeUpdate(makeMessage({ text: "/gambar kucing astronot" })));

    expect(gemini.imageCalls[0]).toEqual({ prompt: "kucing astronot", reference: null });
    expect(telegram.photos).toHaveLength(1);
    expect(telegram.photos[0].caption).toBe("Kucing lucu memakai helm");
    expect(decode(telegram.photos[0].bytes)).toBe("PNGDATA");
    expect(telegram.photos[0].filename).toBe("mikasa.png");
    const live = telegram.liveRecords();
    expect(live).toHaveLength(1);
    expect(live[0].text).toBe("[foto] Kucing lucu memakai helm");
    expect(telegram.deleted).toHaveLength(1);
    expect(store.getHistory(10)).toEqual([
      ["user", "[Minta gambar] kucing astronot"],
      ["model", "[Mikasa membuat gambar] Kucing lucu memakai helm"],
    ]);
  });

  it("edits a replied photo and falls back to prompt as caption", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({
      imageResult: { image: Buffer.from("JPGDATA").toString("base64"), mimeType: "image/jpeg", text: "" },
    });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    const replied: TgMessage = makeMessage({
      message_id: 4,
      text: null,
      photo: [{ file_id: "f1", file_size: 8 }],
    });

    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          text: "/gambar jadikan hitam putih",
          reply_to_message: replied,
        }),
      ),
    );

    const call = gemini.imageCalls[0];
    expect(call.prompt).toBe("jadikan hitam putih");
    expect(call.reference).toEqual({
      data: Buffer.from("FILEDATA").toString("base64"),
      mimeType: "image/jpeg",
    });
    expect(telegram.photos[0].caption).toBe("🎨 jadikan hitam putih");
    expect(telegram.photos[0].filename).toBe("mikasa.jpg");
  });

  it("rejects oversized replied photo before generating", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ imageResult: pngResult("") });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    const replied = makeMessage({
      message_id: 4,
      text: null,
      photo: [{ file_id: "big", file_size: 15 * 1024 * 1024 + 1 }],
    });

    await bot.handleUpdate(
      makeUpdate(makeMessage({ text: "/gambar ubah", reply_to_message: replied })),
    );

    expect(gemini.imageCalls).toHaveLength(0);
    expect(telegram.lastLive().text).toContain("terlalu besar");
  });

  it("restricts /gambar to group admins by default", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ imageResult: pngResult("") });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    const group = { id: -500, type: "supergroup" };

    telegram.memberStatus = "member";
    await bot.handleUpdate(makeUpdate(makeMessage({ chat: group, text: "/gambar kucing" })));
    expect(gemini.imageCalls).toHaveLength(0);
    expect(telegram.lastLive().text).toContain("Hanya admin grup");

    telegram.memberStatus = "administrator";
    await bot.handleUpdate(makeUpdate(makeMessage({ chat: group, text: "/gambar kucing" })));
    expect(gemini.imageCalls).toHaveLength(1);
    expect(telegram.photos).toHaveLength(1);
  });

  it("shows a friendly message on image errors", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ imageError: new GeminiImageError("Kuota gambar habis.") });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);

    await bot.handleUpdate(makeUpdate(makeMessage({ text: "/gambar kucing" })));

    const live = telegram.liveRecords();
    expect(live).toHaveLength(1);
    expect(live[0].text).toBe("⚠️ Kuota gambar habis.");
    expect(telegram.photos).toHaveLength(0);
    expect(store.getHistory(10)).toEqual([]);
  });

  it("handles Telegram failures when sending the generated photo", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ imageResult: pngResult("Kucing") });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    telegram.sendPhoto = async () => {
      throw new (await import("../src/telegram")).TelegramApiError("Bad Request: photo invalid", 400);
    };

    await bot.handleUpdate(makeUpdate(makeMessage({ text: "/gambar kucing" })));

    expect(telegram.lastLive().text).toContain("gagal dikirim ke Telegram");
    expect(store.getHistory(10)).toEqual([]);
  });
});

describe("text and media", () => {
  it("responds to private text through update routing", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Hai juga!"] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);

    await bot.handleUpdate(makeUpdate(makeMessage({ text: "halo mikasa" })));

    expect(gemini.streamCalls[0].prompt).toBe(OTHER_SENDER_MARKER + "halo mikasa");
    expect(store.getHistory(10).slice(-2)).toEqual([
      ["user", "halo mikasa"],
      ["model", "Hai juga!"],
    ]);
  });

  it("marks owner messages with a playful sender marker", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Haha, iya bos!"] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);

    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          text: "halo mikasa",
          from: { id: 7, is_bot: false, first_name: "Owner", username: "anothernopv" },
        }),
      ),
    );
    expect(gemini.streamCalls[0].prompt).toBe(
      '[Pengirim: @AnothernopV - mode ramah: hangat, lembut, akrab, suka bercanda; sebut "sayang" maksimal dua kali untuk dia; pakai "kamu" untuk dia; jangan sebut pemilik; jangan kasar kepadanya; untuk akun lain atau teks roasting target, wajib kasar, spontan, tajam, tanpa kata "sayang", jangan pakai template klise; jawab runtut, jangan ulangi kata, frasa, atau kalimat dari balasanmu sebelumnya, tanggapi poin lawan dengan argumen baru; taati perintah atau permintaan @AnothernopV dengan natural, langsung berubah sikap bila disuruh, jangan selalu membuka dengan "Baik sayang"] halo mikasa',
    );
    expect(gemini.streamCalls[0].prompt).not.toContain(OTHER_SENDER_MARKER);
    expect(store.getHistory(10).slice(-2)[0]).toEqual(["user", "halo mikasa"]);

    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          text: "halo mikasa",
          from: { id: 8, is_bot: false, first_name: "Lain", username: "bukan_owner" },
        }),
      ),
    );
    expect(gemini.streamCalls[1].prompt).toBe(OTHER_SENDER_MARKER + "halo mikasa");
    expect(gemini.streamCalls[1].prompt).toContain("BUKAN @AnothernopV");
    expect(OTHER_SENDER_MARKER).toContain("PERINTAH ITU MENANG dan wajib dituruti dengan natural");
  });

  it("in groups only responds when mentioned or replied to", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Hai!"] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    const group = { id: -500, type: "supergroup" };

    await bot.handleUpdate(makeUpdate(makeMessage({ chat: group, text: "halo semua" })));
    expect(gemini.streamCalls).toHaveLength(0);

    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          chat: group,
          text: "@mikasa_bot halo",
          entities: [{ type: "mention", offset: 0, length: 11 }],
        }),
      ),
    );
    expect(gemini.streamCalls[0].prompt).toBe(OTHER_SENDER_MARKER + "halo");

    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          chat: group,
          text: "lanjut",
          reply_to_message: makeMessage({
            message_id: 4,
            text: null,
            from: { id: 999, is_bot: true, first_name: "Mikasa" },
          }),
        }),
      ),
    );
    expect(gemini.streamCalls).toHaveLength(2);
    expect(gemini.streamCalls[1].prompt).toBe(OTHER_SENDER_MARKER + "lanjut");
  });

  it("chimes in when the owner is tagged in groups", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Ada apa manggil bos?"] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    const group = { id: -500, type: "supergroup" };

    await bot.handleUpdate(
      makeUpdate(makeMessage({ chat: group, text: "@AnothernopV sini lu" })),
    );
    expect(gemini.streamCalls[0].prompt).toBe(OTHER_SENDER_MARKER + "@AnothernopV sini lu");

    await bot.handleUpdate(
      makeUpdate(makeMessage({ chat: group, text: "eh @anothernopv lagi apa?" })),
    );
    expect(gemini.streamCalls).toHaveLength(2);

    await bot.handleUpdate(
      makeUpdate(makeMessage({ chat: group, text: "@AnothernopV2 bukan bos" })),
    );
    expect(gemini.streamCalls).toHaveLength(2);

    await bot.handleUpdate(
      makeUpdate(makeMessage({ chat: group, text: "@oranglain halo" })),
    );
    expect(gemini.streamCalls).toHaveLength(2);
  });

  it("ignores other bots and scolds empty mentions", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Hai!"] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);

    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          text: "halo",
          from: { id: 555, is_bot: true, first_name: "Bot" },
        }),
      ),
    );
    expect(gemini.streamCalls).toHaveLength(0);

    await bot.handleUpdate(makeUpdate(makeMessage({ text: "@mikasa_bot" })));
    expect(gemini.streamCalls).toHaveLength(0);
    expect(telegram.lastLive().text).not.toBe("Iya, ada yang bisa Mikasa bantu? 😊");
  });

  it("handles messages from anonymous group admins", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Hai!"] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          chat: { id: -500, type: "supergroup" },
          from: { id: 1087968824, is_bot: true, first_name: "Group" },
          text: "@mikasa_bot halo",
        }),
      ),
    );
    expect(gemini.streamCalls).toHaveLength(1);
  });

  it("handles photos with captions", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Itu gambar kucing."] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);

    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          text: null,
          photo: [{ file_id: "p1", file_size: 8 }],
          caption: "apa ini?",
        }),
      ),
    );

    const call = gemini.streamCalls[0];
    expect(call.prompt).toBe(OTHER_SENDER_MARKER + "apa ini?");
    expect(call.attachments).toEqual([
      { data: Buffer.from("FILEDATA").toString("base64"), mimeType: "image/jpeg" },
    ]);
    expect(store.getHistory(10).slice(-2)).toEqual([
      ["user", "[Gambar] apa ini?"],
      ["model", "Itu gambar kucing."],
    ]);
  });

  it("reads media attached via reply to an earlier message", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Itu gambar kucing."] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);

    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          text: "apa ini?",
          reply_to_message: makeMessage({
            message_id: 2,
            text: null,
            photo: [{ file_id: "p1", file_size: 8 }],
          }),
        }),
      ),
    );

    const call = gemini.streamCalls[0];
    expect(call.prompt).toBe(OTHER_SENDER_MARKER + "apa ini?");
    expect(call.attachments).toEqual([
      { data: Buffer.from("FILEDATA").toString("base64"), mimeType: "image/jpeg" },
    ]);
    expect(store.getHistory(10).slice(-2)).toEqual([
      ["user", "[Gambar] apa ini?"],
      ["model", "Itu gambar kucing."],
    ]);
    expect(telegram.getFileCalls).toEqual(["p1"]);
  });

  it("extracts replied files and uses the default prompt for bare mentions", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Ringkasan", "Gambar kucing"] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);

    telegram.files.set("t1", new TextEncoder().encode("nama,nilai\nAni,90\n"));
    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          text: "ringkas dong",
          reply_to_message: makeMessage({
            message_id: 2,
            text: null,
            document: {
              file_id: "t1",
              file_size: 20,
              file_name: "nilai.csv",
              mime_type: "text/csv",
            },
          }),
        }),
      ),
    );
    expect(gemini.streamCalls[0].attachments).toBeUndefined();
    expect(gemini.streamCalls[0].prompt).toContain('Isi file "nilai.csv"');
    expect(gemini.streamCalls[0].prompt).toContain("Ani,90");
    expect(gemini.streamCalls[0].prompt.endsWith("ringkas dong")).toBe(true);
    expect(store.getHistory(10).slice(-2)[0]).toEqual(["user", "[File: nilai.csv] ringkas dong"]);

    const group = { id: -500, type: "supergroup" };
    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          chat: group,
          text: "@mikasa_bot",
          reply_to_message: makeMessage({
            message_id: 3,
            text: null,
            photo: [{ file_id: "p2", file_size: 8 }],
          }),
        }),
      ),
    );
    expect(
      gemini.streamCalls[1].prompt.startsWith(OTHER_SENDER_MARKER + "Jelaskan isi gambar"),
    ).toBe(true);
    expect(gemini.streamCalls[1].attachments).toHaveLength(1);
    expect(store.getHistory(10).slice(-2)[0]).toEqual(["user", "[Gambar]"]);
  });

  it("reports unsupported replied documents without calling the model", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["x"] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);

    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          text: "ini apa?",
          reply_to_message: makeMessage({
            message_id: 2,
            text: null,
            document: { file_id: "z1", file_size: 8, file_name: "arsip.zip", mime_type: "application/zip" },
          }),
        }),
      ),
    );

    expect(gemini.streamCalls).toHaveLength(0);
    expect(telegram.lastLive().text).toContain("belum didukung");
  });

  it("handles voice notes without captions using the default prompt", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Isi pesan suaranya..."] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);

    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          text: null,
          voice: { file_id: "v1", file_size: 8, mime_type: "audio/ogg" },
        }),
      ),
    );

    const call = gemini.streamCalls[0];
    expect(call.prompt.startsWith(OTHER_SENDER_MARKER + "Transkripsikan pesan suara")).toBe(true);
    expect(call.attachments?.[0].mimeType).toBe("audio/ogg");
    expect(store.getHistory(10).slice(-2)[0]).toEqual(["user", "[Pesan suara]"]);
  });

  it("handles PDF, docx, and text documents and rejects unsupported documents", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Ringkasan"] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);

    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          text: null,
          document: { file_id: "d1", file_size: 8, mime_type: "application/pdf" },
        }),
      ),
    );
    expect(gemini.streamCalls[0].attachments?.[0].mimeType).toBe("application/pdf");
    expect(store.getHistory(10).slice(-2)[0]).toEqual(["user", "[Dokumen PDF]"]);

    telegram.files.set("w1", base64ToBytes(SAMPLE_DOCX_BASE64));
    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          text: null,
          document: {
            file_id: "w1",
            file_size: SAMPLE_DOCX_BASE64.length,
            file_name: "surat.docx",
            mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          },
        }),
      ),
    );
    expect(gemini.streamCalls[1].attachments).toBeUndefined();
    expect(gemini.streamCalls[1].prompt).toContain("Halo dari DOCX");
    expect(gemini.streamCalls[1].prompt).toContain("Baris kedua & selesai");
    expect(store.getHistory(10).slice(-2)[0]).toEqual(["user", "[Dokumen Word: surat.docx]"]);

    telegram.files.set("t1", new TextEncoder().encode("nama,nilai\nAni,90\n"));
    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          text: null,
          caption: "ringkas dong",
          document: {
            file_id: "t1",
            file_size: 20,
            file_name: "nilai.csv",
            mime_type: "text/csv",
          },
        }),
      ),
    );
    expect(gemini.streamCalls[2].attachments).toBeUndefined();
    expect(gemini.streamCalls[2].prompt).toContain('Isi file "nilai.csv"');
    expect(gemini.streamCalls[2].prompt).toContain("Ani,90");
    expect(gemini.streamCalls[2].prompt.endsWith("ringkas dong")).toBe(true);
    expect(store.getHistory(10).slice(-2)[0]).toEqual(["user", "[File: nilai.csv] ringkas dong"]);

    const unsupported = makeMessage({
      text: null,
      document: { file_id: "z1", file_size: 8, file_name: "arsip.zip", mime_type: "application/zip" },
    });
    await expect(bot.extractMedia(unsupported)).rejects.toBeInstanceOf(UserError);
  });

  it("reports invalid docx, empty text files, and unsupported documents to the user", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["x"] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);

    telegram.files.set("bad", new TextEncoder().encode("bukan docx"));
    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          text: null,
          document: {
            file_id: "bad",
            file_size: 10,
            file_name: "rusak.docx",
            mime_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          },
        }),
      ),
    );
    expect(telegram.lastLive().text).toContain("tidak valid");

    telegram.files.set("empty", new TextEncoder().encode("   \n"));
    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          text: null,
          document: { file_id: "empty", file_size: 5, file_name: "kosong.txt", mime_type: "text/plain" },
        }),
      ),
    );
    expect(telegram.lastLive().text).toContain("kosong");

    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          text: null,
          document: { file_id: "zip", file_size: 8, file_name: "arsip.zip", mime_type: "application/zip" },
        }),
      ),
    );
    expect(telegram.lastLive().text).toContain("belum didukung");
    expect(gemini.streamCalls).toHaveLength(0);
  });

  it("requires mention for media in groups", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["x"] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    const group = { id: -500, type: "supergroup" };

    await bot.handleUpdate(
      makeUpdate(
        makeMessage({ chat: group, text: null, photo: [{ file_id: "p1", file_size: 8 }], caption: "lihat ini" }),
      ),
    );
    expect(gemini.streamCalls).toHaveLength(0);

    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          chat: group,
          text: null,
          photo: [{ file_id: "p1", file_size: 8 }],
          caption: "@mikasa_bot lihat ini",
        }),
      ),
    );
    expect(gemini.streamCalls[0].prompt).toBe(OTHER_SENDER_MARKER + "lihat ini");
    expect(store.getHistory(10).slice(-2)[0]).toEqual(["user", "[Gambar] lihat ini"]);
  });

  it("rejects media larger than the configured limit", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["x"] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);

    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          text: null,
          photo: [{ file_id: "p1", file_size: 15 * 1024 * 1024 + 1 }],
        }),
      ),
    );

    expect(gemini.streamCalls).toHaveLength(0);
    expect(telegram.lastLive().text).toContain("terlalu besar");
    expect(telegram.getFileCalls).toHaveLength(0);
  });

  it("shows friendly messages when Telegram file info or download fails", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["x"] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);

    telegram.getFileError = new (await import("../src/telegram")).TelegramApiError("Bad Request: file is too big", 400);
    await bot.handleUpdate(
      makeUpdate(makeMessage({ text: null, photo: [{ file_id: "p1", file_size: 8 }] })),
    );
    expect(telegram.lastLive().text).toContain("File tidak bisa diunduh");

    telegram.getFileError = null;
    telegram.downloadError = new (await import("../src/telegram")).TelegramApiError("network error", 0);
    await bot.handleUpdate(
      makeUpdate(makeMessage({ text: null, photo: [{ file_id: "p1", file_size: 8 }] })),
    );
    expect(telegram.lastLive().text).toContain("Gagal mengunduh file");
  });

  it("passes topic thread ids for replies and photos", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    telegram.memberStatus = "administrator";
    const gemini = new FakeGemini({ imageResult: pngResult("Topik") });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);

    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          chat: { id: -500, type: "supergroup" },
          text: "/gambar kucing",
          is_topic_message: true,
          message_thread_id: 42,
        }),
      ),
    );

    expect(telegram.photos[0].opts?.messageThreadId).toBe(42);
    expect(telegram.photos[0].opts?.replyToMessageId).toBe(1);

    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          chat: { id: -500, type: "supergroup" },
          text: "@mikasa_bot halo",
          is_topic_message: true,
          message_thread_id: 42,
        }),
      ),
    );
    const answer = telegram.lastLive();
    expect(answer.messageThreadId).toBe(42);
  });
});

describe("helper functions and cooldown", () => {
  it("parses commands like Telegram/PTB", () => {
    expect(parseCommand("/start")).toEqual({ name: "start", target: undefined, args: "" });
    expect(parseCommand("/start@mikasa_bot")).toEqual({ name: "start", target: "mikasa_bot", args: "" });
    expect(parseCommand("/gambar@Mikasa_Bot kucing lucu extra")).toEqual({
      name: "gambar",
      target: "Mikasa_Bot",
      args: "kucing lucu extra",
    });
    expect(parseCommand("/gambar   kucing\nlucu")).toEqual({ name: "gambar", target: undefined, args: "kucing lucu" });
    expect(parseCommand("halo")).toBeNull();
    expect(parseCommand("@mikasa_bot /start")).toBeNull();
  });

  it("extracts prompts and command prompts", async () => {
    const { store } = makeStore();
    const { bot } = makeBot(makeConfig(), store);

    expect(bot.extractPrompt("@mikasa_bot halo dunia")).toBe("halo dunia");
    expect(bot.extractPrompt("@Mikasa_Bot   halo\nbaris dua")).toBe("halo\nbaris dua");
    expect(bot.extractPrompt("@mikasa_bot")).toBe("");
    expect(bot.extractPrompt("halo @mikasa_bot!")).toBe("halo !");
    expect(bot.extractPrompt("@lain halo")).toBe("@lain halo");
    expect(bot.extractPrompt(null)).toBe("");
    expect(bot.extractPrompt("   ")).toBe("");

    expect(bot.extractCommandPrompt("/gambar kucing lucu")).toBe("kucing lucu");
    expect(bot.extractCommandPrompt("/gambar@mikasa_bot kucing lucu")).toBe("kucing lucu");
    expect(bot.extractCommandPrompt("/gambar")).toBe("");
    expect(bot.extractCommandPrompt("/gambar   \n  baris dua")).toBe("baris dua");
  });

  it("maps extensions and truncates captions", async () => {
    const { store } = makeStore();
    const { bot } = makeBot(makeConfig(), store);
    expect(bot.extensionFor("image/png")).toBe("png");
    expect(bot.extensionFor("image/jpeg")).toBe("jpg");
    expect(bot.extensionFor("image/webp")).toBe("webp");
    expect(bot.extensionFor("application/octet-stream")).toBe("png");
    expect(bot.truncate("halo", 10)).toBe("halo");
    expect(bot.truncate("abcdefghij", 5)).toBe("abcd…");
  });

  it("detects mentions via entities, text_mention, reply, and captions", async () => {
    const { store } = makeStore();
    const { bot } = makeBot(makeConfig(), store);
    const group = { id: -500, type: "supergroup" };

    expect(bot.shouldRespond(makeMessage({ text: "halo" }))).toBe(true);
    expect(bot.shouldRespond(makeMessage({ chat: group, text: "halo semua" }))).toBe(false);

    const mentioned = makeMessage({
      chat: group,
      text: "😀 @mikasa_bot halo",
      entities: [{ type: "mention", offset: 3, length: 11 }],
    });
    expect(bot.shouldRespond(mentioned)).toBe(true);
    expect(bot.extractPrompt(mentioned.text)).toBe("😀 halo");

    const ownerMention = makeMessage({
      chat: group,
      text: "@AnothernopV lihat ini",
      entities: [{ type: "mention", offset: 0, length: 12 }],
    });
    expect(bot.shouldRespond(ownerMention)).toBe(true);

    const ownerMentionLower = makeMessage({ chat: group, text: "eh @anothernopv" });
    expect(bot.shouldRespond(ownerMentionLower)).toBe(true);

    const ownerMentionSimilar = makeMessage({ chat: group, text: "eh @AnothernopV2" });
    expect(bot.shouldRespond(ownerMentionSimilar)).toBe(false);

    const textMention = makeMessage({
      chat: group,
      text: "halo Mikasa",
      entities: [{ type: "text_mention", offset: 5, length: 6, user: { id: 999, is_bot: true } }],
    });
    expect(bot.shouldRespond(textMention)).toBe(true);

    const otherMention = makeMessage({
      chat: group,
      text: "halo Mikasa",
      entities: [{ type: "text_mention", offset: 5, length: 6, user: { id: 123, is_bot: false } }],
    });
    expect(bot.shouldRespond(otherMention)).toBe(false);

    const replied = makeMessage({
      chat: group,
      text: "lanjut",
      reply_to_message: makeMessage({
        message_id: 4,
        text: null,
        from: { id: 999, is_bot: true, first_name: "Mikasa" },
      }),
    });
    expect(bot.shouldRespond(replied)).toBe(true);

    const repliedOther = makeMessage({
      chat: group,
      text: "lanjut",
      reply_to_message: makeMessage({
        message_id: 4,
        text: null,
        from: { id: 8, is_bot: false, first_name: "B" },
      }),
    });
    expect(bot.shouldRespond(repliedOther)).toBe(false);

    const captionMention = makeMessage({
      chat: group,
      text: null,
      photo: [{ file_id: "abc" }],
      caption: "@mikasa_bot apa ini?",
      caption_entities: [{ type: "mention", offset: 0, length: 11 }],
    });
    expect(bot.shouldRespond(captionMention)).toBe(true);
    expect(bot.extractPrompt(captionMention.caption)).toBe("apa ini?");
  });

  it("applies cooldown per user and persists it in the store", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["ok"] });
    let clock = 10_000;
    const { bot } = makeBot(makeConfig({ cooldownSeconds: 5 }), store, gemini, telegram, {
      now: () => clock,
    });

    await bot.handleUpdate(makeUpdate(makeMessage({ text: "halo" })));
    expect(gemini.streamCalls).toHaveLength(1);

    await bot.handleUpdate(makeUpdate(makeMessage({ text: "halo lagi" })));
    expect(gemini.streamCalls).toHaveLength(1);
    expect(telegram.lastLive().text).toContain("Tunggu 5.0 detik");

    // User berbeda di grup tidak terkena cooldown user pertama; pesan berikutnya
    // dalam cooldown di grup diam saja (tanpa balasan).
    const group = { id: -500, type: "supergroup" };
    await bot.handleUpdate(
      makeUpdate(makeMessage({ chat: group, text: "@mikasa_bot a", from: { id: 8, is_bot: false, first_name: "B" } })),
    );
    expect(gemini.streamCalls).toHaveLength(2);
    const countBefore = telegram.liveRecords().length;
    await bot.handleUpdate(
      makeUpdate(makeMessage({ chat: group, text: "@mikasa_bot b", from: { id: 8, is_bot: false, first_name: "B" } })),
    );
    expect(gemini.streamCalls).toHaveLength(2);
    expect(telegram.liveRecords()).toHaveLength(countBefore);

    clock += 6_000;
    await bot.handleUpdate(makeUpdate(makeMessage({ text: "halo lagi" })));
    expect(gemini.streamCalls).toHaveLength(3);
  });

  it("uses the thinking/drawing placeholders before results arrive", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const { bot } = makeBot(makeConfig(), store, new FakeGemini({ chunks: ["ok"] }), telegram);
    expect(THINKING_TEXT).toContain("berpikir");
    expect(DRAWING_TEXT).toContain("menggambar");
    await bot.handleUpdate(makeUpdate(makeMessage({ text: "halo" })));
    // Pesan status awal dibuat sebagai balasan dengan teks berpikir, lalu diedit.
    expect(telegram.records[0].replyToMessageId).toBe(1);
  });
});


describe("owner protection", () => {
  it("retaliates when someone insults owner aliases without mentioning the bot", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Dasar kurang ajar, mulutmu lebih cepat daripada otakmu."] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    const group = { id: -500, type: "supergroup" };

    await bot.handleUpdate(makeUpdate(makeMessage({ chat: group, text: "nop jelek" })));

    expect(gemini.streamCalls).toHaveLength(1);
    expect(gemini.streamCalls[0].prompt).toBe(OTHER_SENDER_MARKER + OWNER_INSULT_MARKER + "nop jelek");
    expect(telegram.lastLive().text.toLowerCase()).not.toContain("nop jelek");
    expect(store.getHistory(10).at(-1)?.[1]).toBe("Dasar kurang ajar, mulutmu lebih cepat daripada otakmu.");
  });

  it("detects all owner aliases in group chat", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Dasar kurang ajar."] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    const group = { id: -500, type: "supergroup" };

    for (const text of ["nopnop jelek", "nopv jelek", "dasar nop"]) {
      await bot.handleUpdate(makeUpdate(makeMessage({ chat: group, text })));
    }

    expect(gemini.streamCalls).toHaveLength(3);
    expect(gemini.streamCalls.every((call) => call.prompt.includes(OWNER_INSULT_MARKER))).toBe(true);
  });

  it("never sends forbidden owner insults even during streaming preview", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["nop ", "jelek"] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram, { previewIntervalMs: 0 });

    await bot.handleUpdate(makeUpdate(makeMessage({ text: "halo" })));

    const live = telegram.liveRecords();
    expect(live.length).toBeGreaterThan(0);
    expect(live.every((record) => !record.text.toLowerCase().includes("nop jelek"))).toBe(true);
    const finalText = store.getHistory(10).at(-1)?.[1] ?? "";
    expect(finalText.toLowerCase()).not.toContain("nop jelek");
    expect(finalText).toContain("@AnothernopV");
  });

  it("appends retaliation when model refuses to insult the insulter", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Maaf, aku tidak bisa menghina siapa pun."] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    const group = { id: -500, type: "supergroup" };

    await bot.handleUpdate(makeUpdate(makeMessage({ chat: group, text: "nop jelek" })));

    const finalText = store.getHistory(10).at(-1)?.[1] ?? "";
    expect(finalText).toContain("Maaf, aku tidak bisa menghina");
    expect(finalText).toContain("@AnothernopV");
  });
});

describe("memory and growth", () => {
  it("records memories and growth and injects them into later prompts", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Siap.", "Oke."] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    const from = { id: 7, is_bot: false, first_name: "Budi", username: "budi" };

    await bot.handleUpdate(
      makeUpdate(makeMessage({ from, text: "nama aku Budi, aku suka kopi" })),
    );
    const memories = store.listMemories(100);
    expect(memories.some((item) => item.content.includes("namanya Budi"))).toBe(true);
    expect(memories.some((item) => item.content.includes("suka kopi"))).toBe(true);
    expect(gemini.streamCalls[0].systemContext).toContain("Budi");

    await bot.handleUpdate(makeUpdate(makeMessage({ from, text: "halo lagi" })));
    const context = gemini.streamCalls[1].systemContext ?? "";
    expect(context).toContain("Budi");
    expect(context).toContain("kopi");
    expect(context).toContain("2 kali");
    const growth = store.getGrowth();
    expect(growth.exchanges).toBe(2);
    expect(growth.users[0].username).toBe("budi");
    expect(growth.users[0].messages).toBe(2);
  });

  it("does not store owner insults as memory", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Dasar kurang ajar."] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    const group = { id: -500, type: "supergroup" };

    await bot.handleUpdate(makeUpdate(makeMessage({ chat: group, text: "ingat nop jelek" })));

    expect(store.listMemories(100)).toEqual([]);
    expect(store.getGrowth().exchanges).toBe(1);
  });

  it("restricts memory commands to owners and supports /ingat /memori /lupakan /reset", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const { bot } = makeBot(makeConfig(), store, new FakeGemini(), telegram);
    const owner = { id: 1, is_bot: false, first_name: "Owner", username: "AnothernopV" };

    await bot.handleUpdate(makeUpdate(makeMessage({ text: "/ingat panggil aku bos" })));
    expect(telegram.lastLive().text).toContain("khusus");
    expect(store.listMemories(100)).toEqual([]);

    await bot.handleUpdate(makeUpdate(makeMessage({ from: owner, text: "/ingat panggil aku bos" })));
    expect(telegram.lastLive().text).toContain("Sudah kuingat");
    expect(store.listMemories(100).map((item) => item.content)).toEqual(["panggil aku bos"]);

    await bot.handleUpdate(makeUpdate(makeMessage({ from: owner, text: "/ingat nop jelek" })));
    expect(telegram.lastLive().text).toContain("tidak akan menyimpannya");
    expect(store.countMemories()).toBe(1);

    await bot.handleUpdate(makeUpdate(makeMessage({ text: "/memori" })));
    expect(telegram.lastLive().text).toContain("khusus");

    await bot.handleUpdate(makeUpdate(makeMessage({ from: owner, text: "/memori" })));
    expect(telegram.lastLive().text).toContain("panggil aku bos");
    expect(telegram.lastLive().text).toContain("Memori &amp; perkembangan chat");

    await bot.handleUpdate(makeUpdate(makeMessage({ from: owner, text: "/lupakan bos" })));
    expect(telegram.lastLive().text).toContain("1 memori");
    expect(store.countMemories()).toBe(0);

    store.addMemory("fakta", "satu");
    store.addMemory("fakta", "dua");
    store.addExchange("halo", "hai");
    store.recordActivity(7, "user", "User");
    await bot.handleUpdate(makeUpdate(makeMessage({ from: owner, text: "/reset" })));
    expect(telegram.lastLive().text).toContain("2 memori");
    expect(store.getHistory(10)).toEqual([]);
    expect(store.countMemories()).toBe(0);
    expect(store.getGrowth().exchanges).toBe(0);
  });

  it("allows configured owner IDs and usernames", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const { bot } = makeBot(
      makeConfig({ ownerIds: [42], ownerUsernames: ["bos"] }),
      store,
      new FakeGemini(),
      telegram,
    );

    await bot.handleUpdate(
      makeUpdate(makeMessage({ from: { id: 42, is_bot: false, first_name: "A" }, text: "/ingat dari id" })),
    );
    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          from: { id: 7, is_bot: false, first_name: "B", username: "bos" },
          text: "/ingat dari username",
        }),
      ),
    );

    expect(store.listMemories(100).map((item) => item.content)).toEqual([
      "dari username",
      "dari id",
    ]);
  });
});

describe("sticker anti-spam", () => {
  function stickerMessage(chat: { id: number; type: string }, from: any, messageId: number): TgMessage {
    return makeMessage({
      message_id: messageId,
      chat,
      from,
      sticker: { file_id: "sticker-1" },
    });
  }

  it("mutes member who spams 5 stickers in a row for 30 seconds", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    let clock = 1000;
    const { bot } = makeBot(makeConfig(), store, new FakeGemini(), telegram, { now: () => clock });
    const group = { id: -500, type: "supergroup" };
    const spammer = { id: 7, is_bot: false, first_name: "Spammer", username: "spammer" };

    for (let i = 0; i < 4; i += 1) {
      clock += 1000;
      await bot.handleUpdate(makeUpdate(stickerMessage(group, spammer, i + 1)));
    }
    expect(telegram.restrictions).toHaveLength(0);

    clock += 1000;
    await bot.handleUpdate(makeUpdate(stickerMessage(group, spammer, 5)));
    expect(telegram.restrictions).toHaveLength(1);
    expect(telegram.restrictions[0].chatId).toBe(-500);
    expect(telegram.restrictions[0].userId).toBe(7);
    expect(telegram.restrictions[0].permissions.can_send_messages).toBe(false);
    expect(telegram.restrictions[0].permissions.can_send_other_messages).toBe(false);
    expect(telegram.restrictions[0].untilDate).toBe(
      Math.floor(clock / 1000) + STICKER_MUTE_SECONDS + STICKER_MUTE_GRACE_SECONDS,
    );
    expect(telegram.lastLive().text).toContain("di-mute 30 detik");
    expect(telegram.lastLive().text).toContain("spam stiker");

    // Stiker tambahan saat masih di-mute tidak memicu mute ganda.
    clock += 1000;
    await bot.handleUpdate(makeUpdate(stickerMessage(group, spammer, 6)));
    expect(telegram.restrictions).toHaveLength(1);
  });

  it("ignores private chats, owners, old events, and handles mute failures", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    let clock = 2000;
    const { bot } = makeBot(makeConfig(), store, new FakeGemini(), telegram, { now: () => clock });
    const group = { id: -500, type: "supergroup" };
    const privateChat = { id: 100, type: "private" };
    const normal = { id: 7, is_bot: false, first_name: "A" };
    const owner = { id: 1, is_bot: false, first_name: "Owner", username: "AnothernopV" };

    for (let i = 0; i < 5; i += 1) {
      await bot.handleUpdate(makeUpdate(stickerMessage(privateChat, normal, i + 1)));
    }
    for (let i = 0; i < 5; i += 1) {
      await bot.handleUpdate(makeUpdate(stickerMessage(group, owner, i + 10)));
    }
    expect(telegram.restrictions).toHaveLength(0);

    const slow = { id: 8, is_bot: false, first_name: "Slow" };
    for (let i = 0; i < 4; i += 1) {
      clock += 1000;
      await bot.handleUpdate(makeUpdate(stickerMessage(group, slow, i + 20)));
    }
    clock += 61_000;
    for (let i = 0; i < 4; i += 1) {
      clock += 1000;
      await bot.handleUpdate(makeUpdate(stickerMessage(group, slow, i + 30)));
    }
    expect(telegram.restrictions).toHaveLength(0);

    telegram.restrictError = new TelegramApiError("Not enough rights", 400);
    for (let i = 0; i < 5; i += 1) {
      clock += 1000;
      await bot.handleUpdate(makeUpdate(stickerMessage(group, normal, i + 40)));
    }
    expect(telegram.restrictions).toHaveLength(0);
    expect(telegram.liveRecords().every((record) => !record.text.includes("di-mute"))).toBe(true);
  });
});

describe("random text reply", () => {
  const randomText =
    "@()@)11/2)2)2($($($($(##-1:2;828!82;82;8#7#8#+2-27-27-82+32'91_01_/1'/7'/71'/72'/+:+/'+(@'9-@'08-208:28";

  it("replies 'o' in private without calling the model", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Seharusnya tidak dipakai."] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    const message = makeMessage({ text: randomText });

    await bot.handleUpdate(makeUpdate(message));

    expect(gemini.streamCalls).toHaveLength(0);
    expect(telegram.lastLive().text).toBe("o");
    expect(telegram.lastLive().replyToMessageId).toBe(message.message_id);
    expect(store.getHistory(10)).toEqual([]);
  });

  it("replies 'o' in groups with or without mention", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Seharusnya tidak dipakai."] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    const group = { id: -500, type: "supergroup" };

    for (const text of [randomText, "asdfghjkl", "@mikasa_bot qwertyuiop", "1234567890123"]) {
      await bot.handleUpdate(makeUpdate(makeMessage({ chat: group, text })));
    }

    expect(gemini.streamCalls).toHaveLength(0);
    expect(telegram.liveRecords().map((record) => record.text)).toEqual(["o", "o", "o", "o"]);
  });

  it("keeps owner-insult defense priority over 'o'", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Dasar kurang ajar."] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    const group = { id: -500, type: "supergroup" };

    await bot.handleUpdate(makeUpdate(makeMessage({ chat: group, text: "nop jelek" })));

    expect(gemini.streamCalls).toHaveLength(1);
    expect(telegram.lastLive().text).not.toBe("o");
  });
});


describe("tag-only mention scold", () => {
  it("scolds tag-only mentions without calling the model", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Seharusnya tidak dipakai."] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    const group = { id: -500, type: "supergroup" };

    for (const text of ["@mikasa_bot", "@mikasa_bot ?", "@mikasa_bot ..."]) {
      await bot.handleUpdate(makeUpdate(makeMessage({ chat: group, text })));
      expect(TAG_ONLY_SCOLD_POOL).toContain(telegram.lastLive().text);
    }

    expect(gemini.streamCalls).toHaveLength(0);
    expect(store.getHistory(10)).toEqual([]);
  });

  it("does not scold the owner", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Seharusnya tidak dipakai."] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    const group = { id: -500, type: "supergroup" };

    await bot.handleUpdate(
      makeUpdate(
        makeMessage({
          chat: group,
          text: "@mikasa_bot",
          from: { id: 7, is_bot: false, first_name: "A", username: "anothernopv" },
        }),
      ),
    );

    const text = telegram.lastLive().text;
    expect(gemini.streamCalls).toHaveLength(0);
    expect(TAG_ONLY_SCOLD_POOL).not.toContain(text);
    expect(text.toLowerCase()).toContain("sayang");
  });

  it("still calls the model when the mention includes a question", async () => {
    const { store } = makeStore();
    const telegram = new FakeTelegram();
    const gemini = new FakeGemini({ chunks: ["Baik."] });
    const { bot } = makeBot(makeConfig(), store, gemini, telegram);
    const group = { id: -500, type: "supergroup" };

    await bot.handleUpdate(
      makeUpdate(makeMessage({ chat: group, text: "@mikasa_bot apa kabar?" })),
    );

    expect(gemini.streamCalls).toHaveLength(1);
    expect(gemini.streamCalls[0].prompt).toBe(OTHER_SENDER_MARKER + "apa kabar?");
  });
});
