"""Akses web ringan untuk tools model: pencarian web dan pembaca halaman.

Semua sumbernya gratis tanpa API key:
- Pencarian: DuckDuckGo Lite, lalu Bing RSS, lalu Wikipedia API.
- Pembaca halaman: GitHub API untuk tautan GitHub, ringkasan Wikipedia,
  atau ekstraksi teks HTML biasa.
"""

from __future__ import annotations

import asyncio
import html as html_lib
import json
import re
from dataclasses import dataclass
from typing import Any
from urllib.parse import parse_qs, quote, unquote, urlsplit

import httpx

BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
BOT_UA = "MikasaBot/1.0 (+https://github.com/nopvi/mikasa-bot)"


@dataclass(frozen=True)
class WebSearchResult:
    title: str
    url: str
    snippet: str


@dataclass(frozen=True)
class PageContent:
    url: str
    title: str
    content: str


def _collapse(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def _truncate(text: str, limit: int) -> str:
    clean = text.strip()
    if len(clean) <= limit:
        return clean
    return clean[: max(0, limit - 1)].rstrip() + "…"


def decode_entities(text: str) -> str:
    return html_lib.unescape(text)


def strip_html(html_text: str) -> str:
    without_noise = re.sub(r"<!--[\s\S]*?-->", " ", html_text)
    without_noise = re.sub(
        r"<(script|style|noscript|svg|iframe|template|canvas)\b[^>]*>[\s\S]*?</\1>",
        " ",
        without_noise,
        flags=re.I,
    )
    without_noise = re.sub(r"<(br|hr)\b[^>]*>", "\n", without_noise, flags=re.I)
    without_noise = re.sub(
        r"</(p|div|section|article|main|li|ul|ol|tr|table|h[1-6]|blockquote|pre)>",
        "\n",
        without_noise,
        flags=re.I,
    )
    text = html_lib.unescape(re.sub(r"<[^>]+>", " ", without_noise))
    text = re.sub(r"[ \t\f\v]+", " ", text)
    text = re.sub(r"\s*\n\s*", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _unique_results(results: list[WebSearchResult], limit: int) -> list[WebSearchResult]:
    seen: set[str] = set()
    out: list[WebSearchResult] = []
    for item in results:
        url = item.url.strip()
        title = _collapse(item.title)
        if not re.match(r"^https?://", url, re.I) or not title or url in seen:
            continue
        seen.add(url)
        out.append(WebSearchResult(title=title, url=url, snippet=_truncate(_collapse(item.snippet), 260)))
        if len(out) >= limit:
            break
    return out


# ------------------------------------------------------------- DuckDuckGo
def _decode_duckduckgo_url(raw_href: str) -> str:
    href = decode_entities(raw_href.strip())
    if href.startswith("//"):
        href = "https:" + href
    try:
        parts = urlsplit(href)
    except ValueError:
        return ""
    host = (parts.hostname or "").lower()
    if host.endswith("duckduckgo.com") and parts.path.startswith("/l/"):
        return parse_qs(parts.query).get("uddg", [""])[0]
    return href if parts.scheme in ("http", "https") else ""


def parse_duckduckgo_lite(html_text: str) -> list[WebSearchResult]:
    anchors = list(
        re.finditer(r"""<a\b([^>]*\bclass=['"]result-link['"][^>]*)>([\s\S]*?)</a>""", html_text, re.I)
    )
    results: list[WebSearchResult] = []
    for idx, match in enumerate(anchors):
        attrs = decode_entities(match.group(1))
        href_match = re.search(r"""\bhref=['"]([^'"]+)['"]""", attrs, re.I)
        href = href_match.group(1) if href_match else ""
        title = strip_html(match.group(2))
        end = anchors[idx + 1].start() if idx + 1 < len(anchors) else len(html_text)
        slice_ = html_text[match.end() : end]
        snippet_match = re.search(r"""class=['"]result-snippet['"][^>]*>([\s\S]*?)</td>""", slice_, re.I)
        snippet = strip_html(snippet_match.group(1)) if snippet_match else ""
        url = _decode_duckduckgo_url(href)
        if url:
            results.append(WebSearchResult(title=title, url=url, snippet=snippet))
    return _unique_results(results, 8)


async def _get(
    client: httpx.AsyncClient,
    url: str,
    *,
    headers: dict[str, str],
    timeout: float,
) -> httpx.Response | None:
    try:
        return await client.get(url, headers=headers, follow_redirects=True, timeout=timeout)
    except httpx.HTTPError:
        return None


async def _search_duckduckgo(
    query: str, client: httpx.AsyncClient, timeout: float
) -> list[WebSearchResult]:
    response = await _get(
        client,
        f"https://lite.duckduckgo.com/lite/?q={quote(query)}",
        headers={
            "user-agent": BROWSER_UA,
            "accept": "text/html,application/xhtml+xml",
            "accept-language": "id-ID,id;q=0.9,en;q=0.8",
        },
        timeout=timeout,
    )
    if response is None or response.status_code != 200:
        return []
    html_text = response.text[:500_000]
    if re.search(r"unfortunately,\s*bots use duckduckgo too|anomaly-modal|challenge", html_text, re.I) and (
        "result-link" not in html_text
    ):
        return []
    return parse_duckduckgo_lite(html_text)


# ------------------------------------------------------------------- Bing
def _xml_tag(block: str, tag: str) -> str:
    match = re.search(rf"<{tag}>([\s\S]*?)</{tag}>", block, re.I)
    if not match:
        return ""
    raw = re.sub(r"<!\[CDATA\[([\s\S]*?)\]\]>", r"\1", match.group(1)).strip()
    return _collapse(strip_html(decode_entities(raw)))


def parse_bing_rss(xml: str) -> list[WebSearchResult]:
    results: list[WebSearchResult] = []
    for match in re.finditer(r"<item>([\s\S]*?)</item>", xml, re.I):
        block = match.group(1)
        title = _xml_tag(block, "title")
        link = _xml_tag(block, "link")
        description = _xml_tag(block, "description")
        if title and link:
            results.append(WebSearchResult(title=title, url=link, snippet=description))
    return _unique_results(results, 8)


async def _search_bing(query: str, client: httpx.AsyncClient, timeout: float) -> list[WebSearchResult]:
    params = f"format=rss&q={quote(query)}&setlang=id&cc=ID"
    response = await _get(
        client,
        f"https://www.bing.com/search?{params}",
        headers={
            "user-agent": BROWSER_UA,
            "accept": "application/rss+xml, application/xml, text/xml",
            "accept-language": "id-ID,id;q=0.9,en;q=0.8",
        },
        timeout=timeout,
    )
    if response is None or response.status_code != 200:
        return []
    return parse_bing_rss(response.text[:300_000])


# -------------------------------------------------------------- Wikipedia
async def _search_wikipedia(
    query: str, lang: str, client: httpx.AsyncClient, timeout: float
) -> list[WebSearchResult]:
    api_url = (
        f"https://{lang}.wikipedia.org/w/api.php?action=query&list=search"
        f"&srsearch={quote(query)}&format=json&srlimit=4&utf8=1"
    )
    response = await _get(
        client,
        api_url,
        headers={"user-agent": BOT_UA, "accept": "application/json"},
        timeout=timeout,
    )
    if response is None or response.status_code != 200:
        return []
    try:
        data: Any = response.json()
    except ValueError:
        return []
    results: list[WebSearchResult] = []
    for item in (data.get("query") or {}).get("search") or []:
        title_raw = item.get("title")
        if not title_raw:
            continue
        title = _collapse(decode_entities(str(title_raw)))
        url_title = quote(title.replace(" ", "_"), safe="")
        results.append(
            WebSearchResult(
                title=title,
                url=f"https://{lang}.wikipedia.org/wiki/{url_title}",
                snippet=strip_html(str(item.get("snippet") or "")),
            )
        )
    return _unique_results(results, 5)


# -------------------------------------------------------------- public API
async def web_search(
    query_raw: str,
    client: httpx.AsyncClient,
    *,
    timeout: float = 12.0,
) -> list[WebSearchResult]:
    query = _collapse(query_raw)[:300]
    if not query:
        return []

    collected: list[WebSearchResult] = []

    def merge(items: list[WebSearchResult]) -> list[WebSearchResult]:
        collected[:] = _unique_results(collected + items, 8)
        return collected

    for source in (
        lambda: _search_duckduckgo(query, client, timeout),
        lambda: _search_bing(query, client, timeout),
    ):
        try:
            items = await source()
        except Exception:  # noqa: BLE001
            items = []
        if len(merge(items)) >= 4:
            return collected[:6]

    try:
        merge(await _search_wikipedia(query, "id", client, timeout))
        if len(collected) < 3:
            merge(await _search_wikipedia(query, "en", client, timeout))
    except Exception:  # noqa: BLE001
        pass

    return collected[:6]


# --------------------------------------------------------------- baca URL
def extract_urls(text: str, limit: int = 2) -> list[str]:
    urls: list[str] = []
    for match in re.finditer(r"https?://[^\s<>\"'`]+", text, re.I):
        cleaned = re.sub(r"[.,;:!?)\]}]+$", "", match.group(0))
        if not cleaned or cleaned in urls:
            continue
        urls.append(cleaned)
        if len(urls) >= limit:
            break
    return urls


def normalize_url(raw: str) -> str:
    value = raw.strip()
    if not value:
        raise ValueError("URL kosong.")
    if value.startswith("//"):
        value = "https:" + value
    if not re.match(r"^[a-z][a-z0-9+.-]*:", value, re.I):
        value = "https://" + value
    parts = urlsplit(value)
    if parts.scheme.lower() not in ("http", "https"):
        raise ValueError("Hanya URL http/https yang didukung.")
    host = (parts.hostname or "").lower().strip("[]")
    blocked = (
        not host
        or host in {"localhost", "0.0.0.0", "::1"}
        or host.endswith(".local")
        or host.endswith(".internal")
        or host.startswith("127.")
        or host.startswith("10.")
        or host.startswith("192.168.")
        or host.startswith("169.254.")
        or bool(re.match(r"^172\.(?:1[6-9]|2\d|3[01])\.", host))
    )
    if blocked:
        raise ValueError("Alamat URL tidak diizinkan.")
    return value


@dataclass(frozen=True)
class _PagePayload:
    title: str
    content: str
    final_url: str


async def _github_json(client: httpx.AsyncClient, api_url: str, timeout: float) -> Any:
    try:
        response = await client.get(
            api_url,
            headers={
                "user-agent": BOT_UA,
                "accept": "application/vnd.github+json",
                "x-github-api-version": "2022-11-28",
            },
            follow_redirects=True,
            timeout=timeout,
        )
        if response.status_code != 200:
            return None
        return response.json()
    except Exception:  # noqa: BLE001
        return None


async def _read_github(parts: Any, client: httpx.AsyncClient, timeout: float) -> _PagePayload | None:
    segments = [unquote(part) for part in parts.path.split("/") if part]
    if not segments:
        return None
    owner = segments[0]
    if len(segments) == 1:
        user, repos = await asyncio.gather(
            _github_json(client, f"https://api.github.com/users/{quote(owner, safe='')}", timeout),
            _github_json(
                client,
                f"https://api.github.com/users/{quote(owner, safe='')}/repos?per_page=6&sort=updated",
                timeout,
            ),
        )
        if not isinstance(user, dict) or not isinstance(user.get("login"), str):
            return None
        lines = [
            f"Nama: {user.get('name') or user['login']}",
            f"Username: {user['login']}",
            f"Bio: {user.get('bio') or '-'}",
            f"Repositori publik: {user.get('public_repos', '-')}",
            f"Followers: {user.get('followers', '-')} | Following: {user.get('following', '-')}",
            f"Dibuat: {user.get('created_at') or '-'} | Diperbarui: {user.get('updated_at') or '-'}",
            f"Profil: {user.get('html_url') or 'https://github.com/' + user['login']}",
        ]
        if user.get("blog"):
            lines.append(f"Situs: {user['blog']}")
        if user.get("company"):
            lines.append(f"Perusahaan: {user['company']}")
        if user.get("location"):
            lines.append(f"Lokasi: {user['location']}")
        if isinstance(repos, list) and repos:
            lines.append("")
            lines.append("Repositori terbaru:")
            for repo in repos[:6]:
                if not isinstance(repo, dict) or not repo.get("name"):
                    continue
                description = f" — {repo['description']}" if repo.get("description") else ""
                language = f" [{repo['language']}]" if repo.get("language") else ""
                lines.append(
                    f"- {repo['name']}{language}{description} "
                    f"(★ {repo.get('stargazers_count', 0)}, diperbarui {repo.get('pushed_at') or '-'})"
                )
        return _PagePayload(
            title=f"GitHub: {user['name']} (@{user['login']})" if user.get("name") else f"GitHub: {user['login']}",
            content="\n".join(lines),
            final_url=str(user.get("html_url") or f"https://github.com/{owner}"),
        )

    if len(segments) == 2:
        owner_name, repo_name = segments
        repo = await _github_json(
            client,
            f"https://api.github.com/repos/{quote(owner_name, safe='')}/{quote(repo_name, safe='')}",
            timeout,
        )
        if not isinstance(repo, dict) or not isinstance(repo.get("full_name"), str):
            return None
        lines = [
            f"Repositori: {repo['full_name']}",
            f"Deskripsi: {repo.get('description') or '-'}",
            f"Bahasa utama: {repo.get('language') or '-'}",
            f"Bintang: {repo.get('stargazers_count', 0)} | Fork: {repo.get('forks_count', 0)} "
            f"| Issues terbuka: {repo.get('open_issues_count', 0)}",
            f"Default branch: {repo.get('default_branch') or '-'}",
            f"Dibuat: {repo.get('created_at') or '-'} | Diperbarui: {repo.get('pushed_at') or '-'}",
            f"Lisensi: {(repo.get('license') or {}).get('name') or '-'}",
            f"URL: {repo.get('html_url') or parts.geturl()}",
        ]
        if repo.get("homepage"):
            lines.append(f"Homepage: {repo['homepage']}")
        topics = repo.get("topics")
        if isinstance(topics, list) and topics:
            lines.append(f"Topik: {', '.join(str(topic) for topic in topics)}")
        return _PagePayload(
            title=f"GitHub: {repo['full_name']}",
            content="\n".join(lines),
            final_url=str(repo.get("html_url") or parts.geturl()),
        )
    return None


async def _read_wikipedia(parts: Any, client: httpx.AsyncClient, timeout: float) -> _PagePayload | None:
    host = (parts.hostname or "").lower()
    if not (host.endswith(".wikipedia.org") or host == "wikipedia.org"):
        return None
    lang = "en" if host == "wikipedia.org" else host.split(".")[0]
    match = re.match(r"^/wiki/(.+)$", parts.path)
    if not match:
        return None
    title = unquote(match.group(1))
    response = await _get(
        client,
        f"https://{lang}.wikipedia.org/api/rest_v1/page/summary/{quote(title, safe='')}",
        headers={"user-agent": BOT_UA, "accept": "application/json"},
        timeout=timeout,
    )
    if response is None or response.status_code != 200:
        return None
    try:
        data: Any = response.json()
    except ValueError:
        return None
    if not isinstance(data, dict):
        return None
    extract = data.get("extract") if isinstance(data.get("extract"), str) else ""
    if not extract:
        return None
    description = data.get("description")
    content = f"{description}\n\n{extract}" if description else extract
    page_url = (
        ((data.get("content_urls") or {}).get("desktop") or {}).get("page")
        if isinstance(data.get("content_urls"), dict)
        else None
    )
    return _PagePayload(
        title=str(data.get("title") or title.replace("_", " ")),
        content=content,
        final_url=str(page_url or parts.geturl()),
    )


def _meta_content(html_text: str, attr: str, value: str) -> str:
    for tag in re.finditer(r"<meta\b[^>]*>", html_text, re.I):
        text = tag.group(0)
        attr_match = re.search(rf"""\b{attr}=['"]([^'"]+)['"]""", text, re.I)
        if not attr_match or attr_match.group(1).lower() != value.lower():
            continue
        content_match = re.search(r"""\bcontent=['"]([^'"]*)['"]""", text, re.I)
        if content_match:
            return content_match.group(1)
    return ""


def extract_readable_text(html_text: str) -> tuple[str, str]:
    title_match = re.search(r"<title[^>]*>([\s\S]*?)</title>", html_text, re.I)
    title_raw = strip_html(title_match.group(1)) if title_match else ""
    title = _collapse(title_raw or decode_entities(_meta_content(html_text, "property", "og:title")))

    meta_description = _meta_content(html_text, "name", "description") or _meta_content(
        html_text, "property", "og:description"
    )

    article_candidates = [
        match.group(2) for match in re.finditer(r"<(article|main)\b[^>]*>([\s\S]*?)</\1>", html_text, re.I)
    ]
    cleaned_candidates = sorted(
        (strip_html(chunk) for chunk in article_candidates),
        key=len,
        reverse=True,
    )
    cleaned_candidates = [text for text in cleaned_candidates if len(text) > 200]
    if cleaned_candidates:
        body = cleaned_candidates[0]
    else:
        body_match = re.search(r"<body\b[^>]*>([\s\S]*?)</body>", html_text, re.I)
        body_html = body_match.group(1) if body_match else html_text
        body_html = re.sub(
            r"<(nav|header|footer|aside|form)\b[^>]*>[\s\S]*?</\1>",
            " ",
            body_html,
            flags=re.I,
        )
        body = strip_html(body_html)

    description = _collapse(decode_entities(meta_description))
    parts = [part for part in (description, body) if part]
    content = "\n\n".join(parts)
    return title, _truncate(content, 4500)


async def read_url(
    raw_url: str,
    client: httpx.AsyncClient,
    *,
    timeout: float = 12.0,
) -> PageContent:
    value = normalize_url(raw_url)
    parts = urlsplit(value)
    host = (parts.hostname or "").lower()

    if host in {"github.com", "www.github.com"}:
        try:
            payload = await _read_github(parts, client, timeout)
            if payload is not None:
                return PageContent(url=payload.final_url, title=payload.title, content=payload.content)
        except Exception:  # noqa: BLE001
            pass

    if host.endswith("wikipedia.org"):
        try:
            payload = await _read_wikipedia(parts, client, timeout)
            if payload is not None:
                return PageContent(url=payload.final_url, title=payload.title, content=payload.content)
        except Exception:  # noqa: BLE001
            pass

    try:
        response = await client.get(
            value,
            headers={
                "user-agent": BROWSER_UA,
                "accept": "text/html, application/xhtml+xml, text/plain;q=0.9, application/json;q=0.8, */*;q=0.5",
                "accept-language": "id-ID,id;q=0.9,en;q=0.8",
            },
            follow_redirects=True,
            timeout=timeout,
        )
    except httpx.HTTPError as exc:
        raise RuntimeError(f"Koneksi ke halaman gagal: {exc}") from exc
    if response.status_code >= 400:
        raise RuntimeError(f"Halaman mengembalikan HTTP {response.status_code}.")
    content_type = (response.headers.get("content-type") or "").lower()
    if content_type and not any(
        allowed in content_type for allowed in ("html", "text/plain", "json", "xml")
    ):
        raise RuntimeError(f"Tipe konten tidak didukung ({content_type.split(';')[0]}).")
    text = response.text[:250_000]
    final_url = str(response.url) or value
    if "json" in content_type:
        try:
            pretty = json.dumps(response.json(), ensure_ascii=False, indent=2)
        except ValueError:
            pretty = text
        return PageContent(
            url=final_url,
            title=host or final_url,
            content=_truncate(pretty, 4500),
        )
    if "text/plain" in content_type or "xml" in content_type:
        return PageContent(
            url=final_url,
            title=host or final_url,
            content=_truncate(_collapse(text), 4500),
        )
    title, content = extract_readable_text(text)
    if not content:
        raise RuntimeError("Halaman tidak berisi teks yang bisa dibaca.")
    return PageContent(url=final_url, title=title or host or final_url, content=content)
