from __future__ import annotations

import json
from collections.abc import Callable
from urllib.parse import quote

import httpx
import pytest

from mikasa.web import (
    decode_entities,
    extract_readable_text,
    extract_urls,
    normalize_url,
    parse_bing_rss,
    parse_duckduckgo_lite,
    read_url,
    strip_html,
    web_search,
)


def make_client(handler: Callable[[httpx.Request], httpx.Response]) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


def text_response(body: str, status: int = 200, content_type: str = "text/html; charset=utf-8") -> httpx.Response:
    return httpx.Response(status, text=body, headers={"content-type": content_type})


def json_response(body: object, status: int = 200) -> httpx.Response:
    return httpx.Response(
        status,
        content=json.dumps(body).encode(),
        headers={"content-type": "application/json"},
    )


def test_decode_entities_named_and_numeric():
    assert decode_entities("A &amp; B &#65; &#x42; &lt;tag&gt; &quot;x&quot; &nbsp;") == 'A & B A B <tag> "x" \xa0'


def test_strip_html_removes_scripts_styles_and_tags():
    html = "<style>.x{}</style><p>Halo <b>dunia</b></p><script>alert(1)</script><p>Baris dua</p>"
    assert strip_html(html) == "Halo dunia\nBaris dua"


def test_parse_duckduckgo_lite_extracts_results():
    html = """
      <table>
      <tr><td><a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fberita&amp;rut=abc" class='result-link'>Berita &amp; Terkini</a></td></tr>
      <tr><td class='result-snippet'>Ini <b>cuplikan</b> pertama.</td></tr>
      <tr><td><a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fcontoh.id%2F" class='result-link'>Contoh ID</a></td></tr>
      <tr><td class='result-snippet'>Snippet kedua.</td></tr>
      </table>"""
    results = parse_duckduckgo_lite(html)
    assert [(r.title, r.url, r.snippet) for r in results] == [
        ("Berita & Terkini", "https://example.com/berita", "Ini cuplikan pertama."),
        ("Contoh ID", "https://contoh.id/", "Snippet kedua."),
    ]


def test_parse_duckduckgo_lite_returns_empty_for_challenge_page():
    html = "<html><body>Unfortunately, bots use DuckDuckGo too.</body></html>"
    assert parse_duckduckgo_lite(html) == []


def test_parse_bing_rss_parses_items():
    xml = (
        "<rss><channel><item><title><![CDATA[Berita Satu]]></title>"
        "<link>https://a.test/1</link><description>Ringkasan &amp; info</description></item></channel></rss>"
    )
    results = parse_bing_rss(xml)
    assert [(r.title, r.url, r.snippet) for r in results] == [
        ("Berita Satu", "https://a.test/1", "Ringkasan & info"),
    ]


async def test_web_search_uses_duckduckgo_lite_when_available():
    def ddg_item(idx: int) -> str:
        target = f"https://situs{idx}.test/"
        return (
            f'<a rel="nofollow" href="//duckduckgo.com/l/?uddg={quote(target, safe="")}" '
            f"class='result-link'>Situs {idx}</a></td></tr>"
            f"<tr><td class='result-snippet'>Snippet {idx}</td></tr>"
        )

    html = "".join(ddg_item(idx) for idx in range(5))
    urls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        urls.append(str(request.url))
        return text_response(html)

    async with make_client(handler) as client:
        results = await web_search("berita", client)
    assert len(results) == 5
    assert "lite.duckduckgo.com/lite/?q=berita" in urls[0]
    assert (results[0].title, results[0].url, results[0].snippet) == (
        "Situs 0",
        "https://situs0.test/",
        "Snippet 0",
    )


async def test_web_search_falls_back_to_wikipedia_when_ddg_challenged_and_bing_empty():
    urls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        urls.append(url)
        if "lite.duckduckgo.com" in url:
            return text_response("Unfortunately, bots use DuckDuckGo too.", 202)
        if "bing.com" in url:
            return text_response("<rss><channel></channel></rss>", 200, "application/xml")
        if "id.wikipedia.org" in url:
            return json_response(
                {"query": {"search": [{"title": "Soekarno", "snippet": "<span>Presiden</span> pertama"}]}}
            )
        return json_response({"query": {"search": []}})

    async with make_client(handler) as client:
        results = await web_search("presiden pertama", client)
    assert [(r.title, r.url, r.snippet) for r in results] == [
        (
            "Soekarno",
            "https://id.wikipedia.org/wiki/Soekarno",
            "Presiden pertama",
        )
    ]
    assert any("id.wikipedia.org" in url for url in urls)
    assert any("en.wikipedia.org" in url for url in urls)


async def test_web_search_handles_blank_query_and_network_errors():
    def handler(request: httpx.Request) -> httpx.Response:
        raise AssertionError("fetcher tidak boleh dipanggil untuk query kosong")

    async with make_client(handler) as client:
        assert await web_search("   ", client) == []

    def failing(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("network down", request=request)

    async with make_client(failing) as client:
        assert await web_search("apa saja", client) == []


def test_normalize_url_and_blocks_private_hosts():
    assert normalize_url("example.com/path") == "https://example.com/path"
    assert normalize_url("http://example.com") == "http://example.com"
    with pytest.raises(ValueError, match="http"):
        normalize_url("ftp://example.com")
    for blocked in (
        "http://localhost/x",
        "http://127.0.0.1/x",
        "http://192.168.1.2/x",
        "http://[::1]/x",
    ):
        with pytest.raises(ValueError, match="tidak diizinkan"):
            normalize_url(blocked)


async def test_read_url_reads_github_profile_through_api():
    requested: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        requested.append(url)
        if url == "https://api.github.com/users/nopvi":
            return json_response(
                {
                    "login": "nopvi",
                    "name": "anothernop",
                    "bio": "Android kernel & device tree",
                    "public_repos": 40,
                    "followers": 10,
                    "following": 2,
                    "created_at": "2020-01-01T00:00:00Z",
                    "updated_at": "2026-01-01T00:00:00Z",
                    "html_url": "https://github.com/nopvi",
                }
            )
        if url.startswith("https://api.github.com/users/nopvi/repos"):
            return json_response(
                [
                    {
                        "name": "mikasa-bot",
                        "description": "Bot Telegram Mikasa",
                        "language": "TypeScript",
                        "stargazers_count": 3,
                        "pushed_at": "2026-01-02T00:00:00Z",
                    }
                ]
            )
        return text_response("not found", 404)

    async with make_client(handler) as client:
        page = await read_url("https://github.com/nopvi", client)
    assert "anothernop" in page.title
    assert "Nama: anothernop" in page.content
    assert "Repositori publik: 40" in page.content
    assert "mikasa-bot" in page.content
    assert all(url.startswith("https://api.github.com/") for url in requested)


async def test_read_url_reads_github_repository_metadata():
    def handler(request: httpx.Request) -> httpx.Response:
        if str(request.url) == "https://api.github.com/repos/nopvi/mikasa-bot":
            return json_response(
                {
                    "full_name": "nopvi/mikasa-bot",
                    "description": "Bot Telegram",
                    "language": "TypeScript",
                    "stargazers_count": 5,
                    "forks_count": 1,
                    "open_issues_count": 0,
                    "default_branch": "main",
                    "created_at": "2026-01-01",
                    "pushed_at": "2026-01-02",
                    "html_url": "https://github.com/nopvi/mikasa-bot",
                }
            )
        return text_response("not found", 404)

    async with make_client(handler) as client:
        page = await read_url("github.com/nopvi/mikasa-bot", client)
    assert page.title == "GitHub: nopvi/mikasa-bot"
    assert "Bintang: 5" in page.content


async def test_read_url_reads_wikipedia_pages_through_summary_api():
    def handler(request: httpx.Request) -> httpx.Response:
        assert "id.wikipedia.org/api/rest_v1/page/summary/Soekarno" in str(request.url)
        return json_response(
            {
                "title": "Soekarno",
                "description": "Presiden pertama Indonesia",
                "extract": "Soekarno adalah presiden pertama Republik Indonesia.",
                "content_urls": {"desktop": {"page": "https://id.wikipedia.org/wiki/Soekarno"}},
            }
        )

    async with make_client(handler) as client:
        page = await read_url("https://id.wikipedia.org/wiki/Soekarno", client)
    assert page.title == "Soekarno"
    assert "Presiden pertama Indonesia" in page.content
    assert "presiden pertama Republik Indonesia" in page.content


async def test_read_url_extracts_readable_content_from_html():
    html = (
        "<html><head><title>Judul Halaman</title>"
        '<meta name="description" content="Deskripsi singkat"></head>'
        "<body><nav>Menu</nav><article><p>Paragraf pertama yang cukup panjang untuk dibaca.</p>"
        "<p>Paragraf kedua.</p></article><footer>Kaki</footer></body></html>"
    )

    def handler(request: httpx.Request) -> httpx.Response:
        return text_response(html)

    async with make_client(handler) as client:
        page = await read_url("https://contoh.test/artikel", client)
    assert page.title == "Judul Halaman"
    assert "Deskripsi singkat" in page.content
    assert "Paragraf pertama" in page.content
    assert "Menu" not in page.content


async def test_read_url_rejects_http_errors_and_unsupported_content_types():
    def handler(request: httpx.Request) -> httpx.Response:
        if str(request.url).endswith("/404"):
            return text_response("no", 404)
        return httpx.Response(
            200,
            content=b"pdf",
            headers={"content-type": "application/pdf"},
        )

    async with make_client(handler) as client:
        with pytest.raises(RuntimeError, match="HTTP 404"):
            await read_url("https://contoh.test/404", client)
        with pytest.raises(RuntimeError, match="Tipe konten"):
            await read_url("https://contoh.test/file.pdf", client)


async def test_read_url_handles_plain_text_and_json():
    def handler(request: httpx.Request) -> httpx.Response:
        if str(request.url).endswith("/robots.txt"):
            return text_response("User-agent: *\nAllow: /", 200, "text/plain")
        return json_response({"ok": True})

    async with make_client(handler) as client:
        page = await read_url("https://contoh.test/robots.txt", client)
        assert page.content == "User-agent: * Allow: /"
        data = await read_url("https://contoh.test/data.json", client)
        assert '"ok": true' in data.content


def test_extract_urls_trim_trailing_punctuation():
    assert extract_urls("Lihat https://contoh.test/a, dan (https://contoh.test/b)!") == [
        "https://contoh.test/a",
        "https://contoh.test/b",
    ]
    assert extract_urls("tanpa tautan") == []


def test_extract_readable_text_falls_back_to_og_title():
    html = (
        '<head><meta property="og:title" content="OG Judul">'
        '<meta property="og:description" content="OG Desc"></head>'
        "<body><p>Isi halaman panjang sekali.</p></body>"
    )
    title, content = extract_readable_text(html)
    assert title == "OG Judul"
    assert "OG Desc" in content
    assert "Isi halaman" in content
