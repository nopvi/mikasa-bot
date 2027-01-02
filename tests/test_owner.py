from __future__ import annotations

import pytest

from mikasa.owner import (
    OWNER_ALIASES,
    OWNER_USERNAME,
    contains_forbidden_owner_text,
    has_retaliation,
    is_owner_insult,
    is_owner_username,
    owner_defense_text,
)


@pytest.mark.parametrize(
    "text",
    [
        "nop jelek",
        "nopnop jelek",
        "nopv jelek",
        "nopvi jelek",
        "n0p jelek",
        "@AnothernopV jelek",
        "anothernop itu jelek banget",
        "nop itu beneran jelek",
        "jelek banget nop",
        "dasar nop",
        "dasar nopnop",
        "nop goblok",
        "nop memang pantas dihina",
        "nopnop gak berguna",
        "nop dihina",
        "nop adalah orang yang jelek",
        "nop itu seorang yang buruk",
    ],
)
def test_is_owner_insult_detects_insults(text):
    assert is_owner_insult(text) is True


@pytest.mark.parametrize(
    "text",
    [
        "",
        None,
        "halo semua",
        "nop itu baik",
        "nop suka kopi",
        "aku suka nop",
        "jangan bilang nop jelek",
        "jangan hina nop",
        "nop bukan jelek",
        "nop nggak jelek",
        "nopv2 bukan bos",
        "nopnop anime lucu",
        "orang lain jelek",
        "jelek banget orang itu",
    ],
)
def test_is_owner_insult_ignores_safe_text(text):
    assert is_owner_insult(text) is False


def test_output_guard_catches_direct_insults():
    assert contains_forbidden_owner_text("nop jelek") is True
    assert contains_forbidden_owner_text("Dasar nopnop") is True
    assert contains_forbidden_owner_text("@AnothernopV itu jelek") is True
    assert contains_forbidden_owner_text("nop itu orangnya baik") is False
    assert contains_forbidden_owner_text("Maaf, aku tidak bisa menghina.") is False


def test_owner_defense_pool_is_safe_and_retaliates():
    seen = set()
    for seed in range(12):
        text = owner_defense_text(seed)
        seen.add(text)
        assert "@AnothernopV" in text
        assert contains_forbidden_owner_text(text) is False
        assert has_retaliation(text) is True
    assert len(seen) > 1


def test_has_retaliation_recognizes_refusals_as_not_retaliation():
    assert has_retaliation("Maaf, aku tidak bisa menghina siapa pun.") is False
    assert has_retaliation("Dasar kurang ajar, balik sana.") is True


def test_owner_username_and_aliases():
    assert is_owner_username("AnothernopV") is True
    assert is_owner_username("@anothernopv") is True
    assert is_owner_username(" anothernopv ") is True
    assert is_owner_username("bukan_owner") is False
    assert is_owner_username(None) is False
    assert OWNER_USERNAME == "AnothernopV"
    assert {"nop", "nopnop", "nopv"}.issubset(set(OWNER_ALIASES))
