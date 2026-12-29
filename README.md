# Mikasa Bot 🤖

Asisten AI Telegram bertenaga **Google Gemini**. Mikasa bisa diajak ngobrol dengan ingatan konteks, membaca gambar, mendengar pesan suara, merangkum PDF, dan membuat gambar dengan AI.

Ada dua versi bot di repo ini dengan perilaku yang sama:

- **Python** (`bot.py`, `mikasa/`) — polling, cocok untuk VPS/server sendiri.
- **Cloudflare Worker** (`worker/`) — webhook serverless, bisa jalan **24/7 gratis** tanpa server (lihat [bagian Cloudflare Workers](#-versi-cloudflare-workers-serverless-247-gratis)).

## ✨ Fitur

- **Ngobrol dengan Gemini** — balasan streaming (pesan diedit bertahap seperti sedang mengetik), konteks percakapan tersimpan di SQLite per chat, dan perintah `/reset` untuk memulai ulang.
- **Multimodal** — kirim atau reply foto, pesan suara (voice note), atau dokumen PDF; Mikasa akan memahami isinya.
- **Format rapi** — Markdown dari Gemini (bold, italic, kode, blok kode berbahasa, link, kutipan, tabel) otomatis dikonversi ke HTML Telegram yang valid, dengan fallback teks biasa.
- **Pesan panjang** — jawaban panjang dipecah otomatis menjadi beberapa pesan (batas 4096 karakter Telegram, termasuk emoji).
- **`/gambar`** — buat gambar dari deskripsi, atau edit gambar dengan me-reply foto lalu `/gambar <instruksi>`.
- **Siap grup** — hanya menjawab saat di-mention `@username` atau saat pesannya di-reply ke Mikasa. Di grup, penggantian model dan `/gambar` dibatasi untuk admin (bisa diubah lewat `.env`).
- **Tahan banting** — antrean & batas permintaan bersamaan, cooldown per pengguna, penanganan rate limit/error Gemini dengan pesan berbahasa Indonesia, dan pengaturan profil bot (nama "Mikasa", deskripsi, daftar perintah) otomatis saat start.

## 📋 Prasyarat

- Python **3.11+** (dites di Python 3.14)
- Token bot Telegram dari [@BotFather](https://t.me/BotFather)
- API key Gemini dari [Google AI Studio](https://aistudio.google.com/apikey)

## 🚀 Cara Menyiapkan

### 1. Buat bot di BotFather

1. Chat [@BotFather](https://t.me/BotFather) → `/newbot`.
2. Isi nama bot: **Mikasa** (misalnya display name `Mikasa`, username bebas yang belum dipakai, contoh `mikasa_asisten_bot`).
3. Salin **token** yang diberikan (format `123456789:AA...`).

> Saat pertama kali dijalankan, bot otomatis memanggil `setMyName("Mikasa")`, mengatur deskripsi, dan mendaftarkan daftar perintah. Kalau mau mengganti foto profil, lakukan lewat BotFather (`/setuserpic`).

### 2. Ambil API key Gemini

1. Buka [Google AI Studio → API Keys](https://aistudio.google.com/apikey).
2. Klik **Create API key**, salin key-nya.

### 3. Instalasi

```bash
cd /home/nopvi/projects/mikasa-bot

python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

cp .env.example .env
nano .env   # isi TELEGRAM_BOT_TOKEN dan GEMINI_API_KEY
```

Minimal isi `.env`:

```env
TELEGRAM_BOT_TOKEN=123456789:token-dari-BotFather
GEMINI_API_KEY=api-key-dari-AI-Studio
```

### 4. Jalankan

```bash
source .venv/bin/activate
python bot.py
```

Kalau berhasil, log akan menampilkan `Menjalankan Mikasa Bot ...` diikuti `Bot terhubung sebagai @username`. Buka bot di Telegram lalu kirim `/start`.

## ⚙️ Menjalankan Sebagai Layanan (systemd)

File unit sudah tersedia di `deploy/mikasa-bot.service` (sudah disesuaikan dengan user `nopvi` dan lokasi `/home/nopvi/projects/mikasa-bot` — edit dulu kalau berbeda).

```bash
sudo cp deploy/mikasa-bot.service /etc/systemd/system/mikasa-bot.service
sudo systemctl daemon-reload
sudo systemctl enable --now mikasa-bot
sudo systemctl status mikasa-bot
journalctl -u mikasa-bot -f      # lihat log
```

Alternatif tanpa root (systemd level pengguna):

```bash
mkdir -p ~/.config/systemd/user
cp deploy/mikasa-bot.service ~/.config/systemd/user/mikasa-bot.service
# hapus baris User= dan Group= di file salinan
systemctl --user daemon-reload
systemctl --user enable --now mikasa-bot
journalctl --user -u mikasa-bot -f
```

## ☁️ Versi Cloudflare Workers (serverless, 24/7 gratis)

Folder `worker/` berisi versi TypeScript yang berjalan di **Cloudflare Workers** (paket gratis) memakai webhook Telegram:

- Worker hanya memvalidasi `X-Telegram-Bot-Api-Secret-Token`, meneruskan update ke **Durable Object** milik chat tersebut, lalu langsung membalas `200` ke Telegram.
- Tiap chat punya Durable Object SQLite sendiri (`ChatSession`) untuk riwayat, pengaturan model, cooldown, dan antrean update. Update diproses di **alarm** (satu update per alarm), jadi pekerjaan berat tidak terkena batas CPU 10 ms / subrequest Worker dan aman dari retry webhook Telegram (dedupe `update_id`).
- Tanpa dependensi runtime: Telegram Bot API dan Gemini REST dipanggil dengan `fetch` biasa.
- Batas gratis Workers: 100.000 request/hari; Durable Object SQLite gratis 1 GB/objek (5 GB/akun). Cukup untuk bot pribadi.

### 1. Prasyarat

- Akun Cloudflare gratis (daftar di [dash.cloudflare.com](https://dash.cloudflare.com)).
- **Node.js 20+** dan npm (dites di Node 24).
- Token bot dari [@BotFather](https://t.me/BotFather) dan API key Gemini.
- String acak untuk `TELEGRAM_WEBHOOK_SECRET` (hanya `A-Z a-z 0-9 _ -`, 1–256 karakter). Contoh membuatnya: `openssl rand -hex 24`.

### 2. Deploy

```bash
cd worker
npm install

# Login ke Cloudflare (buka browser). Alternatif CI: set CLOUDFLARE_API_TOKEN.
npx wrangler login

# Deploy pertama (membuat Worker + Durable Object SQLite).
npx wrangler deploy
# Catat URL yang muncul, misalnya https://mikasa-bot.nama-subdomain.workers.dev

# Simpan rahasia (jangan ditaruh di wrangler.jsonc / git).
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
```

`TELEGRAM_WEBHOOK_SECRET` harus sama dengan yang dikirim saat memasang webhook.

### 3. Pasang webhook & profil bot

Script ini memanggil `setMyName`, deskripsi, `setMyCommands`, lalu `setWebhook` dengan secret dan `allowed_updates: ["message"]`:

```bash
cd worker
export TELEGRAM_BOT_TOKEN="123456789:token-dari-BotFather"
export TELEGRAM_WEBHOOK_SECRET="rahasia-yang-sama-dengan-secret-worker"

npm run setup-webhook -- https://mikasa-bot.nama-subdomain.workers.dev
# Boleh juga URL lengkap: https://mikasa-bot.nama-subdomain.workers.dev/webhook
# Tambahkan --drop-pending untuk membuang update lama yang tertunda.
```

Cek kesehatan Worker dan info webhook:

```bash
curl https://mikasa-bot.nama-subdomain.workers.dev/health
# {"ok":true,"service":"mikasa-bot"}
```

Lalu buka bot di Telegram dan kirim `/start`.

> **Jangan jalankan bot Python (polling) dan Worker (webhook) dengan token yang sama bersamaan.** Telegram hanya mengizinkan salah satunya. Saat berpindah dari Python ke Worker, `setWebhook` otomatis menghentikan polling; untuk kembali ke Python, panggil `deleteWebhook` dulu (misalnya lewat `curl "https://api.telegram.org/bot<TOKEN>/deleteWebhook"`).

### 4. Konfigurasi Worker

Variabel non-rahasia ada di `worker/wrangler.jsonc` bagian `vars`; ubah lalu `npx wrangler deploy` lagi. Rahasia (`TELEGRAM_BOT_TOKEN`, `GEMINI_API_KEY`, `TELEGRAM_WEBHOOK_SECRET`) diatur lewat `npx wrangler secret put <NAMA>`.

| Variabel | Default | Keterangan |
| --- | --- | --- |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Model default untuk ngobrol. |
| `IMAGE_MODEL` | `gemini-3.1-flash-image` | Model untuk `/gambar`. |
| `ENABLE_IMAGE_GENERATION` | `true` | Set `false` untuk mematikan fitur gambar. |
| `IMAGE_ADMIN_ONLY` | `true` | Di grup, hanya admin yang boleh memakai `/gambar`. |
| `ENABLE_GOOGLE_SEARCH` | `false` | Google Search grounding (umumnya butuh tier berbayar). |
| `MAX_HISTORY_MESSAGES` | `20` | Jumlah pesan terakhir yang dijadikan konteks (2–200). |
| `MAX_OUTPUT_TOKENS` | `0` | Batas token jawaban; `0` = default Gemini. |
| `THINKING_LEVEL` | _(tidak diset)_ | `minimal` / `low` / `medium` / `high` / `xhigh`; kosong = default model. |
| `COOLDOWN_SECONDS` | `1.5` | Jeda minimal antar permintaan dari pengguna yang sama. |
| `REQUEST_TIMEOUT_SECONDS` | `120` | Batas waktu satu permintaan ke Gemini. |
| `MAX_MEDIA_MB` | `15` | Ukuran maksimal media yang diunduh (maks 20 MB). Di Worker, media di-base64 di memori Durable Object; turunkan bila perlu. |
| `TIMEZONE` | `Asia/Jakarta` | Zona waktu yang diberitahukan ke model. |
| `SYSTEM_PROMPT` | _(persona Mikasa Ackerman)_ | Opsional; timpa instruksi sistem/persona. |
| `TELEGRAM_API_BASE` / `GEMINI_API_BASE` | endpoint resmi | Opsional, untuk pengujian/proxy. |

`MAX_CONCURRENT_REQUESTS`, `DB_PATH`, dan `LOG_LEVEL` hanya untuk versi Python; Worker memproses update per chat secara berurutan di Durable Object.

### 5. Development & tes lokal

```bash
cd worker
cp .dev.vars.example .dev.vars   # isi token, API key, dan secret (tidak di-commit)
npm run dev                      # wrangler dev -> http://localhost:8787
npm run check                    # typecheck + seluruh tes (vitest)
npx wrangler deploy --dry-run    # cek bundel & konfigurasi tanpa upload
npx wrangler tail                # lihat log Worker produksi saat troubleshooting
```

Contoh memanggil webhook lokal:

```bash
curl -i -X POST http://localhost:8787/webhook \
  -H "X-Telegram-Bot-Api-Secret-Token: rahasia-lokal" \
  -H "content-type: application/json" \
  -d '{"update_id":1,"message":{"message_id":1,"date":0,"chat":{"id":123,"type":"private"},"from":{"id":123,"first_name":"Tes"},"text":"halo"}}'
```

## 💬 Cara Pakai

### Di chat pribadi

Kirim pesan apa saja. Kirim foto/voice note/PDF (dengan atau tanpa caption) untuk dianalisis.

### Di grup

- Mention bot: `@username_bot jelaskan isi gambar ini`
- Atau **reply** pesan Mikasa dengan pertanyaan/perintah apa saja.
- Pesan biasa yang tidak menyebut bot akan diabaikan. Mode privasi bawaan BotFather **tidak perlu** dimatikan.

### Daftar perintah

| Perintah | Fungsi |
| --- | --- |
| `/start` | Menyapa dan memperkenalkan Mikasa |
| `/help` | Bantuan & daftar perintah |
| `/reset` | Menghapus riwayat percakapan di chat ini |
| `/model` | Menampilkan model aktif & rekomendasi |
| `/model <nama>` | Mengganti model untuk chat ini (di grup: khusus admin) |
| `/model default` | Kembali ke model default dari `.env` |
| `/gambar <deskripsi>` | Membuat gambar dengan AI (di grup: khusus admin secara default) |
| Reply foto + `/gambar <instruksi>` | Mengedit foto yang di-reply |

Contoh:

```text
/gambar kucing oranye memakai helm astronot, gaya lukisan digital
```

## 🔧 Konfigurasi (`.env`)

| Variabel | Default | Keterangan |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | — | **Wajib.** Token bot dari @BotFather. |
| `GEMINI_API_KEY` | — | **Wajib.** API key Gemini (fallback: `GOOGLE_API_KEY`). |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Model default untuk ngobrol. |
| `IMAGE_MODEL` | `gemini-3.1-flash-image` | Model untuk `/gambar`. |
| `ENABLE_IMAGE_GENERATION` | `true` | Set `false` untuk mematikan fitur gambar. |
| `IMAGE_ADMIN_ONLY` | `true` | Di grup, hanya admin yang boleh memakai `/gambar`. |
| `ENABLE_GOOGLE_SEARCH` | `false` | Google Search grounding (umumnya butuh tier berbayar). |
| `THINKING_LEVEL` | _(kosong)_ | `minimal` / `low` / `medium` / `high` / `xhigh`; kosong = default model. |
| `MAX_HISTORY_MESSAGES` | `20` | Jumlah pesan terakhir (user + model) yang dijadikan konteks (2–200). |
| `MAX_OUTPUT_TOKENS` | `0` | Batas token jawaban; `0` = default Gemini. |
| `COOLDOWN_SECONDS` | `1.5` | Jeda minimal antar permintaan dari pengguna yang sama. |
| `MAX_CONCURRENT_REQUESTS` | `4` | Permintaan ke Gemini yang berjalan bersamaan. |
| `REQUEST_TIMEOUT_SECONDS` | `120` | Batas waktu satu permintaan ke Gemini. |
| `MAX_MEDIA_MB` | `15` | Ukuran maksimal media yang diunduh (maks 20 MB, batas Bot API). |
| `TIMEZONE` | `Asia/Jakarta` | Zona waktu yang diberitahukan ke model. |
| `DB_PATH` | `data/mikasa.db` | Lokasi database SQLite riwayat chat. |
| `LOG_LEVEL` | `INFO` | `DEBUG` / `INFO` / `WARNING` / `ERROR` / `CRITICAL`. |
| `SYSTEM_PROMPT` | _(persona Mikasa Ackerman)_ | Instruksi sistem/persona; kosongkan untuk default. |

Untuk mengubah persona, contoh:

```env
SYSTEM_PROMPT=Kamu adalah Mikasa, asisten AI yang ceria, suka bercanda, dan selalu menjawab singkat dalam Bahasa Indonesia.
```

## 🧠 Model & Kuota

- **`gemini-3.5-flash-lite`** (default) — cepat dan paling ramah kuota gratis (sekitar 10 permintaan/menit dan 500/hari per project; cek dashboard AI Studio-mu karena kuota bisa berubah).
- **`gemini-3.5-flash`**, **`gemini-3.8-flash`**, **`gemini-helium`** — lebih pintar, tetapi kuota gratisnya jauh lebih kecil (contoh: 5 permintaan/menit, 20/hari).
- **Model gambar** (`gemini-3.1-flash-image`, `gemini-3.1-flash-lite-image`, `gemini-3-pro-image`, `gemini-nano-banana-3`) — umumnya butuh **billing aktif** di project Gemini. Kalau kuota/akses belum ada, bot akan membalas dengan pesan yang menjelaskan.
- Ganti model per chat tanpa restart lewat `/model <nama>` (di grup hanya admin). Riwayat percakapan tidak dihapus saat ganti model.

## 🩺 Troubleshooting

| Gejala | Penyebab & solusi |
| --- | --- |
| `rate limit Gemini` / 429 | Kuota model habis atau terlalu banyak permintaan. Tunggu sebentar, atau `/model gemini-3.5-flash-lite`. Cek kuota di AI Studio. |
| `API key Gemini ditolak` | `GEMINI_API_KEY` salah/terhapus. Buat key baru di AI Studio lalu perbarui `.env`. |
| `Model ... tidak ditemukan / tidak tersedia` | Nama model salah atau tidak tersedia untuk key/tier-mu. Coba `/model gemini-3.5-flash-lite`. |
| Bot diam saja di grup | Pesan tidak menyebut bot dan bukan reply ke pesan Mikasa. Mention `@username_bot` atau reply pesannya. |
| `/gambar` gagal | Model gambar butuh billing aktif, atau kuota habis. Untuk anggota non-admin di grup, minta admin (atau set `IMAGE_ADMIN_ONLY=false`). |
| `Conflict: terminated by other getUpdates` | Token yang sama dipakai dua instance bot. Hentikan proses/layanan lain. |
| `File terlalu besar` | Media melebihi `MAX_MEDIA_MB` (atau > 20 MB, batas unduhan Bot API Telegram). |
| Bot tidak menjawab sama sekali | Cek log (`journalctl -u mikasa-bot -f` untuk Python, `npx wrangler tail` untuk Worker), pastikan proses/Worker berjalan dan token benar. |
| Worker membalas 401 saat Telegram memanggil webhook | `TELEGRAM_WEBHOOK_SECRET` di Worker berbeda dengan `secret_token` saat `setWebhook`. Samakan lalu jalankan ulang `npm run setup-webhook`. |
| Worker tidak membalas / `getWebhookInfo` menunjukkan error | Cek `TELEGRAM_BOT_TOKEN`, `GEMINI_API_KEY`, dan secret sudah diset (`npx wrangler secret list`), lalu lihat log `npx wrangler tail`. |
| `Conflict: terminated by other getUpdates` | Token yang sama dipakai bot polling dan webhook sekaligus. Hentikan salah satunya (`deleteWebhook` untuk beralih ke polling). |

## 🗂️ Struktur Proyek

```text
mikasa-bot/
├── bot.py                     # Titik masuk: baca konfigurasi, rakit Application, polling
├── mikasa/
│   ├── config.py              # Semua konfigurasi .env + validasi
│   ├── db.py                  # Riwayat chat & pengaturan model per chat (SQLite)
│   ├── formatting.py          # Markdown Gemini → HTML Telegram + pemecah pesan
│   ├── gemini.py              # Pembungkus google-genai: streaming chat, gambar, error
│   └── handlers.py            # Semua handler Telegram: command, teks, media, streaming
├── tests/                     # Unit & integration test versi Python (pytest)
├── worker/                    # Versi Cloudflare Workers (TypeScript)
│   ├── src/
│   │   ├── index.ts           # Worker fetch (/webhook, /health) + Durable Object ChatSession
│   │   ├── handlers.ts        # Handler Telegram: command, teks, media, streaming
│   │   ├── formatting.ts      # Markdown Gemini → HTML Telegram + pemecah pesan
│   │   ├── gemini.ts          # Klien Gemini REST: streaming SSE, gambar, error
│   │   ├── telegram.ts        # Klien Telegram Bot API berbasis fetch
│   │   ├── store.ts           # Riwayat, pengaturan, antrean, cooldown di SQLite DO
│   │   ├── config.ts          # Konfigurasi vars/secrets + validasi
│   │   └── types.ts / util.ts
│   ├── test/                  # Unit & integration test (vitest)
│   ├── scripts/set-webhook.mjs # Pasang profil bot + webhook Telegram
│   ├── wrangler.jsonc         # Konfigurasi Worker, vars, binding Durable Object
│   └── .dev.vars.example      # Contoh rahasia untuk `npm run dev`
├── deploy/mikasa-bot.service  # Contoh unit systemd (versi Python)
├── .env.example               # Contoh konfigurasi versi Python
├── requirements.txt           # Dependensi runtime versi Python
├── requirements-dev.txt       # Dependensi pengembangan versi Python (pytest)
└── README.md
```

## 🧪 Pengembangan & Tes

Versi Python:

```bash
source .venv/bin/activate
pip install -r requirements-dev.txt
pytest            # 134 tes: formatting, konfigurasi, database, Gemini, handler
```

Versi Cloudflare Worker:

```bash
cd worker
npm install
npm run check     # tsc --noEmit + vitest (158 tes)
```

Dependensi utama yang dipakai:

- Versi Python: [`python-telegram-bot`](https://docs.python-telegram-bot.org/) 22.8, [`google-genai`](https://googleapis.github.io/python-genai/) 3.12.0, [`python-dotenv`](https://github.com/theskumar/python-dotenv) 1.2.5
- Versi Worker: Wrangler 4 + TypeScript + Vitest (tanpa dependensi runtime)

## 🔒 Catatan Keamanan & Privasi

- Jangan pernah membagikan atau meng-commit file `.env` maupun `worker/.dev.vars` (keduanya sudah masuk `.gitignore`). Rahasia Worker disimpan terenkripsi lewat `npx wrangler secret put`.
- Kalau token bot bocor, revoke lewat BotFather (`/revoke`) lalu ganti `TELEGRAM_BOT_TOKEN` (dan `npx wrangler secret put TELEGRAM_BOT_TOKEN` di Worker).
- Kalau API key atau `TELEGRAM_WEBHOOK_SECRET` bocor, ganti dengan yang baru (di Worker: `npx wrangler secret put ...` lalu jalankan ulang `npm run setup-webhook`).
- Versi Python menyimpan riwayat di `data/mikasa.db`; versi Worker menyimpannya di SQLite Durable Object per chat (di infrastruktur Cloudflare). Keduanya mengirim riwayat sebagai konteks ke Gemini. Gunakan `/reset` untuk menghapus riwayat sebuah chat.
- Di API gratis, data yang dikirim ke Gemini dapat digunakan Google untuk meningkatkan produknya — jangan kirim data sensitif/pribadi.
- Versi Python memakai **polling** (tidak membuka port/domain); versi Worker hanya membuka endpoint HTTPS `/webhook` (dilindungi secret token) dan `/health` di domain `*.workers.dev`.
