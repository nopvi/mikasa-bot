from __future__ import annotations

import pytest

from mikasa.gibberish import is_random_text

RANDOM_EXAMPLE = (
    "@()@)11/2)2)2($($($($(##-1:2;828!82;82;8#7#8#+2-27-27-82+32'91_01_/1'/7'/71'/72'/+:+/'+(@'9-@'08-208:28"
)


@pytest.mark.parametrize(
    "text",
    [
        RANDOM_EXAMPLE,
        "@()@)11/2)2)2",
        "asdfghjkl",
        "qwertyuiop",
        "kjhgfdsa",
        "zxcvbnm",
        "asdf qwer zxcv",
        "qwe rty uio",
        "a8s7d6f5g4h3",
        "asdasdasdasd",
        "sdkfjhsdkfjh",
        "1234567890123456",
        "@@##$$%%^^&&**",
        "wkwk asdfgh",
    ],
)
def test_detects_random_text(text):
    assert is_random_text(text) is True


@pytest.mark.parametrize(
    "text",
    [
        "",
        None,
        "halo",
        "halo semua",
        "apa kabar?",
        "aku suka kopi",
        "nggak",
        "mantap jiwa",
        "wkwkwkwkwk",
        "hahahahaha",
        "hehehe",
        "sksksksksk",
        "awokawok",
        "12/02/2026",
        "081234567890",
        "Rp10.000",
        "2026-01-02 10:30",
        "+628123456789",
        "https://example.com/a?b=1&c=2",
        "@mikasa_bot halo",
        "=))))))",
        "!!!!!!!!!!",
        "😭😭😭😭😭😭",
        "user123",
        "a1b2",
        "1234567890",
        "nop jelek",
        "harga 5000",
        "pesan123456",
    ],
)
def test_ignores_normal_text(text):
    assert is_random_text(text) is False


def test_detects_random_numbers_longer_than_12_digits():
    for text in [
        "1234567890123",
        "98765432109876543210",
        "1234 5678 9012 3456",
        "+1234567890123",
    ]:
        assert is_random_text(text) is True


def test_ignores_numbers_with_12_or_fewer_digits():
    for text in [
        "123456789012",
        "081234567890",
        "+628123456789",
        "12/02/2026",
    ]:
        assert is_random_text(text) is False
