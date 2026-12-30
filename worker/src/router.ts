// Pemilih model otomatis: coba provider/model sesuai prioritas dan pindah ke
// kandidat berikutnya selama belum ada teks jawaban yang dikirim ke pengguna.

import { AgnesClient } from "./agnes";
import type { BotConfig } from "./config";
import { GeminiClient, GeminiError, type Attachment, type GeminiApi, type ImageResult, type StreamReplyOptions } from "./gemini";
import { NvidiaClient, NvidiaError } from "./nvidia";

export interface ModelCandidate {
  provider: "agnes" | "nvidia" | "gemini";
  model: string;
  client: GeminiApi;
  supports(attachments: Attachment[]): boolean;
}

function isImageAttachment(attachment: Attachment): boolean {
  return attachment.mimeType.toLowerCase().startsWith("image/");
}

export class ModelRouter implements GeminiApi {
  constructor(
    private readonly candidates: ModelCandidate[],
    private readonly imageClient: GeminiApi,
  ) {}

  async *streamReply(options: StreamReplyOptions): AsyncGenerator<string, void, unknown> {
    const attachments = options.attachments ?? [];
    const eligible = this.candidates.filter((candidate) => candidate.supports(attachments));
    if (!eligible.length) {
      throw new GeminiError(
        "Tidak ada model yang bisa memproses lampiran jenis ini. Coba kirim gambar, pesan suara, atau PDF ya.",
      );
    }

    let lastError: GeminiError | null = null;
    for (let index = 0; index < eligible.length; ) {
      const candidate = eligible[index];
      let emitted = false;
      try {
        for await (const piece of candidate.client.streamReply({
          ...options,
          model: candidate.model,
        })) {
          if (!piece) continue;
          emitted = true;
          yield piece;
        }
        return;
      } catch (err) {
        const normalized =
          err instanceof GeminiError
            ? err
            : new GeminiError(
                "Terjadi kendala tak terduga saat membuat jawaban. Coba lagi ya.",
                String(err),
              );
        lastError = normalized;
        if (emitted) throw normalized;

        let nextIndex = index + 1;
        // Timeout/network/auth biasanya berlaku untuk seluruh penyedia, bukan
        // satu model saja; langsung lompat ke penyedia berikutnya (Gemini)
        // daripada menunggu beberapa timeout beruntun.
        const skipProvider =
          normalized instanceof NvidiaError &&
          (normalized.kind === "timeout" || normalized.kind === "network" || normalized.kind === "auth");
        if (skipProvider) {
          while (nextIndex < eligible.length && eligible[nextIndex].provider === candidate.provider) {
            nextIndex += 1;
          }
        }
        if (nextIndex >= eligible.length) throw normalized;
        const next = eligible[nextIndex];
        console.warn(
          `[mikasa] ${candidate.provider}:${candidate.model} gagal sebelum ada jawaban ` +
            `(${normalized.detail || normalized.userMessage}); mencoba ${next.provider}:${next.model}`,
        );
        index = nextIndex;
      }
    }
    throw (
      lastError ??
      new GeminiError("Tidak ada model yang bisa memberi jawaban. Coba lagi beberapa saat lagi ya.")
    );
  }

  async generateImage(options: { prompt: string; reference?: Attachment | null }): Promise<ImageResult> {
    return this.imageClient.generateImage(options);
  }
}

export function buildProviderChain(
  config: BotConfig,
  opts: { fetchImpl?: typeof fetch } = {},
): ModelRouter {
  const gemini = new GeminiClient(config, opts);
  const candidates: ModelCandidate[] = [];

  if (config.agnesApiKey) {
    const agnes = new AgnesClient(config, opts);
    // Model Agnes bisa membaca teks maupun gambar.
    for (const model of [config.agnesModel, ...config.agnesFallbackModels]) {
      candidates.push({
        provider: "agnes",
        model,
        client: agnes,
        supports: (attachments) => attachments.every(isImageAttachment),
      });
    }
  }

  if (config.nvidiaApiKey) {
    const nvidia = new NvidiaClient(config, opts);
    // Model utama bisa membaca gambar (vision-language); model fallback khusus teks.
    candidates.push({
      provider: "nvidia",
      model: config.nvidiaModel,
      client: nvidia,
      supports: (attachments) => attachments.every(isImageAttachment),
    });
    for (const fallbackModel of config.nvidiaFallbackModels) {
      candidates.push({
        provider: "nvidia",
        model: fallbackModel,
        client: nvidia,
        supports: (attachments) => attachments.length === 0,
      });
    }
  }

  candidates.push({
    provider: "gemini",
    model: config.geminiModel,
    client: gemini,
    supports: () => true,
  });

  return new ModelRouter(candidates, gemini);
}
