import { describe, expect, it } from "vitest";

import { TelegramApiError, TelegramClient } from "../src/telegram";

const TOKEN = "123456:AAFakeToken";

function okResponse(result: unknown): Response {
  return new Response(JSON.stringify({ ok: true, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

interface CapturedCall {
  url: string;
  init?: RequestInit;
}

function clientWith(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): { client: TelegramClient; calls: CapturedCall[] } {
  const calls: CapturedCall[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  };
  return {
    client: new TelegramClient({ token: TOKEN, apiBase: "https://tg.test/", fetchImpl }),
    calls,
  };
}

describe("TelegramClient", () => {
  it("sends JSON API calls with bot token in the path", async () => {
    const { client, calls } = clientWith(() =>
      okResponse({ message_id: 10, date: 0, chat: { id: 100, type: "private" }, text: "hai" }),
    );
    const message = await client.sendMessage(100, "hai", {
      parseMode: "HTML",
      replyToMessageId: 5,
      messageThreadId: 42,
    });
    expect(message.message_id).toBe(10);
    expect(calls[0].url).toBe(`https://tg.test/bot${TOKEN}/sendMessage`);
    expect(calls[0].init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      chat_id: 100,
      text: "hai",
      parse_mode: "HTML",
      reply_parameters: { message_id: 5, allow_sending_without_reply: true },
      message_thread_id: 42,
    });
  });

  it("calls edit, delete, chat action, member, and getMe methods", async () => {
    const { client, calls } = clientWith((url) => {
      if (url.endsWith("/getMe")) return okResponse({ id: 999, is_bot: true, username: "mikasa_bot" });
      if (url.endsWith("/getChatMember")) return okResponse({ status: "administrator" });
      if (url.endsWith("/getFile")) {
        return okResponse({ file_id: "f1", file_size: 8, file_path: "photos/file 1.jpg" });
      }
      return okResponse(true);
    });

    await client.editMessageText(100, 7, "<b>halo</b>", { parseMode: "HTML" });
    await client.deleteMessage(100, 7);
    await client.sendChatAction(100, "typing");
    expect((await client.getMe()).username).toBe("mikasa_bot");
    expect((await client.getChatMember(-500, 7)).status).toBe("administrator");
    await client.restrictChatMember(-500, 7, { can_send_messages: false }, 12345);
    const file = await client.getFile("f1");
    expect(file).toEqual({ fileId: "f1", fileSize: 8, filePath: "photos/file 1.jpg" });

    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      chat_id: 100,
      message_id: 7,
      text: "<b>halo</b>",
      parse_mode: "HTML",
    });
    expect(JSON.parse(String(calls[2].init?.body))).toEqual({ chat_id: 100, action: "typing" });
    expect(calls[4].url).toBe(`https://tg.test/bot${TOKEN}/getChatMember`);
    expect(JSON.parse(String(calls[4].init?.body))).toEqual({ chat_id: -500, user_id: 7 });
    expect(calls[5].url).toBe(`https://tg.test/bot${TOKEN}/restrictChatMember`);
    expect(JSON.parse(String(calls[5].init?.body))).toEqual({
      chat_id: -500,
      user_id: 7,
      permissions: { can_send_messages: false },
      until_date: 12345,
    });
  });

  it("uploads photos as multipart form data", async () => {
    const { client, calls } = clientWith(() =>
      okResponse({ message_id: 11, date: 0, chat: { id: 100, type: "private" } }),
    );
    const bytes = new TextEncoder().encode("PNGDATA");
    await client.sendPhoto(
      100,
      { bytes, filename: "mikasa.png", mimeType: "image/png" },
      "caption",
      { replyToMessageId: 5, messageThreadId: 42 },
    );
    expect(calls[0].url).toBe(`https://tg.test/bot${TOKEN}/sendPhoto`);
    const form = calls[0].init?.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get("chat_id")).toBe("100");
    expect(form.get("caption")).toBe("caption");
    expect(form.get("reply_parameters")).toBe(
      JSON.stringify({ message_id: 5, allow_sending_without_reply: true }),
    );
    expect(form.get("message_thread_id")).toBe("42");
    const photo = form.get("photo") as File;
    expect(photo.name).toBe("mikasa.png");
    expect(photo.type).toBe("image/png");
    expect(photo.size).toBe(bytes.byteLength);
  });

  it("downloads files with encoded path segments", async () => {
    const { client, calls } = clientWith((url) => {
      if (url.includes("/file/bot")) return new Response("FILEDATA", { status: 200 });
      return okResponse(true);
    });
    const bytes = await client.downloadFile("photos/file 1#2.jpg");
    expect(new TextDecoder().decode(bytes)).toBe("FILEDATA");
    expect(calls[0].url).toBe(`https://tg.test/file/bot${TOKEN}/photos/file%201%232.jpg`);
  });

  it("parses Telegram API errors including retry_after", async () => {
    const { client } = clientWith(
      () =>
        new Response(
          JSON.stringify({
            ok: false,
            error_code: 429,
            description: "Too Many Requests: retry after 3",
            parameters: { retry_after: 3 },
          }),
          { status: 429 },
        ),
    );
    try {
      await client.sendMessage(100, "hai");
      throw new Error("seharusnya gagal");
    } catch (err) {
      expect(err).toBeInstanceOf(TelegramApiError);
      const apiErr = err as TelegramApiError;
      expect(apiErr.errorCode).toBe(429);
      expect(apiErr.description).toContain("Too Many Requests");
      expect(apiErr.retryAfter).toBe(3);
    }
  });

  it("handles non-JSON responses and network errors", async () => {
    const badJson = clientWith(() => new Response("<html>bad gateway</html>", { status: 502 }));
    try {
      await badJson.client.sendMessage(100, "hai");
      throw new Error("seharusnya gagal");
    } catch (err) {
      expect(err).toBeInstanceOf(TelegramApiError);
      expect((err as TelegramApiError).errorCode).toBe(502);
    }

    const fetchImpl: typeof fetch = async () => {
      throw new TypeError("network down");
    };
    const networkClient = new TelegramClient({
      token: TOKEN,
      apiBase: "https://tg.test",
      fetchImpl,
    });
    try {
      await networkClient.getMe();
      throw new Error("seharusnya gagal");
    } catch (err) {
      expect(err).toBeInstanceOf(TelegramApiError);
      expect((err as TelegramApiError).errorCode).toBe(0);
    }
  });
});
