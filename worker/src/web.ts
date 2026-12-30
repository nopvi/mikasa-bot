// Akses web ringan untuk tools model: pencarian web dan pembaca halaman.
//
// Semua sumbernya gratis tanpa API key:
// - Pencarian: DuckDuckGo Lite, lalu Bing RSS, lalu Wikipedia API.
// - Pembaca halaman: GitHub API untuk tautan GitHub, ringkasan Wikipedia,
//   atau ekstraksi teks HTML biasa.

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface PageContent {
  url: string;
  title: string;
  content: string;
}

export interface WebOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const BOT_UA = "MikasaBot/1.0 (+https://github.com/nopvi/mikasa-bot)";

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  laquo: "«",
  raquo: "»",
  copy: "©",
  reg: "®",
  trade: "™",
  middot: "·",
  bull: "•",
  times: "×",
  deg: "°",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (match, body: string) => {
    if (body[0] === "#") {
      const hex = body[1]?.toLowerCase() === "x";
      const code = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
      return match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

export function stripHtml(html: string): string {
  const withoutNoise = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|iframe|template|canvas)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(br|hr)\b[^>]*>/gi, "\n")
    .replace(/<\/(p|div|section|article|main|li|ul|ol|tr|table|h[1-6]|blockquote|pre)>/gi, "\n");
  return decodeEntities(withoutNoise.replace(/<[^>]+>/g, " "))
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function truncate(text: string, limit: number): string {
  const clean = text.trim();
  if (clean.length <= limit) return clean;
  return clean.slice(0, Math.max(0, limit - 1)).trimEnd() + "…";
}

async function fetchWithTimeout<T>(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  consume: (response: Response) => Promise<T>,
): Promise<T> {
  // Timer tetap aktif selama membaca body: server yang mengirim header lalu
  // menggantung body tidak boleh membuat bot diam selamanya.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    return await consume(response);
  } finally {
    clearTimeout(timer);
  }
}

async function readTextLimited(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return await response.text();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  let finished = false;
  try {
    while (bytes < maxBytes) {
      const { value, done } = await reader.read();
      if (done) {
        finished = true;
        break;
      }
      bytes += value.byteLength;
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    if (!finished) {
      try {
        await reader.cancel();
      } catch {
        // Abaikan saat stream dipotong karena batas ukuran.
      }
    }
  }
  return text;
}

function uniqueResults(results: WebSearchResult[], limit: number): WebSearchResult[] {
  const seen = new Set<string>();
  const out: WebSearchResult[] = [];
  for (const item of results) {
    const url = item.url.trim();
    const title = collapse(item.title);
    if (!/^https?:\/\//i.test(url) || !title || seen.has(url)) continue;
    seen.add(url);
    out.push({ title, url, snippet: truncate(collapse(item.snippet), 260) });
    if (out.length >= limit) break;
  }
  return out;
}

// ------------------------------------------------------------- DuckDuckGo
export function parseDuckDuckGoLite(html: string): WebSearchResult[] {
  const anchors = [
    ...html.matchAll(/<a\b([^>]*\bclass=['"]result-link['"][^>]*)>([\s\S]*?)<\/a>/gi),
  ];
  const results: WebSearchResult[] = [];
  for (let idx = 0; idx < anchors.length; idx += 1) {
    const match = anchors[idx];
    const attrs = decodeEntities(match[1]);
    const href = /\bhref=['"]([^'"]+)['"]/i.exec(attrs)?.[1] ?? "";
    const title = stripHtml(match[2]);
    const start = (match.index ?? 0) + match[0].length;
    const end = idx + 1 < anchors.length ? (anchors[idx + 1].index ?? html.length) : html.length;
    const slice = html.slice(start, end);
    const snippetMatch = /class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/i.exec(slice);
    const snippet = snippetMatch ? stripHtml(snippetMatch[1]) : "";
    const url = decodeDuckDuckGoUrl(href);
    if (url) results.push({ title, url, snippet });
  }
  return uniqueResults(results, 8);
}

function decodeDuckDuckGoUrl(rawHref: string): string {
  let href = decodeEntities(rawHref.trim());
  if (href.startsWith("//")) href = "https:" + href;
  try {
    const url = new URL(href);
    if (url.hostname.endsWith("duckduckgo.com") && url.pathname.startsWith("/l/")) {
      const target = url.searchParams.get("uddg");
      return target ?? "";
    }
    return url.toString();
  } catch {
    return "";
  }
}

async function searchDuckDuckGo(query: string, fetchImpl: typeof fetch, timeoutMs: number): Promise<WebSearchResult[]> {
  return fetchWithTimeout(
    fetchImpl,
    `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`,
    {
      headers: {
        "user-agent": BROWSER_UA,
        accept: "text/html,application/xhtml+xml",
        "accept-language": "id-ID,id;q=0.9,en;q=0.8",
      },
      redirect: "follow",
    },
    timeoutMs,
    async (response) => {
      if (!response.ok) return [];
      const html = await readTextLimited(response, 500_000);
      if (/unfortunately,\s*bots use duckduckgo too|anomaly-modal|challenge/i.test(html) && !html.includes("result-link")) {
        return [];
      }
      return parseDuckDuckGoLite(html);
    },
  );
}

// ------------------------------------------------------------------- Bing
export function parseBingRss(xml: string): WebSearchResult[] {
  const results: WebSearchResult[] = [];
  for (const match of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const block = match[1];
    const title = xmlTag(block, "title");
    const link = xmlTag(block, "link");
    const description = xmlTag(block, "description");
    if (title && link) results.push({ title, url: link, snippet: description });
  }
  return uniqueResults(results, 8);
}

function xmlTag(block: string, tag: string): string {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, "i").exec(block);
  if (!match) return "";
  const raw = match[1]
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .trim();
  return collapse(stripHtml(decodeEntities(raw)));
}

async function searchBingRss(query: string, fetchImpl: typeof fetch, timeoutMs: number): Promise<WebSearchResult[]> {
  return fetchWithTimeout(
    fetchImpl,
    `https://www.bing.com/search?format=rss&q=${encodeURIComponent(query)}&setlang=id&cc=ID`,
    {
      headers: {
        "user-agent": BROWSER_UA,
        accept: "application/rss+xml, application/xml, text/xml",
        "accept-language": "id-ID,id;q=0.9,en;q=0.8",
      },
      redirect: "follow",
    },
    timeoutMs,
    async (response) => {
      if (!response.ok) return [];
      return parseBingRss(await readTextLimited(response, 300_000));
    },
  );
}

// -------------------------------------------------------------- Wikipedia
async function searchWikipedia(
  query: string,
  lang: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<WebSearchResult[]> {
  const apiUrl =
    `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}` +
    "&format=json&srlimit=4&utf8=1";
  const results = await fetchWithTimeout(
    fetchImpl,
    apiUrl,
    { headers: { "user-agent": BOT_UA, accept: "application/json" }, redirect: "follow" },
    timeoutMs,
    async (response) => {
      if (!response.ok) return [];
      const data = (await response.json()) as {
        query?: { search?: Array<{ title?: string; snippet?: string }> };
      };
      const items: WebSearchResult[] = [];
      for (const item of data.query?.search ?? []) {
        if (!item.title) continue;
        const title = collapse(decodeEntities(item.title));
        items.push({
          title,
          url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
          snippet: stripHtml(item.snippet ?? ""),
        });
      }
      return uniqueResults(items, 5);
    },
  );
  return results;
}

// -------------------------------------------------------------- public API
export async function webSearch(queryRaw: string, opts: WebOptions = {}): Promise<WebSearchResult[]> {
  const query = collapse(queryRaw).slice(0, 300);
  if (!query) return [];
  const fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const timeoutMs = opts.timeoutMs ?? 12_000;

  const collected: WebSearchResult[] = [];
  const merge = (items: WebSearchResult[]): WebSearchResult[] => {
    const merged = uniqueResults([...collected, ...items], 8);
    collected.length = 0;
    collected.push(...merged);
    return merged;
  };

  const sources: Array<() => Promise<WebSearchResult[]>> = [
    () => searchDuckDuckGo(query, fetchImpl, timeoutMs),
    () => searchBingRss(query, fetchImpl, timeoutMs),
  ];
  for (const source of sources) {
    try {
      const items = await source();
      const merged = merge(items);
      if (merged.length >= 4) return merged.slice(0, 6);
    } catch {
      // Coba sumber berikutnya.
    }
  }

  try {
    const idResults = await searchWikipedia(query, "id", fetchImpl, timeoutMs);
    merge(idResults);
    if (collected.length < 3) {
      const enResults = await searchWikipedia(query, "en", fetchImpl, timeoutMs);
      merge(enResults);
    }
  } catch {
    // Kembalikan hasil yang sudah ada.
  }

  return collected.slice(0, 6);
}

// --------------------------------------------------------------- baca URL
export function extractUrls(text: string, limit = 2): string[] {
  const urls: string[] = [];
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
    const cleaned = match[0].replace(/[.,;:!?)\]}]+$/g, "");
    if (!cleaned || urls.includes(cleaned)) continue;
    urls.push(cleaned);
    if (urls.length >= limit) break;
  }
  return urls;
}

export function normalizeUrl(raw: string): URL {
  let value = raw.trim();
  if (!value) throw new Error("URL kosong.");
  if (value.startsWith("//")) value = "https:" + value;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) value = "https://" + value;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("URL tidak valid.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Hanya URL http/https yang didukung.");
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const blocked =
    !host ||
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.startsWith("127.") ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    host.startsWith("169.254.") ||
    /^172\.(?:1[6-9]|2\d|3[01])\./.test(host);
  if (blocked) throw new Error("Alamat URL tidak diizinkan.");
  return url;
}

interface PagePayload {
  title: string;
  content: string;
  finalUrl: string;
}

function looksLikeGitHub(url: URL): boolean {
  return url.hostname === "github.com" || url.hostname === "www.github.com";
}

async function githubJson(
  apiUrl: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<any | null> {
  try {
    return await fetchWithTimeout(
      fetchImpl,
      apiUrl,
      {
        headers: {
          "user-agent": BOT_UA,
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
        },
        redirect: "follow",
      },
      timeoutMs,
      async (response) => {
        if (!response.ok) return null;
        return await response.json();
      },
    );
  } catch {
    return null;
  }
}

async function readGitHub(url: URL, fetchImpl: typeof fetch, timeoutMs: number): Promise<PagePayload | null> {
  const segments = url.pathname.split("/").filter(Boolean).map((part) => decodeURIComponent(part));
  if (!segments.length) return null;
  const owner = segments[0];
  if (segments.length === 1) {
    const [user, repos] = await Promise.all([
      githubJson(`https://api.github.com/users/${encodeURIComponent(owner)}`, fetchImpl, timeoutMs),
      githubJson(
        `https://api.github.com/users/${encodeURIComponent(owner)}/repos?per_page=6&sort=updated`,
        fetchImpl,
        timeoutMs,
      ),
    ]);
    if (!user || typeof user.login !== "string") return null;
    const lines = [
      `Nama: ${user.name || user.login}`,
      `Username: ${user.login}`,
      `Bio: ${user.bio || "-"}`,
      `Repositori publik: ${user.public_repos ?? "-"}`,
      `Followers: ${user.followers ?? "-"} | Following: ${user.following ?? "-"}`,
      `Dibuat: ${user.created_at || "-"} | Diperbarui: ${user.updated_at || "-"}`,
      `Profil: ${user.html_url || `https://github.com/${user.login}`}`,
    ];
    if (user.blog) lines.push(`Situs: ${user.blog}`);
    if (user.company) lines.push(`Perusahaan: ${user.company}`);
    if (user.location) lines.push(`Lokasi: ${user.location}`);
    if (Array.isArray(repos) && repos.length) {
      lines.push("", "Repositori terbaru:");
      for (const repo of repos.slice(0, 6)) {
        if (!repo?.name) continue;
        const description = repo.description ? ` — ${repo.description}` : "";
        const language = repo.language ? ` [${repo.language}]` : "";
        lines.push(
          `- ${repo.name}${language}${description} (★ ${repo.stargazers_count ?? 0}, diperbarui ${repo.pushed_at ?? "-"})`,
        );
      }
    }
    return {
      title: `GitHub: ${user.name ? `${user.name} (@${user.login})` : user.login}`,
      content: lines.join("\n"),
      finalUrl: user.html_url || url.toString(),
    };
  }

  if (segments.length === 2) {
    const [ownerName, repoName] = segments;
    const repo = await githubJson(
      `https://api.github.com/repos/${encodeURIComponent(ownerName)}/${encodeURIComponent(repoName)}`,
      fetchImpl,
      timeoutMs,
    );
    if (!repo || typeof repo.full_name !== "string") return null;
    const lines = [
      `Repositori: ${repo.full_name}`,
      `Deskripsi: ${repo.description || "-"}`,
      `Bahasa utama: ${repo.language || "-"}`,
      `Bintang: ${repo.stargazers_count ?? 0} | Fork: ${repo.forks_count ?? 0} | Issues terbuka: ${repo.open_issues_count ?? 0}`,
      `Default branch: ${repo.default_branch || "-"}`,
      `Dibuat: ${repo.created_at || "-"} | Diperbarui: ${repo.pushed_at || "-"}`,
      `Lisensi: ${repo.license?.name || "-"}`,
      `URL: ${repo.html_url || url.toString()}`,
    ];
    if (repo.homepage) lines.push(`Homepage: ${repo.homepage}`);
    if (Array.isArray(repo.topics) && repo.topics.length) lines.push(`Topik: ${repo.topics.join(", ")}`);
    return {
      title: `GitHub: ${repo.full_name}`,
      content: lines.join("\n"),
      finalUrl: repo.html_url || url.toString(),
    };
  }
  return null;
}

async function readWikipediaSummary(url: URL, fetchImpl: typeof fetch, timeoutMs: number): Promise<PagePayload | null> {
  if (!url.hostname.endsWith(".wikipedia.org") && url.hostname !== "wikipedia.org") return null;
  const lang = url.hostname === "wikipedia.org" ? "en" : url.hostname.split(".")[0];
  const match = /^\/wiki\/(.+)$/.exec(url.pathname);
  if (!match) return null;
  const title = decodeURIComponent(match[1]);
  try {
    return await fetchWithTimeout(
      fetchImpl,
      `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`,
      { headers: { "user-agent": BOT_UA, accept: "application/json" }, redirect: "follow" },
      timeoutMs,
      async (response) => {
        if (!response.ok) return null;
        const data = (await response.json()) as Record<string, any>;
        const extract = typeof data.extract === "string" ? data.extract : "";
        if (!extract) return null;
        return {
          title: String(data.title || title.replace(/_/g, " ")),
          content: data.description ? `${data.description}\n\n${extract}` : extract,
          finalUrl: String(data.content_urls?.desktop?.page || url.toString()),
        };
      },
    );
  } catch {
    return null;
  }
}

export function extractReadableText(html: string, baseUrl: string): { title: string; content: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const ogTitle = /<meta[^>]+property=['"]og:title['"][^>]+content=['"]([^'"]+)['"]/i.exec(html);
  const title = collapse(stripHtml(titleMatch?.[1] ?? "") || decodeEntities(ogTitle?.[1] ?? ""));

  const metaDescription =
    /<meta[^>]+name=['"]description['"][^>]+content=['"]([^'"]+)['"]/i.exec(html)?.[1] ??
    /<meta[^>]+property=['"]og:description['"][^>]+content=['"]([^'"]+)['"]/i.exec(html)?.[1] ??
    "";

  let body = html;
  const articleCandidates = [
    ...html.matchAll(/<(article|main)\b[^>]*>([\s\S]*?)<\/\1>/gi),
  ].map((match) => match[2]);
  const cleanedCandidates = (articleCandidates.length ? articleCandidates : [])
    .map((chunk) => stripHtml(chunk))
    .filter((text) => text.length > 200)
    .sort((a, b) => b.length - a.length);
  if (cleanedCandidates.length) {
    body = cleanedCandidates[0];
  } else {
    const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html);
    body = stripHtml(
      (bodyMatch?.[1] ?? html)
        .replace(/<(nav|header|footer|aside|form)\b[^>]*>[\s\S]*?<\/\1>/gi, " "),
    );
  }

  const description = collapse(decodeEntities(metaDescription));
  const parts: string[] = [];
  if (description) parts.push(description);
  parts.push(body);
  const content = parts.filter(Boolean).join("\n\n");
  return { title, content: truncate(content, 4500) };
}

export async function readUrl(rawUrl: string, opts: WebOptions = {}): Promise<PageContent> {
  const url = normalizeUrl(rawUrl);
  const fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const timeoutMs = opts.timeoutMs ?? 12_000;

  if (looksLikeGitHub(url)) {
    try {
      const payload = await readGitHub(url, fetchImpl, timeoutMs);
      if (payload) return { url: payload.finalUrl, title: payload.title, content: payload.content };
    } catch {
      // Lanjut ke pembacaan HTML biasa.
    }
  }

  if (url.hostname.endsWith("wikipedia.org")) {
    try {
      const payload = await readWikipediaSummary(url, fetchImpl, timeoutMs);
      if (payload) return { url: payload.finalUrl, title: payload.title, content: payload.content };
    } catch {
      // Lanjut ke pembacaan HTML biasa.
    }
  }

  const page = await fetchWithTimeout(
    fetchImpl,
    url.toString(),
    {
      headers: {
        "user-agent": BROWSER_UA,
        accept: "text/html, application/xhtml+xml, text/plain;q=0.9, application/json;q=0.8, */*;q=0.5",
        "accept-language": "id-ID,id;q=0.9,en;q=0.8",
      },
      redirect: "follow",
    },
    timeoutMs,
    async (response) => {
      if (!response.ok) throw new Error(`Halaman mengembalikan HTTP ${response.status}.`);
      const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
      if (
        contentType &&
        !contentType.includes("html") &&
        !contentType.includes("text/plain") &&
        !contentType.includes("json") &&
        !contentType.includes("xml")
      ) {
        throw new Error(`Tipe konten tidak didukung (${contentType.split(";")[0]}).`);
      }
      const text = await readTextLimited(response, 250_000);
      return { finalUrl: response.url || url.toString(), contentType, text };
    },
  );
  const { finalUrl, contentType, text } = page;
  if (contentType.includes("json")) {
    let pretty = text;
    try {
      pretty = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      // Biarkan teks aslinya.
    }
    return { url: finalUrl, title: url.hostname, content: truncate(pretty, 4500) };
  }
  if (contentType.includes("text/plain") || contentType.includes("xml")) {
    return {
      url: finalUrl,
      title: url.hostname,
      content: truncate(collapse(text), 4500),
    };
  }
  const readable = extractReadableText(text, finalUrl);
  if (!readable.content) throw new Error("Halaman tidak berisi teks yang bisa dibaca.");
  return {
    url: finalUrl,
    title: readable.title || url.hostname,
    content: readable.content,
  };
}
