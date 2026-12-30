import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_AGNES_FALLBACK_MODELS,
  DEFAULT_AGNES_MODEL,
  DEFAULT_NVIDIA_FALLBACK_MODELS,
  DEFAULT_NVIDIA_MODEL,
} from "../src/config";
import { GeminiError, type Attachment, type GeminiApi, type ImageResult, type StreamReplyOptions } from "../src/gemini";
import { NvidiaError } from "../src/nvidia";
import { ModelRouter, buildProviderChain, type ModelCandidate } from "../src/router";
import { makeConfig } from "./helpers";

class FakeClient implements GeminiApi {
  readonly calls: StreamReplyOptions[] = [];
  readonly imageCalls: Array<{ prompt: string; reference?: Attachment | null }> = [];

  constructor(
    private readonly chunks: string[] = [],
    private readonly error: GeminiError | null = null,
    private readonly imageResult: ImageResult = { image: "AAAA", mimeType: "image/png", text: "" },
  ) {}

  async *streamReply(options: StreamReplyOptions): AsyncGenerator<string, void, unknown> {
    this.calls.push(options);
    for (const chunk of this.chunks) yield chunk;
    if (this.error) throw this.error;
  }

  async generateImage(options: { prompt: string; reference?: Attachment | null }): Promise<ImageResult> {
    this.imageCalls.push(options);
    return this.imageResult;
  }
}

async function collect(stream: AsyncGenerator<string, void, unknown>): Promise<string> {
  let text = "";
  for await (const piece of stream) text += piece;
  return text;
}

function candidate(
  provider: ModelCandidate["provider"],
  model: string,
  client: GeminiApi,
  supports: ModelCandidate["supports"] = () => true,
): ModelCandidate {
  return { provider, model, client, supports };
}

describe("ModelRouter", () => {
  it("tries candidates in order while no text has been emitted", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const client = new FakeClient();
    const primary = new FakeClient([], new NvidiaError("rate limit", "rate_limit"));
    const fallback = new FakeClient([], new NvidiaError("server sibuk", "server"));
    const gemini = new FakeClient(["Jawaban ", "Gemini"]);
    const router = new ModelRouter(
      [
        candidate("nvidia", "nvidia/utama", primary),
        candidate("nvidia", "nvidia/fallback", fallback),
        candidate("gemini", "gemini-3.5-flash-lite", gemini),
      ],
      client,
    );

    const text = await collect(
      router.streamReply({ model: "diabaikan", history: [], prompt: "Halo" }),
    );

    expect(text).toBe("Jawaban Gemini");
    expect(primary.calls[0].model).toBe("nvidia/utama");
    expect(fallback.calls[0].model).toBe("nvidia/fallback");
    expect(gemini.calls[0].model).toBe("gemini-3.5-flash-lite");
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("skips the remaining models of a provider after a timeout", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const primary = new FakeClient([], new NvidiaError("timeout", "timeout"));
    const fallback = new FakeClient([], new NvidiaError("server sibuk", "server"));
    const gemini = new FakeClient(["Dari Gemini"]);
    const router = new ModelRouter(
      [
        candidate("nvidia", "nvidia/utama", primary),
        candidate("nvidia", "nvidia/fallback", fallback),
        candidate("gemini", "gemini-3.5-flash-lite", gemini),
      ],
      new FakeClient(),
    );

    const text = await collect(router.streamReply({ model: "x", history: [], prompt: "Halo" }));
    expect(text).toBe("Dari Gemini");
    expect(primary.calls).toHaveLength(1);
    expect(fallback.calls).toHaveLength(0);
    expect(gemini.calls).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("stops trying other candidates after text was emitted", async () => {
    const partial = new FakeClient(["Sebagian "], new GeminiError("putus"));
    const next = new FakeClient(["Tidak dipakai"]);
    const router = new ModelRouter(
      [
        candidate("nvidia", "nvidia/utama", partial),
        candidate("gemini", "gemini-3.5-flash-lite", next),
      ],
      new FakeClient(),
    );

    const received: string[] = [];
    await expect(
      (async () => {
        for await (const piece of router.streamReply({ model: "x", history: [], prompt: "Halo" })) {
          received.push(piece);
        }
      })(),
    ).rejects.toThrow("putus");
    expect(received).toEqual(["Sebagian "]);
    expect(next.calls).toHaveLength(0);
  });

  it("filters candidates by attachment support and reports when none support them", async () => {
    const nvidia = new FakeClient(["Jawaban NVIDIA"]);
    const gemini = new FakeClient(["Jawaban Gemini"]);
    const router = new ModelRouter(
      [
        candidate("nvidia", "nvidia/utama", nvidia, (attachments) =>
          attachments.every((item) => item.mimeType.startsWith("image/")),
        ),
        candidate("gemini", "gemini-3.5-flash-lite", gemini),
      ],
      new FakeClient(),
    );

    const audio: Attachment[] = [{ data: "QUJD", mimeType: "audio/ogg" }];
    expect(await collect(router.streamReply({ model: "x", history: [], prompt: "Hai", attachments: audio }))).toBe(
      "Jawaban Gemini",
    );
    expect(nvidia.calls).toHaveLength(0);
    expect(gemini.calls[0].attachments).toEqual(audio);

    const emptyRouter = new ModelRouter(
      [candidate("nvidia", "nvidia/utama", nvidia, () => false)],
      new FakeClient(),
    );
    await expect(collect(emptyRouter.streamReply({ model: "x", history: [], prompt: "Hai" }))).rejects.toThrow(
      /Tidak ada model/,
    );
  });

  it("delegates image generation to the image client and wraps unexpected errors", async () => {
    const imageClient = new FakeClient([], null, { image: "GAMBAR", mimeType: "image/jpeg", text: "kucing" });
    const router = new ModelRouter([], imageClient);
    expect(await router.generateImage({ prompt: "kucing" })).toEqual({
      image: "GAMBAR",
      mimeType: "image/jpeg",
      text: "kucing",
    });
    expect(imageClient.imageCalls).toEqual([{ prompt: "kucing" }]);

    const broken: GeminiApi = {
      async *streamReply(): AsyncGenerator<string, void, unknown> {
        throw new Error("bukan GeminiError");
      },
      async generateImage(): Promise<ImageResult> {
        throw new Error("tidak dipakai");
      },
    };
    const failing = new ModelRouter([candidate("gemini", "x", broken)], imageClient);
    await expect(collect(failing.streamReply({ model: "x", history: [], prompt: "Hai" }))).rejects.toBeInstanceOf(
      GeminiError,
    );
  });
});

describe("buildProviderChain", () => {
  const geminiSse = (text: string): Response =>
    new Response(
      `data: ${JSON.stringify({
        candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }],
      })}\n\n`,
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );

  const nvidiaSse = (text: string): Response =>
    new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );

  it("prefers NVIDIA primary, falls back through NVIDIA models, then Gemini", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const calls: Array<{ url: string; model?: string }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      calls.push({ url, model: body.model });
      if (url.startsWith("https://nv.test/")) {
        return new Response(
          JSON.stringify({ message: "content safety screening is temporarily unavailable" }),
          { status: 503, headers: { "content-type": "application/json" } },
        );
      }
      if (url.startsWith("https://gemini.test/")) return geminiSse("Dari Gemini");
      return new Response("not found", { status: 404 });
    };
    const config = makeConfig(
      { nvidiaApiKey: "nvapi-x" },
      { GEMINI_API_BASE: "https://gemini.test", NVIDIA_API_BASE: "https://nv.test" },
    );
    const router = buildProviderChain(config, { fetchImpl });
    const text = await collect(router.streamReply({ model: "x", history: [], prompt: "Halo" }));

    expect(text).toBe("Dari Gemini");
    expect(calls.slice(0, 3).map((call) => call.model)).toEqual([
      "nvidia/nemotron-3.5-super-vl-120b-a12b",
      "nvidia/nemotron-3.5-lightning-30b-a3b",
      "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
    ]);
    expect(calls[3].url).toContain("/models/gemini-3.5-flash-lite:streamGenerateContent");
    expect(warn).toHaveBeenCalled();
  });

  it("uses NVIDIA directly when it succeeds and never calls Gemini", async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.startsWith("https://nv.test/")) return nvidiaSse("Halo dari NVIDIA");
      return new Response("tidak boleh dipanggil", { status: 500 });
    };
    const config = makeConfig(
      { nvidiaApiKey: "nvapi-x" },
      { GEMINI_API_BASE: "https://gemini.test", NVIDIA_API_BASE: "https://nv.test" },
    );
    const router = buildProviderChain(config, { fetchImpl });
    expect(await collect(router.streamReply({ model: "x", history: [], prompt: "Halo" }))).toBe(
      "Halo dari NVIDIA",
    );
    expect(calls).toEqual(["https://nv.test/v1/chat/completions"]);
  });

  it("skips NVIDIA models for audio/PDF and when key is missing", async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url === "https://nv.test/v1/chat/completions") {
        return new Response(JSON.stringify({ message: "server error" }), { status: 500 });
      }
      if (url.startsWith("https://gemini.test/")) return geminiSse("Dari Gemini");
      return new Response("not found", { status: 404 });
    };
    const config = makeConfig(
      { nvidiaApiKey: "nvapi-x" },
      { GEMINI_API_BASE: "https://gemini.test", NVIDIA_API_BASE: "https://nv.test" },
    );
    const router = buildProviderChain(config, { fetchImpl });
    expect(
      await collect(
        router.streamReply({
          model: "x",
          history: [],
          prompt: "Transkrip",
          attachments: [{ data: "QUJD", mimeType: "audio/ogg" }],
        }),
      ),
    ).toBe("Dari Gemini");
    expect(calls).toEqual([
      "https://gemini.test/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse",
    ]);

    calls.length = 0;
    const noKeyConfig = makeConfig({ nvidiaApiKey: "" }, { GEMINI_API_BASE: "https://gemini.test" });
    const noKeyRouter = buildProviderChain(noKeyConfig, { fetchImpl });
    expect(await collect(noKeyRouter.streamReply({ model: "x", history: [], prompt: "Halo" }))).toBe(
      "Dari Gemini",
    );
    expect(calls).toEqual([
      "https://gemini.test/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse",
    ]);
  });

  it("uses only NVIDIA primary and then Gemini for image attachments", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.startsWith("https://nv.test/")) {
        return new Response(JSON.stringify({ message: "safety screening unavailable" }), {
          status: 503,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.startsWith("https://gemini.test/")) return geminiSse("Itu foto kucing");
      return new Response("not found", { status: 404 });
    };
    const config = makeConfig(
      { nvidiaApiKey: "nvapi-x" },
      { GEMINI_API_BASE: "https://gemini.test", NVIDIA_API_BASE: "https://nv.test" },
    );
    const router = buildProviderChain(config, { fetchImpl });
    const text = await collect(
      router.streamReply({
        model: "x",
        history: [],
        prompt: "Jelaskan",
        attachments: [{ data: "QUJD", mimeType: "image/jpeg" }],
      }),
    );
    expect(text).toBe("Itu foto kucing");
    expect(calls.filter((url) => url.startsWith("https://nv.test/"))).toHaveLength(1);
    expect(calls[calls.length - 1]).toContain("https://gemini.test/v1beta/models/");
    expect(warn).toHaveBeenCalled();
  });

  it("prefers Agnes primary, Agnes fallback, NVIDIA models, then Gemini", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const calls: Array<{ url: string; model?: string }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      calls.push({ url, model: body.model });
      if (url.startsWith("https://agnes.test/")) {
        return new Response(JSON.stringify({ error: { message: "rate limit exceeded", code: 429 } }), {
          status: 429,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.startsWith("https://nv.test/")) {
        return new Response(JSON.stringify({ message: "server error" }), {
          status: 500,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.startsWith("https://gemini.test/")) return geminiSse("Dari Gemini");
      return new Response("not found", { status: 404 });
    };
    const config = makeConfig(
      {
        agnesApiKey: "sk-agnes-x",
        nvidiaApiKey: "nvapi-x",
        agnesApiBase: "https://agnes.test",
        nvidiaApiBase: "https://nv.test",
      },
      { GEMINI_API_BASE: "https://gemini.test" },
    );
    const router = buildProviderChain(config, { fetchImpl });
    const text = await collect(router.streamReply({ model: "x", history: [], prompt: "Halo" }));

    expect(text).toBe("Dari Gemini");
    expect(calls.slice(0, 5).map((call) => call.model)).toEqual([
      DEFAULT_AGNES_MODEL,
      DEFAULT_AGNES_FALLBACK_MODELS[0],
      DEFAULT_NVIDIA_MODEL,
      DEFAULT_NVIDIA_FALLBACK_MODELS[0],
      DEFAULT_NVIDIA_FALLBACK_MODELS[1],
    ]);
    expect(calls[0].url).toBe("https://agnes.test/v1/chat/completions");
    expect(calls[5].url).toContain("/models/gemini-3.5-flash-lite:streamGenerateContent");
    expect(warn).toHaveBeenCalled();
  });

  it("uses Agnes primary for text and image attachments without calling fallbacks", async () => {
    const calls: Array<{ url: string; body: Record<string, any> }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      if (url.startsWith("https://agnes.test/")) return nvidiaSse("Halo dari Agnes");
      return new Response("tidak boleh dipanggil", { status: 500 });
    };
    const config = makeConfig(
      {
        agnesApiKey: "sk-agnes-x",
        nvidiaApiKey: "nvapi-x",
        agnesApiBase: "https://agnes.test",
        nvidiaApiBase: "https://nv.test",
      },
      { GEMINI_API_BASE: "https://gemini.test" },
    );
    const router = buildProviderChain(config, { fetchImpl });

    expect(await collect(router.streamReply({ model: "x", history: [], prompt: "Halo" }))).toBe(
      "Halo dari Agnes",
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://agnes.test/v1/chat/completions");
    expect(calls[0].body.model).toBe(DEFAULT_AGNES_MODEL);
    expect(calls[0].body.chat_template_kwargs).toEqual({ enable_thinking: false });

    calls.length = 0;
    expect(
      await collect(
        router.streamReply({
          model: "x",
          history: [],
          prompt: "Jelaskan gambar ini",
          attachments: [{ data: "QUJD", mimeType: "image/jpeg" }],
        }),
      ),
    ).toBe("Halo dari Agnes");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://agnes.test/v1/chat/completions");
    expect(calls[0].body.messages[1].content[0].type).toBe("image_url");
  });

  it("delegates generateImage to Gemini", async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push(url);
      expect(JSON.parse(String(init?.body)).contents[0].parts[0].text).toBe("kucing");
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ inlineData: { data: "QUJD", mimeType: "image/png" } }] } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };
    const config = makeConfig(
      { nvidiaApiKey: "nvapi-x" },
      { GEMINI_API_BASE: "https://gemini.test", NVIDIA_API_BASE: "https://nv.test" },
    );
    const router = buildProviderChain(config, { fetchImpl });
    const result = await router.generateImage({ prompt: "kucing" });
    expect(result.image).toBe("QUJD");
    expect(calls).toEqual([
      "https://gemini.test/v1beta/models/gemini-3.1-flash-image:generateContent",
    ]);
  });
});
