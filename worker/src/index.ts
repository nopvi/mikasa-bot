// Entry point Cloudflare Worker untuk Mikasa Bot.
//
// Alur webhook:
//   Telegram -> POST /webhook (Worker) -> validasi secret token -> teruskan
//   update ke Durable Object milik chat tersebut -> balas 200 cepat.
//   Durable Object menyimpan update di antrean SQLite lalu memprosesnya di
//   alarm (satu update per alarm) supaya pekerjaan berat tidak kena batas
//   CPU/subrequest Worker dan tidak membuat Telegram mengulang webhook.

import { ConfigError, loadConfig, loadWebhookSecret, type RawEnv } from "./config";
import { MikasaBot } from "./handlers";
import { buildProviderChain } from "./router";
import { ChatStore, type SqlStorageLike } from "./store";
import { TelegramClient } from "./telegram";
import type { TgUpdate } from "./types";
import { isRecord, timingSafeEqualString } from "./util";

export interface Env extends RawEnv {
  CHAT_SESSION: DurableObjectNamespace;
}

export const WEBHOOK_PATH = "/webhook";
export const HEALTH_PATH = "/health";
export const SECRET_HEADER = "X-Telegram-Bot-Api-Secret-Token";

const ALARM_DELAY_MS = 25;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function handleWebhook(request: Request, env: Env): Promise<Response> {
  let secret: string;
  try {
    secret = loadWebhookSecret(env);
  } catch (err) {
    console.error(`[mikasa] ${err instanceof ConfigError ? err.message : String(err)}`);
    return jsonResponse({ ok: false, error: "server_misconfigured" }, 500);
  }

  const provided = request.headers.get(SECRET_HEADER);
  if (!provided || !timingSafeEqualString(provided, secret)) {
    return jsonResponse({ ok: false, error: "unauthorized" }, 401);
  }

  let rawBody: string;
  let update: unknown;
  try {
    rawBody = await request.text();
    update = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ ok: false, error: "invalid_json" }, 400);
  }
  if (!isRecord(update) || typeof update.update_id !== "number" || !Number.isFinite(update.update_id)) {
    return jsonResponse({ ok: false, error: "invalid_update" }, 400);
  }

  // Bot hanya berlangganan update `message`; tipe lain cukup di-ack dan diabaikan.
  if (!isRecord(update.message)) {
    return jsonResponse({ ok: true, ignored: true });
  }
  const chat = update.message.chat;
  if (!isRecord(chat) || typeof chat.id !== "number") {
    return jsonResponse({ ok: true, ignored: true });
  }

  let response: Response;
  try {
    const stub = env.CHAT_SESSION.get(env.CHAT_SESSION.idFromName(String(chat.id)));
    response = await stub.fetch("https://chat-session/enqueue", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: rawBody,
    });
  } catch (err) {
    console.error(`[mikasa] Gagal menghubungi Durable Object chat ${chat.id}: ${String(err)}`);
    return jsonResponse({ ok: false, error: "enqueue_failed" }, 502);
  }
  if (!response.ok) {
    console.error(
      `[mikasa] Gagal memasukkan update ${update.update_id} ke antrean chat ${chat.id}: HTTP ${response.status}`,
    );
    return jsonResponse({ ok: false, error: "enqueue_failed" }, 502);
  }
  return jsonResponse({ ok: true });
}

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === HEALTH_PATH) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
      }
      return jsonResponse({ ok: true, service: "mikasa-bot" });
    }

    if (url.pathname === WEBHOOK_PATH) {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
      }
      return handleWebhook(request, env);
    }

    return jsonResponse({ ok: false, error: "not_found" }, 404);
  },
} satisfies ExportedHandler<Env>;

interface BotIdentity {
  tokenTag: string;
  id: number;
  username: string;
}

export class ChatSession {
  private readonly store: ChatStore;

  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Env,
  ) {
    // state.storage.sql hanya ada pada Durable Object SQLite (new_sqlite_classes).
    this.store = new ChatStore(state.storage.sql as unknown as SqlStorageLike);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/enqueue") {
      return this.enqueue(request);
    }
    return jsonResponse({ ok: false, error: "not_found" }, 404);
  }

  private async enqueue(request: Request): Promise<Response> {
    let update: unknown;
    try {
      update = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: "invalid_json" }, 400);
    }
    if (!isRecord(update) || typeof update.update_id !== "number" || !Number.isFinite(update.update_id)) {
      return jsonResponse({ ok: false, error: "invalid_update" }, 400);
    }
    const updateId = update.update_id;
    const payload = JSON.stringify(update);
    const queued = this.store.enqueueUpdate(updateId, payload, Math.floor(Date.now() / 1000));
    if (queued) await this.scheduleAlarm();
    return jsonResponse({ ok: true, queued });
  }

  private async scheduleAlarm(delayMs: number = ALARM_DELAY_MS): Promise<void> {
    const target = Date.now() + delayMs;
    const current = await this.state.storage.getAlarm();
    if (current === null || current > target) {
      await this.state.storage.setAlarm(target);
    }
  }

  // Dipanggil Cloudflare saat alarm berbunyi. Satu update per pemanggilan agar
  // tiap update mendapat jatah penuh batas CPU & subrequest.
  async alarm(): Promise<void> {
    const pending = this.store.peekNextPending();
    if (!pending) return;

    let update: TgUpdate | null = null;
    try {
      const parsed: unknown = JSON.parse(pending.payload);
      if (isRecord(parsed) && typeof parsed.update_id === "number") {
        update = parsed as TgUpdate;
      }
    } catch (err) {
      console.warn(`[mikasa] Payload update ${pending.updateId} rusak: ${String(err)}`);
    }

    try {
      if (update) await this.processUpdate(update);
    } catch (err) {
      console.error(`[mikasa] Gagal memproses update ${pending.updateId}: ${String(err)}`);
    } finally {
      this.store.deletePending(pending.updateId);
    }

    if (this.store.pendingCount() > 0) {
      // Jadwalkan alarm berikutnya untuk update selanjutnya di antrean.
      await this.state.storage.setAlarm(Date.now() + ALARM_DELAY_MS);
    }
  }

  private async processUpdate(update: TgUpdate): Promise<void> {
    const config = loadConfig(this.env);
    const telegram = new TelegramClient({
      token: config.telegramBotToken,
      apiBase: config.telegramApiBase,
    });
    const identity = await this.resolveBotIdentity(config.telegramBotToken, telegram);
    const provider = buildProviderChain(config);
    const bot = new MikasaBot(config, this.store, provider, telegram, {
      botId: identity.id,
      botUsername: identity.username,
    });
    await bot.handleUpdate(update);
  }

  private async resolveBotIdentity(token: string, telegram: TelegramClient): Promise<BotIdentity> {
    const tokenTag = token.split(":")[0] ?? "";
    const cached = this.store.getSetting("bot_identity");
    if (cached) {
      try {
        const data = JSON.parse(cached) as Partial<BotIdentity>;
        if (
          data.tokenTag === tokenTag &&
          typeof data.id === "number" &&
          typeof data.username === "string"
        ) {
          return { tokenTag, id: data.id, username: data.username };
        }
      } catch {
        // Cache rusak: ambil ulang dari getMe.
      }
    }
    const me = await telegram.getMe();
    const identity: BotIdentity = {
      tokenTag,
      id: me.id,
      username: me.username ?? "",
    };
    this.store.setSetting("bot_identity", JSON.stringify(identity));
    return identity;
  }
}
