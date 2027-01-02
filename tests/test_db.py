from __future__ import annotations

import pytest

from mikasa.db import MAX_MEMORIES_PER_CHAT, MAX_STORED_MESSAGES_PER_CHAT, Database


@pytest.fixture()
def db(tmp_path):
    database = Database(tmp_path / "sub" / "test.db")
    yield database
    database.close()


def test_add_exchange_and_get_history(db):
    db.add_exchange(1, "halo", "hai juga")
    db.add_exchange(1, "apa kabar?", "baik!")
    assert db.get_history(1, 10) == [
        ("user", "halo"),
        ("model", "hai juga"),
        ("user", "apa kabar?"),
        ("model", "baik!"),
    ]


def test_history_is_per_chat(db):
    db.add_exchange(1, "pesan chat 1", "balasan 1")
    db.add_exchange(2, "pesan chat 2", "balasan 2")
    assert db.get_history(1, 10) == [("user", "pesan chat 1"), ("model", "balasan 1")]
    assert db.get_history(2, 10) == [("user", "pesan chat 2"), ("model", "balasan 2")]


def test_history_limit_drops_leading_model_message(db):
    for i in range(5):
        db.add_exchange(1, f"user {i}", f"model {i}")
    history = db.get_history(1, 3)
    assert len(history) == 2
    assert history[0] == ("user", "user 4")
    assert history[1] == ("model", "model 4")

    history = db.get_history(1, 4)
    assert history == [
        ("user", "user 3"),
        ("model", "model 3"),
        ("user", "user 4"),
        ("model", "model 4"),
    ]


def test_history_limit_zero_or_negative(db):
    db.add_exchange(1, "a", "b")
    assert db.get_history(1, 0) == []
    assert db.get_history(1, -5) == []


def test_clear_history(db):
    db.add_exchange(1, "a", "b")
    db.add_exchange(1, "c", "d")
    db.add_exchange(2, "x", "y")
    assert db.clear_history(1) == 4
    assert db.get_history(1, 10) == []
    assert db.clear_history(1) == 0
    assert db.count_messages(2) == 2


def test_storage_is_pruned_per_chat(db):
    exchanges = (MAX_STORED_MESSAGES_PER_CHAT // 2) + 25
    for i in range(exchanges):
        db.add_exchange(1, f"u{i}", f"m{i}")
    assert db.count_messages(1) == MAX_STORED_MESSAGES_PER_CHAT
    history = db.get_history(1, MAX_STORED_MESSAGES_PER_CHAT)
    assert history[-1] == ("model", f"m{exchanges - 1}")
    assert history[0] == ("user", f"u{25}")


def test_persistence_across_reopen(tmp_path):
    path = tmp_path / "persist.db"
    first = Database(path)
    first.add_exchange(10, "halo", "hai")
    first.close()

    second = Database(path)
    try:
        assert second.get_history(10, 10) == [("user", "halo"), ("model", "hai")]
    finally:
        second.close()


def test_double_close_is_safe(tmp_path):
    database = Database(tmp_path / "a.db")
    database.close()
    database.close()
    with pytest.raises(RuntimeError):
        database.get_history(1, 5)


def test_record_activity_and_growth(db):
    db.record_activity(1, 7, "budi", "Budi")
    db.record_activity(1, 7, "budi_baru", "Budi Baru")
    db.record_activity(1, 8, "", "Ani")
    db.record_activity(2, 7, "budi", "Budi")

    growth = db.get_growth(1)
    assert growth["exchanges"] == 3
    users = growth["users"]
    assert users[0]["user_id"] == 7
    assert users[0]["username"] == "budi_baru"
    assert users[0]["display_name"] == "Budi Baru"
    assert users[0]["messages"] == 2
    assert growth["memories"] == []
    assert db.get_growth(2)["exchanges"] == 1


def test_memories_add_list_delete_and_prune(db):
    assert db.add_memory(1, "fakta", "suka kopi", "@budi") is True
    assert db.add_memory(1, "fakta", "suka kopi", "@budi") is False
    db.add_memory(1, "preferensi", "suka teh", "@budi")
    db.add_memory(2, "fakta", "suka kopi", "@ani")

    assert db.count_memories(1) == 2
    assert db.count_memories(2) == 1
    memories = db.list_memories(1)
    assert [item["content"] for item in memories] == ["suka teh", "suka kopi"]
    assert memories[0]["kind"] == "preferensi"
    assert memories[0]["source"] == "@budi"

    assert db.delete_memories(1, "KOPI") == 1
    assert [item["content"] for item in db.list_memories(1)] == ["suka teh"]
    assert db.count_memories(2) == 1

    for i in range(MAX_MEMORIES_PER_CHAT + 5):
        db.add_memory(1, "fakta", f"catatan {i}")
    assert db.count_memories(1) == MAX_MEMORIES_PER_CHAT
    assert db.list_memories(1)[0]["content"] == f"catatan {MAX_MEMORIES_PER_CHAT + 4}"

    assert db.delete_memories(1) == MAX_MEMORIES_PER_CHAT
    assert db.count_memories(1) == 0


def test_reset_chat_clears_history_memories_and_growth(db):
    db.add_exchange(1, "halo", "hai")
    db.add_memory(1, "fakta", "suka kopi")
    db.record_activity(1, 7, "budi", "Budi")
    db.add_exchange(2, "x", "y")

    assert db.reset_chat(1) == (2, 1)
    assert db.get_history(1, 10) == []
    assert db.count_memories(1) == 0
    assert db.get_growth(1) == {"exchanges": 0, "users": [], "memories": []}
    assert db.get_history(2, 10) == [("user", "x"), ("model", "y")]
