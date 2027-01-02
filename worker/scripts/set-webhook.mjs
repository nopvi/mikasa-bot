#!/usr/bin/env node
// Atur profil bot dan pasang webhook Telegram untuk Worker Mikasa.
//
// Pemakaian:
//   TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... \
//     node scripts/set-webhook.mjs https://mikasa-bot.<subdomain>.workers.dev
//
// Argumen URL boleh berupa origin Worker (script menambahkan /webhook) atau
// URL lengkap yang sudah berakhiran /webhook. Tambahkan --drop-pending untuk
// membuang update lama yang tertunda saat webhook dipasang ulang.

const TOKEN = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
const SECRET = (process.env.TELEGRAM_WEBHOOK_SECRET || "").trim();
const API_BASE = (process.env.TELEGRAM_API_BASE || "https://api.telegram.org").trim().replace(/\/+$/, "");

const args = process.argv.slice(2);
const flags = new Set(args.filter((arg) => arg.startsWith("--")));
const positional = args.filter((arg) => !arg.startsWith("--"));

function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

if (!TOKEN) fail("TELEGRAM_BOT_TOKEN belum diatur.");
if (!TOKEN.includes(":")) fail("TELEGRAM_BOT_TOKEN formatnya tidak valid (contoh: 123456789:AA...).");
if (!SECRET) fail("TELEGRAM_WEBHOOK_SECRET belum diatur.");
if (!/^[A-Za-z0-9_-]{1,256}$/.test(SECRET)) {
  fail("TELEGRAM_WEBHOOK_SECRET hanya boleh berisi huruf, angka, tanda hubung, dan garis bawah (1-256 karakter).");
}

const rawUrl = (positional[0] || process.env.WEBHOOK_URL || "").trim();
if (!rawUrl) {
  fail(
    "URL Worker belum diberikan. Contoh: node scripts/set-webhook.mjs https://mikasa-bot.nama.workers.dev",
  );
}

let webhookUrl;
try {
  const url = new URL(rawUrl);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("protokol tidak didukung");
  }
  if (!url.pathname || url.pathname === "/") url.pathname = "/webhook";
  webhookUrl = url.toString();
} catch (err) {
  fail(`URL webhook tidak valid: ${rawUrl} (${err instanceof Error ? err.message : String(err)})`);
}

async function callApi(method, payload = {}) {
  const response = await fetch(`${API_BASE}/bot${TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  let data = null;
  try {
    data = await response.json();
  } catch {
    throw new Error(`HTTP ${response.status} (respons bukan JSON)`);
  }
  if (!data || data.ok !== true) {
    const description = data && data.description ? data.description : `HTTP ${response.status}`;
    throw new Error(description);
  }
  return data.result;
}

const profileSteps = [
  ["setMyName", { name: "Mikasa" }],
  [
    "setMyShortDescription",
    { short_description: "Asisten AI dengan akses web — tanya apa saja, kirim foto atau suara." },
  ],
  [
    "setMyDescription",
    {
      description:
        "Halo! Aku Mikasa, asisten AI di Telegram. " +
        "Kirim pertanyaan, tautan, foto, pesan suara, atau dokumen PDF dan aku akan bantu jawab; " +
        "model AI dipilih otomatis dan bisa mencari informasi di internet. " +
        "Ketik /help untuk melihat semua perintah.",
    },
  ],
  [
    "setMyCommands",
    {
      commands: [
        { command: "start", description: "Mulai dan kenalan dengan Mikasa" },
        { command: "help", description: "Bantuan & daftar perintah" },
        { command: "reset", description: "Hapus riwayat & memori (khusus owner)" },
        { command: "memori", description: "Lihat memori & perkembangan (khusus owner)" },
        { command: "lupakan", description: "Hapus memori tertentu (khusus owner)" },
        { command: "ingat", description: "Ajari Mikasa fakta baru (khusus owner)" },
        { command: "gambar", description: "Buat gambar dari deskripsi" },
      ],
    },
  ],
];

for (const [method, payload] of profileSteps) {
  try {
    await callApi(method, payload);
    console.log(`✓ ${method}`);
  } catch (err) {
    console.warn(`! ${method} gagal (lanjut): ${err instanceof Error ? err.message : String(err)}`);
  }
}

try {
  const payload = {
    url: webhookUrl,
    secret_token: SECRET,
    allowed_updates: ["message"],
  };
  if (flags.has("--drop-pending")) payload.drop_pending_updates = true;
  await callApi("setWebhook", payload);
  console.log(`✓ setWebhook -> ${webhookUrl}`);
} catch (err) {
  fail(`setWebhook gagal: ${err instanceof Error ? err.message : String(err)}`);
}

try {
  const info = await callApi("getWebhookInfo");
  console.log("Info webhook:");
  console.log(`  url: ${info.url || "(kosong)"}`);
  console.log(`  pending_update_count: ${info.pending_update_count ?? 0}`);
  console.log(`  allowed_updates: ${(info.allowed_updates || []).join(", ") || "(semua)"}`);
  if (info.last_error_message) {
    console.log(`  last_error: ${info.last_error_message} (${info.last_error_date || ""})`);
  }
} catch (err) {
  console.warn(`! getWebhookInfo gagal: ${err instanceof Error ? err.message : String(err)}`);
}
