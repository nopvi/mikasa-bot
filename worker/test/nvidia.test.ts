import { describe, expect, it } from "vitest";

import { GeminiError } from "../src/gemini";
import { NvidiaClient, NvidiaError } from "../src/nvidia";
import { makeConfig } from "./helpers";

interface ApiCall {
  url: string;
  headers: Headers;
  body: Record<string, any>;
}

function sseResponse(events: string[], chunkSize = 17): Response {
  const text = events.join("");
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let offset = 0; offset < text.length; offset += chunkSize) {
        controller.enqueue(encoder.encode(text.slice(offset, offset + chunkSize)));
      }
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
}

function event(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

const DONE = "data: [DONE]\n\n";

function makeNvidiaConfig(overrides: Record<string, unknown> = {}) {
  return makeConfig(
    { nvidiaApiKey: "nvapi-test", nvidiaModel: "nvidia/utama", ...overrides },
    { NVIDIA_API_BASE: "https://nv.test" },
  );
}

async function collect(stream: AsyncGenerator<string, void, unknown>): Promise<string> {
  let text = "";
  for await (const piece of stream) text += piece;
  return text;
}

describe("NvidiaClient.streamReply", () => {
  it("streams content, ignores reasoning, and sends OpenAI-compatible payload", async () => {
    const calls: ApiCall[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({
        url: String(input),
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)),
      });
      return sseResponse([
        event({ choices: [{ delta: { reasoning_content: "berpikir dulu" } }] }),
        event({ choices: [{ delta: { content: "Halo " } }] }),
        event({ choices: [{ delta: { content: "dunia!" }, finish_reason: "stop" }] }),
        DONE,
      ]);
    };
    const config = makeNvidiaConfig();
    const client = new NvidiaClient(config, { fetchImpl });

    const text = await collect(
      client.streamReply({
        model: config.nvidiaModel,
        history: [
          ["user", "Halo"],
          ["model", "Hai"],
          ["user", "   "],
        ],
        prompt: "Apa kabar?",
        systemContext: "MEMORI: @budi suka kopi",
      }),
    );

    expect(text).toBe("Halo dunia!");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://nv.test/v1/chat/completions");
    expect(calls[0].headers.get("authorization")).toBe("Bearer nvapi-test");
    expect(calls[0].body.model).toBe("nvidia/utama");
    expect(calls[0].body.stream).toBe(true);
    expect(calls[0].body.max_tokens).toBe(4096);
    expect(calls[0].body.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(calls[0].body.tool_choice).toBe("auto");
    expect(calls[0].body.tools.map((tool: any) => tool.function.name)).toEqual(["web_search", "baca_url"]);
    expect(calls[0].body.messages[0].role).toBe("system");
    expect(calls[0].body.messages[0].content).toContain("Mikasa Ackerman");
    expect(calls[0].body.messages[0].content).toContain("web_search");
    expect(calls[0].body.messages[0].content).toContain("MEMORI: @budi suka kopi");
    expect(calls[0].body.messages.slice(1)).toEqual([
      { role: "user", content: "Halo" },
      { role: "user", content: "Apa kabar?" },
    ]);
    expect(
      calls[0].body.messages.filter((message: any) => message.role === "assistant"),
    ).toHaveLength(0);
    expect(JSON.stringify(calls[0].body.messages)).not.toContain("Hai");
  });

  it("omits tools and web instructions when web search is disabled", async () => {
    let body: Record<string, any> | null = null;
    const fetchImpl: typeof fetch = async (_input, init) => {
      body = JSON.parse(String(init?.body));
      return sseResponse([event({ choices: [{ delta: { content: "Oke" }, finish_reason: "stop" }] }), DONE]);
    };
    const config = makeNvidiaConfig({ enableWebSearch: false });
    const client = new NvidiaClient(config, { fetchImpl });
    expect(await collect(client.streamReply({ model: config.nvidiaModel, history: [], prompt: "Hai" }))).toBe(
      "Oke",
    );
    expect(body!.tools).toBeUndefined();
    expect(body!.tool_choice).toBeUndefined();
    expect(body!.messages[0].content).not.toContain("web_search");
  });

  it("can enable NVIDIA thinking via config", async () => {
    let body: Record<string, any> | null = null;
    const fetchImpl: typeof fetch = async (_input, init) => {
      body = JSON.parse(String(init?.body));
      return sseResponse([event({ choices: [{ delta: { content: "Oke" }, finish_reason: "stop" }] }), DONE]);
    };
    const config = makeNvidiaConfig({ enableWebSearch: false, nvidiaEnableThinking: true });
    const client = new NvidiaClient(config, { fetchImpl });
    expect(await collect(client.streamReply({ model: config.nvidiaModel, history: [], prompt: "Hai" }))).toBe(
      "Oke",
    );
    expect(body!.chat_template_kwargs).toBeUndefined();
  });

  it("runs tool calls for web search and baca_url until the model answers", async () => {
    const apiCalls: ApiCall[] = [];
    const ddgHtml = `
      <a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnews.test%2F1" class='result-link'>Berita Satu</a></td></tr>
      <tr><td class='result-snippet'>Ringkasan berita satu.</td></tr>
      <a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnews.test%2F2" class='result-link'>Berita Dua</a></td></tr>
      <tr><td class='result-snippet'>Ringkasan berita dua.</td></tr>`;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.startsWith("https://nv.test/")) {
        const body = JSON.parse(String(init?.body));
        apiCalls.push({ url, headers: new Headers(init?.headers), body });
        if (apiCalls.length === 1) {
          return sseResponse([
            event({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_1",
                        type: "function",
                        function: { name: "web_search", arguments: '{"query":"berita' },
                      },
                    ],
                  },
                },
              ],
            }),
            event({
              choices: [
                {
                  delta: {
                    tool_calls: [{ index: 0, function: { arguments: ' hari ini"}' } }],
                  },
                },
              ],
            }),
            event({ choices: [{ delta: {}, finish_reason: "tool_calls" }] }),
            DONE,
          ]);
        }
        if (apiCalls.length === 2) {
          return sseResponse([
            event({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_2",
                        type: "function",
                        function: { name: "baca_url", arguments: '{"url":"https://news.test/1"}' },
                      },
                    ],
                  },
                },
              ],
            }),
            event({ choices: [{ delta: {}, finish_reason: "tool_calls" }] }),
            DONE,
          ]);
        }
        return sseResponse([
          event({ choices: [{ delta: { content: 'Berdasarkan berita, ini jawabannya.' }, finish_reason: "stop" }] }),
          DONE,
        ]);
      }
      if (url.includes("lite.duckduckgo.com")) return new Response(ddgHtml, { status: 200 });
      if (url === "https://news.test/1") {
        return new Response(
          "<html><head><title>Berita Satu</title></head><body><article><p>Isi berita pertama yang lengkap.</p></article></body></html>",
          { status: 200, headers: { "content-type": "text/html" } },
        );
      }
      return new Response("not found", { status: 404 });
    };
    const config = makeNvidiaConfig();
    const client = new NvidiaClient(config, { fetchImpl });

    const text = await collect(
      client.streamReply({
        model: config.nvidiaModel,
        history: [],
        prompt: "Apa berita hari ini? => https://news.test/1",
      }),
    );

    expect(text).toBe("Berdasarkan berita, ini jawabannya.");
    expect(apiCalls).toHaveLength(3);

    const secondMessages = apiCalls[1].body.messages;
    const assistant = secondMessages.find((message: any) => message.role === "assistant");
    expect(assistant.tool_calls[0].id).toBe("call_1");
    expect(assistant.tool_calls[0].function).toEqual({
      name: "web_search",
      arguments: '{"query":"berita hari ini"}',
    });
    const toolResult = secondMessages.find((message: any) => message.role === "tool");
    expect(toolResult.tool_call_id).toBe("call_1");
    expect(toolResult.content).toContain("Berita Satu");
    expect(toolResult.content).toContain("https://news.test/1");

    const thirdMessages = apiCalls[2].body.messages;
    const toolResults = thirdMessages.filter((message: any) => message.role === "tool");
    expect(toolResults).toHaveLength(2);
    expect(toolResults[1].tool_call_id).toBe("call_2");
    expect(toolResults[1].content).toContain("Isi berita pertama");
    // Tautan di prompt juga diambil otomatis dan disisipkan sebagai konteks.
    const userMessage = thirdMessages.find((message: any) => message.role === "user");
    expect(userMessage.content).toContain("<konten_tautan>");
    expect(userMessage.content).toContain("Isi berita pertama");
  });

  it("sends image attachments as data URLs and rejects non-image attachments", async () => {
    let body: Record<string, any> | null = null;
    const fetchImpl: typeof fetch = async (_input, init) => {
      body = JSON.parse(String(init?.body));
      return sseResponse([event({ choices: [{ delta: { content: "Itu gambar merah." }, finish_reason: "stop" }] }), DONE]);
    };
    const config = makeNvidiaConfig();
    const client = new NvidiaClient(config, { fetchImpl });
    const text = await collect(
      client.streamReply({
        model: config.nvidiaModel,
        history: [],
        prompt: "Apa isinya?",
        attachments: [{ data: "QUJD", mimeType: "image/png" }],
      }),
    );
    expect(text).toBe("Itu gambar merah.");
    const content = body!.messages[1].content;
    expect(content[0]).toEqual({ type: "image_url", image_url: { url: "data:image/png;base64,QUJD" } });
    expect(content[1]).toEqual({ type: "text", text: "Apa isinya?" });

    const audioClient = new NvidiaClient(config, {
      fetchImpl: async () => {
        throw new Error("fetch tidak boleh dipanggil");
      },
    });
    await expect(
      collect(
        audioClient.streamReply({
          model: config.nvidiaModel,
          history: [],
          prompt: "Transkrip",
          attachments: [{ data: "QUJD", mimeType: "audio/ogg" }],
        }),
      ),
    ).rejects.toMatchObject({ kind: "unsupported" });
  });

  it("translates HTTP, network, timeout, and empty-stream errors", async () => {
    const config = makeNvidiaConfig();
    const run = async (fetchImpl: typeof fetch, overrides: Record<string, unknown> = {}) => {
      const client = new NvidiaClient(makeNvidiaConfig(overrides), { fetchImpl });
      try {
        await collect(client.streamReply({ model: config.nvidiaModel, history: [], prompt: "Hai" }));
        throw new Error("seharusnya gagal");
      } catch (err) {
        expect(err).toBeInstanceOf(NvidiaError);
        expect(err).toBeInstanceOf(GeminiError);
        return err as NvidiaError;
      }
    };

    const jsonError = (status: number, body: unknown): Response =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

    expect(
      (await run(async () => jsonError(401, { error: { message: "Invalid API key", code: 401 } }))).kind,
    ).toBe("auth");
    expect(
      (await run(async () => jsonError(429, { error: { message: "rate limit exceeded", code: 429 } }))).kind,
    ).toBe("rate_limit");
    expect(
      (await run(async () => jsonError(404, { detail: "Function 'x' not found for account", title: "Not Found" })))
        .kind,
    ).toBe("model");
    expect(
      (await run(async () => jsonError(503, { message: "content safety screening is temporarily unavailable" })))
        .kind,
    ).toBe("server");
    expect(
      (await run(async () => {
        throw new TypeError("fetch failed");
      })).kind,
    ).toBe("network");
    expect(
      (await run(
        async (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              const err = new Error("aborted");
              err.name = "AbortError";
              reject(err);
            });
          }),
        { nvidiaTimeoutSeconds: 0.02 },
      )).kind,
    ).toBe("timeout");
    expect(
      (await run(async () => sseResponse([event({ choices: [{ delta: {}, finish_reason: "stop" }] }), DONE]))).kind,
    ).toBe("empty");
  });

  it("uses an idle timeout so long streaming responses are not cut off", async () => {
    const encoder = new TextEncoder();
    const streamingFetch = (chunks: string[], gapMs: number, stallAfter?: number): typeof fetch => {
      return async (_input, init) => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            let index = 0;
            let stopped = false;
            const abort = (): void => {
              if (stopped) return;
              stopped = true;
              const err = new Error("aborted");
              err.name = "AbortError";
              controller.error(err);
            };
            if (init?.signal?.aborted) {
              abort();
              return;
            }
            init?.signal?.addEventListener("abort", abort, { once: true });
            const push = (): void => {
              if (stopped || index >= chunks.length) return;
              controller.enqueue(encoder.encode(chunks[index]));
              index += 1;
              if (index === chunks.length) {
                controller.close();
                return;
              }
              if (stallAfter !== undefined && index >= stallAfter) return;
              setTimeout(push, gapMs);
            };
            push();
          },
        });
        return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
      };
    };

    const config = makeNvidiaConfig({ nvidiaTimeoutSeconds: 0.15 });
    const pieces = [
      event({ choices: [{ delta: { content: "Halo " } }] }),
      event({ choices: [{ delta: { content: "dari " } }] }),
      event({ choices: [{ delta: { content: "NVIDIA" } }] }),
      event({ choices: [{ delta: { content: "!" }, finish_reason: "stop" }] }),
      DONE,
    ];

    // Total streaming (~240 ms) lebih lama dari batas (150 ms), tetapi tiap jeda hanya 60 ms.
    const streamingClient = new NvidiaClient(config, { fetchImpl: streamingFetch(pieces, 60) });
    expect(
      await collect(streamingClient.streamReply({ model: config.nvidiaModel, history: [], prompt: "Hai" })),
    ).toBe("Halo dari NVIDIA!");

    // Jika data berhenti lebih lama dari batas, tetap dianggap timeout.
    const stallClient = new NvidiaClient(config, {
      fetchImpl: streamingFetch(pieces, 60, 1),
    });
    const received: string[] = [];
    await expect(
      (async () => {
        for await (const piece of stallClient.streamReply({
          model: config.nvidiaModel,
          history: [],
          prompt: "Hai",
        })) {
          received.push(piece);
        }
      })(),
    ).rejects.toMatchObject({ kind: "timeout" });
    expect(received).toEqual(["Halo "]);
  });

  it("uses a shorter timeout until the first chunk arrives", async () => {
    const config = makeNvidiaConfig({
      nvidiaTimeoutSeconds: 1.5,
      firstResponseTimeoutSeconds: 0.05,
    });
    const fetchImpl: typeof fetch = async (_input, init) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const timer = setTimeout(() => {
            controller.enqueue(
              new TextEncoder().encode(
                event({ choices: [{ delta: { content: "Telat" }, finish_reason: "stop" }] }) + DONE,
              ),
            );
            controller.close();
          }, 400);
          init?.signal?.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              const err = new Error("aborted");
              err.name = "AbortError";
              controller.error(err);
            },
            { once: true },
          );
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    };
    const client = new NvidiaClient(config, { fetchImpl });
    const started = Date.now();
    await expect(
      collect(client.streamReply({ model: config.nvidiaModel, history: [], prompt: "Hai" })),
    ).rejects.toMatchObject({ kind: "timeout" });
    expect(Date.now() - started).toBeLessThan(600);
  });

  it("propagates an in-stream error event before any content", async () => {
    const client = new NvidiaClient(makeNvidiaConfig(), {
      fetchImpl: async () =>
        sseResponse([event({ error: { message: "model overloaded", code: 503 } }), DONE]),
    });
    try {
      await collect(client.streamReply({ model: "nvidia/utama", history: [], prompt: "Hai" }));
      throw new Error("seharusnya gagal");
    } catch (err) {
      expect(err).toBeInstanceOf(NvidiaError);
      expect((err as NvidiaError).kind).toBe("server");
    }
  });

  it("generateImage is unsupported on NVIDIA", async () => {
    const client = new NvidiaClient(makeNvidiaConfig());
    await expect(client.generateImage({ prompt: "kucing" })).rejects.toBeInstanceOf(GeminiError);
  });
});
