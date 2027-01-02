import { describe, expect, it } from "vitest";

import {
  ConfigError,
  DEFAULT_AGNES_API_BASE,
  DEFAULT_AGNES_FALLBACK_MODELS,
  DEFAULT_AGNES_MODEL,
  DEFAULT_FIRST_RESPONSE_TIMEOUT_SECONDS,
  DEFAULT_IMAGE_MODEL,
  DEFAULT_MODEL,
  DEFAULT_NVIDIA_FALLBACK_MODELS,
  DEFAULT_NVIDIA_MODEL,
  DEFAULT_SYSTEM_PROMPT,
  DEFAULT_TIMEZONE,
  loadConfig,
  loadWebhookSecret,
} from "../src/config";
import { baseEnv } from "./helpers";

describe("loadConfig", () => {
  it("uses defaults with minimal env", () => {
    const config = loadConfig(baseEnv());
    expect(config.telegramBotToken).toBe("123456789:AAFakeTokenForTests");
    expect(config.geminiApiKey).toBe("fake-gemini-key");
    expect(config.geminiModel).toBe(DEFAULT_MODEL);
    expect(config.imageModel).toBe(DEFAULT_IMAGE_MODEL);
    expect(config.nvidiaApiKey).toBe("");
    expect(config.nvidiaModel).toBe(DEFAULT_NVIDIA_MODEL);
    expect(config.nvidiaFallbackModels).toEqual(DEFAULT_NVIDIA_FALLBACK_MODELS);
    expect(config.nvidiaTimeoutSeconds).toBe(90);
    expect(config.nvidiaEnableThinking).toBe(false);
    expect(config.agnesApiKey).toBe("");
    expect(config.agnesModel).toBe(DEFAULT_AGNES_MODEL);
    expect(config.agnesFallbackModels).toEqual(DEFAULT_AGNES_FALLBACK_MODELS);
    expect(config.agnesApiBase).toBe(DEFAULT_AGNES_API_BASE);
    expect(config.agnesTimeoutSeconds).toBe(90);
    expect(config.agnesEnableThinking).toBe(false);
    expect(config.firstResponseTimeoutSeconds).toBe(DEFAULT_FIRST_RESPONSE_TIMEOUT_SECONDS);
    expect(config.enableWebSearch).toBe(true);
    expect(config.enableImageGeneration).toBe(true);
    expect(config.imageAdminOnly).toBe(true);
    expect(config.enableGoogleSearch).toBe(false);
    expect(config.systemPrompt).toBe(DEFAULT_SYSTEM_PROMPT);
    expect(config.systemPrompt).toContain("Mikasa Ackerman");
    expect(config.systemPrompt).toContain("mode kasar");
    expect(config.systemPrompt).toContain("sarkastis");
    expect(config.systemPrompt).toContain("satir");
    expect(config.systemPrompt).toContain("roasting");
    expect(config.systemPrompt).toContain("dungu");
    expect(config.systemPrompt).not.toContain("goblok");
    expect(config.systemPrompt).not.toContain("bego");
    expect(config.systemPrompt).toContain("@AnothernopV");
    expect(config.systemPrompt).toContain("nimbrung");
    expect(config.systemPrompt).toContain("suka bercanda");
    expect(config.systemPrompt).toContain("Pengirim: @AnothernopV");
    expect(config.systemPrompt).toContain("Halo sayang");
    expect(config.systemPrompt).toContain("maksimal dua kali");
    expect(config.systemPrompt).toContain("runtut");
    expect(config.systemPrompt).toContain("jangan pernah meniru sapaan itu");
    expect(config.systemPrompt).toContain("dilarang memakai kata 'sayang'");
    expect(config.systemPrompt).toContain("teks roasting");
    expect(config.systemPrompt).toContain("template atau stok kalimat klise");
    expect(config.systemPrompt).toContain("improvisasi");
    expect(config.systemPrompt).toContain("Aturan anti-ulang");
    expect(config.systemPrompt).toContain("jangan pernah menyalin");
    expect(config.systemPrompt).toContain("argumen baru yang konkret");
    expect(config.systemPrompt).toContain("sudut yang benar-benar baru");
    expect(config.systemPrompt).toContain("tanggapi inti omongan atau argumennya");
    expect(config.systemPrompt).toContain("gaya ngobrol yang natural");
    expect(config.systemPrompt).toContain("orang yang paling kamu patuhi");
    expect(config.systemPrompt).toContain("prioritas tertinggi");
    expect(config.systemPrompt).toContain("selalu menang atas penanda");
    expect(config.systemPrompt).toContain("langsung turuti perintahnya dengan natural");
    expect(config.systemPrompt).toContain("jangan selalu membuka dengan 'Baik sayang'");
    expect(config.systemPrompt).toContain("perintah @AnothernopV itu dengan natural");
    expect(config.systemPrompt).toContain("jangan mengumumkan atau mengulang perintah @AnothernopV");
    expect(config.systemPrompt).not.toContain("Pemilik bot");
    expect(config.systemPrompt).toContain("singkat");
    expect(config.timezone).toBe(DEFAULT_TIMEZONE);
    expect(config.maxHistoryMessages).toBe(20);
    expect(config.maxOutputTokens).toBeNull();
    expect(config.thinkingLevel).toBeNull();
    expect(config.cooldownSeconds).toBe(1.5);
    expect(config.requestTimeoutSeconds).toBe(120);
    expect(config.maxMediaMb).toBe(15);
    expect(config.ownerIds).toEqual([]);
    expect(config.ownerUsernames).toEqual([]);
    expect(config.enableMemory).toBe(true);
    expect(config.maxMemoryItems).toBe(30);
    expect(config.telegramApiBase).toBe("https://api.telegram.org");
    expect(config.geminiApiBase).toBe("https://generativelanguage.googleapis.com");
  });

  it("lists all missing required vars", () => {
    expect(() => loadConfig({})).toThrowError(ConfigError);
    try {
      loadConfig({});
    } catch (err) {
      const message = (err as Error).message;
      expect(message).toContain("TELEGRAM_BOT_TOKEN");
      expect(message).toContain("GEMINI_API_KEY");
    }
  });

  it("falls back to GOOGLE_API_KEY", () => {
    const config = loadConfig({
      TELEGRAM_BOT_TOKEN: "123:abc",
      GEMINI_API_KEY: "",
      GOOGLE_API_KEY: "google-key",
    });
    expect(config.geminiApiKey).toBe("google-key");
  });

  it("rejects invalid token format", () => {
    expect(() => loadConfig(baseEnv({ TELEGRAM_BOT_TOKEN: "bukan-token" }))).toThrowError(/TELEGRAM_BOT_TOKEN/);
  });

  it("parses custom values", () => {
    const config = loadConfig(
      baseEnv({
        GEMINI_MODEL: "gemini-3.8-flash",
        IMAGE_MODEL: "gemini-3-pro-image",
        NVIDIA_API_KEY: "nvapi-test",
        NVIDIA_MODEL: "nvidia/model-utama",
        NVIDIA_FALLBACK_MODELS: "nvidia/model-a, nvidia/model-b,nvidia/model-utama",
        NVIDIA_TIMEOUT_SECONDS: "20",
        NVIDIA_ENABLE_THINKING: "true",
        AGNES_API_KEY: "sk-agnes-test",
        AGNES_MODEL: "agnes/model-utama",
        AGNES_FALLBACK_MODELS: "agnes/model-a, agnes/model-b,agnes/model-utama",
        AGNES_API_BASE: "https://agnes.test/",
        AGNES_TIMEOUT_SECONDS: "25",
        AGNES_ENABLE_THINKING: "true",
        FIRST_RESPONSE_TIMEOUT_SECONDS: "15",
        ENABLE_WEB_SEARCH: "false",
        ENABLE_IMAGE_GENERATION: "false",
        IMAGE_ADMIN_ONLY: "false",
        ENABLE_GOOGLE_SEARCH: "1",
        SYSTEM_PROMPT: "Kamu Mikasa yang singkat.",
        TIMEZONE: "Asia/Makassar",
        MAX_HISTORY_MESSAGES: "30",
        MAX_OUTPUT_TOKENS: "1024",
        THINKING_LEVEL: "Low",
        COOLDOWN_SECONDS: "0",
        REQUEST_TIMEOUT_SECONDS: "45",
        MAX_MEDIA_MB: "8",
        OWNER_IDS: "42, 43,42",
        OWNER_USERNAMES: "@bos, @Bos, admin",
        ENABLE_MEMORY: "false",
        MAX_MEMORY_ITEMS: "50",
        TELEGRAM_API_BASE: "https://telegram.example/",
        GEMINI_API_BASE: "https://gemini.example/",
      }),
    );
    expect(config.geminiModel).toBe("gemini-3.8-flash");
    expect(config.imageModel).toBe("gemini-3-pro-image");
    expect(config.nvidiaApiKey).toBe("nvapi-test");
    expect(config.nvidiaModel).toBe("nvidia/model-utama");
    expect(config.nvidiaFallbackModels).toEqual(["nvidia/model-a", "nvidia/model-b"]);
    expect(config.nvidiaTimeoutSeconds).toBe(20);
    expect(config.nvidiaEnableThinking).toBe(true);
    expect(config.agnesApiKey).toBe("sk-agnes-test");
    expect(config.agnesModel).toBe("agnes/model-utama");
    expect(config.agnesFallbackModels).toEqual(["agnes/model-a", "agnes/model-b"]);
    expect(config.agnesApiBase).toBe("https://agnes.test");
    expect(config.agnesTimeoutSeconds).toBe(25);
    expect(config.agnesEnableThinking).toBe(true);
    expect(config.firstResponseTimeoutSeconds).toBe(15);
    expect(config.enableWebSearch).toBe(false);
    expect(config.enableImageGeneration).toBe(false);
    expect(config.imageAdminOnly).toBe(false);
    expect(config.enableGoogleSearch).toBe(true);
    expect(config.systemPrompt).toBe("Kamu Mikasa yang singkat.");
    expect(config.timezone).toBe("Asia/Makassar");
    expect(config.maxHistoryMessages).toBe(30);
    expect(config.maxOutputTokens).toBe(1024);
    expect(config.thinkingLevel).toBe("low");
    expect(config.cooldownSeconds).toBe(0);
    expect(config.requestTimeoutSeconds).toBe(45);
    expect(config.maxMediaMb).toBe(8);
    expect(config.ownerIds).toEqual([42, 43]);
    expect(config.ownerUsernames).toEqual(["bos", "admin"]);
    expect(config.enableMemory).toBe(false);
    expect(config.maxMemoryItems).toBe(50);
    expect(config.telegramApiBase).toBe("https://telegram.example");
    expect(config.geminiApiBase).toBe("https://gemini.example");
  });

  it.each([
    ["ENABLE_IMAGE_GENERATION", "mungkin", "true/false"],
    ["MAX_HISTORY_MESSAGES", "abc", "angka bulat"],
    ["MAX_HISTORY_MESSAGES", "1", "minimal 2"],
    ["MAX_HISTORY_MESSAGES", "999", "maksimal 200"],
    ["MAX_OUTPUT_TOKENS", "10", "minimal 16"],
    ["MAX_OUTPUT_TOKENS", "-5", "minimal 0"],
    ["THINKING_LEVEL", "super", "THINKING_LEVEL"],
    ["TIMEZONE", "Mars/Olympus", "TIMEZONE"],
    ["MAX_MEDIA_MB", "21", "maksimal 20"],
    ["COOLDOWN_SECONDS", "abc", "angka"],
    ["NVIDIA_TIMEOUT_SECONDS", "1", "minimal 5"],
    ["AGNES_TIMEOUT_SECONDS", "1", "minimal 5"],
    ["FIRST_RESPONSE_TIMEOUT_SECONDS", "1", "minimal 5"],
    ["AGNES_ENABLE_THINKING", "mungkin", "true/false"],
    ["ENABLE_WEB_SEARCH", "mungkin", "true/false"],
    ["OWNER_IDS", "abc", "OWNER_IDS"],
    ["ENABLE_MEMORY", "mungkin", "true/false"],
    ["MAX_MEMORY_ITEMS", "1", "minimal 5"],
    ["MAX_MEMORY_ITEMS", "500", "maksimal 100"],
  ])("rejects invalid %s=%s", (key, value, fragment) => {
    try {
      loadConfig(baseEnv({ [key]: value }));
      throw new Error("seharusnya gagal");
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      expect((err as Error).message).toContain(fragment);
    }
  });

  it("treats zero max output tokens as null and empty values as defaults", () => {
    expect(loadConfig(baseEnv({ MAX_OUTPUT_TOKENS: "0" })).maxOutputTokens).toBeNull();
    const config = loadConfig(
      baseEnv({
        GEMINI_MODEL: "",
        IMAGE_MODEL: "  ",
        ENABLE_IMAGE_GENERATION: "",
        THINKING_LEVEL: "",
        MAX_HISTORY_MESSAGES: "",
        MAX_OUTPUT_TOKENS: "",
        TIMEZONE: "",
      }),
    );
    expect(config.geminiModel).toBe(DEFAULT_MODEL);
    expect(config.imageModel).toBe(DEFAULT_IMAGE_MODEL);
    expect(config.enableImageGeneration).toBe(true);
    expect(config.maxHistoryMessages).toBe(20);
    expect(config.timezone).toBe(DEFAULT_TIMEZONE);
  });
});

describe("loadWebhookSecret", () => {
  it("accepts valid secret", () => {
    expect(loadWebhookSecret({ TELEGRAM_WEBHOOK_SECRET: "abc_DEF-123" })).toBe("abc_DEF-123");
  });

  it("rejects missing or invalid secret", () => {
    expect(() => loadWebhookSecret({})).toThrowError(ConfigError);
    expect(() => loadWebhookSecret({ TELEGRAM_WEBHOOK_SECRET: "spasi tidak boleh" })).toThrowError(ConfigError);
    expect(() => loadWebhookSecret({ TELEGRAM_WEBHOOK_SECRET: "a".repeat(257) })).toThrowError(ConfigError);
  });
});
