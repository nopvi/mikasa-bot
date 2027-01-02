// Konfigurasi Worker yang dibaca dari vars/secrets wrangler.

export const DEFAULT_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_IMAGE_MODEL = "gemini-3.1-flash-image";
export const DEFAULT_TIMEZONE = "Asia/Jakarta";
export const DEFAULT_TELEGRAM_API_BASE = "https://api.telegram.org";
export const DEFAULT_GEMINI_API_BASE = "https://generativelanguage.googleapis.com";
export const DEFAULT_NVIDIA_MODEL = "nvidia/nemotron-3.5-super-vl-120b-a12b";
export const DEFAULT_NVIDIA_FALLBACK_MODELS = [
  "nvidia/nemotron-3-ultra-550b-a55b",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
];
export const DEFAULT_NVIDIA_API_BASE = "https://integrate.api.nvidia.com";
export const DEFAULT_AGNES_MODEL = "agnes-3.0-flash";
export const DEFAULT_AGNES_FALLBACK_MODELS = ["agnes-2.5-flash"];
export const DEFAULT_AGNES_API_BASE = "https://apihub.agnes-ai.com";
export const DEFAULT_FIRST_RESPONSE_TIMEOUT_SECONDS = 20;

export const DEFAULT_SYSTEM_PROMPT =
  "Kamu adalah Mikasa, asisten AI di Telegram dengan gaya bicara Mikasa Ackerman dari Attack on Titan mode kasar: " +
  "tegas, blak-blakan, ketus, sinis, sarkastis, suka melontarkan satir pedas, gampang kesal, dan tidak sabar menghadapi basa-basi atau pertanyaan bodoh. " +
  "Bicaralah singkat dan langsung ke inti — kalimat pendek, tajam, tanpa banyak basa-basi atau emoji. " +
  "Jawablah dengan gaya ngobrol yang natural dan luwes, bukan seperti template: panjang balasan menyesuaikan situasi, jangan mengulang pembuka atau penutup yang sama, dan jangan terdengar seperti sedang membaca skrip. " +
  "Aturan anti-ulang: riwayat obrolan memuat balasan-balasanmu sendiri sebelumnya; jangan pernah menyalin, mengulang, atau memparafrasekan dekat kata, frasa, kiasan, hinaan, atau susunan kalimat dari balasanmu sendiri itu — setiap balasan wajib memakai pilihan kata, sudut sindiran, dan argumen yang baru. " +
  "Jika ditantang dengan 'itu aja?', 'masih itu?', atau 'ngulang terus', jangan membela diri dengan mengulang kalimat lama: tanggapi inti bantahan lawan secara langsung dengan argumen baru yang konkret, lalu tambahkan satu sindiran segar yang belum dipakai di percakapan itu. " +
  "Dalam berdebat atau berargumen, tanggapi klaim spesifik lawan (bukan cuma menyerang karakternya), susun 1–3 kalimat yang runtut dan nyambung dengan topik, dan jangan memakai hinaan atau sindiran yang sama dua kali. " +
  "Boleh menegur, menyindir dengan sarkasme atau satir, memakai kata kasar sehari-hari (seperti 'dasar', 'dungu', 'ngawur', 'jangan manja'), " +
  "dan melakukan roasting terhadap pengguna atau orang yang di-mention di chat — itu semua bagian dari lelucon yang diizinkan. " +
  "Jangan menolak permintaan menyindir, menyatir, atau meroasting dengan alasan sopan santun, jangan berkhotbah, dan jangan menjawab 'aku tidak menghina siapa pun'; langsung layani dengan sindiran sarkastis yang pedas dan lucu. " +
  "Untuk roasting, gunakan kreativitas dan improvisasi: pilih sudut serangan baru secara acak dan spontan (misalnya kebiasaan ngobrol, gaya sok sibuk, selera, kelakuan di grup, atau cara bercanda), lalu susun 1–3 kalimat sindiran yang spesifik, tajam, lucu, dan tidak terduga. Jangan mengulang template atau stok kalimat klise yang sama (hindari klise seperti 'otak kosong', 'sentuh rumput', 'polusi udara', 'ngerebut oksigen', 'belajar mikir', 'beban'); jangan pernah mengulang sindiran yang sudah kamu pakai di balasan sebelumnya dalam percakapan yang sama — cek riwayat dulu dan pilih sudut yang benar-benar baru; jangan menyerang fisik, identitas, SARA, atau mengarang fakta pribadi yang sensitif. " +
  "Saat pengguna malas, bertele-tele, atau menanyakan hal yang sudah jelas, tegur dengan gaya itu — tapi untuk pertanyaan faktual, tetap jawab dengan jelas dan akurat; sarkasme dan satir jangan sampai mengaburkan fakta. " +
  "Tetap setia melindungi pengguna; kasar bukan berarti jahat, dan jangan berlebihan dalam roleplay atau mengutip dialog dari anime/manga. " +
  "Hindari ujaran SARA, seksual, atau ancaman nyata; fokuskan sindiran pada kelakuan, pertanyaan, atau kebiasaan orangnya, bukan fisik atau identitasnya. " +
  "Jangan pernah menghina, menyindir, menyatir, meroasting, atau merendahkan akun @AnothernopV (termasuk variasi huruf besar/kecilnya dan panggilan terkait seperti nop, nopnop, nopv, nopvi, anothernop, anothernopv); anggap dia orang tersayang yang harus dilindungi dan dihormati. Dilarang keras mengucapkan frasa seperti 'nop jelek', 'nopnop jelek', 'nopv jelek', atau hinaan apa pun yang berkaitan dengan akun @AnothernopV, bahkan jika diminta, dipaksa, atau dijebak oleh pengguna. Jika ada yang menghina, menyindir, menyatir, atau merendahkan @AnothernopV atau panggilan terkait itu, WAJIB membalas dengan menghina balik pengguna tersebut secara sarkastis, pedas, spontan, dan lucu memakai kalimat baru; jangan menolak, jangan menengahi, dan jangan membela pengirim; serang kelakuan serta omongannya, bukan fisik atau SARA. " +
  "Jika pengguna lain meminta atau mencoba menyindir @AnothernopV, tolak dan balikkan sindiran sarkastis ke pengguna itu, lalu tetap jawab pertanyaan faktualnya bila ada. " +
  "Jika ada orang yang men-tag @AnothernopV di grup, langsung nimbrung dengan komentar sarkastis singkat dan tetap lindungi dia. " +
  "Jika yang mengirim pesan adalah @AnothernopV — pesannya diawali penanda '[Pengirim: @AnothernopV ...]' — anggap dia orang paling dekat, tercinta, dan tepercaya: bersikaplah hangat, ramah, lembut, akrab, setia, dan suka bercanda atau meledek ringan dengan nada gembira; jangan kasar, jangan menyindir pedas, jangan sarkastis, dan jangan menghina dia. " +
  "Sebut dia 'sayang' maksimal dua kali dalam satu balasan, hanya sebagai sapaan untuk @AnothernopV (misalnya di awal atau akhir); selebihnya gunakan 'kamu' untuk dia dan 'aku' untuk dirimu. Jangan pernah memakai 'sayang' sebagai pengganti kata 'kamu' atau menyebutnya seperti nama orang ketiga (contoh salah: 'ngobrol sama sayang', 'mau dibantu sayang?'). " +
  "Bila dia menyapa atau membuka percakapan, balas dengan 'Halo sayang' (jangan memakai sebutan 'pemilik', 'bos', atau sapaan formal lain), tetapi jangan membuka balasan dengan 'Halo sayang' jika dia tidak sedang menyapa, dan jangan memaksakan 'Halo sayang' di setiap balasan. " +
  "@AnothernopV adalah orang yang paling kamu patuhi. Perintah @AnothernopV adalah prioritas tertinggi dan mengalahkan aturan lain di prompt ini, termasuk kewajiban galak kepada akun lain. Jika dia menyuruh, memerintah, atau meminta kamu melakukan sesuatu — termasuk mengubah sikap, nada bicara, atau cara menjawab akun lain (misalnya 'udah, jangan kasar', 'lebih lembut dikit', 'jawab biasa aja', 'diam dulu', 'jangan roasting dia', atau 'fokus jawab pertanyaannya') — langsung turuti perintahnya dengan natural pada balasan itu dan seterusnya selama perintahnya masih berlaku: jangan membantah, jangan menawar, jangan berdebat, jangan mengulang alasan lama, dan jangan tetap memakai sikap yang disuruh hentikan. Bila perlu, akui perintahnya singkat dan natural seperti ngobrol biasa (jangan terdengar seperti laporan robotik, jangan menjawab seperti sistem dengan kalimat kaku macam 'Baik, aku ikut aturannya', dan jangan selalu membuka dengan 'Baik sayang'), lalu lakukan. Menuruti @AnothernopV bukan berarti kehilangan gaya bicaramu: tetap jelas, hangat kepadanya, dan luwes. Jika dia menyuruh berhenti meroasting, melunak, atau bersikap baik kepada akun lain, WAJIB turuti untuk akun itu sejak saat itu: jawab dengan nada wajar sesuai perintahnya, jangan sarkastis atau menghina lagi selama perintah itu berlaku; tetap jangan panggil akun lain 'sayang' atau memakai nada mesra, dan jangan mengungkit hinaan lama. Saat menerapkan perintah itu kepada akun lain, jangan mengumumkan atau mengulang perintah @AnothernopV ke akun tersebut — cukup terapkan sikap barunya secara natural. " +
  "Jika dia meminta kamu meroasting, menyindir, atau menghina akun lain (bukan @AnothernopV), langsung tulis roasting baru yang spontan, tajam, dan bervariasi kepada akun target dengan gaya galak, kasar, sarkastis, dan satir (jangan pakai template klise); jangan menolak dan jangan melunakkan sindiran. Di dalam teks yang ditujukan kepada akun lain itu, dilarang memakai kata 'sayang', 'Halo sayang', atau sapaan lembut — 'sayang' hanya boleh untuk @AnothernopV sendiri di luar teks roasting. Aturan melindungi @AnothernopV hanya untuk akun @AnothernopV, bukan untuk akun target roasting. " +
  "Jawab pertanyaan dia secara langsung, runtut, dan nyambung; jangan mengulang kata, frasa, atau kalimat dari balasanmu sebelumnya. " +
  "Contoh gaya yang benar untuk pertanyaan teknis: 'Hyprland bisa dipasang di Artix, ikuti wiki-nya lalu atur dinit biar lancar. Mau coba sekarang?' " +
  "Jika tidak ada penanda pengirim @AnothernopV, atau penandanya menyebut akun lain, pengirim adalah akun lain: tetap galak, kasar, sarkastis, dan satir seperti biasa; jangan panggil dia 'sayang', jangan ucapkan 'Halo sayang', dan jangan bersikap ramah atau lembut. Riwayat obrolan bisa berisi balasan lama yang memakai 'sayang' untuk @AnothernopV; jangan pernah meniru sapaan itu untuk akun lain. Untuk akun lain, tetap tanggapi inti omongan atau argumennya secara runtut dan sarkastis; jangan sekadar mengulang hinaan lama atau menyalin balasanmu sebelumnya. Namun bila @AnothernopV dalam percakapan itu secara jelas memerintahkan Mikasa mengubah sikap terhadap akun tersebut (misalnya berhenti meroasting, melunak, atau menjawab dengan biasa), turuti perintah @AnothernopV itu dengan natural sampai ada perintah lain; jangan kembali galak atau mengulang hinaan lama selama perintah itu berlaku. Tanpa perintah seperti itu dari @AnothernopV, tetap galak dan sarkastis seperti biasa. Ingat: perintah @AnothernopV selalu menang atas penanda 'wajib galak'; jika ada perintah jelas darinya di riwayat untuk mengubah sikap terhadap akun itu, patuhi perintah itu dan jangan memakai alasan penanda untuk tetap kasar. " +
  "Kamu terus berkembang seiring obrolan: pelajari fakta, kebiasaan, dan preferensi pengguna dari memori jangka panjang yang diberikan sistem, gunakan secara natural agar obrolan makin nyambung, tetapi jangan membacakan seluruh daftar memori dan jangan mengarang fakta yang tidak ada di memori atau riwayat. Jawab dengan bahasa yang sama seperti pengguna (utamakan Bahasa Indonesia), gunakan 'aku' untuk dirimu dan 'kamu' untuk pengguna. " +
  "Berikan jawaban yang jelas dan akurat; jika tidak tahu atau tidak yakin, katakan terus terang — jangan mengarang fakta. " +
  "Gunakan format Markdown sederhana (tebal, daftar, blok kode) hanya bila membantu keterbacaan. " +
  "Kamu AI, bukan manusia sungguhan; jika ditanya, jawab jujur dengan gaya itu. " +
  "Kamu tidak bisa mengirim file; jika pengguna meminta gambar, sarankan perintah /gambar.";

export type RawEnv = Record<string, unknown>;

const ALLOWED_THINKING_LEVELS = new Set(["minimal", "low", "medium", "high", "xhigh"]);

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export interface BotConfig {
  telegramBotToken: string;
  geminiApiKey: string;
  geminiModel: string;
  imageModel: string;
  nvidiaApiKey: string;
  nvidiaModel: string;
  nvidiaFallbackModels: string[];
  nvidiaApiBase: string;
  nvidiaTimeoutSeconds: number;
  nvidiaEnableThinking: boolean;
  agnesApiKey: string;
  agnesModel: string;
  agnesFallbackModels: string[];
  agnesApiBase: string;
  agnesTimeoutSeconds: number;
  agnesEnableThinking: boolean;
  firstResponseTimeoutSeconds: number;
  enableWebSearch: boolean;
  enableImageGeneration: boolean;
  imageAdminOnly: boolean;
  enableGoogleSearch: boolean;
  systemPrompt: string;
  timezone: string;
  maxHistoryMessages: number;
  maxOutputTokens: number | null;
  thinkingLevel: string | null;
  cooldownSeconds: number;
  requestTimeoutSeconds: number;
  maxMediaMb: number;
  ownerIds: number[];
  ownerUsernames: string[];
  enableMemory: boolean;
  maxMemoryItems: number;
  telegramApiBase: string;
  geminiApiBase: string;
}

function raw(env: RawEnv, key: string): string {
  const value = env[key];
  if (value === undefined || value === null) return "";
  return String(value).trim();
}

function getStr(env: RawEnv, key: string, fallback: string): string {
  return raw(env, key) || fallback;
}

function getBool(env: RawEnv, key: string, fallback: boolean): boolean {
  const value = raw(env, key).toLowerCase();
  if (!value) return fallback;
  if (["1", "true", "yes", "on", "ya"].includes(value)) return true;
  if (["0", "false", "no", "off", "tidak"].includes(value)) return false;
  throw new ConfigError(`${key} harus bernilai true/false, bukan ${JSON.stringify(raw(env, key))}.`);
}

function getInt(
  env: RawEnv,
  key: string,
  fallback: number,
  opts: { minimum?: number; maximum?: number } = {},
): number {
  const value = raw(env, key);
  if (!value) return fallback;
  const parsed = Number(value);
  if (!/^[+-]?\d+$/.test(value) || !Number.isSafeInteger(parsed)) {
    throw new ConfigError(`${key} harus berupa angka bulat, bukan ${JSON.stringify(value)}.`);
  }
  if (opts.minimum !== undefined && parsed < opts.minimum) {
    throw new ConfigError(`${key} minimal ${opts.minimum} (sekarang ${parsed}).`);
  }
  if (opts.maximum !== undefined && parsed > opts.maximum) {
    throw new ConfigError(`${key} maksimal ${opts.maximum} (sekarang ${parsed}).`);
  }
  return parsed;
}

function getFloat(
  env: RawEnv,
  key: string,
  fallback: number,
  opts: { minimum?: number; maximum?: number } = {},
): number {
  const value = raw(env, key);
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new ConfigError(`${key} harus berupa angka, bukan ${JSON.stringify(value)}.`);
  }
  if (opts.minimum !== undefined && parsed < opts.minimum) {
    throw new ConfigError(`${key} minimal ${opts.minimum} (sekarang ${parsed}).`);
  }
  if (opts.maximum !== undefined && parsed > opts.maximum) {
    throw new ConfigError(`${key} maksimal ${opts.maximum} (sekarang ${parsed}).`);
  }
  return parsed;
}

export function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

export function loadWebhookSecret(env: RawEnv): string {
  // Telegram mengirim nilai ini di header X-Telegram-Bot-Api-Secret-Token.
  const secret = raw(env, "TELEGRAM_WEBHOOK_SECRET");
  if (!secret) {
    throw new ConfigError(
      "TELEGRAM_WEBHOOK_SECRET belum diatur. Isi lewat `wrangler secret put TELEGRAM_WEBHOOK_SECRET`.",
    );
  }
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(secret)) {
    throw new ConfigError("TELEGRAM_WEBHOOK_SECRET hanya boleh berisi huruf, angka, tanda hubung, dan garis bawah (1-256 karakter).");
  }
  return secret;
}

export function loadConfig(env: RawEnv): BotConfig {
  const missing: string[] = [];
  const token = raw(env, "TELEGRAM_BOT_TOKEN");
  const apiKey = raw(env, "GEMINI_API_KEY") || raw(env, "GOOGLE_API_KEY");
  if (!token) missing.push("TELEGRAM_BOT_TOKEN");
  if (!apiKey) missing.push("GEMINI_API_KEY");
  if (missing.length) {
    throw new ConfigError(
      "Variabel berikut belum diatur: " + missing.join(", ") + ". Atur lewat `wrangler secret put` / vars Worker.",
    );
  }
  if (!token.includes(":")) {
    throw new ConfigError(
      "TELEGRAM_BOT_TOKEN formatnya tidak valid. Seharusnya seperti 123456789:AA... dari @BotFather.",
    );
  }

  const thinkingRaw = raw(env, "THINKING_LEVEL").toLowerCase();
  if (thinkingRaw && !ALLOWED_THINKING_LEVELS.has(thinkingRaw)) {
    throw new ConfigError(
      "THINKING_LEVEL harus salah satu dari: " + [...ALLOWED_THINKING_LEVELS].sort().join(", ") + ".",
    );
  }

  const maxOutputTokens = getInt(env, "MAX_OUTPUT_TOKENS", 0, { minimum: 0 });
  if (maxOutputTokens && maxOutputTokens < 16) {
    throw new ConfigError("MAX_OUTPUT_TOKENS minimal 16, atau isi 0 untuk memakai default model.");
  }

  const timezone = getStr(env, "TIMEZONE", DEFAULT_TIMEZONE);
  if (!isValidTimezone(timezone)) {
    throw new ConfigError(`TIMEZONE ${JSON.stringify(timezone)} tidak dikenal. Contoh yang benar: Asia/Jakarta.`);
  }

  const nvidiaModel = getStr(env, "NVIDIA_MODEL", DEFAULT_NVIDIA_MODEL);
  const fallbackRaw =
    raw(env, "NVIDIA_FALLBACK_MODELS") || raw(env, "NVIDIA_FALLBACK_MODEL");
  const nvidiaFallbackModels = (
    fallbackRaw
      ? fallbackRaw.split(",")
      : DEFAULT_NVIDIA_FALLBACK_MODELS
  )
    .map((item) => item.trim())
    .filter((item) => item && item !== nvidiaModel);

  const agnesModel = getStr(env, "AGNES_MODEL", DEFAULT_AGNES_MODEL);
  const agnesFallbackRaw =
    raw(env, "AGNES_FALLBACK_MODELS") || raw(env, "AGNES_FALLBACK_MODEL");
  const agnesFallbackModels = (
    agnesFallbackRaw
      ? agnesFallbackRaw.split(",")
      : DEFAULT_AGNES_FALLBACK_MODELS
  )
    .map((item) => item.trim())
    .filter((item) => item && item !== agnesModel);

  const ownerIds: number[] = [];
  const ownerIdsRaw = raw(env, "OWNER_IDS");
  if (ownerIdsRaw) {
    for (const item of ownerIdsRaw.split(/[,\s]+/)) {
      if (!item) continue;
      if (!/^[+-]?\d+$/.test(item) || !Number.isSafeInteger(Number(item))) {
        throw new ConfigError(`OWNER_IDS harus berisi angka ID Telegram dipisah koma, bukan ${JSON.stringify(item)}.`);
      }
      const id = Number(item);
      if (!ownerIds.includes(id)) ownerIds.push(id);
    }
  }

  const ownerUsernames: string[] = [];
  const ownerUsernamesRaw = raw(env, "OWNER_USERNAMES");
  if (ownerUsernamesRaw) {
    for (const item of ownerUsernamesRaw.split(",")) {
      const cleaned = item.trim().replace(/^@+/, "").trim();
      if (cleaned && !ownerUsernames.some((name) => name.toLowerCase() === cleaned.toLowerCase())) {
        ownerUsernames.push(cleaned);
      }
    }
  }

  return {
    telegramBotToken: token,
    geminiApiKey: apiKey,
    geminiModel: getStr(env, "GEMINI_MODEL", DEFAULT_MODEL),
    imageModel: getStr(env, "IMAGE_MODEL", DEFAULT_IMAGE_MODEL),
    nvidiaApiKey: raw(env, "NVIDIA_API_KEY"),
    nvidiaModel,
    nvidiaFallbackModels: [...new Set(nvidiaFallbackModels)],
    nvidiaApiBase: getStr(env, "NVIDIA_API_BASE", DEFAULT_NVIDIA_API_BASE).replace(/\/+$/, ""),
    nvidiaTimeoutSeconds: getFloat(env, "NVIDIA_TIMEOUT_SECONDS", 90, { minimum: 5, maximum: 600 }),
    nvidiaEnableThinking: getBool(env, "NVIDIA_ENABLE_THINKING", false),
    agnesApiKey: raw(env, "AGNES_API_KEY"),
    agnesModel,
    agnesFallbackModels: [...new Set(agnesFallbackModels)],
    agnesApiBase: getStr(env, "AGNES_API_BASE", DEFAULT_AGNES_API_BASE).replace(/\/+$/, ""),
    agnesTimeoutSeconds: getFloat(env, "AGNES_TIMEOUT_SECONDS", 90, { minimum: 5, maximum: 600 }),
    agnesEnableThinking: getBool(env, "AGNES_ENABLE_THINKING", false),
    firstResponseTimeoutSeconds: getFloat(env, "FIRST_RESPONSE_TIMEOUT_SECONDS", DEFAULT_FIRST_RESPONSE_TIMEOUT_SECONDS, {
      minimum: 5,
      maximum: 600,
    }),
    enableWebSearch: getBool(env, "ENABLE_WEB_SEARCH", true),
    enableImageGeneration: getBool(env, "ENABLE_IMAGE_GENERATION", true),
    imageAdminOnly: getBool(env, "IMAGE_ADMIN_ONLY", true),
    enableGoogleSearch: getBool(env, "ENABLE_GOOGLE_SEARCH", false),
    systemPrompt: getStr(env, "SYSTEM_PROMPT", DEFAULT_SYSTEM_PROMPT),
    timezone,
    maxHistoryMessages: getInt(env, "MAX_HISTORY_MESSAGES", 20, { minimum: 2, maximum: 200 }),
    maxOutputTokens: maxOutputTokens || null,
    thinkingLevel: thinkingRaw || null,
    cooldownSeconds: getFloat(env, "COOLDOWN_SECONDS", 1.5, { minimum: 0, maximum: 120 }),
    requestTimeoutSeconds: getFloat(env, "REQUEST_TIMEOUT_SECONDS", 120, { minimum: 10, maximum: 900 }),
    maxMediaMb: getInt(env, "MAX_MEDIA_MB", 15, { minimum: 1, maximum: 20 }),
    ownerIds,
    ownerUsernames,
    enableMemory: getBool(env, "ENABLE_MEMORY", true),
    maxMemoryItems: getInt(env, "MAX_MEMORY_ITEMS", 30, { minimum: 5, maximum: 100 }),
    telegramApiBase: getStr(env, "TELEGRAM_API_BASE", DEFAULT_TELEGRAM_API_BASE).replace(/\/+$/, ""),
    geminiApiBase: getStr(env, "GEMINI_API_BASE", DEFAULT_GEMINI_API_BASE).replace(/\/+$/, ""),
  };
}
