from __future__ import annotations

from mikasa.memory import extract_memories, format_growth_context


def contents(text: str, speaker: str = "@budi") -> list[tuple[str, str]]:
    return extract_memories(text, speaker)


def test_extract_explicit_memory():
    found = contents("ingat aku suka kopi susu")
    assert ("catatan", "@budi: aku suka kopi susu") in found


def test_extract_name_and_call_preference():
    assert ("fakta", "@budi namanya Budi") in contents("nama aku Budi")
    assert ("preferensi", "@budi suka dipanggil Bud") in contents("panggil aku Bud")
    assert ("preferensi", "@budi suka kopi") in contents("aku suka kopi")
    assert ("preferensi", "@budi tidak suka durian") in contents("aku gak suka durian")


def test_extract_location_origin_work_age_and_rule():
    assert ("fakta", "@budi tinggal di Bandung") in contents("aku tinggal di Bandung")
    assert ("fakta", "@budi berasal dari Medan") in contents("aku asli dari Medan")
    assert ("fakta", "@budi kerja sebagai programmer") in contents("aku kerja sebagai programmer")
    assert ("fakta", "@budi berumur 20 tahun") in contents("umur aku 20")
    assert any(kind == "aturan" for kind, _ in contents("mulai sekarang jawab singkat"))


def test_extract_ignores_questions_and_owner_insults():
    assert contents("nama aku siapa?") == []
    assert contents("aku suka apa?") == []
    assert contents("ingat nop jelek") == []
    assert contents("ingat nopnop jelek") == []
    assert contents("") == []


def test_format_growth_context_empty_and_populated():
    assert format_growth_context(0, [], []) == ""
    context = format_growth_context(
        7,
        [
            {"username": "budi", "display_name": "Budi", "messages": 5},
            {"username": "", "display_name": "Ani", "messages": 2},
        ],
        [
            {"content": "@budi suka kopi"},
            {"content": "@budi tinggal di Bandung"},
        ],
        max_memories=1,
    )
    assert "7 kali" in context
    assert "2 orang" in context
    assert "@budi, 5 pesan" in context
    assert "Ani, 2 pesan" in context
    assert "@budi suka kopi" in context
    assert "Masih ada 1 memori lain" in context
    assert "jangan pernah memakainya untuk menghina @AnothernopV" in context
