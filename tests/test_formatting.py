from __future__ import annotations

import re

import pytest

from mikasa.formatting import (
    TELEGRAM_MESSAGE_LIMIT,
    escape_html,
    html_to_plain,
    markdown_to_html,
    render_chunks,
)

_TAG_RE = re.compile(r"<(/?)([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^<>]*)?>")


def utf16_len(text: str) -> int:
    return len(text.encode("utf-16-le")) // 2


def assert_balanced_html(text: str) -> None:
    """Pastikan semua tag HTML yang dihasilkan seimbang & bersarang benar."""
    stack: list[str] = []
    for match in _TAG_RE.finditer(text):
        closing, name = match.group(1) == "/", match.group(2).lower()
        if closing:
            assert stack and stack[-1] == name, f"tag penutup </{name}> tidak cocok di: {text[:120]!r}"
            stack.pop()
        else:
            stack.append(name)
    assert stack == [], f"tag belum ditutup: {stack} di: {text[:120]!r}"


# ------------------------------------------------------------------ escaping
def test_escape_html():
    assert escape_html('<b>&"x"') == "&lt;b&gt;&amp;&quot;x&quot;"


def test_html_to_plain_roundtrip():
    assert html_to_plain(escape_html('a < b & "c"')) == 'a < b & "c"'


# -------------------------------------------------------------------- inline
def test_bold_italic_strike():
    assert markdown_to_html("**Halo** dunia") == "<b>Halo</b> dunia"
    assert markdown_to_html("Ini *miring* dan _miring juga_.") == "Ini <i>miring</i> dan <i>miring juga</i>."
    assert markdown_to_html("~~coret~~") == "<s>coret</s>"


def test_inline_code_and_html_escaping():
    assert markdown_to_html("Pakai `pip install` ya") == "Pakai <code>pip install</code> ya"
    assert markdown_to_html("`<b>&`") == "<code>&lt;b&gt;&amp;</code>"
    assert markdown_to_html("**jalankan `pip install` dulu**") == (
        "<b>jalankan <code>pip install</code> dulu</b>"
    )
    assert markdown_to_html("<script>alert(1)</script>") == "&lt;script&gt;alert(1)&lt;/script&gt;"


def test_links():
    assert markdown_to_html("[Google](https://google.com?a=1&b=2)") == (
        '<a href="https://google.com?a=1&amp;b=2">Google</a>'
    )
    assert markdown_to_html("[**tebal**](https://example.com)") == (
        '<a href="https://example.com"><b>tebal</b></a>'
    )


def test_snake_case_and_math_not_italicized():
    assert markdown_to_html("nama_variabel_ini tetap") == "nama_variabel_ini tetap"
    assert markdown_to_html("__init__ dan __main__") == "__init__ dan __main__"
    assert markdown_to_html("2 * 3 * 4 = 24") == "2 * 3 * 4 = 24"


def test_bold_with_nested_italic():
    assert markdown_to_html("**tebal dan *miring***") == "<b>tebal dan <i>miring</i></b>"


@pytest.mark.parametrize(
    "markdown",
    [
        "**tidak ditutup",
        "*miring tapi tidak ditutup",
        "`kode tanpa penutup",
        "~~coret",
        "campuran **tebal *miring** aneh*",
        "*",
        "**",
        "``",
        "code `a` and `b` and ``c ` d``",
    ],
)
def test_unclosed_or_weird_markdown_still_balanced(markdown):
    html = markdown_to_html(markdown)
    assert_balanced_html(html)


# -------------------------------------------------------------------- blocks
def test_headings_and_lists():
    assert markdown_to_html("## Judul") == "<b>Judul</b>"
    assert markdown_to_html("### Sub **bagian**") == "<b>Sub <b>bagian</b></b>"
    assert markdown_to_html("- satu\n- dua") == "• satu\n• dua"
    assert markdown_to_html("* item") == "• item"
    assert markdown_to_html("1. pertama\n2. kedua") == "1. pertama\n2. kedua"
    assert markdown_to_html("- [x] selesai\n- [ ] belum") == "☑ selesai\n☐ belum"


def test_blockquote_grouped():
    md = "> halo **dunia**\n> baris kedua"
    assert markdown_to_html(md) == "<blockquote>halo <b>dunia</b>\nbaris kedua</blockquote>"


def test_horizontal_rule():
    assert markdown_to_html("---") == "──────────"
    assert markdown_to_html("* * *") == "──────────"


def test_fenced_code_block():
    md = '```python\nprint("<hi>")\n```'
    html = markdown_to_html(md)
    assert html == '<pre><code class="language-python">print(&quot;&lt;hi&gt;&quot;)</code></pre>'
    assert_balanced_html(html)


def test_fenced_code_without_language_and_tilde():
    assert markdown_to_html("```\na < b\n```") == "<pre><code>a &lt; b</code></pre>"
    assert markdown_to_html("~~~js\nlet x = 1;\n~~~") == '<pre><code class="language-js">let x = 1;</code></pre>'


def test_unclosed_code_fence_is_closed():
    html = markdown_to_html("```js\nlet x = 1;")
    assert html == '<pre><code class="language-js">let x = 1;</code></pre>'
    assert_balanced_html(html)


def test_weird_language_name_is_ignored():
    html = markdown_to_html('```py"><script>\nx\n```')
    assert html == "<pre><code>x</code></pre>"


def test_table_rendered_as_pre():
    md = "| a | b |\n|---|---|\n| 1 | 2 |"
    assert markdown_to_html(md) == "<pre>| a | b |\n|---|---|\n| 1 | 2 |</pre>"


def test_markdown_inside_code_block_is_not_parsed():
    md = "```\n**bukan bold** [link](https://x.com)\n```"
    html = markdown_to_html(md)
    assert html == "<pre><code>**bukan bold** [link](https://x.com)</code></pre>"


def test_blank_input():
    assert markdown_to_html("") == ""
    assert markdown_to_html("   \n\n ") == ""
    assert render_chunks("") == []
    assert render_chunks("  \n ") == []


def test_crlf_normalized():
    assert markdown_to_html("**a**\r\n**b**") == "<b>a</b>\n<b>b</b>"


# ------------------------------------------------------------------- chunking
def test_short_text_single_chunk():
    md = "**Halo** dunia!\n\n- satu\n- dua"
    chunks = render_chunks(md)
    assert chunks == [markdown_to_html(md)]


def test_chunks_respect_limit_and_preserve_content():
    paragraphs = ["kata " * 300 for _ in range(4)]  # 4 x 1500 karakter
    md = "\n\n".join(p.strip() for p in paragraphs)
    chunks = render_chunks(md, limit=2000)
    assert len(chunks) >= 4
    for chunk in chunks:
        assert utf16_len(chunk) <= 2000
        assert_balanced_html(chunk)
    joined_words = " ".join(chunks).split()
    assert joined_words.count("kata") == 1200


def test_long_code_block_split_with_fences_balanced():
    lines = [f'print("halo dunia {i:03d}")' for i in range(120)]
    md = "```python\n" + "\n".join(lines) + "\n```"
    chunks = render_chunks(md, limit=400)
    assert len(chunks) > 5
    for chunk in chunks:
        assert utf16_len(chunk) <= 400
        assert chunk.startswith('<pre><code class="language-python">')
        assert chunk.endswith("</code></pre>")
        assert_balanced_html(chunk)
    plain = "\n".join(html_to_plain(c) for c in chunks)
    for line in lines:
        assert line in plain


def test_very_long_single_line_split_without_losing_text():
    words = [f"kata{i}" for i in range(1500)]
    md = "**" + " ".join(words) + "**"
    chunks = render_chunks(md, limit=500)
    assert len(chunks) > 5
    for chunk in chunks:
        assert utf16_len(chunk) <= 500
        assert_balanced_html(chunk)
    found = " ".join(html_to_plain(c) for c in chunks).split()
    # tanda ** yang terpotong di batas potongan boleh tersisa sebagai teks biasa
    found_clean = [w.strip("*") for w in found]
    for word in words:
        assert word in found_clean


def test_emoji_heavy_text_respects_utf16_limit():
    md = "😀" * 3000  # 6000 unit UTF-16
    chunks = render_chunks(md, limit=4000)
    assert len(chunks) == 2
    for chunk in chunks:
        assert utf16_len(chunk) <= 4000
    assert sum(c.count("😀") for c in chunks) == 3000


def test_chunk_limit_clamped_to_telegram_max():
    md = "a" * 9000
    chunks = render_chunks(md, limit=999_999)
    assert len(chunks) >= 3
    for chunk in chunks:
        assert utf16_len(chunk) <= TELEGRAM_MESSAGE_LIMIT


def test_blank_lines_and_blocks_packing_never_exceed_limit():
    md_lines = []
    for i in range(60):
        md_lines.append(f"## Bagian {i}")
        md_lines.append(f"Paragraf **penting** nomor {i} dengan `kode_{i}` dan [tautan](https://example.com/{i}).")
        md_lines.append("")
    md = "\n".join(md_lines)
    chunks = render_chunks(md, limit=600)
    for chunk in chunks:
        assert utf16_len(chunk) <= 600
        assert_balanced_html(chunk)
    joined = "\n".join(chunks)
    for i in (0, 17, 59):
        assert f"Bagian {i}" in joined
        assert f"kode_{i}" in joined


def test_invalid_limit_raises():
    with pytest.raises(ValueError):
        render_chunks("halo", limit=0)
