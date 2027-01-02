// Utilitas pengujian: SQLite in-memory, fake Telegram/Gemini, dan pembuat pesan.

import { DatabaseSync } from "node:sqlite";

import { loadConfig, type BotConfig, type RawEnv } from "../src/config";
import { GeminiError, type Attachment, type GeminiApi, type ImageResult, type StreamReplyOptions } from "../src/gemini";
import { MikasaBot } from "../src/handlers";
import { ChatStore, type SqlCursorLike, type SqlStorageLike } from "../src/store";
import { TelegramApiError, type SendMessageOptions, type SendPhotoOptions, type TelegramApi } from "../src/telegram";
import type { TgMessage, TgUpdate, TgUser } from "../src/types";

export class SqliteStorage implements SqlStorageLike {
  readonly db: DatabaseSync;

  constructor() {
    this.db = new DatabaseSync(":memory:");
  }

  exec(query: string, ...bindings: unknown[]): SqlCursorLike {
    const stmt = this.db.prepare(query);
    const rows = stmt.all(...(bindings as Array<string | number | null>));
    return {
      toArray: () => rows,
      one: () => {
        if (!rows.length) throw new Error("no rows");
        return rows[0];
      },
    };
  }

  close(): void {
    this.db.close();
  }
}

export function makeStore(): { store: ChatStore; sql: SqliteStorage } {
  const sql = new SqliteStorage();
  return { store: new ChatStore(sql), sql };
}

export function baseEnv(overrides: RawEnv = {}): RawEnv {
  return {
    TELEGRAM_BOT_TOKEN: "123456789:AAFakeTokenForTests",
    GEMINI_API_KEY: "fake-gemini-key",
    ...overrides,
  };
}

export function makeConfig(overrides: Partial<BotConfig> = {}, envOverrides: RawEnv = {}): BotConfig {
  return { ...loadConfig(baseEnv(envOverrides)), cooldownSeconds: 0, ...overrides };
}

export interface MessageRecord {
  messageId: number;
  text: string;
  parseMode: string | null;
  deleted: boolean;
  chatId: number;
  edits: number;
  replyToMessageId: number | null;
  messageThreadId?: number;
}

export class FakeTelegram implements TelegramApi {
  nextId = 1;
  records: MessageRecord[] = [];
  actions: Array<{ chatId: number; action: string }> = [];
  photos: Array<{
    chatId: number;
    bytes: Uint8Array;
    filename: string;
    mimeType?: string;
    caption: string;
    opts?: SendPhotoOptions;
  }> = [];
  files = new Map<string, Uint8Array>();
  memberStatus = "member";
  editForbidden = false;
  failEditParseError = false;
  failNextSendMessage: TelegramApiError | null = null;
  getFileError: TelegramApiError | null = null;
  downloadError: TelegramApiError | null = null;
  deleted: number[] = [];
  getFileCalls: string[] = [];
  downloadCalls: string[] = [];
  restrictions: Array<{
    chatId: number;
    userId: number;
    permissions: Record<string, boolean>;
    untilDate: number;
  }> = [];
  restrictError: TelegramApiError | null = null;

  private readonly defaultBytes = new TextEncoder().encode("FILEDATA");

  allocId(): number {
    const id = this.nextId;
    this.nextId += 1;
    return id;
  }

  record(messageId: number): MessageRecord {
    const rec = this.records.find((item) => item.messageId === messageId);
    if (!rec) throw new Error(`pesan ${messageId} tidak ditemukan`);
    return rec;
  }

  liveRecords(): MessageRecord[] {
    return this.records.filter((rec) => !rec.deleted);
  }

  lastLive(): MessageRecord {
    const live = this.liveRecords();
    if (!live.length) throw new Error("tidak ada pesan aktif");
    return live[live.length - 1];
  }

  async getMe(): Promise<TgUser> {
    return { id: 999, is_bot: true, first_name: "Mikasa", username: "mikasa_bot" };
  }

  async sendMessage(chatId: number, text: string, opts: SendMessageOptions = {}): Promise<TgMessage> {
    if (this.failNextSendMessage) {
      const err = this.failNextSendMessage;
      this.failNextSendMessage = null;
      throw err;
    }
    const id = this.allocId();
    this.records.push({
      messageId: id,
      text,
      parseMode: opts.parseMode ?? null,
      deleted: false,
      chatId,
      edits: 0,
      replyToMessageId: opts.replyToMessageId ?? null,
      messageThreadId: opts.messageThreadId,
    });
    return {
      message_id: id,
      date: 0,
      chat: { id: chatId, type: chatId < 0 ? "supergroup" : "private" },
      text,
    };
  }

  async editMessageText(
    _chatId: number,
    messageId: number,
    text: string,
    opts: { parseMode?: "HTML" } = {},
  ): Promise<void> {
    const rec = this.record(messageId);
    if (this.editForbidden) throw new TelegramApiError("Message can't be edited", 400);
    if (this.failEditParseError && opts.parseMode) {
      this.failEditParseError = false;
      throw new TelegramApiError("Can't parse entities: Unsupported start tag", 400);
    }
    if (rec.text === text && rec.parseMode === (opts.parseMode ?? null)) {
      throw new TelegramApiError(
        "Message is not modified: specified new message content and reply markup are exactly the same",
        400,
      );
    }
    rec.text = text;
    rec.parseMode = opts.parseMode ?? null;
    rec.edits += 1;
  }

  async deleteMessage(_chatId: number, messageId: number): Promise<void> {
    this.record(messageId).deleted = true;
    this.deleted.push(messageId);
  }

  async sendChatAction(chatId: number, action: string): Promise<void> {
    this.actions.push({ chatId, action });
  }

  async sendPhoto(
    chatId: number,
    photo: { bytes: Uint8Array; filename: string; mimeType?: string },
    caption: string,
    opts: SendPhotoOptions = {},
  ): Promise<TgMessage> {
    this.photos.push({ chatId, ...photo, caption, opts });
    return this.sendMessage(chatId, `[foto] ${caption}`, {
      replyToMessageId: opts.replyToMessageId,
      messageThreadId: opts.messageThreadId,
    });
  }

  async getFile(fileId: string): Promise<{ fileId: string; fileSize?: number; filePath?: string }> {
    this.getFileCalls.push(fileId);
    if (this.getFileError) throw this.getFileError;
    const bytes = this.files.get(fileId) ?? this.defaultBytes;
    return { fileId, fileSize: bytes.byteLength, filePath: fileId };
  }

  async downloadFile(filePath: string): Promise<Uint8Array> {
    this.downloadCalls.push(filePath);
    if (this.downloadError) throw this.downloadError;
    return this.files.get(filePath) ?? this.defaultBytes;
  }

  async getChatMember(_chatId: number, _userId: number): Promise<{ status: string }> {
    return { status: this.memberStatus };
  }

  async restrictChatMember(
    chatId: number,
    userId: number,
    permissions: Record<string, boolean>,
    untilDate: number,
  ): Promise<void> {
    if (this.restrictError) {
      const err = this.restrictError;
      this.restrictError = null;
      throw err;
    }
    this.restrictions.push({ chatId, userId, permissions, untilDate });
  }
}

export interface FakeGeminiOptions {
  chunks?: string[];
  error?: GeminiError | null;
  imageResult?: ImageResult | null;
  imageError?: GeminiError | null;
}

export class FakeGemini implements GeminiApi {
  readonly chunks: string[];
  readonly error: GeminiError | null;
  readonly imageResult: ImageResult | null;
  readonly imageError: GeminiError | null;
  readonly streamCalls: StreamReplyOptions[] = [];
  readonly imageCalls: Array<{ prompt: string; reference?: Attachment | null }> = [];

  constructor(opts: FakeGeminiOptions = {}) {
    this.chunks = opts.chunks ?? [];
    this.error = opts.error ?? null;
    this.imageResult = opts.imageResult ?? null;
    this.imageError = opts.imageError ?? null;
  }

  async *streamReply(options: StreamReplyOptions): AsyncGenerator<string, void, unknown> {
    this.streamCalls.push(options);
    for (const chunk of this.chunks) yield chunk;
    if (this.error) throw this.error;
  }

  async generateImage(options: { prompt: string; reference?: Attachment | null }): Promise<ImageResult> {
    this.imageCalls.push(options);
    if (this.imageError) throw this.imageError;
    if (!this.imageResult) throw new Error("imageResult belum diatur pada FakeGemini");
    return this.imageResult;
  }
}

export const BOT_ID = 999;
export const BOT_USERNAME = "mikasa_bot";

export function makeBot(
  config: BotConfig,
  store: ChatStore,
  gemini: FakeGemini = new FakeGemini(),
  telegram: FakeTelegram = new FakeTelegram(),
  options: { now?: () => number; previewIntervalMs?: number; maxPreviewCalls?: number } = {},
): { bot: MikasaBot; gemini: FakeGemini; telegram: FakeTelegram } {
  const bot = new MikasaBot(config, store, gemini, telegram, {
    botId: BOT_ID,
    botUsername: BOT_USERNAME,
    sleep: async () => {},
    now: options.now ?? (() => 0),
    previewIntervalMs: options.previewIntervalMs ?? 0,
    maxPreviewCalls: options.maxPreviewCalls,
  });
  return { bot, gemini, telegram };
}

export interface MakeMessageOptions extends Partial<Omit<TgMessage, "text">> {
  text?: string | null;
}

export function makeMessage(options: MakeMessageOptions = {}): TgMessage {
  const { text, chat, from, ...rest } = options;
  const message: TgMessage = {
    message_id: 1,
    date: 0,
    chat: chat ?? { id: 100, type: "private" },
    from: from === undefined ? { id: 7, is_bot: false, first_name: "A" } : from,
    ...rest,
  };
  if (typeof text === "string") message.text = text;
  return message;
}

export function makeUpdate(message: TgMessage, updateId = 1): TgUpdate {
  return { update_id: updateId, message };
}

export function decode(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

export function encode(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}
