// Klien Agnes AI (OpenAI-compatible chat completions) untuk Cloudflare Workers.
// Memakai ulang alur streaming, tool web, dan lampiran gambar milik NvidiaClient.

import type { BotConfig } from "./config";
import { NvidiaClient } from "./nvidia";

export class AgnesClient extends NvidiaClient {
  constructor(config: BotConfig, opts: { fetchImpl?: typeof fetch } = {}) {
    super(config, opts, {
      name: "Agnes AI",
      keyEnv: "AGNES_API_KEY",
      apiKey: config.agnesApiKey,
      apiBase: config.agnesApiBase,
      defaultModel: config.agnesModel,
      timeoutSeconds: config.agnesTimeoutSeconds,
      enableThinking: config.agnesEnableThinking,
    });
  }
}
