"""Deteksi teks acak/gibberish supaya bot bisa membalas singkat "o"."""

from __future__ import annotations

import re

_MIN_ASCII_CHARS = 6
_LETTER_KEYBOARD_ROWS = ("qwertyuiop", "asdfghjkl", "zxcvbnm")
_KEYBOARD_SEQUENCES: set[str] = set()
for _row in _LETTER_KEYBOARD_ROWS:
    for _index in range(len(_row) - 3):
        _seq = _row[_index : _index + 4]
        _KEYBOARD_SEQUENCES.add(_seq)
        _KEYBOARD_SEQUENCES.add(_seq[::-1])

_VOWELS = frozenset("aeiouy")
_LAUGH_RE = re.compile(
    r"^(?:wk|kw|sk|wok|awok|ha|he|hi|ho|hu|ke|ka|ki|ko|ku|xe|xi|xo|xa|hah|heh|hih|lol|lmao|anjay)+$",
    re.IGNORECASE,
)
_URL_RE = re.compile(r"(?:https?://|www\.)", re.IGNORECASE)


def _is_laughter(token: str) -> bool:
    return bool(token) and _LAUGH_RE.fullmatch(token) is not None


def _max_consonant_run(token: str) -> int:
    best = 0
    run = 0
    for char in token:
        if char in _VOWELS:
            run = 0
        else:
            run += 1
            best = max(best, run)
    return best


def _has_keyboard_sequence(token: str) -> bool:
    for index in range(len(token) - 3):
        if token[index : index + 4] in _KEYBOARD_SEQUENCES:
            return True
    return False


def _is_gibberish_token(token: str) -> bool:
    if len(token) < 4:
        return False
    if _is_laughter(token):
        return False
    if _has_keyboard_sequence(token):
        return True
    if len(token) >= 6:
        vowels = sum(1 for char in token if char in _VOWELS)
        if vowels / len(token) <= 0.2 and _max_consonant_run(token) >= 4:
            return True
        if len(token) >= 8 and len(set(token)) <= 4:
            return True
        if len(token) >= 12 and _max_consonant_run(token) >= 6:
            return True
    return False


def is_random_text(text: str | None) -> bool:
    """Apakah teks ini terlihat seperti ketikan acak (bukan kalimat wajar)?"""
    if not text:
        return False
    raw = text.strip()
    if len(raw) < 4 or _URL_RE.search(raw):
        return False

    ascii_chars = "".join(char for char in raw if char.isascii() and not char.isspace())
    if len(ascii_chars) < _MIN_ASCII_CHARS:
        return False

    letters = [char for char in ascii_chars if char.isalpha()]
    digits = [char for char in ascii_chars if char.isdigit()]
    symbols = [char for char in ascii_chars if not char.isalnum()]
    total = len(ascii_chars)
    letter_ratio = len(letters) / total
    digit_ratio = len(digits) / total
    symbol_ratio = len(symbols) / total

    if not letters:
        # Emotikon/punctuation berulang seperti "=))))))" bukan teks acak.
        if len(set(ascii_chars)) <= 2 and not digits:
            return False
        if total >= 8 and symbol_ratio >= 0.25:
            return True
        if digits and (len(digits) >= 16 or (len(set(digits)) == 1 and len(digits) >= 8)):
            return True
        return False

    if total >= 12 and symbol_ratio >= 0.4 and letter_ratio <= 0.4:
        return True
    if total >= 10 and digit_ratio >= 0.3 and symbol_ratio >= 0.2:
        return True

    # Campuran huruf-angka bergantian seperti "a8s7d6f5g4h3".
    if total >= 10 and digit_ratio >= 0.3 and letter_ratio >= 0.3:
        transitions = 0
        previous_kind: str | None = None
        for char in ascii_chars:
            if char.isalpha():
                kind = "letter"
            elif char.isdigit():
                kind = "digit"
            else:
                continue
            if previous_kind is not None and kind != previous_kind:
                transitions += 1
            previous_kind = kind
        if transitions >= 4:
            return True

    tokens = [token.lower() for token in re.findall(r"[A-Za-z]+", raw)]
    alpha_text = "".join(tokens)
    if not alpha_text or _is_laughter(alpha_text):
        return False
    if _has_keyboard_sequence(alpha_text):
        return True
    gibberish = [token for token in tokens if _is_gibberish_token(token)]
    if not gibberish:
        return False
    gibberish_chars = sum(len(token) for token in gibberish)
    return gibberish_chars >= max(4, int(len(alpha_text) * 0.6))
