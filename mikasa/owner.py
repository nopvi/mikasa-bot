"""Perlindungan akun @AnothernopV beserta panggilan terkaitnya.

Aturan utama:
- @AnothernopV (dan panggilan nop / nopnop / nopv / nopvi / anothernop dll.)
  tidak boleh dihina, disindir, atau direndahkan dalam bentuk apa pun.
- Jika ada pengguna yang menghina atau merendahkan akun tersebut, balas dengan
  menghina balik pengguna itu (bukan akun @AnothernopV).
"""

from __future__ import annotations

import re
import unicodedata

OWNER_USERNAME = "AnothernopV"
OWNER_ALIASES = ("anothernopv", "anothernop", "nopnop", "nopv", "nopvi", "nop")

_LEET_TABLE = str.maketrans(
    {
        "0": "o",
        "1": "i",
        "3": "e",
        "4": "a",
        "5": "s",
        "7": "t",
        "$": "s",
    }
)

_OWNER_ALIAS_CORE = (
    r"(?:another[\s._-]*nop[\s._-]*v?"
    r"|nop[\s._-]*nop[\s._-]*v?"
    r"|nop[\s._-]*vi"
    r"|nop[\s._-]*v"
    r"|nop)"
)
_ALIAS_RE = re.compile(rf"(?<![a-z0-9])@?{_OWNER_ALIAS_CORE}(?![a-z0-9])")
_DISMISSIVE_OWNER_RE = re.compile(
    rf"(?<![a-z0-9])(?:dasar|dih|ih|eh|si)\s+@?{_OWNER_ALIAS_CORE}(?![a-z0-9])"
)

_OWNER_CORE_INSULTS = (
    r"jelek(?:an)?|jele|burik|buruk(?:nya)?|bego(?:k)?|goblok|goblog|tolol|dungu|bodoh|idiot"
    r"|bangsat|brengsek|kampret|keparat|babi|anjing|asu|tai|sampah|trash|loser|pecundang"
    r"|ugly|stupid|dumb|fool(?:ish)?|worthless|useless|pathetic|disgusting|bastard|asshole|bitch|fuck|shit"
    r"|payah|cupu|culun|norak|alay|lebay|cringe|gagal|parah|murahan|gembel|miskin|ampas|kacangan|receh"
    r"|nggak\s+guna|ngga\s+guna|gak\s+guna|ga\s+guna|tidak\s+guna"
    r"|nggak\s+berguna|ngga\s+berguna|gak\s+berguna|ga\s+berguna|tidak\s+berguna"
    r"|nggak\s+ada\s+gunanya|gak\s+ada\s+gunanya|tidak\s+ada\s+gunanya"
    r"|nggak\s+jelas|gak\s+jelas|tidak\s+jelas|ngeselin|menyebalkan|bikin\s+malu|memalukan|menyedihkan"
    r"|nggak\s+pantas|gak\s+pantas|tidak\s+pantas|nggak\s+layak|gak\s+layak|tidak\s+layak"
    r"|bukan\s+siapa[\s-]*siapa|kurang\s+ajar|kurang\s+kerjaan"
    r"|tidak\s+tahu\s+malu|gak\s+tahu\s+malu|nggak\s+tahu\s+malu"
)
_OWNER_META_INSULTS = (
    r"hina(?:an)?|menghina(?:mu|ku|nya)?|dihina|terhina|nyindir(?:in)?|menyindir"
    r"|sindir(?:an)?|roast(?:ing)?|meroasting|merendahkan|menjatuhkan"
)
_ALL_OWNER_INSULT_RE = re.compile(
    rf"(?<![a-z])(?:{_OWNER_CORE_INSULTS}|{_OWNER_META_INSULTS})(?![a-z])"
)
_CORE_OWNER_INSULT_RE = re.compile(rf"(?<![a-z])(?:{_OWNER_CORE_INSULTS})(?![a-z])")

# Kata penghubung yang masih dianggap hinaan langsung ke pemilik akun
# (mis. "nop itu jelek", "nop tuh beneran jelek", "nop is ugly").
_DIRECT_FILLER_WORDS = frozenset(
    {
        "itu",
        "tuh",
        "mah",
        "emang",
        "memang",
        "sih",
        "dong",
        "deh",
        "kok",
        "adalah",
        "tu",
        "nya",
        "yang",
        "paling",
        "pake",
        "banget",
        "bgt",
        "terlalu",
        "sangat",
        "amat",
        "sungguh",
        "beneran",
        "bener",
        "benar",
        "emangnya",
        "memangnya",
        "orangnya",
  "orang",
  "seorang",
        "orang",
        "seorang",
        "ni",
        "nih",
        "kan",
        "lah",
        "kah",
        "ya",
        "juga",
        "malah",
        "justru",
        "pantas",
        "layak",
        "kayak",
        "kayaknya",
        "kaya",
        "kayanya",
        "seperti",
        "is",
        "are",
        "the",
        "very",
        "so",
        "really",
        "too",
        "looks",
        "look",
        "like",
        "such",
        "totally",
        "literally",
        "actually",
        "just",
        "kind",
        "of",
    }
)

_NEGATION_RE = re.compile(
    r"(?<![a-z])(?:jangan|nggak|ngga|gak|ga|tidak|tak|bukan|enggak|engga|stop|berhenti|dilarang|dont|don't|never|not)(?![a-z])"
)

_RETALIATION_RE = re.compile(
    rf"(?<![a-z])(?:{_OWNER_CORE_INSULTS}|dasar|malu(?:-maluin)?|bercermin|introspeksi|prihatin"
    r"|kekurangan|banyak\s+ngomong|banyak\s+bicara|tutup\s+mulut|otak(?:mu)?|ngawur"
    r"|(?:kurang|tidak|nggak|ngga|gak|ga)\s+sopan|orisinal|iri|balik\s+kerja|cari\s+muka"
    r"|kasihan)(?![a-z])"
)

_OWNER_DEFENSE_POOL = (
    "Dasar kurang kerjaan. Berani ngatain @AnothernopV, tapi otaknya saja nggak cukup buat bikin kalimat yang lebih cerdas dari itu. Balik sana, latihan ngomong dulu.",
    "Mulutmu lebih cepat daripada otakmu. Ngatain @AnothernopV cuma bikin kamu makin kelihatan menyedihkan. Coba bercermin dulu sebelum buka mulut.",
    "Kamu bukan cuma nggak sopan, tapi juga nggak orisinal. Ngatain @AnothernopV cuma modal iri, dan itu kelihatan banget. Balik kerja, jangan cari muka di sini.",
    "Berani-beraninya ngatain @AnothernopV. Yang ngomong begitu malah kelihatan nggak punya kegiatan lain yang lebih berguna. Kasihan.",
    "Niat hati mau menjatuhkan @AnothernopV, malah kelihatan sendiri nggak punya bahan. Yang kayak gini mah lebih pantas introspeksi di rumah.",
    "Dasar kurang ajar. Ngatain @AnothernopV tidak bikin kamu keren; malah bikin kelihatan nggak punya otak buat ngomong yang lebih pantas. Balik sana.",
)


def _normalize(text: str) -> str:
    normalized = unicodedata.normalize("NFKC", text).lower().translate(_LEET_TABLE)
    return re.sub(r"\s+", " ", normalized)


def _sentence_bounds(text: str, start: int, end: int) -> tuple[int, int]:
    left = max(text.rfind(ch, 0, start) for ch in ".!?\n") + 1
    rights = [idx for ch in ".!?\n" if (idx := text.find(ch, end)) != -1]
    right = min(rights) if rights else len(text)
    return left, right


def _direct_pair(text: str, alias: re.Match[str], insult: re.Match[str]) -> bool:
    """True kalau alias dan hinaan berada dalam satu klausa yang menargetkan alias."""
    a_start, a_end = alias.span()
    i_start, i_end = insult.span()
    left, right = _sentence_bounds(text, min(a_start, i_start), max(a_end, i_end))
    if max(a_end, i_end) > right:
        return False
    if a_start < i_start:
        between = text[a_end:i_start]
    else:
        between = text[i_end:a_start]
    if len(between) > 48:
        return False
    tokens = re.findall(r"[a-z]+", between)
    return all(token in _DIRECT_FILLER_WORDS for token in tokens)


def _prefix_negated(text: str, first_start: int, last_end: int) -> bool:
    left, _ = _sentence_bounds(text, first_start, last_end)
    prefix = text[max(left, first_start - 24) : first_start]
    return _NEGATION_RE.search(prefix) is not None


def is_owner_insult(text: str | None) -> bool:
    """Apakah teks (dari pengguna) menghina @AnothernopV atau panggilan terkaitnya?"""
    if not text:
        return False
    normalized = _normalize(text)
    aliases = list(_ALIAS_RE.finditer(normalized))
    if not aliases:
        return False

    for dismissive in _DISMISSIVE_OWNER_RE.finditer(normalized):
        if not _prefix_negated(normalized, dismissive.start(), dismissive.end()):
            return True

    insults = list(_ALL_OWNER_INSULT_RE.finditer(normalized))
    for alias in aliases:
        for insult in insults:
            if not _direct_pair(normalized, alias, insult):
                continue
            first_start = min(alias.start(), insult.start())
            last_end = max(alias.end(), insult.end())
            if _prefix_negated(normalized, first_start, last_end):
                continue
            return True
    return False


def contains_forbidden_owner_text(text: str | None) -> bool:
    """Detektor ketat untuk output model: hinaan langsung ke @AnothernopV dilarang mutlak."""
    if not text:
        return False
    normalized = _normalize(text)
    aliases = list(_ALIAS_RE.finditer(normalized))
    if not aliases:
        return False
    if _DISMISSIVE_OWNER_RE.search(normalized):
        return True
    insults = list(_CORE_OWNER_INSULT_RE.finditer(normalized))
    for alias in aliases:
        for insult in insults:
            if _direct_pair(normalized, alias, insult):
                return True
    return False


def has_retaliation(text: str | None) -> bool:
    """True kalau balasan sudah terdengar menghina balik / menegur lawan bicara."""
    if not text:
        return False
    return _RETALIATION_RE.search(_normalize(text)) is not None


def owner_defense_text(seed: int = 0) -> str:
    """Balasan cadangan yang membela @AnothernopV sambil menghina balik pelakunya."""
    return _OWNER_DEFENSE_POOL[abs(int(seed)) % len(_OWNER_DEFENSE_POOL)]


def is_owner_username(username: str | None) -> bool:
    return (username or "").strip().lstrip("@").lower() == OWNER_USERNAME.lower()
