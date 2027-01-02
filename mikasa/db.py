"""Penyimpanan riwayat percakapan (SQLite)."""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime
from pathlib import Path

MAX_STORED_MESSAGES_PER_CHAT = 200
MAX_MEMORIES_PER_CHAT = 60

_SCHEMA = """
CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'model')),
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages (chat_id, id);
CREATE TABLE IF NOT EXISTS memories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'fakta',
    content TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE(chat_id, content)
);
CREATE INDEX IF NOT EXISTS idx_memories_chat ON memories (chat_id, id);
CREATE TABLE IF NOT EXISTS chat_growth (
    chat_id INTEGER PRIMARY KEY,
    exchanges INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_users (
    chat_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    username TEXT NOT NULL DEFAULT '',
    display_name TEXT NOT NULL DEFAULT '',
    messages INTEGER NOT NULL DEFAULT 1,
    first_seen TEXT NOT NULL,
    last_seen TEXT NOT NULL,
    PRIMARY KEY (chat_id, user_id)
);
"""


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


class Database:
    """Pembungkus SQLite sederhana untuk Mikasa Bot.

    Semua method sinkron dan cepat (SQLite lokal), dipanggil dari event loop.
    """

    def __init__(self, path: str | Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(self.path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        conn.executescript(_SCHEMA)
        conn.commit()
        self._conn: sqlite3.Connection | None = conn

    def _db(self) -> sqlite3.Connection:
        if self._conn is None:
            raise RuntimeError("Database sudah ditutup.")
        return self._conn

    def add_exchange(self, chat_id: int, user_content: str, model_content: str) -> None:
        """Simpan satu pasang pesan pengguna + balasan model."""
        conn = self._db()
        now = _now()
        with conn:
            conn.executemany(
                "INSERT INTO messages (chat_id, role, content, created_at) VALUES (?, ?, ?, ?)",
                [
                    (chat_id, "user", user_content, now),
                    (chat_id, "model", model_content, now),
                ],
            )
            conn.execute(
                """
                DELETE FROM messages
                WHERE chat_id = ? AND id NOT IN (
                    SELECT id FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT ?
                )
                """,
                (chat_id, chat_id, MAX_STORED_MESSAGES_PER_CHAT),
            )

    def get_history(self, chat_id: int, limit: int) -> list[tuple[str, str]]:
        """Ambil hingga `limit` pesan terakhir (terlama -> terbaru) untuk konteks Gemini."""
        if limit <= 0:
            return []
        rows = self._db().execute(
            """
            SELECT role, content FROM (
                SELECT id, role, content FROM messages
                WHERE chat_id = ?
                ORDER BY id DESC
                LIMIT ?
            ) ORDER BY id ASC
            """,
            (chat_id, limit),
        ).fetchall()
        history = [(row["role"], row["content"]) for row in rows]
        # Gemini sebaiknya menerima riwayat yang dimulai dari giliran pengguna.
        while history and history[0][0] != "user":
            history.pop(0)
        return history

    def clear_history(self, chat_id: int) -> int:
        """Hapus semua riwayat di sebuah chat. Kembalikan jumlah pesan yang dihapus."""
        conn = self._db()
        with conn:
            cursor = conn.execute("DELETE FROM messages WHERE chat_id = ?", (chat_id,))
        return int(cursor.rowcount)

    def count_messages(self, chat_id: int) -> int:
        row = self._db().execute("SELECT COUNT(*) FROM messages WHERE chat_id = ?", (chat_id,)).fetchone()
        return int(row[0])

    # ------------------------------------------------------- memori & perkembangan
    def record_activity(
        self,
        chat_id: int,
        user_id: int,
        username: str = "",
        display_name: str = "",
    ) -> None:
        """Catat satu interaksi pengguna agar bot 'berkembang' seiring obrolan."""
        conn = self._db()
        now = _now()
        with conn:
            conn.execute(
                """
                INSERT INTO chat_growth (chat_id, exchanges, created_at, updated_at)
                VALUES (?, 1, ?, ?)
                ON CONFLICT(chat_id) DO UPDATE SET
                    exchanges = chat_growth.exchanges + 1,
                    updated_at = excluded.updated_at
                """,
                (chat_id, now, now),
            )
            conn.execute(
                """
                INSERT INTO chat_users (chat_id, user_id, username, display_name, messages, first_seen, last_seen)
                VALUES (?, ?, ?, ?, 1, ?, ?)
                ON CONFLICT(chat_id, user_id) DO UPDATE SET
                    username = excluded.username,
                    display_name = excluded.display_name,
                    messages = chat_users.messages + 1,
                    last_seen = excluded.last_seen
                """,
                (chat_id, user_id, username, display_name, now, now),
            )

    def add_memory(self, chat_id: int, kind: str, content: str, source: str = "") -> bool:
        content = content.strip()
        if not content:
            return False
        conn = self._db()
        with conn:
            cursor = conn.execute(
                "INSERT OR IGNORE INTO memories (chat_id, kind, content, source, created_at) VALUES (?, ?, ?, ?, ?)",
                (chat_id, kind, content, source, _now()),
            )
            inserted = cursor.rowcount > 0
            conn.execute(
                """
                DELETE FROM memories
                WHERE chat_id = ? AND id NOT IN (
                    SELECT id FROM memories WHERE chat_id = ? ORDER BY id DESC LIMIT ?
                )
                """,
                (chat_id, chat_id, MAX_MEMORIES_PER_CHAT),
            )
        return inserted

    def list_memories(self, chat_id: int, limit: int = 100) -> list[dict[str, object]]:
        if limit <= 0:
            return []
        rows = self._db().execute(
            """
            SELECT id, kind, content, source, created_at FROM memories
            WHERE chat_id = ? ORDER BY id DESC LIMIT ?
            """,
            (chat_id, limit),
        ).fetchall()
        return [dict(row) for row in rows]

    def count_memories(self, chat_id: int) -> int:
        row = self._db().execute("SELECT COUNT(*) FROM memories WHERE chat_id = ?", (chat_id,)).fetchone()
        return int(row[0])

    def delete_memories(self, chat_id: int, keyword: str | None = None) -> int:
        conn = self._db()
        with conn:
            if keyword and keyword.strip():
                cursor = conn.execute(
                    "DELETE FROM memories WHERE chat_id = ? AND lower(content) LIKE ?",
                    (chat_id, f"%{keyword.strip().lower()}%"),
                )
            else:
                cursor = conn.execute("DELETE FROM memories WHERE chat_id = ?", (chat_id,))
        return int(cursor.rowcount)

    def get_growth(self, chat_id: int) -> dict[str, object]:
        conn = self._db()
        growth_row = conn.execute(
            "SELECT exchanges FROM chat_growth WHERE chat_id = ?", (chat_id,)
        ).fetchone()
        users = conn.execute(
            """
            SELECT user_id, username, display_name, messages FROM chat_users
            WHERE chat_id = ? ORDER BY messages DESC, last_seen DESC LIMIT 20
            """,
            (chat_id,),
        ).fetchall()
        memories = self.list_memories(chat_id, MAX_MEMORIES_PER_CHAT)
        return {
            "exchanges": int(growth_row["exchanges"]) if growth_row else 0,
            "users": [dict(row) for row in users],
            "memories": memories,
        }

    def reset_chat(self, chat_id: int) -> tuple[int, int]:
        """Reset riwayat, memori, dan data perkembangan sebuah chat."""
        conn = self._db()
        messages = self.count_messages(chat_id)
        memories = self.count_memories(chat_id)
        with conn:
            conn.execute("DELETE FROM messages WHERE chat_id = ?", (chat_id,))
            conn.execute("DELETE FROM memories WHERE chat_id = ?", (chat_id,))
            conn.execute("DELETE FROM chat_growth WHERE chat_id = ?", (chat_id,))
            conn.execute("DELETE FROM chat_users WHERE chat_id = ?", (chat_id,))
        return messages, memories

    def close(self) -> None:
        if self._conn is not None:
            self._conn.close()
            self._conn = None
