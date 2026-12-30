import { afterEach, describe, expect, it, vi } from "vitest";

import type { RawEnv } from "../src/config";
import { ChatSession, HEALTH_PATH, SECRET_HEADER, WEBHOOK_PATH, type Env } from "../src/index";
import { OTHER_SENDER_MARKER } from "../src/handlers";
import { ChatStore } from "../src/store";
import { SqliteStorage, baseEnv, makeMessage, makeUpdate } from "./helpers";

const SECRET = "rahasia_webhook-123";

class FakeDurableStorage {
  readonly sql = new SqliteStorage();
  alarmAt: number | null = null;

  async getAlarm(): Promise<number | null> {
    return this.alarmAt;
  }

  async setAlarm(when: number | Date): Promise<void> {
    this.alarmAt = typeof when === "number" ? when : when.getTime();
  }

  async deleteAlarm(): Promise<void> {
    this.alarmAt = null;
  }
}

function dummyNamespace(): DurableObjectNamespace {
  return {
    idFromName: (name: string) => ({ name }) as unknown as DurableObjectId,
    get: () => {
      throw new Error("namespace tidak dipakai di test ini");
    },
  } as unknown as DurableObjectNamespace;
}

function makeEnv(overrides: RawEnv = {}): Env {
  return {
    ...baseEnv({ TELEGRAM_WEBHOOK_SECRET: SECRET, ...overrides }),
    CHAT_SESSION: dummyNamespace(),
  } as Env;
}

interface RoutedCall {
  name: string;
  path: string;
  body: string;
}

function makeRoutingNamespace(
  handler: (name: string, request: Request) => Promise<Response>,
): { namespace: DurableObjectNamespace; calls: RoutedCall[] } {
  const calls: RoutedCall[] = [];
  const namespace = {
    idFromName: (name: string) => ({ name }) as unknown as DurableObjectId,
    get: (id: DurableObjectId) => {
      const name = (id as unknown as { name: string }).name;
      return {
        fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
          const request = new Request(input, init);
          const body = await request.clone().text();
          calls.push({ name, path: new URL(request.url).pathname, body });
          return handler(name, request);
        },
      };
    },
  } as unknown as DurableObjectNamespace;
  return { namespace, calls };
}

function webhookRequest(
  body: unknown,
  secret: string | null = SECRET,
  headers: Record<string, string> = {},
): Request {
  const requestHeaders: Record<string, string> = { "content-type": "application/json", ...headers };
  if (secret !== null) requestHeaders[SECRET_HEADER] = secret;
  return new Request(`https://bot.test${WEBHOOK_PATH}`, {
    method: "POST",
    headers: requestHeaders,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("worker fetch", () => {
  it("serves /health and rejects unknown routes or methods", async () => {
    const worker = (await import("../src/index")).default;
    const env = makeEnv();
    const ctx = {} as ExecutionContext;

    const health = await worker.fetch(new Request(`https://bot.test${HEALTH_PATH}`), env, ctx);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true, service: "mikasa-bot" });

    const wrongMethod = await worker.fetch(
      new Request(`https://bot.test${HEALTH_PATH}`, { method: "POST" }),
      env,
      ctx,
    );
    expect(wrongMethod.status).toBe(405);

    const missing = await worker.fetch(new Request("https://bot.test/lain"), env, ctx);
    expect(missing.status).toBe(404);

    const webhookGet = await worker.fetch(new Request(`https://bot.test${WEBHOOK_PATH}`), env, ctx);
    expect(webhookGet.status).toBe(405);
  });

  it("rejects missing or wrong secret token", async () => {
    const worker = (await import("../src/index")).default;
    const { namespace, calls } = makeRoutingNamespace(async () => new Response("{}"));
    const env = makeEnv();
    env.CHAT_SESSION = namespace;
    const update = makeUpdate(makeMessage({ text: "halo" }));

    const noHeader = await worker.fetch(webhookRequest(update, null), env, {} as ExecutionContext);
    expect(noHeader.status).toBe(401);

    const wrong = await worker.fetch(webhookRequest(update, "salah"), env, {} as ExecutionContext);
    expect(wrong.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("returns 500 when the webhook secret is not configured", async () => {
    const worker = (await import("../src/index")).default;
    const env = makeEnv();
    delete (env as RawEnv).TELEGRAM_WEBHOOK_SECRET;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await worker.fetch(
      webhookRequest(makeUpdate(makeMessage({ text: "halo" }))),
      env,
      {} as ExecutionContext,
    );
    expect(response.status).toBe(500);
    expect(spy).toHaveBeenCalled();
  });

  it("routes a valid update to the Durable Object for its chat", async () => {
    const worker = (await import("../src/index")).default;
    const { namespace, calls } = makeRoutingNamespace(async () => new Response(JSON.stringify({ ok: true })));
    const env = makeEnv();
    env.CHAT_SESSION = namespace;
    const update = makeUpdate(
      makeMessage({ chat: { id: -100123, type: "supergroup" }, text: "halo" }),
      77,
    );

    const response = await worker.fetch(webhookRequest(update), env, {} as ExecutionContext);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe("-100123");
    expect(calls[0].path).toBe("/enqueue");
    expect(JSON.parse(calls[0].body)).toEqual(update);
  });

  it("acknowledges and ignores non-message updates", async () => {
    const worker = (await import("../src/index")).default;
    const { namespace, calls } = makeRoutingNamespace(async () => new Response("{}"));
    const env = makeEnv();
    env.CHAT_SESSION = namespace;

    const response = await worker.fetch(
      webhookRequest({ update_id: 1, edited_message: { message_id: 1 } }),
      env,
      {} as ExecutionContext,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, ignored: true });
    expect(calls).toHaveLength(0);
  });

  it("rejects malformed payloads and returns 502 when the DO fails", async () => {
    const worker = (await import("../src/index")).default;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { namespace } = makeRoutingNamespace(async () => new Response("gagal", { status: 500 }));
    const env = makeEnv();
    env.CHAT_SESSION = namespace;

    const invalidJson = await worker.fetch(webhookRequest("{bukan json"), env, {} as ExecutionContext);
    expect(invalidJson.status).toBe(400);

    const noUpdateId = await worker.fetch(
      webhookRequest({ message: makeMessage({ text: "halo" }) }),
      env,
      {} as ExecutionContext,
    );
    expect(noUpdateId.status).toBe(400);

    const doFailure = await worker.fetch(
      webhookRequest(makeUpdate(makeMessage({ text: "halo" }))),
      env,
      {} as ExecutionContext,
    );
    expect(doFailure.status).toBe(502);

    const throwingNamespace = makeRoutingNamespace(async () => {
      throw new Error("DO mati");
    });
    env.CHAT_SESSION = throwingNamespace.namespace;
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const thrown = await worker.fetch(
      webhookRequest(makeUpdate(makeMessage({ text: "halo" }))),
      env,
      {} as ExecutionContext,
    );
    expect(thrown.status).toBe(502);
    expect(spy).toHaveBeenCalled();
  });
});

describe("ChatSession Durable Object", () => {
  function makeSession(overrides: RawEnv = {}): {
    session: ChatSession;
    storage: FakeDurableStorage;
    store: ChatStore;
    env: Env;
  } {
    const storage = new FakeDurableStorage();
    const env = makeEnv({
      TELEGRAM_API_BASE: "https://tg.test",
      GEMINI_API_BASE: "https://gemini.test",
      ...overrides,
    });
    const state = { storage } as unknown as DurableObjectState;
    return { session: new ChatSession(state, env), storage, store: new ChatStore(storage.sql), env };
  }

  function enqueueRequest(update: unknown): Request {
    return new Request("https://chat-session/enqueue", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(update),
    });
  }

  interface TelegramCall {
    method: string;
    body: Record<string, any>;
  }

  interface GeminiCall {
    url: string;
    headers: Headers;
    body: Record<string, any>;
  }

  function installFetchMock(streamTexts: string[] = ["Halo ", "dari Workers!"]) {
    const telegramCalls: TelegramCall[] = [];
    const geminiCalls: GeminiCall[] = [];
    let nextMessageId = 100;
    const fetchMock: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.startsWith("https://tg.test/")) {
        const method = url.split("/").pop() ?? "";
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, any>) : {};
        telegramCalls.push({ method, body });
        const ok = (result: unknown) =>
          new Response(JSON.stringify({ ok: true, result }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        if (method === "getMe") {
          return ok({ id: 999, is_bot: true, first_name: "Mikasa", username: "mikasa_bot" });
        }
        if (method === "sendMessage") {
          return ok({
            message_id: nextMessageId++,
            date: 0,
            chat: { id: body.chat_id, type: "private" },
            text: body.text,
          });
        }
        return ok(true);
      }
      if (url.startsWith("https://gemini.test/")) {
        geminiCalls.push({
          url,
          headers: new Headers(init?.headers),
          body: JSON.parse(String(init?.body)) as Record<string, any>,
        });
        const sse = streamTexts
          .map(
            (text, index) =>
              `data: ${JSON.stringify({
                candidates: [
                  {
                    content: { parts: [{ text }] },
                    finishReason: index === streamTexts.length - 1 ? "STOP" : undefined,
                  },
                ],
              })}\n\n`,
          )
          .join("");
        return new Response(sse, { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };
    vi.stubGlobal("fetch", fetchMock);
    return { telegramCalls, geminiCalls };
  }

  it("enqueues updates, dedupes, and schedules an alarm", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const { session, storage, store } = makeSession();
    const update = makeUpdate(makeMessage({ text: "halo" }), 5);

    const first = await session.fetch(enqueueRequest(update));
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ ok: true, queued: true });
    expect(storage.alarmAt).toBe(1_000_000 + 25);

    // Waktu maju tapi alarm lama belum lewat: jangan menimpa dengan jadwal lebih lambat.
    now.mockReturnValue(1_000_010);
    const duplicate = await session.fetch(enqueueRequest(update));
    expect(await duplicate.json()).toEqual({ ok: true, queued: false });
    expect(storage.alarmAt).toBe(1_000_025);

    const second = await session.fetch(enqueueRequest(makeUpdate(makeMessage({ text: "lagi" }), 6)));
    expect(await second.json()).toEqual({ ok: true, queued: true });
    expect(storage.alarmAt).toBe(1_000_025);
    expect(store.pendingCount()).toBe(2);
  });

  it("rejects malformed internal enqueue requests", async () => {
    const { session } = makeSession();
    const badJson = await session.fetch(
      new Request("https://chat-session/enqueue", { method: "POST", body: "{rusak" }),
    );
    expect(badJson.status).toBe(400);
    const noId = await session.fetch(enqueueRequest({ message: {} }));
    expect(noId.status).toBe(400);
    const notFound = await session.fetch(new Request("https://chat-session/lain"));
    expect(notFound.status).toBe(404);
  });

  it("processes queued updates in the alarm via Telegram and Gemini REST", async () => {
    vi.spyOn(Date, "now").mockReturnValue(2_000_000);
    const { session, storage, store } = makeSession();
    const { telegramCalls, geminiCalls } = installFetchMock();
    const update = makeUpdate(makeMessage({ message_id: 5, text: "halo" }), 10);

    await session.fetch(enqueueRequest(update));
    await session.alarm();

    expect(store.pendingCount()).toBe(0);
    expect(store.getHistory(10)).toEqual([
      ["user", "halo"],
      ["model", "Halo dari Workers!"],
    ]);

    const methodNames = telegramCalls.map((call) => call.method);
    expect(methodNames).toContain("getMe");
    expect(methodNames).toContain("sendChatAction");
    expect(methodNames).toContain("sendMessage");
    expect(methodNames).toContain("editMessageText");

    const chatAction = telegramCalls.find((call) => call.method === "sendChatAction");
    expect(chatAction?.body).toEqual({ chat_id: 100, action: "typing" });
    const statusMessage = telegramCalls.find((call) => call.method === "sendMessage");
    expect(statusMessage?.body.text).toContain("Mikasa sedang berpikir");
    expect(statusMessage?.body.reply_parameters).toEqual({
      message_id: 5,
      allow_sending_without_reply: true,
    });
    const edits = telegramCalls.filter((call) => call.method === "editMessageText");
    expect(edits.length).toBeGreaterThanOrEqual(1);
    expect(edits[edits.length - 1].body.text).toBe("Halo dari Workers!");
    expect(edits[edits.length - 1].body.parse_mode).toBe("HTML");

    expect(geminiCalls).toHaveLength(1);
    expect(geminiCalls[0].url).toBe(
      "https://gemini.test/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse",
    );
    expect(geminiCalls[0].headers.get("x-goog-api-key")).toBe("fake-gemini-key");
    expect(geminiCalls[0].body.contents).toEqual([
      { role: "user", parts: [{ text: OTHER_SENDER_MARKER + "halo" }] },
    ]);

    // Menjalankan alarm lagi tanpa antrean tidak melakukan apa-apa.
    const callsBefore = telegramCalls.length;
    await session.alarm();
    expect(telegramCalls).toHaveLength(callsBefore);
    expect(storage.alarmAt).toBe(2_000_000 + 25);
  });

  it("processes one update per alarm and reschedules for the next one", async () => {
    vi.spyOn(Date, "now").mockReturnValue(3_000_000);
    const { session, storage, store } = makeSession({ COOLDOWN_SECONDS: "0" });
    const { telegramCalls } = installFetchMock(["Jawaban"]);

    await session.fetch(enqueueRequest(makeUpdate(makeMessage({ message_id: 1, text: "satu" }), 21)));
    await session.fetch(enqueueRequest(makeUpdate(makeMessage({ message_id: 2, text: "dua" }), 22)));

    await session.alarm();
    expect(store.pendingCount()).toBe(1);
    expect(store.getHistory(10)).toEqual([
      ["user", "satu"],
      ["model", "Jawaban"],
    ]);
    expect(storage.alarmAt).toBe(3_000_000 + 25);

    await session.alarm();
    expect(store.pendingCount()).toBe(0);
    expect(store.getHistory(10)).toEqual([
      ["user", "satu"],
      ["model", "Jawaban"],
      ["user", "dua"],
      ["model", "Jawaban"],
    ]);
    // getMe cukup sekali lalu di-cache di settings DO.
    expect(telegramCalls.filter((call) => call.method === "getMe")).toHaveLength(1);
  });

  it("drops a pending update when config is missing but still clears the queue", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { session, store } = makeSession();
    delete (session as unknown as { env: Record<string, unknown> }).env.GEMINI_API_KEY;
    const { telegramCalls } = installFetchMock();

    await session.fetch(enqueueRequest(makeUpdate(makeMessage({ text: "halo" }), 30)));
    await session.alarm();

    expect(store.pendingCount()).toBe(0);
    expect(telegramCalls).toHaveLength(0);
    expect(spy).toHaveBeenCalled();
  });

  it("drops a pending update when getMe fails", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { session, store } = makeSession();
    const fetchMock: typeof fetch = async () =>
      new Response(JSON.stringify({ ok: false, error_code: 401, description: "Unauthorized" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    vi.stubGlobal("fetch", fetchMock);

    await session.fetch(enqueueRequest(makeUpdate(makeMessage({ text: "halo" }), 31)));
    await session.alarm();

    expect(store.pendingCount()).toBe(0);
    expect(spy).toHaveBeenCalled();
  });

  it("removes malformed pending payloads without calling external APIs", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { session, store } = makeSession();
    const { telegramCalls } = installFetchMock();
    store.enqueueUpdate(40, "{rusak", 1000);

    await session.alarm();
    expect(store.pendingCount()).toBe(0);
    expect(telegramCalls).toHaveLength(0);
    expect(warnSpy).toHaveBeenCalled();
  });

  it("works end-to-end from webhook route to alarm", async () => {
    vi.spyOn(Date, "now").mockReturnValue(4_000_000);
    const storage = new FakeDurableStorage();
    const env = makeEnv({
      TELEGRAM_API_BASE: "https://tg.test",
      GEMINI_API_BASE: "https://gemini.test",
    });
    const session = new ChatSession({ storage } as unknown as DurableObjectState, env);
    const { namespace } = makeRoutingNamespace((_name, request) => session.fetch(request));
    env.CHAT_SESSION = namespace;
    installFetchMock(["Halo juga"]);

    const worker = (await import("../src/index")).default;
    const update = makeUpdate(makeMessage({ message_id: 9, text: "halo" }), 50);
    const response = await worker.fetch(webhookRequest(update), env, {} as ExecutionContext);
    expect(response.status).toBe(200);
    expect(storage.alarmAt).toBe(4_000_000 + 25);

    await session.alarm();
    const store = new ChatStore(storage.sql);
    expect(store.getHistory(10)).toEqual([
      ["user", "halo"],
      ["model", "Halo juga"],
    ]);
  });
});
