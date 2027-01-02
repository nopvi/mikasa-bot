// Klien Gemini REST (streaming SSE + pembuatan gambar) untuk Cloudflare Workers.

import type { BotConfig } from "./config";
import type { HistoryEntry } from "./store";

export interface Attachment {
  // Base64 tanpa prefix data URL.
  data: string;
  mimeType: string;
}

export interface ImageResult {
  image: string; // base64
  mimeType: string;
  text: string;
}

export class GeminiError extends Error {
  readonly userMessage: string;
  readonly detail: string;

  constructor(userMessage: string, detail = "") {
    super(detail || userMessage);
    this.name = new.target.name;
    this.userMessage = userMessage;
    this.detail = detail;
  }
}

export class GeminiRateLimitError extends GeminiError {}
export class GeminiAuthError extends GeminiError {}
export class GeminiModelError extends GeminiError {}
export class GeminiBlockedError extends GeminiError {}
export class GeminiImageError extends GeminiError {}

export interface StreamReplyOptions {
  model: string;
  history: HistoryEntry[];
  prompt: string;
  attachments?: Attachment[];
  systemContext?: string;
}

export interface GeminiApi {
  streamReply(options: StreamReplyOptions): AsyncGenerator<string, void, unknown>;
  generateImage(options: { prompt: string; reference?: Attachment | null }): Promise<ImageResult>;
}

const BLOCKED_FINISH_REASONS = new Set([
  "SAFETY",
  "PROHIBITED_CONTENT",
  "RECITATION",
  "BLOCKLIST",
  "IMAGE_SAFETY",
  "IMAGE_PROHIBITED_CONTENT",
]);

function isApiKeyRejected(code: number, message: string): boolean {
  return (
    code === 401 ||
    (message.includes("api key") && ["not valid", "invalid", "expired"].some((needle) => message.includes(needle)))
  );
}

function modelPath(model: string): string {
  const clean = model.startsWith("models/") ? model.slice("models/".length) : model;
  return encodeURIComponent(clean);
}

export class GeminiClient implements GeminiApi {
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly config: BotConfig,
    opts: { fetchImpl?: typeof fetch } = {},
  ) {
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  // ------------------------------------------------------------------ config
  systemInstruction(now: Date = new Date(), systemContext = ""): string {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: this.config.timezone,
      weekday: "long",
      day: "2-digit",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
    const stamp = `${pick("weekday")}, ${pick("day")} ${pick("month")} ${pick("year")}, ${pick("hour")}:${pick("minute")}`;
    const base = `${this.config.systemPrompt}\n\nKonteks waktu saat ini: ${stamp} (${this.config.timezone}).`;
    const extra = systemContext.trim();
    return extra ? `${base}\n\n${extra}` : base;
  }

  private buildChatBody(
    model: string,
    contents: unknown[],
    systemContext?: string,
  ): Record<string, unknown> {
    const generationConfig: Record<string, unknown> = {};
    if (this.config.maxOutputTokens) generationConfig.maxOutputTokens = this.config.maxOutputTokens;
    if (this.config.thinkingLevel) {
      generationConfig.thinkingConfig = { thinkingLevel: this.config.thinkingLevel.toUpperCase() };
    }
    const body: Record<string, unknown> = {
      contents,
      systemInstruction: { parts: [{ text: this.systemInstruction(new Date(), systemContext) }] },
    };
    if (Object.keys(generationConfig).length) body.generationConfig = generationConfig;
    if (this.config.enableGoogleSearch && model !== this.config.imageModel) {
      body.tools = [{ googleSearch: {} }];
    }
    return body;
  }

  private buildContents(history: HistoryEntry[], prompt: string, attachments?: Attachment[]): unknown[] {
    const contents: unknown[] = [];
    for (const [role, text] of history) {
      if (!text || !text.trim()) continue;
      contents.push({ role: role === "user" ? "user" : "model", parts: [{ text }] });
    }
    const parts: unknown[] = [];
    for (const attachment of attachments ?? []) {
      parts.push({ inlineData: { mimeType: attachment.mimeType, data: attachment.data } });
    }
    parts.push({ text: prompt });
    contents.push({ role: "user", parts });
    return contents;
  }

  private headers(): Record<string, string> {
    return {
      "content-type": "application/json",
      "x-goog-api-key": this.config.geminiApiKey,
    };
  }

  private timeoutController(): { controller: AbortController; timer: ReturnType<typeof setTimeout> } {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      Math.max(1, this.config.requestTimeoutSeconds * 1000),
    );
    return { controller, timer };
  }

  // ------------------------------------------------------------------- chat
  async *streamReply(options: StreamReplyOptions): AsyncGenerator<string, void, unknown> {
    const { model, history, prompt, attachments } = options;
    const body = this.buildChatBody(
      model,
      this.buildContents(history, prompt, attachments),
      options.systemContext,
    );
    const url = `${this.config.geminiApiBase}/v1beta/models/${modelPath(model)}:streamGenerateContent?alt=sse`;
    const { controller, timer } = this.timeoutController();

    let produced = false;
    let finishReason = "";
    let blockReason = "";

    const processPayload = (payload: string): string[] => {
      if (!payload || payload === "[DONE]") return [];
      let parsed: unknown;
      try {
        parsed = JSON.parse(payload);
      } catch {
        return [];
      }
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const texts: string[] = [];
      for (const item of items as Array<Record<string, any>>) {
        const feedback = item?.promptFeedback;
        if (feedback?.blockReason) blockReason = String(feedback.blockReason);
        const candidate = (item?.candidates ?? [])[0];
        if (candidate?.finishReason) finishReason = String(candidate.finishReason);
        for (const part of candidate?.content?.parts ?? []) {
          if (part?.thought) continue;
          if (typeof part?.text === "string" && part.text) texts.push(part.text);
        }
      }
      return texts;
    };

    try {
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method: "POST",
          headers: this.headers(),
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (exc) {
        throw this.translateException(exc, model, false);
      }
      if (!response.ok) {
        const info = await readApiError(response);
        throw this.translateHttpError(response.status, info.apiStatus, info.message, model, false);
      }

      try {
        if (!response.body) {
          const text = await response.text();
          for (const payload of ssePayloads(text, true)) {
            for (const excerpt of processPayload(payload)) {
              produced = true;
              yield excerpt;
            }
          }
        } else {
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let raw = "";
          let finished = false;

          const drainEvents = (): string[] => {
            const texts: string[] = [];
            while (true) {
              // Pemisah event SSE: baris kosong (CRLF atau LF).
              const separator = /\r?\n\r?\n/.exec(raw);
              if (!separator || separator.index === undefined) break;
              const event = raw.slice(0, separator.index);
              raw = raw.slice(separator.index + separator[0].length);
              for (const payload of ssePayloads(event, false)) {
                texts.push(...processPayload(payload));
              }
            }
            return texts;
          };

          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) {
                finished = true;
                break;
              }
              raw += decoder.decode(value, { stream: true });
              for (const excerpt of drainEvents()) {
                produced = true;
                yield excerpt;
              }
            }
            raw += decoder.decode();
            for (const excerpt of drainEvents()) {
              produced = true;
              yield excerpt;
            }
            if (raw.trim()) {
              for (const payload of ssePayloads(raw, true)) {
                for (const excerpt of processPayload(payload)) {
                  produced = true;
                  yield excerpt;
                }
              }
            }
          } finally {
            if (!finished) {
              try {
                await reader.cancel();
              } catch {
                // Abaikan: stream memang sedang dibatalkan.
              }
            }
          }
        }
      } catch (exc) {
        if (exc instanceof GeminiError) throw exc;
        throw this.translateException(exc, model, false);
      }
    } finally {
      clearTimeout(timer);
    }

    if (!produced) {
      if (blockReason || BLOCKED_FINISH_REASONS.has(finishReason)) {
        throw new GeminiBlockedError(
          "Maaf, permintaan atau jawabannya ditolak oleh filter keamanan Gemini. " +
            "Coba ubah pertanyaanmu ya.",
        );
      }
      throw new GeminiError("Mikasa tidak menerima jawaban dari Gemini. Coba kirim ulang pesanmu ya.");
    }
  }

  // ------------------------------------------------------------------ image
  async generateImage(options: { prompt: string; reference?: Attachment | null }): Promise<ImageResult> {
    const model = this.config.imageModel;
    const parts: unknown[] = [];
    if (options.reference) {
      parts.push({ inlineData: { mimeType: options.reference.mimeType, data: options.reference.data } });
    }
    parts.push({ text: options.prompt });
    const body = {
      contents: [{ role: "user", parts }],
      generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
    };
    const url = `${this.config.geminiApiBase}/v1beta/models/${modelPath(model)}:generateContent`;
    const { controller, timer } = this.timeoutController();

    let data: Record<string, any>;
    try {
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          method: "POST",
          headers: this.headers(),
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (exc) {
        throw this.translateException(exc, model, true);
      }
      if (!response.ok) {
        const info = await readApiError(response);
        throw this.translateHttpError(response.status, info.apiStatus, info.message, model, true);
      }
      try {
        data = (await response.json()) as Record<string, any>;
      } catch (exc) {
        throw this.translateException(exc, model, true);
      }
    } finally {
      clearTimeout(timer);
    }

    let image: string | null = null;
    let mimeType = "image/png";
    const texts: string[] = [];
    const blockReason = data?.promptFeedback?.blockReason;
    let finishReason = "";
    const candidate = (data?.candidates ?? [])[0];
    if (candidate?.finishReason) finishReason = String(candidate.finishReason);
    for (const part of candidate?.content?.parts ?? []) {
      const inline = part?.inlineData;
      if (inline?.data && image === null) {
        const partMime = typeof inline.mimeType === "string" && inline.mimeType ? inline.mimeType : "image/png";
        if (partMime.startsWith("image/")) {
          image = String(inline.data);
          mimeType = partMime;
        }
      }
      if (typeof part?.text === "string" && part.text && !part?.thought) texts.push(part.text);
    }

    if (image === null) {
      if (blockReason || BLOCKED_FINISH_REASONS.has(finishReason)) {
        throw new GeminiBlockedError(
          "Maaf, permintaan gambar ini ditolak oleh filter keamanan Gemini. " +
            "Coba ubah deskripsinya ya.",
        );
      }
      const detail = texts
        .map((text) => text.trim())
        .filter(Boolean)
        .join(" ");
      if (detail) {
        throw new GeminiImageError(`Gambar tidak jadi dibuat: ${detail.slice(0, 300)}`, detail);
      }
      throw new GeminiImageError(
        "Model gambar tidak mengembalikan gambar. Coba ubah deskripsi atau ganti model gambar lewat IMAGE_MODEL.",
        "no inline image data in response",
      );
    }

    return {
      image,
      mimeType,
      text: texts
        .map((text) => text.trim())
        .filter(Boolean)
        .join("\n"),
    };
  }

  // ------------------------------------------------------------------ error
  translateHttpError(
    code: number,
    apiStatusRaw: string,
    messageRaw: string,
    model: string,
    image: boolean,
  ): GeminiError {
    const status = apiStatusRaw.toUpperCase();
    const message = messageRaw.toLowerCase();
    const detail = `code=${code} status=${apiStatusRaw} message=${messageRaw}`;
    console.warn(`[mikasa] Gemini API error (model=${model}, image=${image}): ${detail}`);

    if (status === "RESOURCE_EXHAUSTED" || code === 429) {
      if (image) {
        return new GeminiImageError(
          "Kuota model gambar sedang habis atau belum tersedia untuk API key ini " +
            "(model gambar Gemini umumnya butuh billing aktif). " +
            "Coba lagi nanti atau ganti IMAGE_MODEL di variabel Worker ya.",
          detail,
        );
      }
      return new GeminiRateLimitError(
        "Mikasa lagi kebanjiran permintaan (kena rate limit Gemini). Tunggu sebentar lalu coba lagi ya.",
        detail,
      );
    }

    if (isApiKeyRejected(code, message)) {
      return new GeminiAuthError(
        "API key Gemini ditolak. Periksa kembali GEMINI_API_KEY di secret Worker ya.",
        detail,
      );
    }

    if (status === "NOT_FOUND" || code === 404) {
      if (image) {
        return new GeminiImageError(
          `Model gambar ${model} tidak ditemukan atau tidak tersedia untuk API key ini. ` +
            "Ganti IMAGE_MODEL di variabel Worker (misalnya gemini-3.1-flash-image).",
          detail,
        );
      }
      return new GeminiModelError(
        `Model ${model} tidak ditemukan atau tidak tersedia untuk API key ini.`,
        detail,
      );
    }

    if (["billing", "paid tier", "free tier"].some((needle) => message.includes(needle))) {
      if (image) {
        return new GeminiImageError(
          `Model gambar ${model} butuh billing aktif di project Gemini kamu. ` +
            "Aktifkan billing atau ganti IMAGE_MODEL ya.",
          detail,
        );
      }
      return new GeminiModelError(
        `Model ${model} tidak bisa dipakai untuk API key ini.`,
        detail,
      );
    }

    if (code === 401 || code === 403 || status === "UNAUTHENTICATED" || status === "PERMISSION_DENIED") {
      if (image) {
        return new GeminiImageError(
          `API key ini tidak punya akses ke model gambar ${model}. ` +
            "Periksa izin/billing project Gemini atau ganti IMAGE_MODEL ya.",
          detail,
        );
      }
      return new GeminiAuthError(
        `API key Gemini tidak punya akses ke model ${model}. ` +
          "Periksa pengaturan API key/billing di Worker ya.",
        detail,
      );
    }

    if (code === 400 || status === "INVALID_ARGUMENT" || status === "FAILED_PRECONDITION") {
      if (image) {
        return new GeminiImageError(
          "Permintaan gambar ditolak Gemini (format atau deskripsi tidak didukung). " +
            "Coba ubah deskripsinya ya.",
          detail,
        );
      }
      return new GeminiError("Permintaan ditolak oleh Gemini. Coba ubah atau perpendek pesanmu ya.", detail);
    }

    if (code >= 500 || status === "UNAVAILABLE" || status === "INTERNAL" || status === "DEADLINE_EXCEEDED") {
      return new GeminiError("Server Gemini sedang sibuk atau bermasalah. Coba lagi beberapa saat lagi ya.", detail);
    }

    return new GeminiError("Terjadi kendala saat menghubungi Gemini. Coba lagi beberapa saat lagi ya.", detail);
  }

  translateException(exc: unknown, model: string, image: boolean): GeminiError {
    if (exc instanceof GeminiError) return exc;
    const name = (exc as { name?: string } | null)?.name ?? "";
    if (name === "AbortError" || name === "TimeoutError") {
      return new GeminiError("Gemini terlalu lama merespons (timeout). Coba lagi ya.", String(exc));
    }
    if (exc instanceof TypeError) {
      return new GeminiError(
        "Koneksi ke Gemini sedang bermasalah. Coba lagi beberapa saat lagi ya.",
        String(exc),
      );
    }
    console.warn(`[mikasa] Gemini error (model=${model}, image=${image}): ${String(exc)}`);
    return new GeminiError("Terjadi kendala tak terduga saat menghubungi Gemini. Coba lagi ya.", String(exc));
  }
}

async function readApiError(response: Response): Promise<{ apiStatus: string; message: string }> {
  try {
    const data = (await response.json()) as Record<string, any>;
    const err = data?.error ?? data;
    return {
      apiStatus: typeof err?.status === "string" ? err.status : "",
      message: typeof err?.message === "string" && err.message ? err.message : `HTTP ${response.status}`,
    };
  } catch {
    return { apiStatus: "", message: `HTTP ${response.status}` };
  }
}

function ssePayloads(text: string, tail: boolean): string[] {
  // Ambil payload dari blok SSE (`data: ...`), atau JSON biasa bila bukan SSE.
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const payloads: string[] = [];
  let sawData = false;
  for (const line of normalized.split("\n")) {
    if (!line.startsWith("data:")) continue;
    sawData = true;
    const payload = line.slice(5).trimStart();
    if (payload && payload !== "[DONE]") payloads.push(payload);
  }
  if (sawData) return payloads;
  if (tail) {
    const trimmed = normalized.trim();
    if (trimmed && trimmed !== "[DONE]") payloads.push(trimmed);
  }
  return payloads;
}
