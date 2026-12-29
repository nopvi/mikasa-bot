"""Penyimpanan riwayat percakapan & pengaturan chat (SQLite)."""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime
from pathlib import Path

MAX_STORED_MESSAGES_PER_CHAT = 200

_SCHEMA = """
CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'model')),
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages (chat_id, id);
CREATE TABLE IF NOT EXISTS chat_settings (
    chat_id INTEGER PRIMARY KEY,
    model TEXT,
    updated_at TEXT NOT NULL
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

    def get_chat_model(self, chat_id: int) -> str | None:
        row = self._db().execute("SELECT model FROM chat_settings WHERE chat_id = ?", (chat_id,)).fetchone()
        if row is None:
            return None
        model = row["model"]
        return model or None

    def set_chat_model(self, chat_id: int, model: str | None) -> None:
        """Atur model khusus chat. `None` berarti kembali ke default dari .env."""
        conn = self._db()
        with conn:
            if model is None:
                conn.execute("DELETE FROM chat_settings WHERE chat_id = ?", (chat_id,))
            else:
                conn.execute(
                    """
                    INSERT INTO chat_settings (chat_id, model, updated_at)
                    VALUES (?, ?, ?)
                    ON CONFLICT(chat_id) DO UPDATE SET
                        model = excluded.model,
                        updated_at = excluded.updated_at
                    """,
                    (chat_id, model, _now()),
                )

    def close(self) -> None:
        if self._conn is not None:
            self._conn.close()
            self._conn = None
