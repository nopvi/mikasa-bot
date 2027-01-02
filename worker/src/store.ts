// Penyimpanan riwayat, pengaturan, dan antrean update per chat di atas SQLite
// Durable Object. Semua method sinkron dan tidak melakukan await, sehingga
// aman dipanggil dari fetch/alarm handler.
//
// Antarmuka SqlStorageLike sengaja minimal agar bisa dites memakai node:sqlite
// maupun SqlStorage milik Cloudflare.

export const MAX_STORED_MESSAGES_PER_CHAT = 200;
export const MAX_MEMORIES_PER_CHAT = 60;
export const SEEN_UPDATES_TTL_SECONDS = 2 * 24 * 60 * 60;

export type ChatRole = "user" | "model";
export type HistoryEntry = [ChatRole, string];

export interface MemoryRecord {
  id: number;
  kind: string;
  content: string;
  source: string;
  created_at: number;
}

export interface GrowthUserRecord {
  user_id: number;
  username: string;
  display_name: string;
  messages: number;
}

export interface GrowthData {
  exchanges: number;
  users: GrowthUserRecord[];
  memories: MemoryRecord[];
}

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
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS memories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL DEFAULT 'fakta',
        content TEXT NOT NULL UNIQUE,
        source TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      )`,
    );
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS chat_growth (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        exchanges INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
    );
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS chat_users (
        user_id INTEGER PRIMARY KEY,
        username TEXT NOT NULL DEFAULT '',
        display_name TEXT NOT NULL DEFAULT '',
        messages INTEGER NOT NULL DEFAULT 1,
        first_seen INTEGER NOT NULL,
        last_seen INTEGER NOT NULL
      )`,
    );
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS sticker_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        ts INTEGER NOT NULL
      )`,
    );
    this.sql.exec(
      `CREATE TABLE IF NOT EXISTS sticker_mutes (
        user_id INTEGER PRIMARY KEY,
        muted_until INTEGER NOT NULL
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

  // --------------------------------------------------- memori & perkembangan
  recordActivity(
    userId: number,
    username: string = "",
    displayName: string = "",
    nowMs: number = Date.now(),
  ): void {
    // Catat satu interaksi pengguna agar bot "berkembang" seiring obrolan.
    this.sql.exec(
      `INSERT INTO chat_growth (id, exchanges, created_at, updated_at)
       VALUES (1, 1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         exchanges = chat_growth.exchanges + 1,
         updated_at = excluded.updated_at`,
      nowMs,
      nowMs,
    );
    this.sql.exec(
      `INSERT INTO chat_users (user_id, username, display_name, messages, first_seen, last_seen)
       VALUES (?, ?, ?, 1, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         username = excluded.username,
         display_name = excluded.display_name,
         messages = chat_users.messages + 1,
         last_seen = excluded.last_seen`,
      userId,
      username,
      displayName,
      nowMs,
      nowMs,
    );
  }

  addMemory(kind: string, content: string, source: string = "", nowMs: number = Date.now()): boolean {
    const cleaned = content.trim();
    if (!cleaned) return false;
    const existing = this.rows<{ id: number }>("SELECT id FROM memories WHERE content = ?", cleaned);
    if (existing.length) return false;
    this.sql.exec(
      "INSERT OR IGNORE INTO memories (kind, content, source, created_at) VALUES (?, ?, ?, ?)",
      kind,
      cleaned,
      source,
      nowMs,
    );
    this.sql.exec(
      `DELETE FROM memories WHERE id NOT IN (
        SELECT id FROM memories ORDER BY id DESC LIMIT ?
      )`,
      MAX_MEMORIES_PER_CHAT,
    );
    return true;
  }

  listMemories(limit = 100): MemoryRecord[] {
    if (limit <= 0) return [];
    const rows = this.rows<{
      id: number | bigint;
      kind: string;
      content: string;
      source: string;
      created_at: number | bigint;
    }>(
      "SELECT id, kind, content, source, created_at FROM memories ORDER BY id DESC LIMIT ?",
      limit,
    );
    return rows.map((row) => ({
      id: Number(row.id),
      kind: String(row.kind),
      content: String(row.content),
      source: String(row.source),
      created_at: Number(row.created_at),
    }));
  }

  countMemories(): number {
    const rows = this.rows<{ total: number | bigint }>("SELECT COUNT(*) AS total FROM memories");
    return Number(rows[0]?.total ?? 0);
  }

  deleteMemories(keyword?: string): number {
    const before = this.countMemories();
    if (before === 0) return 0;
    const cleaned = (keyword ?? "").trim().toLowerCase();
    if (cleaned) {
      this.sql.exec("DELETE FROM memories WHERE lower(content) LIKE ?", `%${cleaned}%`);
    } else {
      this.sql.exec("DELETE FROM memories");
    }
    return before - this.countMemories();
  }

  getGrowth(): GrowthData {
    const growthRows = this.rows<{ exchanges: number | bigint }>(
      "SELECT exchanges FROM chat_growth WHERE id = 1",
    );
    const userRows = this.rows<{
      user_id: number | bigint;
      username: string | null;
      display_name: string | null;
      messages: number | bigint;
    }>(
      `SELECT user_id, username, display_name, messages FROM chat_users
       ORDER BY messages DESC, last_seen DESC LIMIT 20`,
    );
    return {
      exchanges: Number(growthRows[0]?.exchanges ?? 0),
      users: userRows.map((row) => ({
        user_id: Number(row.user_id),
        username: String(row.username ?? ""),
        display_name: String(row.display_name ?? ""),
        messages: Number(row.messages ?? 0),
      })),
      memories: this.listMemories(MAX_MEMORIES_PER_CHAT),
    };
  }

  resetChat(): { messages: number; memories: number } {
    const messages = this.countMessages();
    const memories = this.countMemories();
    this.sql.exec("DELETE FROM messages");
    this.sql.exec("DELETE FROM memories");
    this.sql.exec("DELETE FROM chat_growth");
    this.sql.exec("DELETE FROM chat_users");
    this.sql.exec("DELETE FROM sticker_events");
    this.sql.exec("DELETE FROM sticker_mutes");
    return { messages, memories };
  }

  // ------------------------------------------------------------- anti-spam stiker
  addStickerEvent(userId: number, nowMs: number, windowMs: number): number {
    const cutoff = nowMs - windowMs;
    this.sql.exec("DELETE FROM sticker_events WHERE ts < ?", cutoff);
    this.sql.exec("INSERT INTO sticker_events (user_id, ts) VALUES (?, ?)", userId, nowMs);
    const rows = this.rows<{ total: number | bigint }>(
      "SELECT COUNT(*) AS total FROM sticker_events WHERE user_id = ? AND ts >= ?",
      userId,
      cutoff,
    );
    return Number(rows[0]?.total ?? 0);
  }

  clearStickerEvents(userId: number): void {
    this.sql.exec("DELETE FROM sticker_events WHERE user_id = ?", userId);
  }

  getStickerMutedUntil(userId: number): number | null {
    const rows = this.rows<{ muted_until: number | bigint }>(
      "SELECT muted_until FROM sticker_mutes WHERE user_id = ?",
      userId,
    );
    if (!rows.length) return null;
    return Number(rows[0].muted_until);
  }

  setStickerMutedUntil(userId: number, untilMs: number): void {
    this.sql.exec(
      `INSERT INTO sticker_mutes (user_id, muted_until) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET muted_until = excluded.muted_until`,
      userId,
      untilMs,
    );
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
