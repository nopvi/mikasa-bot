// Klien Telegram Bot API berbasis fetch (tanpa dependensi SDK).

import type { TgChatMember, TgFile, TgMessage, TgUser } from "./types";

export class TelegramApiError extends Error {
  readonly errorCode: number;
  readonly description: string;
  readonly retryAfter?: number;

  constructor(description: string, errorCode = 0, retryAfter?: number) {
    super(description);
    this.name = "TelegramApiError";
    this.description = description;
    this.errorCode = errorCode;
    this.retryAfter = retryAfter;
  }
}

export interface SendMessageOptions {
  parseMode?: "HTML";
  replyToMessageId?: number;
  messageThreadId?: number;
}

export interface SendPhotoOptions {
  replyToMessageId?: number;
  messageThreadId?: number;
}

export interface TelegramApi {
  getMe(): Promise<TgUser>;
  sendMessage(chatId: number, text: string, opts?: SendMessageOptions): Promise<TgMessage>;
  editMessageText(
    chatId: number,
    messageId: number,
    text: string,
    opts?: { parseMode?: "HTML" },
  ): Promise<void>;
  deleteMessage(chatId: number, messageId: number): Promise<void>;
  sendChatAction(chatId: number, action: string): Promise<void>;
  sendPhoto(
    chatId: number,
    photo: { bytes: Uint8Array; filename: string; mimeType?: string },
    caption: string,
    opts?: SendPhotoOptions,
  ): Promise<TgMessage>;
  getFile(fileId: string): Promise<{ fileId: string; fileSize?: number; filePath?: string }>;
  downloadFile(filePath: string): Promise<Uint8Array>;
  getChatMember(chatId: number, userId: number): Promise<{ status: string }>;
  restrictChatMember(
    chatId: number,
    userId: number,
    permissions: Record<string, boolean>,
    untilDate: number,
  ): Promise<void>;
}

export interface TelegramClientOptions {
  token: string;
  apiBase: string;
  fetchImpl?: typeof fetch;
}

export class TelegramClient implements TelegramApi {
  private readonly token: string;
  private readonly apiBase: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: TelegramClientOptions) {
    this.token = opts.token;
    this.apiBase = opts.apiBase.replace(/\/+$/, "");
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  private async parseResponse(response: Response): Promise<unknown> {
    let data: Record<string, any> | null = null;
    try {
      data = (await response.json()) as Record<string, any>;
    } catch {
      throw new TelegramApiError(`HTTP ${response.status}`, response.status);
    }
    if (!data || data.ok !== true) {
      const description =
        typeof data?.description === "string" && data.description ? data.description : `HTTP ${response.status}`;
      const code = typeof data?.error_code === "number" ? data.error_code : response.status;
      const retry = data?.parameters?.retry_after;
      throw new TelegramApiError(description, code, typeof retry === "number" ? retry : undefined);
    }
    return data.result;
  }

  async callApi(method: string, payload: Record<string, unknown> = {}): Promise<unknown> {
    const url = `${this.apiBase}/bot${this.token}/${method}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (exc) {
      throw new TelegramApiError(`network error: ${String(exc)}`, 0);
    }
    return this.parseResponse(response);
  }

  private async callForm(method: string, form: FormData): Promise<unknown> {
    const url = `${this.apiBase}/bot${this.token}/${method}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, { method: "POST", body: form });
    } catch (exc) {
      throw new TelegramApiError(`network error: ${String(exc)}`, 0);
    }
    return this.parseResponse(response);
  }

  async getMe(): Promise<TgUser> {
    return (await this.callApi("getMe")) as TgUser;
  }

  async sendMessage(chatId: number, text: string, opts: SendMessageOptions = {}): Promise<TgMessage> {
    const payload: Record<string, unknown> = { chat_id: chatId, text };
    if (opts.parseMode) payload.parse_mode = opts.parseMode;
    if (opts.replyToMessageId !== undefined) {
      payload.reply_parameters = {
        message_id: opts.replyToMessageId,
        allow_sending_without_reply: true,
      };
    }
    if (opts.messageThreadId !== undefined) payload.message_thread_id = opts.messageThreadId;
    return (await this.callApi("sendMessage", payload)) as TgMessage;
  }

  async editMessageText(
    chatId: number,
    messageId: number,
    text: string,
    opts: { parseMode?: "HTML" } = {},
  ): Promise<void> {
    const payload: Record<string, unknown> = { chat_id: chatId, message_id: messageId, text };
    if (opts.parseMode) payload.parse_mode = opts.parseMode;
    await this.callApi("editMessageText", payload);
  }

  async deleteMessage(chatId: number, messageId: number): Promise<void> {
    await this.callApi("deleteMessage", { chat_id: chatId, message_id: messageId });
  }

  async sendChatAction(chatId: number, action: string): Promise<void> {
    await this.callApi("sendChatAction", { chat_id: chatId, action });
  }

  async sendPhoto(
    chatId: number,
    photo: { bytes: Uint8Array; filename: string; mimeType?: string },
    caption: string,
    opts: SendPhotoOptions = {},
  ): Promise<TgMessage> {
    const lower = photo.filename.toLowerCase();
    const inferredMime = lower.endsWith(".png")
      ? "image/png"
      : lower.endsWith(".webp")
        ? "image/webp"
        : lower.endsWith(".gif")
          ? "image/gif"
          : "image/jpeg";
    const mime = photo.mimeType || inferredMime;
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("photo", new Blob([photo.bytes], { type: mime }), photo.filename);
    if (caption) form.append("caption", caption);
    if (opts.replyToMessageId !== undefined) {
      form.append(
        "reply_parameters",
        JSON.stringify({ message_id: opts.replyToMessageId, allow_sending_without_reply: true }),
      );
    }
    if (opts.messageThreadId !== undefined) {
      form.append("message_thread_id", String(opts.messageThreadId));
    }
    return (await this.callForm("sendPhoto", form)) as TgMessage;
  }

  async getFile(fileId: string): Promise<{ fileId: string; fileSize?: number; filePath?: string }> {
    const result = (await this.callApi("getFile", { file_id: fileId })) as TgFile;
    return { fileId: result.file_id, fileSize: result.file_size, filePath: result.file_path };
  }

  async downloadFile(filePath: string): Promise<Uint8Array> {
    const encodedPath = filePath
      .split("/")
      .map((part) => encodeURIComponent(part))
      .join("/");
    const url = `${this.apiBase}/file/bot${this.token}/${encodedPath}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url);
    } catch (exc) {
      throw new TelegramApiError(`network error: ${String(exc)}`, 0);
    }
    if (!response.ok) throw new TelegramApiError(`HTTP ${response.status}`, response.status);
    try {
      return new Uint8Array(await response.arrayBuffer());
    } catch {
      throw new TelegramApiError("download failed", 0);
    }
  }

  async getChatMember(chatId: number, userId: number): Promise<{ status: string }> {
    const result = (await this.callApi("getChatMember", { chat_id: chatId, user_id: userId })) as TgChatMember;
    return { status: String(result?.status ?? "left") };
  }

  async restrictChatMember(
    chatId: number,
    userId: number,
    permissions: Record<string, boolean>,
    untilDate: number,
  ): Promise<void> {
    await this.callApi("restrictChatMember", {
      chat_id: chatId,
      user_id: userId,
      permissions,
      until_date: untilDate,
    });
  }
}
