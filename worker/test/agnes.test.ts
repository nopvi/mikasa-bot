import { describe, expect, it } from "vitest";

import { AgnesClient } from "../src/agnes";
import { GeminiError } from "../src/gemini";
import { NvidiaError } from "../src/nvidia";
import { makeConfig } from "./helpers";

interface ApiCall {
  url: string;
  headers: Headers;
  body: Record<string, any>;
}

function sseResponse(events: string[]): Response {
  return new Response(events.join(""), {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

function event(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

const DONE = "data: [DONE]\n\n";

function makeAgnesConfig(overrides: Record<string, unknown> = {}) {
  return makeConfig({
    agnesApiKey: "sk-agnes-test",
    agnesModel: "agnes-utama",
    agnesApiBase: "https://agnes.test",
    ...overrides,
  });
}

async function collect(stream: AsyncGenerator<string, void, unknown>): Promise<string> {
  let text = "";
  for await (const piece of stream) text += piece;
  return text;
}

describe("AgnesClient.streamReply", () => {
  it("sends Agnes endpoint, auth, model, thinking-off flag, tools, and images", async () => {
    const calls: ApiCall[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({
        url: String(input),
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)),
      });
      return sseResponse([
        event({ choices: [{ delta: { content: "Halo " } }] }),
        event({ choices: [{ delta: { content: "dari Agnes" }, finish_reason: "stop" }] }),
        DONE,
      ]);
    };
    const config = makeAgnesConfig();
    const client = new AgnesClient(config, { fetchImpl });

    const text = await collect(
      client.streamReply({
        model: config.agnesModel,
        history: [
          ["user", "Halo"],
          ["model", "Hai"],
        ],
        prompt: "Apa isinya?",
        attachments: [{ data: "QUJD", mimeType: "image/png" }],
      }),
    );

    expect(text).toBe("Halo dari Agnes");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://agnes.test/v1/chat/completions");
    expect(calls[0].headers.get("authorization")).toBe("Bearer sk-agnes-test");
    expect(calls[0].body.model).toBe("agnes-utama");
    expect(calls[0].body.stream).toBe(true);
    expect(calls[0].body.max_tokens).toBe(4096);
    expect(calls[0].body.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(calls[0].body.tools.map((tool: any) => tool.function.name)).toEqual(["web_search", "baca_url"]);
    expect(calls[0].body.messages[1]).toEqual({ role: "user", content: "Halo" });
    expect(
      calls[0].body.messages.filter((message: any) => message.role === "assistant"),
    ).toHaveLength(0);
    expect(JSON.stringify(calls[0].body.messages)).not.toContain("Hai");
    const content = calls[0].body.messages[2].content;
    expect(content[0]).toEqual({ type: "image_url", image_url: { url: "data:image/png;base64,QUJD" } });
    expect(content[1]).toEqual({ type: "text", text: "Apa isinya?" });
  });

  it("omits chat_template_kwargs when Agnes thinking is enabled", async () => {
    let body: Record<string, any> | null = null;
    const fetchImpl: typeof fetch = async (_input, init) => {
      body = JSON.parse(String(init?.body));
      return sseResponse([event({ choices: [{ delta: { content: "Oke" }, finish_reason: "stop" }] }), DONE]);
    };
    const config = makeAgnesConfig({ agnesEnableThinking: true });
    const client = new AgnesClient(config, { fetchImpl });
    expect(await collect(client.streamReply({ model: config.agnesModel, history: [], prompt: "Hai" }))).toBe(
      "Oke",
    );
    expect(body!.chat_template_kwargs).toBeUndefined();
  });

  it("reports errors with Agnes AI name and env key", async () => {
    const client = new AgnesClient(makeAgnesConfig(), {
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { message: "Invalid API key", code: 401 } }), {
          status: 401,
          headers: { "content-type": "application/json" },
        }),
    });
    try {
      await collect(client.streamReply({ model: "agnes-utama", history: [], prompt: "Hai" }));
      throw new Error("seharusnya gagal");
    } catch (err) {
      expect(err).toBeInstanceOf(NvidiaError);
      expect(err).toBeInstanceOf(GeminiError);
      const error = err as NvidiaError;
      expect(error.kind).toBe("auth");
      expect(error.userMessage).toContain("Agnes AI");
      expect(error.userMessage).toContain("AGNES_API_KEY");
    }
  });
});
