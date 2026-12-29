from __future__ import annotations

import pytest

from mikasa.db import MAX_STORED_MESSAGES_PER_CHAT, Database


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


def test_chat_model_settings(db):
    assert db.get_chat_model(1) is None
    db.set_chat_model(1, "gemini-3.5-flash")
    assert db.get_chat_model(1) == "gemini-3.5-flash"
    db.set_chat_model(1, "gemini-3.8-flash")
    assert db.get_chat_model(1) == "gemini-3.8-flash"
    db.set_chat_model(1, None)
    assert db.get_chat_model(1) is None
    assert db.get_chat_model(2) is None


def test_persistence_across_reopen(tmp_path):
    path = tmp_path / "persist.db"
    first = Database(path)
    first.add_exchange(10, "halo", "hai")
    first.set_chat_model(10, "gemini-helium")
    first.close()

    second = Database(path)
    try:
        assert second.get_history(10, 10) == [("user", "halo"), ("model", "hai")]
        assert second.get_chat_model(10) == "gemini-helium"
    finally:
        second.close()


def test_double_close_is_safe(tmp_path):
    database = Database(tmp_path / "a.db")
    database.close()
    database.close()
    with pytest.raises(RuntimeError):
        database.get_history(1, 5)
