// Penyimpanan riwayat, pengaturan, dan antrean update per chat di atas SQLite
// Durable Object. Semua method sinkron dan tidak melakukan await, sehingga
// aman dipanggil dari fetch/alarm handler.
//
// Antarmuka SqlStorageLike sengaja minimal agar bisa dites memakai node:sqlite
// maupun SqlStorage milik Cloudflare.

export const MAX_STORED_MESSAGES_PER_CHAT = 200;
export const SEEN_UPDATES_TTL_SECONDS = 2 * 24 * 60 * 60;

export type ChatRole = "user" | "model";
export type HistoryEntry = [ChatRole, string];

export interface SqlCursorLike {
  toArray(): unknown[];
  one(): unknown;
}

export interface SqlStorageLike {
  exec(query: string, ...bindings: unknown[]): SqlCursorLike;
}

export interface PendingUpdate {
  updateId: number;
  payload: string;
}

export class ChatStore {
  constructor(private readonly sql: SqlStorageLike) {
    this.migrate();
  }

  private migrate(): void {
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        role TEXT NOT NULL CHECK (role IN ('user', 'model')),
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
    );
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      )`,
    );
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS seen_updates (
        update_id INTEGER PRIMARY KEY,
        seen_at INTEGER NOT NULL
      )`,
    );
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS pending_updates (
        update_id INTEGER PRIMARY KEY,
        payload TEXT NOT NULL,
        enqueued_at INTEGER NOT NULL
      )`,
    );
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS cooldowns (
        user_id INTEGER PRIMARY KEY,
        last_ms INTEGER NOT NULL
      )`,
    );
  }

  private rows<T>(query: string, ...bindings: unknown[]): T[] {
    return this.sql.exec(query, ...bindings).toArray() as T[];
  }

  // ----------------------------------------------------------------- riwayat
  addExchange(userContent: string, modelContent: string, nowMs: number = Date.now()): void {
    // Simpan satu pasang pesan pengguna + balasan model, lalu pangkas ke 200 terakhir.
    this.sql.exec(
      "INSERT INTO messages (role, content, created_at) VALUES (?, ?, ?)",
      "user",
      userContent,
      nowMs,
    );
    this.sql.exec(
      "INSERT INTO messages (role, content, created_at) VALUES (?, ?, ?)",
      "model",
      modelContent,
      nowMs,
    );
    this.sql.exec(
      `DELETE FROM messages WHERE id NOT IN (
        SELECT id FROM messages ORDER BY id DESC LIMIT ?
      )`,
      MAX_STORED_MESSAGES_PER_CHAT,
    );
  }

  getHistory(limit: number): HistoryEntry[] {
    // Ambil hingga `limit` pesan terakhir (terlama -> terbaru) untuk konteks Gemini.
    if (limit <= 0) return [];
    const rows = this.rows<{ role: string; content: string }>(
      `SELECT role, content FROM (
        SELECT id, role, content FROM messages ORDER BY id DESC LIMIT ?
      ) ORDER BY id ASC`,
      limit,
    );
    const history: HistoryEntry[] = rows.map((row) => [row.role === "user" ? "user" : "model", row.content]);
    // Gemini sebaiknya menerima riwayat yang dimulai dari giliran pengguna.
    while (history.length && history[0][0] !== "user") history.shift();
    return history;
  }

  clearHistory(): number {
    // Hapus semua riwayat di chat ini; kembalikan jumlah pesan yang dihapus.
    const count = this.countMessages();
    if (count > 0) this.sql.exec("DELETE FROM messages");
    return count;
  }

  countMessages(): number {
    const rows = this.rows<{ total: number | bigint }>("SELECT COUNT(*) AS total FROM messages");
    return Number(rows[0]?.total ?? 0);
  }

  // -------------------------------------------------------------- pengaturan
  getSetting(key: string): string | null {
    const rows = this.rows<{ value: string }>("SELECT value FROM settings WHERE key = ?", key);
    return rows[0]?.value || null;
  }

  setSetting(key: string, value: string): void {
    this.sql.exec(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      key,
      value,
    );
  }

  deleteSetting(key: string): void {
    this.sql.exec("DELETE FROM settings WHERE key = ?", key);
  }

  getChatModel(): string | null {
    return this.getSetting("model");
  }

  setChatModel(model: string | null): void {
    // `null` berarti kembali ke model default dari konfigurasi.
    if (model === null) {
      this.deleteSetting("model");
      return;
    }
    this.setSetting("model", model);
  }

  // ------------------------------------------------------- antrean & dedupe
  enqueueUpdate(updateId: number, payload: string, nowSeconds: number): boolean {
    // Bersihkan catatan lama dulu supaya update_id yang sudah kedaluwarsa bisa diterima lagi.
    this.sql.exec("DELETE FROM seen_updates WHERE seen_at < ?", nowSeconds - SEEN_UPDATES_TTL_SECONDS);
    // Cegah update yang sama diproses dua kali (mis. Telegram retry karena timeout).
    const existing = this.rows<{ update_id: number }>(
      "SELECT update_id FROM seen_updates WHERE update_id = ?",
      updateId,
    );
    if (existing.length) return false;
    this.sql.exec(
      "INSERT OR IGNORE INTO pending_updates (update_id, payload, enqueued_at) VALUES (?, ?, ?)",
      updateId,
      payload,
      nowSeconds,
    );
    this.sql.exec("INSERT OR IGNORE INTO seen_updates (update_id, seen_at) VALUES (?, ?)", updateId, nowSeconds);
    return true;
  }

  peekNextPending(): PendingUpdate | null {
    const rows = this.rows<{ update_id: number | bigint; payload: string }>(
      "SELECT update_id, payload FROM pending_updates ORDER BY update_id ASC LIMIT 1",
    );
    const row = rows[0];
    if (!row) return null;
    return { updateId: Number(row.update_id), payload: String(row.payload) };
  }

  pendingCount(): number {
    const rows = this.rows<{ total: number | bigint }>("SELECT COUNT(*) AS total FROM pending_updates");
    return Number(rows[0]?.total ?? 0);
  }

  deletePending(updateId: number): void {
    this.sql.exec("DELETE FROM pending_updates WHERE update_id = ?", updateId);
  }

  // ------------------------------------------------------------- cooldown
  getCooldown(userId: number): number | null {
    const rows = this.rows<{ last_ms: number | bigint }>(
      "SELECT last_ms FROM cooldowns WHERE user_id = ?",
      userId,
    );
    const row = rows[0];
    return row ? Number(row.last_ms) : null;
  }

  setCooldown(userId: number, nowMs: number): void {
    this.sql.exec(
      `INSERT INTO cooldowns (user_id, last_ms) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET last_ms = excluded.last_ms`,
      userId,
      nowMs,
    );
    // Cooldown paling lama 120 detik; entri yang sudah sejam tidak terpakai lagi.
    this.sql.exec("DELETE FROM cooldowns WHERE last_ms < ?", nowMs - 60 * 60 * 1000);
  }
}
