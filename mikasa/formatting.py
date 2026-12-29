"""Konversi Markdown dari Gemini ke HTML Telegram dan pemecah pesan panjang.

Telegram hanya menerima subset HTML (b, i, s, code, pre, a, blockquote, ...)
dan membatasi panjang pesan 4096 karakter. Modul ini mengubah Markdown yang
biasa ditulis LLM menjadi HTML yang aman, lalu memecahnya per blok agar tiap
potongan dijamin muat dalam satu pesan.
"""

from __future__ import annotations

import html
import re
from collections.abc import Callable
from dataclasses import dataclass, field

TELEGRAM_MESSAGE_LIMIT = 4096
DEFAULT_CHUNK_LIMIT = 4000

# --- Pola inline -----------------------------------------------------------
_CODE_SPAN_RE = re.compile(r"(`+)([^\n]+?)\1(?!`)")
_LINK_RE = re.compile(r"\[([^\]]+)\]\((https?://[^\s)]+)\)")
_BOLD_RE = re.compile(r"\*\*(?=\S)(.+?)(?<=\S)\*\*")
_STRIKE_RE = re.compile(r"~~(?=\S)(.+?)(?<=\S)~~")
_ITALIC_STAR_RE = re.compile(r"(?<![\w*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![\w*])")
_ITALIC_UNDERSCORE_RE = re.compile(r"(?<![\w_])_(?=\S)([^_\n]+?)(?<=\S)_(?![\w_])")
_PLACEHOLDER_RE = re.compile(r"\x00(\d+)\x00")

# --- Pola level baris ------------------------------------------------------
_FENCE_OPEN_RE = re.compile(r"^\s*(`{3,}|~{3,})(.*)$")
_HEADING_RE = re.compile(r"^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$")
_QUOTE_RE = re.compile(r"^\s*>\s?(.*)$")
_ULIST_RE = re.compile(r"^(\s*)[-*+]\s+(.*)$")
_OLIST_RE = re.compile(r"^(\s*)(\d{1,3})[.)]\s+(.*)$")
_HR_RE = re.compile(r"^\s*([-*_])(\s*\1){2,}\s*$")
_TABLE_RE = re.compile(r"^\s*\|.*\|\s*$")
_LANG_RE = re.compile(r"^[A-Za-z0-9_+#.-]{1,20}$")
_TAG_RE = re.compile(r"<[^>]+>")

# --- Perbaikan sarang tag --------------------------------------------------
_HTML_TOKEN_RE = re.compile(r"<(/?)([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^<>]*)?>")
_EMPTY_TAG_RE = re.compile(r"<([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^<>]*)?></\1>")


def _ulen(text: str) -> int:
    """Panjang teks dalam satuan UTF-16 (cara Telegram menghitung batas 4096)."""
    return len(text.encode("utf-16-le")) // 2


def escape_html(text: str) -> str:
    """Escape karakter khusus HTML (termasuk kutip ganda untuk atribut)."""
    return (
        text.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def html_to_plain(html_text: str) -> str:
    """Kebalikan kasar escape_html: buang tag dan kembalikan entitas."""
    return html.unescape(_TAG_RE.sub("", html_text))


def _balance_html(fragment: str) -> str:
    """Pastikan tag HTML bersarang benar (Telegram menolak tag yang bersilangan).

    Contoh: `<b>a <i>b</b> c</i>` diubah menjadi `<b>a <i>b</i></b><i> c</i>`.
    Tag penutup yang tidak punya pasangan dibuang; tag yang masih terbuka
    ditutup di akhir; pasangan tag kosong hasil perbaikan dibersihkan.
    """
    output: list[str] = []
    stack: list[tuple[str, str]] = []  # (nama tag, teks tag pembuka asli)
    position = 0

    for match in _HTML_TOKEN_RE.finditer(fragment):
        output.append(fragment[position : match.start()])
        position = match.end()
        raw = match.group(0)
        name = match.group(2).lower()
        if match.group(1) != "/":
            stack.append((name, raw))
            output.append(raw)
            continue
        if not any(entry[0] == name for entry in stack):
            continue  # tag penutup tanpa pembuka: abaikan
        reopened: list[tuple[str, str]] = []
        while stack and stack[-1][0] != name:
            top_name, top_open = stack.pop()
            output.append(f"</{top_name}>")
            reopened.append((top_name, top_open))
        stack.pop()
        output.append(f"</{name}>")
        for top_name, top_open in reversed(reopened):
            stack.append((top_name, top_open))
            output.append(top_open)

    output.append(fragment[position:])
    while stack:
        top_name, _ = stack.pop()
        output.append(f"</{top_name}>")

    result = "".join(output)
    previous = None
    while previous != result:
        previous = result
        result = _EMPTY_TAG_RE.sub("", result)
    return result


def _inline(text: str) -> str:
    """Ubah markdown inline pada satu baris menjadi HTML Telegram."""
    if "\x00" in text:
        text = text.replace("\x00", "")

    code_spans: list[str] = []

    def _stash(match: re.Match[str]) -> str:
        code_spans.append(f"<code>{escape_html(match.group(2).strip())}</code>")
        return f"\x00{len(code_spans) - 1}\x00"

    text = _CODE_SPAN_RE.sub(_stash, text)
    text = escape_html(text)
    text = _LINK_RE.sub(lambda m: f'<a href="{m.group(2)}">{m.group(1)}</a>', text)
    text = _BOLD_RE.sub(r"<b>\1</b>", text)
    text = _STRIKE_RE.sub(r"<s>\1</s>", text)
    text = _ITALIC_STAR_RE.sub(r"<i>\1</i>", text)
    text = _ITALIC_UNDERSCORE_RE.sub(r"<i>\1</i>", text)
    text = _PLACEHOLDER_RE.sub(lambda m: code_spans[int(m.group(1))], text)
    return _balance_html(text)


def _convert_line(raw: str) -> str:
    """Ubah satu baris markdown (non-blok) menjadi HTML."""
    line = raw.rstrip()
    if not line.strip():
        return ""
    if _HR_RE.match(line):
        return "──────────"

    heading = _HEADING_RE.match(line)
    if heading:
        content = heading.group(1).strip()
        return f"<b>{_inline(content)}</b>" if content else ""

    quote = _QUOTE_RE.match(line)
    if quote:
        return f"<blockquote>{_inline(quote.group(1))}</blockquote>"

    ulist = _ULIST_RE.match(line)
    if ulist:
        indent, rest = ulist.group(1), ulist.group(2).strip()
        if rest.startswith("[ ] "):
            return f"{indent}☐ {_inline(rest[4:])}"
        if rest[:4] in ("[x] ", "[X] "):
            return f"{indent}☑ {_inline(rest[4:])}"
        return f"{indent}• {_inline(rest)}"

    olist = _OLIST_RE.match(line)
    if olist:
        indent, number, rest = olist.group(1), olist.group(2), olist.group(3).strip()
        return f"{indent}{number}. {_inline(rest)}"

    return _inline(line)


@dataclass
class _Block:
    kind: str  # "line" | "code" | "table" | "quote"
    html: str
    raw_lines: list[str] = field(default_factory=list)
    prefix: str = ""
    suffix: str = ""
    renderer: str = "inline"  # "inline" | "escape"


def _parse_blocks(text: str) -> list[_Block]:
    """Pecah markdown menjadi blok-blok yang bisa dirender & dipotong aman."""
    lines = text.split("\n")
    blocks: list[_Block] = []
    i = 0
    total = len(lines)

    while i < total:
        line = lines[i]

        fence = _FENCE_OPEN_RE.match(line)
        if fence:
            token = fence.group(1)
            info = fence.group(2).strip()
            lang = info.split()[0] if info else ""
            closing = token[0] * len(token)
            inner: list[str] = []
            i += 1
            while i < total:
                stripped = lines[i].lstrip()
                if stripped.startswith(closing) and not stripped[len(closing):].strip():
                    i += 1
                    break
                inner.append(lines[i])
                i += 1
            if lang and _LANG_RE.match(lang):
                prefix = f'<pre><code class="language-{escape_html(lang)}">'
            else:
                prefix = "<pre><code>"
            suffix = "</code></pre>"
            body = "\n".join(escape_html(inner_line) for inner_line in inner)
            blocks.append(
                _Block("code", prefix + body + suffix, list(inner), prefix, suffix, "escape")
            )
            continue

        if _TABLE_RE.match(line):
            rows: list[str] = []
            while i < total and _TABLE_RE.match(lines[i]):
                rows.append(lines[i].rstrip())
                i += 1
            body = "\n".join(escape_html(row) for row in rows)
            blocks.append(_Block("table", "<pre>" + body + "</pre>", rows, "<pre>", "</pre>", "escape"))
            continue

        if _QUOTE_RE.match(line):
            quotes: list[str] = []
            while i < total:
                quote = _QUOTE_RE.match(lines[i])
                if not quote:
                    break
                quotes.append(quote.group(1))
                i += 1
            body = "\n".join(_inline(q) for q in quotes)
            blocks.append(
                _Block("quote", "<blockquote>" + body + "</blockquote>", quotes, "<blockquote>", "</blockquote>", "inline")
            )
            continue

        blocks.append(_Block("line", _convert_line(line), [line]))
        i += 1

    return blocks


def _render_long_raw(raw: str, limit: int, render: Callable[[str], str]) -> list[str]:
    """Potong satu baris mentah yang kepanjangan menjadi beberapa HTML <= limit."""
    pieces: list[str] = []
    remaining = raw
    while remaining:
        rendered = render(remaining)
        if _ulen(rendered) <= limit:
            pieces.append(rendered)
            break
        low, high, best = 1, len(remaining) - 1, 1
        while low <= high:
            mid = (low + high) // 2
            if _ulen(render(remaining[:mid])) <= limit:
                best = mid
                low = mid + 1
            else:
                high = mid - 1
        cut = best
        space = remaining.rfind(" ", 0, cut + 1)
        if space >= max(1, cut // 2):
            cut = space + 1
        cut = max(1, min(cut, len(remaining) - 1)) if len(remaining) > 1 else len(remaining)
        piece = remaining[:cut].rstrip()
        remaining = remaining[cut:].lstrip()
        rendered_piece = render(piece)
        if rendered_piece:
            pieces.append(rendered_piece)
    return pieces


def _wrap_lines(
    raw_lines: list[str],
    render: Callable[[str], str],
    prefix: str,
    suffix: str,
    limit: int,
) -> list[str]:
    """Bungkus baris-baris dengan prefix/suffix (mis. <pre>), pecah bila perlu."""
    inner_limit = limit - _ulen(prefix) - _ulen(suffix)
    if inner_limit <= 0:
        raise ValueError("limit terlalu kecil untuk membungkus blok")

    pieces: list[str] = []
    current: list[str] = []
    current_len = 0

    def flush() -> None:
        nonlocal current, current_len
        if current:
            pieces.append(prefix + "\n".join(current) + suffix)
            current, current_len = [], 0

    for raw in raw_lines:
        rendered = render(raw)
        if _ulen(rendered) > inner_limit:
            flush()
            for part in _render_long_raw(raw, inner_limit, render):
                pieces.append(prefix + part + suffix)
            continue
        extra = _ulen(rendered) + (1 if current else 0)
        if current and current_len + extra > inner_limit:
            flush()
            extra = _ulen(rendered)
        current.append(rendered)
        current_len += extra
    flush()

    if not pieces:
        pieces.append(prefix + suffix)
    return pieces


def _split_block(block: _Block, limit: int) -> list[str]:
    if block.kind == "line":
        return _render_long_raw(block.raw_lines[0], limit, _convert_line)
    renderer = _inline if block.renderer == "inline" else escape_html
    return _wrap_lines(block.raw_lines, renderer, block.prefix, block.suffix, limit)


def _normalize(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\r", "\n").strip("\n")


def markdown_to_html(text: str) -> str:
    """Render seluruh markdown menjadi satu string HTML (tanpa memecah)."""
    normalized = _normalize(text)
    if not normalized.strip():
        return ""
    return "\n".join(block.html for block in _parse_blocks(normalized))


def render_chunks(text: str, limit: int = DEFAULT_CHUNK_LIMIT) -> list[str]:
    """Render markdown menjadi potongan HTML Telegram yang masing-masing <= limit."""
    if limit <= 0:
        raise ValueError("limit harus positif")
    limit = min(limit, TELEGRAM_MESSAGE_LIMIT)
    normalized = _normalize(text)
    if not normalized.strip():
        return []

    chunks: list[str] = []
    buffer: list[str] = []
    buffer_len = 0

    def flush() -> None:
        nonlocal buffer, buffer_len
        if buffer:
            chunk = "\n".join(buffer).strip("\n")
            if chunk.strip():
                chunks.append(chunk)
        buffer, buffer_len = [], 0

    for block in _parse_blocks(normalized):
        block_html = block.html
        if not block_html:
            if buffer:
                buffer.append("")
                buffer_len += 1
            continue
        if _ulen(block_html) > limit:
            flush()
            for piece in _split_block(block, limit):
                piece = piece.strip("\n")
                if piece.strip():
                    chunks.append(piece)
            continue
        extra = _ulen(block_html) + (1 if buffer else 0)
        if buffer and buffer_len + extra > limit:
            flush()
            extra = _ulen(block_html)
        buffer.append(block_html)
        buffer_len += extra

    flush()
    return chunks
