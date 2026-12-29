# Mikasa Bot 🤖

Asisten AI Telegram bertenaga **Google Gemini** — dibuat dengan Python, `python-telegram-bot`, dan `google-genai`.

Mikasa bisa diajak ngobrol dengan ingatan konteks, membaca gambar, mendengar pesan suara, merangkum PDF, dan membuat gambar dengan AI.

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
| `SYSTEM_PROMPT` | _(persona Mikasa)_ | Instruksi sistem/persona; kosongkan untuk default. |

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
| Bot tidak menjawab sama sekali | Cek log (`journalctl -u mikasa-bot -f`), pastikan proses berjalan dan token benar. |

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
├── tests/                     # Unit & integration test (pytest)
├── deploy/mikasa-bot.service  # Contoh unit systemd
├── .env.example               # Contoh konfigurasi
├── requirements.txt           # Dependensi runtime
├── requirements-dev.txt       # Dependensi pengembangan (pytest)
└── README.md
```

## 🧪 Pengembangan & Tes

```bash
source .venv/bin/activate
pip install -r requirements-dev.txt
pytest            # 130+ tes: formatting, konfigurasi, database, Gemini, handler
```

Dependensi utama yang dipakai:

- [`python-telegram-bot`](https://docs.python-telegram-bot.org/) 22.8
- [`google-genai`](https://googleapis.github.io/python-genai/) 3.12.0
- [`python-dotenv`](https://github.com/theskumar/python-dotenv) 1.2.5

## 🔒 Catatan Keamanan & Privasi

- Jangan pernah membagikan atau meng-commit file `.env` (sudah masuk `.gitignore`).
- Kalau token bot bocor, revoke lewat BotFather (`/revoke`) lalu ganti `TELEGRAM_BOT_TOKEN`.
- Kalau API key bocor, hapus key lama di Google AI Studio lalu buat yang baru.
- Riwayat percakapan disimpan lokal di `data/mikasa.db` (SQLite) dan dikirim ke Gemini sebagai konteks. Gunakan `/reset` untuk menghapus riwayat sebuah chat, atau hapus file DB untuk menghapus semuanya.
- Di API gratis, data yang dikirim ke Gemini dapat digunakan Google untuk meningkatkan produknya — jangan kirim data sensitif/pribadi.
- Bot memakai **polling** (tidak membuka port/domain apa pun), cukup koneksi keluar ke Telegram dan Gemini.
