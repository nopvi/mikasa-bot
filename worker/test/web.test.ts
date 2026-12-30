import { describe, expect, it } from "vitest";

import { decodeEntities, extractUrls, extractReadableText, normalizeUrl, parseBingRss, parseDuckDuckGoLite, readUrl, stripHtml, webSearch } from "../src/web";

function textResponse(body: string, status = 200, contentType = "text/html; charset=utf-8"): Response {
  return new Response(body, { status, headers: { "content-type": contentType } });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("web html helpers", () => {
  it("decodes named and numeric entities", () => {
    expect(decodeEntities("A &amp; B &#65; &#x42; &lt;tag&gt; &quot;x&quot; &nbsp;")).toBe(
      'A & B A B <tag> "x"  ',
    );
  });

  it("strips scripts, styles, and tags while keeping block breaks", () => {
    const html = "<style>.x{}</style><p>Halo <b>dunia</b></p><script>alert(1)</script><p>Baris dua</p>";
    expect(stripHtml(html)).toBe("Halo dunia\nBaris dua");
  });
});

describe("parseDuckDuckGoLite", () => {
  it("extracts result links and snippets from DDG Lite markup", () => {
    const html = `
      <table>
      <tr><td><a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fberita&amp;rut=abc" class='result-link'>Berita &amp; Terkini</a></td></tr>
      <tr><td class='result-snippet'>Ini <b>cuplikan</b> pertama.</td></tr>
      <tr><td><a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fcontoh.id%2F" class='result-link'>Contoh ID</a></td></tr>
      <tr><td class='result-snippet'>Snippet kedua.</td></tr>
      </table>`;
    expect(parseDuckDuckGoLite(html)).toEqual([
      { title: "Berita & Terkini", url: "https://example.com/berita", snippet: "Ini cuplikan pertama." },
      { title: "Contoh ID", url: "https://contoh.id/", snippet: "Snippet kedua." },
    ]);
  });

  it("returns empty for challenge pages", () => {
    expect(parseDuckDuckGoLite("<html><body>Unfortunately, bots use DuckDuckGo too.</body></html>")).toEqual([]);
  });
});

describe("parseBingRss", () => {
  it("parses RSS items", () => {
    const xml = `<rss><channel><item><title><![CDATA[Berita Satu]]></title><link>https://a.test/1</link><description>Ringkasan &amp; info</description></item></channel></rss>`;
    expect(parseBingRss(xml)).toEqual([
      { title: "Berita Satu", url: "https://a.test/1", snippet: "Ringkasan & info" },
    ]);
  });
});

describe("webSearch", () => {
  it("uses DuckDuckGo Lite results when available", async () => {
    const ddgItem = (idx: number) =>
      `<a rel="nofollow" href="//duckduckgo.com/l/?uddg=${encodeURIComponent(`https://situs${idx}.test/`)}" class='result-link'>Situs ${idx}</a></td></tr><tr><td class='result-snippet'>Snippet ${idx}</td></tr>`;
    const html = Array.from({ length: 5 }, (_, idx) => ddgItem(idx)).join("");
    const urls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      urls.push(String(input));
      return textResponse(html);
    };
    const results = await webSearch("berita", { fetchImpl });
    expect(results).toHaveLength(5);
    expect(urls[0]).toContain("lite.duckduckgo.com/lite/?q=berita");
    expect(results[0]).toEqual({ title: "Situs 0", url: "https://situs0.test/", snippet: "Snippet 0" });
  });

  it("falls back to Wikipedia API when DDG is challenged and Bing is empty", async () => {
    const urls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("lite.duckduckgo.com")) {
        return textResponse("Unfortunately, bots use DuckDuckGo too.", 202);
      }
      if (url.includes("bing.com")) return textResponse("<rss><channel></channel></rss>", 200, "application/xml");
      if (url.includes("id.wikipedia.org")) {
        return jsonResponse({
          query: { search: [{ title: "Soekarno", snippet: "<span>Presiden</span> pertama" }] },
        });
      }
      return jsonResponse({ query: { search: [] } });
    };
    const results = await webSearch("presiden pertama", { fetchImpl });
    expect(results).toEqual([
      {
        title: "Soekarno",
        url: "https://id.wikipedia.org/wiki/Soekarno",
        snippet: "Presiden pertama",
      },
    ]);
    expect(urls.some((url) => url.includes("id.wikipedia.org"))).toBe(true);
    expect(urls.some((url) => url.includes("en.wikipedia.org"))).toBe(true);
  });

  it("returns empty for blank queries and swallows network errors", async () => {
    expect(await webSearch("   ", { fetchImpl: async () => textResponse("") })).toEqual([]);
    const fetchImpl: typeof fetch = async () => {
      throw new TypeError("network down");
    };
    expect(await webSearch("apa saja", { fetchImpl })).toEqual([]);
  });
});

describe("readUrl", () => {
  it("normalizes URLs and blocks private or non-http addresses", () => {
    expect(normalizeUrl("example.com/path").toString()).toBe("https://example.com/path");
    expect(normalizeUrl("http://example.com").toString()).toBe("http://example.com/");
    expect(() => normalizeUrl("ftp://example.com")).toThrow(/http/);
    expect(() => normalizeUrl("http://localhost/x")).toThrow(/tidak diizinkan/);
    expect(() => normalizeUrl("http://127.0.0.1/x")).toThrow(/tidak diizinkan/);
    expect(() => normalizeUrl("http://192.168.1.2/x")).toThrow(/tidak diizinkan/);
    expect(() => normalizeUrl("http://[::1]/x")).toThrow(/tidak diizinkan/);
  });

  it("reads GitHub profiles through the public API", async () => {
    const requested: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      requested.push(url);
      if (url === "https://api.github.com/users/nopvi") {
        return jsonResponse({
          login: "nopvi",
          name: "anothernop",
          bio: "Android kernel & device tree",
          public_repos: 40,
          followers: 10,
          following: 2,
          created_at: "2020-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
          html_url: "https://github.com/nopvi",
        });
      }
      if (url.startsWith("https://api.github.com/users/nopvi/repos")) {
        return jsonResponse([
          {
            name: "mikasa-bot",
            description: "Bot Telegram Mikasa",
            language: "TypeScript",
            stargazers_count: 3,
            pushed_at: "2026-01-02T00:00:00Z",
          },
        ]);
      }
      return textResponse("not found", 404);
    };
    const page = await readUrl("https://github.com/nopvi", { fetchImpl });
    expect(page.title).toContain("anothernop");
    expect(page.content).toContain("Nama: anothernop");
    expect(page.content).toContain("Repositori publik: 40");
    expect(page.content).toContain("mikasa-bot");
    expect(requested.every((url) => url.startsWith("https://api.github.com/"))).toBe(true);
  });

  it("reads GitHub repository metadata", async () => {
    const fetchImpl: typeof fetch = async (input) => {
      if (String(input) === "https://api.github.com/repos/nopvi/mikasa-bot") {
        return jsonResponse({
          full_name: "nopvi/mikasa-bot",
          description: "Bot Telegram",
          language: "TypeScript",
          stargazers_count: 5,
          forks_count: 1,
          open_issues_count: 0,
          default_branch: "main",
          created_at: "2026-01-01",
          pushed_at: "2026-01-02",
          html_url: "https://github.com/nopvi/mikasa-bot",
        });
      }
      return textResponse("not found", 404);
    };
    const page = await readUrl("github.com/nopvi/mikasa-bot", { fetchImpl });
    expect(page.title).toBe("GitHub: nopvi/mikasa-bot");
    expect(page.content).toContain("Bintang: 5");
  });

  it("reads Wikipedia pages through the summary API", async () => {
    const fetchImpl: typeof fetch = async (input) => {
      expect(String(input)).toContain("id.wikipedia.org/api/rest_v1/page/summary/Soekarno");
      return jsonResponse({
        title: "Soekarno",
        description: "Presiden pertama Indonesia",
        extract: "Soekarno adalah presiden pertama Republik Indonesia.",
        content_urls: { desktop: { page: "https://id.wikipedia.org/wiki/Soekarno" } },
      });
    };
    const page = await readUrl("https://id.wikipedia.org/wiki/Soekarno", { fetchImpl });
    expect(page.title).toBe("Soekarno");
    expect(page.content).toContain("Presiden pertama Indonesia");
    expect(page.content).toContain("presiden pertama Republik Indonesia");
  });

  it("extracts readable content from regular HTML pages", async () => {
    const html = `<html><head><title>Judul Halaman</title><meta name="description" content="Deskripsi singkat"></head>
      <body><nav>Menu</nav><article><p>Paragraf pertama yang cukup panjang untuk dibaca.</p><p>Paragraf kedua.</p></article><footer>Kaki</footer></body></html>`;
    const fetchImpl: typeof fetch = async () =>
      textResponse(html, 200, "text/html; charset=utf-8");
    const page = await readUrl("https://contoh.test/artikel", { fetchImpl });
    expect(page.title).toBe("Judul Halaman");
    expect(page.content).toContain("Deskripsi singkat");
    expect(page.content).toContain("Paragraf pertama");
    expect(page.content).not.toContain("Menu");
  });

  it("rejects HTTP errors and unsupported content types", async () => {
    await expect(
      readUrl("https://contoh.test/404", { fetchImpl: async () => textResponse("no", 404) }),
    ).rejects.toThrow(/HTTP 404/);
    await expect(
      readUrl("https://contoh.test/file.pdf", {
        fetchImpl: async () => new Response("pdf", { status: 200, headers: { "content-type": "application/pdf" } }),
      }),
    ).rejects.toThrow(/Tipe konten/);
  });

  it("times out when the response body stalls after headers", async () => {
    const fetchImpl: typeof fetch = async (_input, init) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const abort = (): void => {
            const err = new Error("aborted");
            err.name = "AbortError";
            controller.error(err);
          };
          if (init?.signal?.aborted) abort();
          else init?.signal?.addEventListener("abort", abort, { once: true });
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    };
    await expect(readUrl("https://contoh.test/lambat", { fetchImpl, timeoutMs: 30 })).rejects.toThrow(
      /abort/i,
    );
  });

  it("handles plain text responses", async () => {
    const page = await readUrl("https://contoh.test/robots.txt", {
      fetchImpl: async () => textResponse("User-agent: *\nAllow: /", 200, "text/plain"),
    });
    expect(page.content).toBe("User-agent: * Allow: /");
  });
});

describe("url extraction", () => {
  it("extracts URLs and trims trailing punctuation", () => {
    expect(extractUrls("Lihat https://contoh.test/a, dan (https://contoh.test/b)!")).toEqual([
      "https://contoh.test/a",
      "https://contoh.test/b",
    ]);
    expect(extractUrls("tanpa tautan")).toEqual([]);
  });

  it("extractReadableText ignores baseUrl and falls back to og:title", () => {
    const html = `<head><meta property="og:title" content="OG Judul"><meta property="og:description" content="OG Desc"></head><body><p>Isi halaman panjang sekali.</p></body>`;
    const result = extractReadableText(html, "https://contoh.test");
    expect(result.title).toBe("OG Judul");
    expect(result.content).toContain("OG Desc");
    expect(result.content).toContain("Isi halaman");
  });
});
