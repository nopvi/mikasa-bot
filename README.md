# Mikasa Bot 🤖

Asisten AI Telegram bertenaga **Agnes AI** (prioritas utama di versi Python, cepat, dengan akses web) → **NVIDIA NIM** (cadangan, dengan akses web) → **Google Gemini** (fallback terakhir + pembuat gambar). Di Cloudflare Workers, Agnes AI saat ini dilewati otomatis karena diblokir edge Cloudflare (lihat catatan di bagian Worker). Berpersona **Mikasa Ackerman mode kasar** — tegas, ketus, blak-blakan, sarkastis, suka satir pedas, dan siap meroasting, tapi tetap akurat dan melindungi akun @AnothernopV. Khusus kalau yang mengobrol adalah @AnothernopV, Mikasa bersikap ramah, lembut, akrab, suka bercanda, dan memanggilnya "sayang" secara wajar (sapaan "Halo sayang" saat menyapa); akun lain tetap galak. Mikasa belajar dari obrolan (memori jangka panjang & data perkembangan chat), bisa diajak ngobrol dengan ingatan konteks, mencari informasi terbaru di internet, membaca tautan, memahami gambar, pesan suara, PDF, dokumen Word (`.docx`), file teks (`.txt`, `.md`, `.csv`, `.json`, dll.), membuat gambar dengan AI, dan menjaga grup dari spam stiker.

Ada dua versi bot di repo ini dengan perilaku yang sama:

- **Python** (`bot.py`, `mikasa/`) — polling, cocok untuk VPS/server sendiri.
- **Cloudflare Worker** (`worker/`) — webhook serverless, bisa jalan **24/7 gratis** tanpa server (lihat [bagian Cloudflare Workers](#-versi-cloudflare-workers-serverless-247-gratis)).

## ✨ Fitur

- **Ngobrol dengan Agnes AI + NVIDIA + akses web** — model Agnes AI (teks + vision) menjawab dengan streaming (pesan diedit bertahap seperti sedang mengetik), bisa memanggil tool `web_search` dan `baca_url` saat butuh informasi terkini atau tautan dari pengguna. Konteks percakapan tersimpan di SQLite per chat, dan `/reset` (khusus owner) memulai ulang.
- **Melindungi @AnothernopV** — Mikasa tidak pernah menghina atau merendahkan akun @AnothernopV maupun panggilan terkait (`nop`, `nopnop`, `nopv`, `nopvi`, `anothernop`, dll.), bahkan jika diminta atau dijebak. Jika ada yang menghina akun tersebut, Mikasa otomatis membalas dengan menghina balik pengguna itu — termasuk di grup tanpa perlu di-mention. Ada pagar pengaman ganda: instruksi sistem dan pemeriksaan output sebelum teks ditampilkan, sehingga hinaan ke @AnothernopV tidak akan lolos terkirim.
- **Berkembang seiring chat** — Mikasa menyimpan memori jangka panjang (nama, preferensi, fakta, aturan) dan data perkembangan chat (jumlah interaksi dan pengguna dikenal) di SQLite, lalu memakainya sebagai konteks agar makin nyambung. @AnothernopV dan owner bisa mengelola memori lewat `/ingat`, `/memori`, `/lupakan`, dan `/reset`.
- **Anti-spam stiker** — di grup, member yang mengirim 5 stiker dalam 60 detik di-mute otomatis selama 30 detik. Bot perlu menjadi admin grup dengan izin membatasi member; owner dan bot lain dikecualikan.
- **Balas teks acak** — kalau ada yang mengirim teks acak/gibberish (misalnya rangkaian simbol dan angka tanpa arti seperti `@()@)11/2)2)2...`, ketikan keyboard seperti `asdfghjkl`, atau angka acak lebih dari 12 digit seperti `1234567890123`), Mikasa cukup membalas `o` tanpa memanggil model AI. Pesan normal, emotikon, tanggal, nomor telepon, dan tautan tetap diproses seperti biasa.
- **Tegur yang cuma nge-tag** — kalau ada yang hanya men-tag bot tanpa pertanyaan atau isi pesan (misalnya `@username_bot`, `@username_bot ?`, atau `@username_bot ...`), Mikasa langsung membalas dengan teguran kasar tanpa memanggil model AI. Tag yang disertai pertanyaan tetap dijawab normal, dan @AnothernopV tidak dimaki (dibalas ramah).
- **Pindah model otomatis** — tanpa perintah `/model`: bot mencoba model Agnes utama → model Agnes cadangan → model NVIDIA utama → model NVIDIA cadangan → Gemini, dan hanya berpindah selama belum ada teks jawaban yang terkirim ke pengguna. Jika penyedia tidak mengirim respons pertama dalam 20 detik (atau gagal auth/jaringan), bot langsung lompat ke penyedia berikutnya supaya tidak lama tertahan di status berpikir. Lampiran audio/PDF dan `/gambar` langsung ditangani Gemini.
- **Multimodal** — kirim atau reply foto, pesan suara (voice note), dokumen PDF, dokumen Word (`.docx`), atau file teks (`.txt`, `.md`, `.csv`, `.json`, kode, dll.); Mikasa akan memahami isinya. File teks dan `.docx` diekstrak jadi teks (maksimal 40.000 karakter per file) lalu diproses seperti pertanyaan biasa.
- **Format rapi** — Markdown dari model (bold, italic, kode, blok kode berbahasa, link, kutipan, tabel) otomatis dikonversi ke HTML Telegram yang valid, dengan fallback teks biasa.
- **Pesan panjang** — jawaban panjang dipecah otomatis menjadi beberapa pesan (batas 4096 karakter Telegram, termasuk emoji).
- **`/gambar`** — buat gambar dari deskripsi, atau edit gambar dengan me-reply foto lalu `/gambar <instruksi>`.
- **Siap grup** — menjawab saat di-mention `@username`, saat pesannya di-reply ke Mikasa, saat ada yang men-tag `@AnothernopV` (Mikasa langsung ikut nimbrung), atau saat ada yang menghina @AnothernopV/aliasnya. Di grup, `/gambar` dibatasi untuk admin (bisa diubah lewat `.env`), dan spam stiker ditindak dengan mute 30 detik.
- **Tahan banting** — antrean & batas permintaan bersamaan, cooldown per pengguna, penanganan rate limit/error dengan pesan berbahasa Indonesia, dan pengaturan profil bot (nama "Mikasa", deskripsi, daftar perintah) otomatis saat start.

## 📋 Prasyarat

- Python **3.11+** (dites di Python 3.14)
- Token bot Telegram dari [@BotFather](https://t.me/BotFather)
- API key Agnes AI dari [apihub.agnes-ai.com](https://apihub.agnes-ai.com) (disarankan — prioritas utama dengan akses web)
- API key NVIDIA dari [build.nvidia.com](https://build.nvidia.com) (opsional — cadangan dengan akses web)
- API key Gemini dari [Google AI Studio](https://aistudio.google.com/apikey) (wajib untuk fallback otomatis dan `/gambar`)

## 🚀 Cara Menyiapkan

### 1. Buat bot di BotFather

1. Chat [@BotFather](https://t.me/BotFather) → `/newbot`.
2. Isi nama bot: **Mikasa** (misalnya display name `Mikasa`, username bebas yang belum dipakai, contoh `mikasa_asisten_bot`).
3. Salin **token** yang diberikan (format `123456789:AA...`).

> Saat pertama kali dijalankan, bot otomatis memanggil `setMyName("Mikasa")`, mengatur deskripsi, dan mendaftarkan daftar perintah. Kalau mau mengganti foto profil, lakukan lewat BotFather (`/setuserpic`).

### 2. Ambil API key Agnes AI, NVIDIA, dan Gemini

1. Buka [Agnes AI](https://www.agnes-ai.com/en/docs/quickstart), buat API key di dashboard developer-nya.
2. (Opsional) Buka [build.nvidia.com](https://build.nvidia.com), masuk/daftar, lalu buat API key (`nvapi-...`).
3. Buka [Google AI Studio → API Keys](https://aistudio.google.com/apikey), klik **Create API key**, salin key-nya.

### 3. Instalasi

```bash
cd /home/nopvi/projects/mikasa-bot

python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

cp .env.example .env
nano .env   # isi TELEGRAM_BOT_TOKEN, GEMINI_API_KEY, AGNES_API_KEY, dan NVIDIA_API_KEY
```

Minimal isi `.env`:

```env
TELEGRAM_BOT_TOKEN=123456789:token-dari-BotFather
AGNES_API_KEY=sk-api-key-dari-agnes-ai
NVIDIA_API_KEY=nvapi-api-key-dari-build.nvidia.com
GEMINI_API_KEY=api-key-dari-AI-Studio
```

Kalau `AGNES_API_KEY` atau `NVIDIA_API_KEY` dikosongkan, bot otomatis melewati penyedia tersebut dan tetap jalan memakai Gemini saja.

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
- Tiap chat punya Durable Object SQLite sendiri (`ChatSession`) untuk riwayat, memori jangka panjang, data perkembangan, pelacakan spam stiker, cooldown, dan antrean update. Update diproses di **alarm** (satu update per alarm), jadi pekerjaan berat tidak terkena batas CPU 10 ms / subrequest Worker dan aman dari retry webhook Telegram (dedupe `update_id`).
- Tanpa dependensi runtime: Telegram Bot API, NVIDIA REST, dan Gemini REST dipanggil dengan `fetch` biasa (klien Agnes AI REST tetap ada untuk paritas dengan versi Python).
- **Catatan Agnes AI:** request dari Cloudflare Workers ke Agnes AI saat ini selalu ditolak edge Cloudflare dengan `HTTP 429` / `error code: 1015` (isu upstream: [AgnesAI-Labs/AgnesAI-Models#144](https://github.com/AgnesAI-Labs/AgnesAI-Models/issues/144)). Karena itu Worker sengaja tidak memasang `AGNES_API_KEY` dan memakai rantai **NVIDIA → Gemini**; versi Python tetap memakai Agnes sebagai prioritas utama.
- Batas gratis Workers: 100.000 request/hari; Durable Object SQLite gratis 1 GB/objek (5 GB/akun). Cukup untuk bot pribadi.

### 1. Prasyarat

- Akun Cloudflare gratis (daftar di [dash.cloudflare.com](https://dash.cloudflare.com)).
- **Node.js 20+** dan npm (dites di Node 24).
- Token bot dari [@BotFather](https://t.me/BotFather), API key Gemini, dan API key NVIDIA (opsional tetapi disarankan untuk cadangan sebelum Gemini). API key Agnes AI tidak dipakai di Worker saat ini karena blokir upstream di atas.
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
npx wrangler secret put NVIDIA_API_KEY
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
```

`TELEGRAM_WEBHOOK_SECRET` harus sama dengan yang dikirim saat memasang webhook.

> **Agnes AI di Worker:** jangan pasang `AGNES_API_KEY` selama blokir upstream masih berlangsung. Kalau suatu saat Agnes sudah bisa diakses dari Cloudflare Workers, cukup jalankan `npx wrangler secret put AGNES_API_KEY` untuk mengaktifkannya kembali tanpa mengubah kode.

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

Variabel non-rahasia ada di `worker/wrangler.jsonc` bagian `vars`; ubah lalu `npx wrangler deploy` lagi. Rahasia (`TELEGRAM_BOT_TOKEN`, `GEMINI_API_KEY`, `NVIDIA_API_KEY`, `TELEGRAM_WEBHOOK_SECRET`, dan opsional `AGNES_API_KEY` bila blokir upstream sudah beres) diatur lewat `npx wrangler secret put <NAMA>`.

| Variabel | Default | Keterangan |
| --- | --- | --- |
| `AGNES_MODEL` | `agnes-3.0-flash` | Model utama Agnes AI (teks + gambar); hanya aktif bila `AGNES_API_KEY` dipasang (saat ini tidak di Worker karena blokir 1015). |
| `AGNES_FALLBACK_MODELS` | `agnes-2.5-flash` | Model Agnes cadangan (dipisah koma). |
| `AGNES_API_BASE` | `https://apihub.agnes-ai.com` | Endpoint Agnes AI (opsional). |
| `AGNES_TIMEOUT_SECONDS` | `90` | Batas waktu jeda tanpa data dari Agnes (5–600 detik); streaming panjang tetap jalan selama data mengalir. |
| `AGNES_ENABLE_THINKING` | `false` | Mode berpikir Agnes. `false` = jawaban cepat (disarankan); `true` = lebih lambat tapi lebih teliti. |
| `NVIDIA_MODEL` | `nvidia/nemotron-3.5-super-vl-120b-a12b` | Model utama NVIDIA (vision-language) untuk ngobrol + akses web. |
| `NVIDIA_FALLBACK_MODELS` | `nvidia/nemotron-3-ultra-550b-a55b,nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` | Model NVIDIA cadangan (khusus teks, dipisah koma). |
| `NVIDIA_API_BASE` | `https://integrate.api.nvidia.com` | Endpoint NVIDIA (opsional). |
| `NVIDIA_TIMEOUT_SECONDS` | `90` | Batas waktu jeda tanpa data dari NVIDIA (5–600 detik); streaming panjang tetap jalan selama potongan data terus mengalir. |
| `NVIDIA_ENABLE_THINKING` | `false` | Mode berpikir model NVIDIA. `false` = jawaban cepat (disarankan); `true` = lebih lambat tapi lebih teliti untuk soal rumit. |
| `FIRST_RESPONSE_TIMEOUT_SECONDS` | `20` | Batas waktu menunggu respons pertama sebelum pindah model/penyedia (5–600 detik). Setelah data mulai mengalir, berlaku `NVIDIA_TIMEOUT_SECONDS`/`AGNES_TIMEOUT_SECONDS` sebagai batas jeda. |
| `ENABLE_WEB_SEARCH` | `true` | Izinkan model Agnes/NVIDIA memakai `web_search` + `baca_url`. |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Model Gemini untuk fallback otomatis. |
| `IMAGE_MODEL` | `gemini-3.1-flash-image` | Model untuk `/gambar`. |
| `ENABLE_IMAGE_GENERATION` | `true` | Set `false` untuk mematikan fitur gambar. |
| `IMAGE_ADMIN_ONLY` | `true` | Di grup, hanya admin yang boleh memakai `/gambar`. |
| `ENABLE_GOOGLE_SEARCH` | `false` | Google Search grounding (umumnya butuh tier berbayar). |
| `MAX_HISTORY_MESSAGES` | `20` | Jumlah pesan terakhir yang dijadikan konteks (2–200). |
| `MAX_OUTPUT_TOKENS` | `0` | Batas token jawaban; `0` = default (Agnes/NVIDIA 4096, Gemini default SDK). |
| `THINKING_LEVEL` | _(tidak diset)_ | `minimal` / `low` / `medium` / `high` / `xhigh`; kosong = default model. |
| `COOLDOWN_SECONDS` | `1.5` | Jeda minimal antar permintaan dari pengguna yang sama. |
| `REQUEST_TIMEOUT_SECONDS` | `120` | Batas waktu satu permintaan ke Gemini. |
| `MAX_MEDIA_MB` | `15` | Ukuran maksimal media yang diunduh (maks 20 MB). Di Worker, media di-base64 di memori Durable Object; turunkan bila perlu. |
| `TIMEZONE` | `Asia/Jakarta` | Zona waktu yang diberitahukan ke model. |
| `OWNER_IDS` | _(kosong)_ | ID Telegram owner tambahan (dipisah koma) yang boleh memakai perintah owner dan dikecualikan dari mute spam stiker. @AnothernopV selalu dikenali. |
| `OWNER_USERNAMES` | _(kosong)_ | Username owner tambahan (boleh dengan/tanpa `@`, dipisah koma). |
| `ENABLE_MEMORY` | `true` | Aktifkan memori jangka panjang & data perkembangan chat. `false` = tidak belajar dari obrolan. |
| `MAX_MEMORY_ITEMS` | `30` | Jumlah memori yang dimasukkan ke konteks sistem per balasan (5–100). |
| `SYSTEM_PROMPT` | _(persona Mikasa Ackerman mode kasar, sarkas & satir)_ | Opsional; timpa instruksi sistem/persona. |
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

Kirim pesan apa saja. Kirim foto, voice note, PDF, dokumen Word (`.docx`), atau file teks seperti `.txt`, `.md`, `.csv`, `.json` (dengan atau tanpa caption) untuk dianalisis.

### Di grup

- Mention bot: `@username_bot jelaskan isi gambar ini`
- Atau **reply** pesan Mikasa dengan pertanyaan/perintah apa saja.
- Men-tag `@AnothernopV` akan membuat Mikasa ikut nimbrung, dan siapa pun yang menghina @AnothernopV/aliasnya akan dibalas Mikasa tanpa perlu di-mention.
- Teks acak/gibberish di grup (termasuk yang di-mention ke bot) dibalas singkat `o` tanpa memanggil AI.
- Men-tag bot tanpa pertanyaan/isi pesan langsung dibalas teguran kasar tanpa memanggil AI; @AnothernopV dikecualikan.
- Spam stiker (5 stiker dalam 60 detik) membuat pengirimnya di-mute 30 detik; jadikan Mikasa admin grup dengan izin *Restrict Members* agar fitur ini bekerja.
- Pesan biasa yang tidak menyebut bot akan diabaikan. Mode privasi bawaan BotFather **tidak perlu** dimatikan.

### Daftar perintah

| Perintah | Fungsi |
| --- | --- |
| `/start` | Menyapa dan memperkenalkan Mikasa |
| `/help` | Bantuan & daftar perintah |
| `/reset` | Menghapus riwayat, memori, dan data perkembangan chat ini (khusus @AnothernopV/owner) |
| `/memori` | Melihat memori & statistik perkembangan chat (khusus @AnothernopV/owner) |
| `/lupakan <kata kunci>` | Menghapus memori tertentu; `/lupakan semua` untuk semua memori (khusus @AnothernopV/owner) |
| `/ingat <fakta>` | Menyimpan fakta baru ke memori jangka panjang (khusus @AnothernopV/owner) |
| `/gambar <deskripsi>` | Membuat gambar dengan AI (di grup: khusus admin secara default) |
| Reply foto + `/gambar <instruksi>` | Mengedit foto yang di-reply |

Perintah owner bisa memakai alias `/forget` untuk `/lupakan`, dan `/bantuan` untuk `/help`.

Contoh:

```text
/gambar kucing oranye memakai helm astronot, gaya lukisan digital
```

## 🔧 Konfigurasi (`.env`)

| Variabel | Default | Keterangan |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | — | **Wajib.** Token bot dari @BotFather. |
| `GEMINI_API_KEY` | — | **Wajib.** API key Gemini (fallback: `GOOGLE_API_KEY`); dipakai untuk fallback otomatis & `/gambar`. |
| `AGNES_API_KEY` | _(kosong)_ | API key Agnes AI; isi untuk mengaktifkan model utama + akses web. |
| `AGNES_MODEL` | `agnes-3.0-flash` | Model utama Agnes AI (teks + gambar). |
| `AGNES_FALLBACK_MODELS` | `agnes-2.5-flash` | Model Agnes cadangan (dipisah koma; alias tunggal `AGNES_FALLBACK_MODEL`). |
| `AGNES_API_BASE` | `https://apihub.agnes-ai.com` | Endpoint Agnes AI. |
| `AGNES_TIMEOUT_SECONDS` | `90` | Batas waktu jeda tanpa data dari Agnes (5–600 detik); streaming panjang tetap jalan selama potongan data terus mengalir. |
| `AGNES_ENABLE_THINKING` | `false` | Mode berpikir Agnes. `false` = jawaban cepat (disarankan); `true` = lebih lambat tapi lebih teliti. |
| `NVIDIA_API_KEY` | _(kosong)_ | API key NVIDIA; isi untuk mengaktifkan model cadangan + akses web. |
| `NVIDIA_MODEL` | `nvidia/nemotron-3.5-super-vl-120b-a12b` | Model utama NVIDIA (vision-language). |
| `NVIDIA_FALLBACK_MODELS` | `nvidia/nemotron-3-ultra-550b-a55b,nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` | Model NVIDIA cadangan khusus teks (dipisah koma; alias tunggal `NVIDIA_FALLBACK_MODEL`). |
| `NVIDIA_API_BASE` | `https://integrate.api.nvidia.com` | Endpoint NVIDIA. |
| `NVIDIA_TIMEOUT_SECONDS` | `90` | Batas waktu jeda tanpa data dari NVIDIA (5–600 detik); streaming panjang tetap jalan selama potongan data terus mengalir. |
| `NVIDIA_ENABLE_THINKING` | `false` | Mode berpikir model NVIDIA. `false` = jawaban cepat (disarankan); `true` = lebih lambat tapi lebih teliti untuk soal rumit. |
| `FIRST_RESPONSE_TIMEOUT_SECONDS` | `20` | Batas waktu menunggu respons pertama sebelum pindah model/penyedia (5–600 detik). Setelah data mulai mengalir, berlaku `NVIDIA_TIMEOUT_SECONDS`/`AGNES_TIMEOUT_SECONDS` sebagai batas jeda. |
| `ENABLE_WEB_SEARCH` | `true` | Izinkan model Agnes/NVIDIA memakai `web_search` + `baca_url`. |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Model Gemini untuk fallback otomatis. |
| `IMAGE_MODEL` | `gemini-3.1-flash-image` | Model untuk `/gambar`. |
| `ENABLE_IMAGE_GENERATION` | `true` | Set `false` untuk mematikan fitur gambar. |
| `IMAGE_ADMIN_ONLY` | `true` | Di grup, hanya admin yang boleh memakai `/gambar`. |
| `ENABLE_GOOGLE_SEARCH` | `false` | Google Search grounding (umumnya butuh tier berbayar). |
| `THINKING_LEVEL` | _(kosong)_ | `minimal` / `low` / `medium` / `high` / `xhigh`; kosong = default model. |
| `MAX_HISTORY_MESSAGES` | `20` | Jumlah pesan terakhir (user + model) yang dijadikan konteks (2–200). |
| `MAX_OUTPUT_TOKENS` | `0` | Batas token jawaban; `0` = default (Agnes/NVIDIA 4096, Gemini default SDK). |
| `COOLDOWN_SECONDS` | `1.5` | Jeda minimal antar permintaan dari pengguna yang sama. |
| `MAX_CONCURRENT_REQUESTS` | `4` | Permintaan AI yang berjalan bersamaan. |
| `REQUEST_TIMEOUT_SECONDS` | `120` | Batas waktu satu permintaan ke Gemini. |
| `MAX_MEDIA_MB` | `15` | Ukuran maksimal media yang diunduh (maks 20 MB, batas Bot API). |
| `TIMEZONE` | `Asia/Jakarta` | Zona waktu yang diberitahukan ke model. |
| `OWNER_IDS` | _(kosong)_ | ID Telegram owner tambahan (dipisah koma) yang boleh memakai perintah owner dan dikecualikan dari mute spam stiker. @AnothernopV selalu dikenali. |
| `OWNER_USERNAMES` | _(kosong)_ | Username owner tambahan (boleh dengan/tanpa `@`, dipisah koma). |
| `ENABLE_MEMORY` | `true` | Aktifkan memori jangka panjang & data perkembangan chat. `false` = tidak belajar dari obrolan. |
| `MAX_MEMORY_ITEMS` | `30` | Jumlah memori yang dimasukkan ke konteks sistem per balasan (5–100). |
| `DB_PATH` | `data/mikasa.db` | Lokasi database SQLite riwayat chat, memori, dan data perkembangan. |
| `LOG_LEVEL` | `INFO` | `DEBUG` / `INFO` / `WARNING` / `ERROR` / `CRITICAL`. |
| `SYSTEM_PROMPT` | _(persona Mikasa Ackerman mode kasar, sarkas & satir)_ | Instruksi sistem/persona; kosongkan untuk default. |

Untuk mengubah persona, contoh:

```env
SYSTEM_PROMPT=Kamu adalah Mikasa, asisten AI yang ketus, sarkastis, suka satir, dan selalu menjawab singkat dalam Bahasa Indonesia.
```

## 🧠 Model & Kuota

Urutan otomatis (tanpa perintah `/model`):

1. **Model Agnes utama** — `agnes-3.0-flash` (teks + gambar). Dengan `ENABLE_WEB_SEARCH=true`, model ini punya tool `web_search` (DuckDuckGo Lite → Bing RSS → Wikipedia API) dan `baca_url` (GitHub API, ringkasan Wikipedia, atau ekstraksi teks HTML; tautan dari pesan pengguna juga di-prefetch otomatis).
2. **Model Agnes cadangan** — `agnes-2.5-flash`.
3. **Model NVIDIA utama** — `nvidia/nemotron-3.5-super-vl-120b-a12b` (vision-language, bisa teks + gambar, dengan tool web yang sama).
4. **Model NVIDIA cadangan** — `nvidia/nemotron-3-ultra-550b-a55b` lalu `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` (khusus teks, tanpa lampiran).
5. **Gemini** — `gemini-3.5-flash-lite` sebagai fallback terakhir untuk semua jenis lampiran.

Bot hanya berpindah model selama **belum ada teks jawaban** yang dikirim ke pengguna. Lampiran audio/PDF langsung ke Gemini, dan `/gambar` selalu memakai model gambar Gemini (umumnya butuh **billing aktif**; kalau belum tersedia bot menjelaskan lewat pesan). Jika `AGNES_API_KEY` kosong, Agnes dilewati; jika `NVIDIA_API_KEY` juga kosong, rantai otomatis memakai Gemini saja.

Mode *thinking* Agnes dan NVIDIA dimatikan secara default (`AGNES_ENABLE_THINKING=false`, `NVIDIA_ENABLE_THINKING=false`) supaya jawaban cepat — model tidak menghabiskan waktu untuk bernalar sebelum mengirim token pertama. Set nilainya ke `true` bila ingin mengaktifkan penalaran model untuk soal yang lebih rumit (balasan jadi lebih lambat).

Batas waktu dibagi dua: **`FIRST_RESPONSE_TIMEOUT_SECONDS`** (default 20 detik) untuk menunggu respons pertama; kalau lewat, Bot pindah model/penyedia. Setelah potongan data pertama masuk, batas berubah menjadi **`NVIDIA_TIMEOUT_SECONDS`** / **`AGNES_TIMEOUT_SECONDS`** (default 90 detik) yang di-reset setiap potongan, jadi jawaban panjang yang terus mengalir tidak terpotong. Error `timeout`, `network`, atau `auth` pada satu penyedia membuat bot melewati sisa model penyedia itu dan langsung mencoba penyedia berikutnya.

- API Agnes AI dan NVIDIA gratis untuk pemakaian terbatas dan tetap kena rate limit; bila model utama sedang sibuk/limit, bot pindah ke cadangan tanpa mengganggu pengguna.
- **`gemini-3.5-flash-lite`** — cepat dan ramah kuota gratis (sekitar 10 permintaan/menit dan 500/hari per project; cek dashboard AI Studio-mu karena kuota bisa berubah).
- `AGNES_MODEL`, `AGNES_FALLBACK_MODELS`, `NVIDIA_FALLBACK_MODELS`, dan `GEMINI_MODEL` bisa diubah lewat `.env` (Python) atau `worker/wrangler.jsonc` (Worker) tanpa mengubah kode.

## 🩺 Troubleshooting

| Gejala | Penyebab & solusi |
| --- | --- |
| `Model Agnes AI ... kena rate limit` / `API key Agnes AI ditolak` | Cek `AGNES_API_KEY` (Python: `.env`; Worker saat ini sengaja tanpa Agnes — lihat catatan blokir 1015). Bot otomatis mencoba model cadangan lalu NVIDIA/Gemini; lihat log untuk alasan tiap kegagalan. |
| Bot lama tertahan di `⏳ Mikasa sedang berpikir...` | Bot menunggu respons pertama maksimal `FIRST_RESPONSE_TIMEOUT_SECONDS` (20 detik) per penyedia; timeout/network/auth langsung lompat ke penyedia berikutnya, dan pembacaan tautan/tool web dibatasi waktu. Jika masih lama, cek log `npx wrangler tail` (Worker) atau `journalctl -u mikasa-bot -f` (Python) untuk melihat penyedia yang menggantung. |
| Worker gagal memakai Agnes (`HTTP 429 error code: 1015`) | Blokir edge Cloudflare untuk request Worker → Agnes (isu upstream #144). Worker sengaja memakai NVIDIA → Gemini; jangan pasang `AGNES_API_KEY` di Worker sampai upstream memperbaiki. |
| `Model NVIDIA ... kena rate limit` / `API key NVIDIA ditolak` | Cek `NVIDIA_API_KEY` (Python: `.env`, Worker: `npx wrangler secret put NVIDIA_API_KEY`). Bot otomatis mencoba model cadangan lalu Gemini; lihat log untuk alasan tiap kegagalan. |
| `Model Agnes AI/NVIDIA ... tidak ditemukan` / `tidak tersedia` | Nama di `AGNES_MODEL`/`AGNES_FALLBACK_MODELS`/`NVIDIA_MODEL`/`NVIDIA_FALLBACK_MODELS` salah atau tidak tersedia untuk key-mu. Perbaiki daftar model atau kosongkan API key penyedia itu untuk sementara. |
| `rate limit Gemini` / 429 | Kuota model habis atau terlalu banyak permintaan. Tunggu sebentar; bot sudah mencoba Agnes dan NVIDIA lebih dulu. Cek kuota di AI Studio. |
| `API key Gemini ditolak` | `GEMINI_API_KEY` salah/terhapus. Buat key baru di AI Studio lalu perbarui `.env`/secret Worker. |
| `Model ... tidak ditemukan / tidak tersedia` | Nama model salah atau tidak tersedia untuk key/tier-mu. Sesuaikan `AGNES_MODEL`/`NVIDIA_MODEL`/`GEMINI_MODEL`. |
| Bot diam saja di grup | Pesan tidak menyebut bot dan bukan reply ke pesan Mikasa. Mention `@username_bot` atau reply pesannya. |
| `/gambar` gagal | Model gambar butuh billing aktif, atau kuota habis. Untuk anggota non-admin di grup, minta admin (atau set `IMAGE_ADMIN_ONLY=false`). |
| `Perintah ini khusus untuk @AnothernopV atau owner bot.` | `/reset`, `/memori`, `/lupakan`, dan `/ingat` hanya untuk @AnothernopV atau owner tambahan yang diatur lewat `OWNER_IDS`/`OWNER_USERNAMES`. |
| Stiker spam tidak di-mute | Pastikan bot admin di grup dengan izin *Restrict Members*; bot juga tidak me-mute owner, bot lain, atau chat pribadi. |
| `Conflict: terminated by other getUpdates` | Token yang sama dipakai dua instance bot. Hentikan proses/layanan lain. |
| `File terlalu besar` | Media melebihi `MAX_MEDIA_MB` (atau > 20 MB, batas unduhan Bot API Telegram). |
| Bot tidak menjawab sama sekali | Cek log (`journalctl -u mikasa-bot -f` untuk Python, `npx wrangler tail` untuk Worker), pastikan proses/Worker berjalan dan token benar. |
| Worker membalas 401 saat Telegram memanggil webhook | `TELEGRAM_WEBHOOK_SECRET` di Worker berbeda dengan `secret_token` saat `setWebhook`. Samakan lalu jalankan ulang `npm run setup-webhook`. |
| Worker tidak membalas / `getWebhookInfo` menunjukkan error | Cek `TELEGRAM_BOT_TOKEN`, `GEMINI_API_KEY`, `NVIDIA_API_KEY`, dan secret sudah diset (`npx wrangler secret list`), lalu lihat log `npx wrangler tail`. |
| `Conflict: terminated by other getUpdates` | Token yang sama dipakai bot polling dan webhook sekaligus. Hentikan salah satunya (`deleteWebhook` untuk beralih ke polling). |

## 🗂️ Struktur Proyek

```text
mikasa-bot/
├── bot.py                     # Titik masuk: baca konfigurasi, rakit Application, polling
├── mikasa/
│   ├── config.py              # Semua konfigurasi .env + validasi
│   ├── db.py                  # Riwayat chat, memori & data perkembangan (SQLite)
│   ├── memory.py              # Ekstraksi memori jangka panjang & konteks perkembangan
│   ├── owner.py               # Perlindungan @AnothernopV, deteksi hinaan & balasan membela
│   ├── files.py               # Ekstraksi teks dari file teks & dokumen Word (.docx)
│   ├── formatting.py          # Markdown → HTML Telegram + pemecah pesan
│   ├── gibberish.py           # Deteksi teks acak → dibalas "o"
│   ├── scold.py               # Teguran untuk yang cuma men-tag bot
│   ├── gemini.py              # Pembungkus google-genai: streaming chat, gambar, error
│   ├── nvidia.py              # Klien OpenAI-compatible: streaming SSE + tool loop web + gambar
│   ├── agnes.py               # Klien Agnes AI (memakai ulang alur NvidiaService)
│   ├── web.py                 # web_search + baca_url gratis tanpa API key
│   ├── router.py              # Pemilih model otomatis (Agnes → NVIDIA → Gemini)
│   └── handlers.py            # Semua handler Telegram: command, teks, media, streaming
├── tests/                     # Unit & integration test versi Python (pytest)
├── worker/                    # Versi Cloudflare Workers (TypeScript)
│   ├── src/
│   │   ├── index.ts           # Worker fetch (/webhook, /health) + Durable Object ChatSession
│   │   ├── handlers.ts        # Handler Telegram: command, teks, media, stiker, streaming
│   │   ├── memory.ts          # Ekstraksi memori jangka panjang & konteks perkembangan
│   │   ├── owner.ts           # Perlindungan @AnothernopV, deteksi hinaan & balasan membela
│   │   ├── files.ts           # Ekstraksi teks dari file teks & dokumen Word (.docx)
│   │   ├── formatting.ts      # Markdown → HTML Telegram + pemecah pesan
│   │   ├── gibberish.ts       # Deteksi teks acak → dibalas "o"
│   │   ├── scold.ts           # Teguran untuk yang cuma men-tag bot
│   │   ├── gemini.ts          # Klien Gemini REST: streaming SSE, gambar, error
│   │   ├── nvidia.ts          # Klien OpenAI-compatible: streaming SSE + tool loop web
│   │   ├── agnes.ts           # Klien Agnes AI (memakai ulang alur NvidiaClient)
│   │   ├── web.ts             # web_search + baca_url gratis tanpa API key
│   │   ├── router.ts          # Pemilih model otomatis (Agnes → NVIDIA → Gemini)
│   │   ├── telegram.ts        # Klien Telegram Bot API berbasis fetch
│   │   ├── store.ts           # Riwayat, memori, growth, anti-spam stiker, antrean di SQLite DO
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
pytest            # 308 tes: formatting, konfigurasi, database, file, Gemini, Agnes, NVIDIA, web, router, handler, owner, memori, teks acak, teguran
```

Versi Cloudflare Worker:

```bash
cd worker
npm install
npm run check     # tsc --noEmit + vitest (334 tes)
```

Dependensi utama yang dipakai:

- Versi Python: [`python-telegram-bot`](https://docs.python-telegram-bot.org/) 22.8, [`google-genai`](https://googleapis.github.io/python-genai/) 3.12.0, [`python-dotenv`](https://github.com/theskumar/python-dotenv) 1.2.5, [`httpx`](https://www.python-httpx.org/)
- Versi Worker: Wrangler 4 + TypeScript + Vitest (tanpa dependensi runtime)

## 🔒 Catatan Keamanan & Privasi

- Jangan pernah membagikan atau meng-commit file `.env` maupun `worker/.dev.vars` (keduanya sudah masuk `.gitignore`). Rahasia Worker disimpan terenkripsi lewat `npx wrangler secret put`.
- Kalau token bot bocor, revoke lewat BotFather (`/revoke`) lalu ganti `TELEGRAM_BOT_TOKEN` (dan `npx wrangler secret put TELEGRAM_BOT_TOKEN` di Worker).
- Kalau API key atau `TELEGRAM_WEBHOOK_SECRET` bocor, ganti dengan yang baru (di Worker: `npx wrangler secret put ...` lalu jalankan ulang `npm run setup-webhook`).
- Versi Python menyimpan riwayat, memori jangka panjang, dan data perkembangan di `data/mikasa.db`; versi Worker menyimpannya di SQLite Durable Object per chat (di infrastruktur Cloudflare). Keduanya mengirim riwayat dan memori sebagai konteks ke Agnes AI, NVIDIA, dan/atau Gemini. Owner bisa memakai `/lupakan` untuk menghapus memori tertentu atau `/reset` untuk menghapus riwayat, memori, dan data perkembangan sebuah chat. Set `ENABLE_MEMORY=false` bila tidak ingin bot belajar dari obrolan.
- Di API gratis, data yang dikirim ke Agnes AI/NVIDIA/Gemini dapat digunakan penyedia untuk meningkatkan produknya — jangan kirim data sensitif/pribadi.
- Versi Python memakai **polling** (tidak membuka port/domain); versi Worker hanya membuka endpoint HTTPS `/webhook` (dilindungi secret token) dan `/health` di domain `*.workers.dev`.
