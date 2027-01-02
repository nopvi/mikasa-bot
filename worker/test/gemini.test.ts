import { describe, expect, it } from "vitest";

import {
  GeminiAuthError,
  GeminiBlockedError,
  GeminiClient,
  GeminiError,
  GeminiImageError,
  GeminiModelError,
  GeminiRateLimitError,
} from "../src/gemini";
import { makeConfig } from "./helpers";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function sseBody(text: string, chunkSize = 23): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (let offset = 0; offset < text.length; offset += chunkSize) {
        controller.enqueue(encoder.encode(text.slice(offset, offset + chunkSize)));
      }
      controller.close();
    },
  });
}

function sseEvent(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

async function collect(stream: AsyncGenerator<string, void, unknown>): Promise<string> {
  let text = "";
  for await (const piece of stream) text += piece;
  return text;
}

const CHAT_MODEL = "gemini-3.5-flash-lite";

describe("GeminiClient.streamReply", () => {
  it("streams text, skips thoughts, and builds the REST request", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const sse =
      sseEvent({ candidates: [{ content: { parts: [{ text: "Halo " }] } }] }) +
      sseEvent({ candidates: [{ content: { parts: [{ text: "ini pikiran", thought: true }] } }] }) +
      sseEvent({ candidates: [{ content: { parts: [{ text: "dunia!" }] }, finishReason: "STOP" }] });
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(sseBody(sse, 19), { status: 200 });
    };
    const config = makeConfig({}, { GEMINI_API_BASE: "https://gemini.test" });
    const client = new GeminiClient(config, { fetchImpl });

    const result = await collect(
      client.streamReply({
        model: CHAT_MODEL,
        history: [
          ["user", "Halo"],
          ["model", "Hai!"],
          ["user", "   "],
        ],
        prompt: "Apa kabar?",
        attachments: [{ data: "SU1H", mimeType: "image/jpeg" }],
        systemContext: "MEMORI: @budi suka kopi",
      }),
    );

    expect(result).toBe("Halo dunia!");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `https://gemini.test/v1beta/models/${CHAT_MODEL}:streamGenerateContent?alt=sse`,
    );
    expect(calls[0].init?.method).toBe("POST");
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers["x-goog-api-key"]).toBe("fake-gemini-key");
    expect(headers["content-type"]).toBe("application/json");

    const body = JSON.parse(String(calls[0].init?.body)) as Record<string, any>;
    const systemText = body.systemInstruction.parts[0].text as string;
    expect(systemText).toContain("Mikasa");
    expect(systemText).toContain("Asia/Jakarta");
    expect(systemText).toContain("Konteks waktu saat ini");
    expect(systemText).toContain("MEMORI: @budi suka kopi");
    expect(body.tools).toBeUndefined();
    expect(body.generationConfig).toBeUndefined();

    expect(body.contents).toHaveLength(3);
    expect(body.contents[0]).toEqual({ role: "user", parts: [{ text: "Halo" }] });
    expect(body.contents[1]).toEqual({ role: "model", parts: [{ text: "Hai!" }] });
    expect(body.contents[2].role).toBe("user");
    expect(body.contents[2].parts[0]).toEqual({
      inlineData: { mimeType: "image/jpeg", data: "SU1H" },
    });
    expect(body.contents[2].parts[1]).toEqual({ text: "Apa kabar?" });
  });

  it("sends generation options and strips the models/ prefix", async () => {
    let captured: Record<string, any> = {};
    const fetchImpl: typeof fetch = async (_input, init) => {
      captured = JSON.parse(String(init?.body)) as Record<string, any>;
      return new Response(sseEvent({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }), {
        status: 200,
      });
    };
    const config = makeConfig(
      {
        enableGoogleSearch: true,
        thinkingLevel: "low",
        maxOutputTokens: 256,
        systemPrompt: "Prompt khusus.",
      },
      { GEMINI_API_BASE: "https://gemini.test" },
    );
    const client = new GeminiClient(config, { fetchImpl });
    expect(await collect(client.streamReply({ model: "models/gemini-3.5-flash", history: [], prompt: "Hai" }))).toBe(
      "ok",
    );
    expect(captured.systemInstruction.parts[0].text.startsWith("Prompt khusus.")).toBe(true);
    expect(captured.systemInstruction.parts[0].text).toContain("Konteks waktu saat ini");
    expect(captured.generationConfig).toEqual({
      maxOutputTokens: 256,
      thinkingConfig: { thinkingLevel: "LOW" },
    });
    expect(captured.tools).toEqual([{ googleSearch: {} }]);
  });

  it("does not send google search tool to the image model", async () => {
    let captured: Record<string, any> = {};
    const fetchImpl: typeof fetch = async (_input, init) => {
      captured = JSON.parse(String(init?.body)) as Record<string, any>;
      return new Response(sseEvent({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }), {
        status: 200,
      });
    };
    const config = makeConfig({ enableGoogleSearch: true }, { GEMINI_API_BASE: "https://gemini.test" });
    const client = new GeminiClient(config, { fetchImpl });
    await collect(client.streamReply({ model: config.imageModel, history: [], prompt: "Hai" }));
    expect(captured.tools).toBeUndefined();
  });

  it("works with a non-streaming JSON fallback body", async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: "Halo juga" }] } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    const client = new GeminiClient(makeConfig({}, { GEMINI_API_BASE: "https://gemini.test" }), {
      fetchImpl,
    });
    expect(await collect(client.streamReply({ model: CHAT_MODEL, history: [], prompt: "Hai" }))).toBe(
      "Halo juga",
    );
  });

  it("raises plain GeminiError on an empty stream", async () => {
    const fetchImpl: typeof fetch = async () => new Response("", { status: 200 });
    const client = new GeminiClient(makeConfig({}, { GEMINI_API_BASE: "https://gemini.test" }), {
      fetchImpl,
    });
    try {
      await collect(client.streamReply({ model: CHAT_MODEL, history: [], prompt: "Hai" }));
      throw new Error("seharusnya gagal");
    } catch (err) {
      expect(err).toBeInstanceOf(GeminiError);
      expect(err).not.toBeInstanceOf(GeminiRateLimitError);
      expect((err as GeminiError).userMessage).toContain("tidak menerima jawaban");
    }
  });

  it("treats thought-only streams as empty responses", async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(sseEvent({ candidates: [{ content: { parts: [{ text: "berpikir...", thought: true }] } }] }), {
        status: 200,
      });
    const client = new GeminiClient(makeConfig({}, { GEMINI_API_BASE: "https://gemini.test" }), {
      fetchImpl,
    });
    await expect(collect(client.streamReply({ model: CHAT_MODEL, history: [], prompt: "Hai" }))).rejects.toBeInstanceOf(
      GeminiError,
    );
  });

  it("reports blocked finish reason and prompt feedback as GeminiBlockedError", async () => {
    const safetyFetch: typeof fetch = async () =>
      new Response(sseEvent({ candidates: [{ finishReason: "SAFETY" }] }), { status: 200 });
    const feedbackFetch: typeof fetch = async () =>
      new Response(sseEvent({ promptFeedback: { blockReason: "SAFETY" } }), { status: 200 });

    for (const fetchImpl of [safetyFetch, feedbackFetch]) {
      const client = new GeminiClient(makeConfig({}, { GEMINI_API_BASE: "https://gemini.test" }), {
        fetchImpl,
      });
      await expect(
        collect(client.streamReply({ model: CHAT_MODEL, history: [], prompt: "Hai" })),
      ).rejects.toBeInstanceOf(GeminiBlockedError);
    }
  });

  it("translates HTTP 429 into GeminiRateLimitError", async () => {
    const fetchImpl: typeof fetch = async () =>
      jsonResponse({ error: { code: 429, message: "Quota exceeded", status: "RESOURCE_EXHAUSTED" } }, 429);
    const client = new GeminiClient(makeConfig({}, { GEMINI_API_BASE: "https://gemini.test" }), {
      fetchImpl,
    });
    try {
      await collect(client.streamReply({ model: CHAT_MODEL, history: [], prompt: "Hai" }));
      throw new Error("seharusnya gagal");
    } catch (err) {
      expect(err).toBeInstanceOf(GeminiRateLimitError);
      expect((err as GeminiError).userMessage.toLowerCase()).toContain("rate limit");
    }
  });

  it("yields partial text before a stream error", async () => {
    const encoder = new TextEncoder();
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulled === 0) {
          pulled += 1;
          controller.enqueue(
            encoder.encode(sseEvent({ candidates: [{ content: { parts: [{ text: "Sebagian" }] } }] })),
          );
        } else {
          controller.error(new TypeError("network boom"));
        }
      },
    });
    const fetchImpl: typeof fetch = async () => new Response(body, { status: 200 });
    const client = new GeminiClient(makeConfig({}, { GEMINI_API_BASE: "https://gemini.test" }), {
      fetchImpl,
    });
    const received: string[] = [];
    try {
      for await (const piece of client.streamReply({ model: CHAT_MODEL, history: [], prompt: "Hai" })) {
        received.push(piece);
      }
      throw new Error("seharusnya gagal");
    } catch (err) {
      expect(err).toBeInstanceOf(GeminiError);
    }
    expect(received).toEqual(["Sebagian"]);
  });

  it("translates aborted requests into a timeout error", async () => {
    const fetchImpl: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    const config = makeConfig({ requestTimeoutSeconds: 0.02 }, { GEMINI_API_BASE: "https://gemini.test" });
    const client = new GeminiClient(config, { fetchImpl });
    try {
      await collect(client.streamReply({ model: CHAT_MODEL, history: [], prompt: "Hai" }));
      throw new Error("seharusnya gagal");
    } catch (err) {
      expect(err).toBeInstanceOf(GeminiError);
      expect((err as GeminiError).userMessage.toLowerCase()).toContain("timeout");
    }
  });
});

describe("GeminiClient.generateImage", () => {
  it("sends the expected payload and parses inline image data", async () => {
    const calls: Array<{ url: string; body: any }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body)) });
      return jsonResponse({
        candidates: [
          {
            content: {
              parts: [
                { text: "Ini gambarnya" },
                { inlineData: { mimeType: "image/png", data: "UE5HREFUQQ==" } },
              ],
            },
          },
        ],
      });
    };
    const config = makeConfig({ imageModel: "gemini-3.1-flash-image" }, { GEMINI_API_BASE: "https://gemini.test" });
    const client = new GeminiClient(config, { fetchImpl });
    const result = await client.generateImage({ prompt: "kucing astronot" });

    expect(result).toEqual({ image: "UE5HREFUQQ==", mimeType: "image/png", text: "Ini gambarnya" });
    expect(calls[0].url).toBe(
      "https://gemini.test/v1beta/models/gemini-3.1-flash-image:generateContent",
    );
    expect(calls[0].body.contents).toEqual([{ role: "user", parts: [{ text: "kucing astronot" }] }]);
    expect(calls[0].body.generationConfig).toEqual({ responseModalities: ["TEXT", "IMAGE"] });
  });

  it("includes a reference image before the prompt", async () => {
    let captured: Record<string, any> = {};
    const fetchImpl: typeof fetch = async (_input, init) => {
      captured = JSON.parse(String(init?.body)) as Record<string, any>;
      return jsonResponse({
        candidates: [
          {
            content: {
              parts: [{ inlineData: { mimeType: "image/jpeg", data: "SlBHREFUQQ==" } }],
            },
          },
        ],
      });
    };
    const client = new GeminiClient(makeConfig({}, { GEMINI_API_BASE: "https://gemini.test" }), {
      fetchImpl,
    });
    const result = await client.generateImage({
      prompt: "buat jadi malam",
      reference: { data: "UkVG", mimeType: "image/png" },
    });
    expect(result.mimeType).toBe("image/jpeg");
    expect(captured.contents[0].parts).toEqual([
      { inlineData: { mimeType: "image/png", data: "UkVG" } },
      { text: "buat jadi malam" },
    ]);
  });

  it("raises GeminiImageError when the model returns text instead of an image", async () => {
    const fetchImpl: typeof fetch = async () =>
      jsonResponse({
        candidates: [{ content: { parts: [{ text: "Maaf, aku tidak bisa membuat itu." }] } }],
      });
    const client = new GeminiClient(makeConfig({}, { GEMINI_API_BASE: "https://gemini.test" }), {
      fetchImpl,
    });
    try {
      await client.generateImage({ prompt: "sesuatu" });
      throw new Error("seharusnya gagal");
    } catch (err) {
      expect(err).toBeInstanceOf(GeminiImageError);
      expect((err as GeminiError).userMessage).toContain("Gambar tidak jadi dibuat");
      expect((err as GeminiError).userMessage).toContain("Maaf");
    }
  });

  it("raises GeminiImageError when there is no image and no text", async () => {
    const fetchImpl: typeof fetch = async () => jsonResponse({ candidates: [{ content: { parts: [] } }] });
    const client = new GeminiClient(makeConfig({}, { GEMINI_API_BASE: "https://gemini.test" }), {
      fetchImpl,
    });
    try {
      await client.generateImage({ prompt: "sesuatu" });
      throw new Error("seharusnya gagal");
    } catch (err) {
      expect((err as GeminiError).userMessage).toContain("tidak mengembalikan gambar");
    }
  });

  it("raises GeminiBlockedError for blocked image generation", async () => {
    const fetchImpl: typeof fetch = async () => jsonResponse({ candidates: [{ finishReason: "IMAGE_SAFETY" }] });
    const client = new GeminiClient(makeConfig({}, { GEMINI_API_BASE: "https://gemini.test" }), {
      fetchImpl,
    });
    await expect(client.generateImage({ prompt: "sesuatu" })).rejects.toBeInstanceOf(GeminiBlockedError);
  });

  it("translates image API errors", async () => {
    const fetchImpl: typeof fetch = async () =>
      jsonResponse({ error: { code: 429, message: "Quota exceeded", status: "RESOURCE_EXHAUSTED" } }, 429);
    const client = new GeminiClient(makeConfig({}, { GEMINI_API_BASE: "https://gemini.test" }), {
      fetchImpl,
    });
    try {
      await client.generateImage({ prompt: "sesuatu" });
      throw new Error("seharusnya gagal");
    } catch (err) {
      expect(err).toBeInstanceOf(GeminiImageError);
      expect((err as GeminiError).userMessage.toLowerCase()).toContain("gambar");
    }
  });
});

describe("GeminiClient error translation", () => {
  const client = new GeminiClient(makeConfig());

  it.each([
    [429, "RESOURCE_EXHAUSTED", "Quota exceeded", GeminiRateLimitError, "rate limit", false],
    [400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key.", GeminiAuthError, "API key", false],
    [401, "UNAUTHENTICATED", "Request had invalid authentication credentials.", GeminiAuthError, "API key", false],
    [404, "NOT_FOUND", "models/xyz is not found", GeminiModelError, "tidak ditemukan", false],
    [429, "RESOURCE_EXHAUSTED", "billing", GeminiRateLimitError, "rate limit", false],
    [503, "UNAVAILABLE", "The service is currently unavailable.", GeminiError, "sibuk", false],
    [500, "INTERNAL", "Internal error", GeminiError, "sibuk", false],
    [400, "INVALID_ARGUMENT", "Invalid JSON payload received", GeminiError, "ditolak", false],
    [403, "PERMISSION_DENIED", "This model is only available on the paid tier", GeminiModelError, "tidak bisa dipakai", false],
    [403, "PERMISSION_DENIED", "Permission denied", GeminiAuthError, "tidak punya akses", false],
    [418, "TEAPOT", "weird", GeminiError, "kendala", false],
  ])("maps chat error %i %s", (code, status, message, expectedClass, fragment, image) => {
    const translated = client.translateHttpError(code, status, message, CHAT_MODEL, image);
    expect(translated).toBeInstanceOf(expectedClass);
    expect(translated.userMessage.toLowerCase()).toContain(fragment.toLowerCase());
  });

  it.each([
    [429, "RESOURCE_EXHAUSTED", "Quota exceeded", "kuota"],
    [404, "NOT_FOUND", "not found", "Model gambar"],
    [403, "PERMISSION_DENIED", "billing account required", "billing"],
    [403, "PERMISSION_DENIED", "Permission denied", "tidak punya akses"],
    [400, "INVALID_ARGUMENT", "bad image", "ditolak"],
  ])("maps image error %i %s", (code, status, message, fragment) => {
    const translated = client.translateHttpError(code, status, message, "gemini-3.1-flash-image", true);
    expect(translated).toBeInstanceOf(GeminiImageError);
    expect(translated.userMessage.toLowerCase()).toContain(fragment.toLowerCase());
  });

  it("translates network and unknown exceptions", () => {
    expect(client.translateException(new TypeError("boom"), CHAT_MODEL, false)).toBeInstanceOf(GeminiError);
    expect(client.translateException(new TypeError("boom"), CHAT_MODEL, false).userMessage).toContain("Koneksi");
    const timeout = new Error("lambat");
    timeout.name = "AbortError";
    expect(client.translateException(timeout, CHAT_MODEL, false).userMessage.toLowerCase()).toContain("timeout");
    expect(client.translateException(new Error("aneh"), CHAT_MODEL, false).userMessage).toContain("tak terduga");
    const existing = new GeminiRateLimitError("sudah");
    expect(client.translateException(existing, CHAT_MODEL, false)).toBe(existing);
  });
});
