// Konversi Markdown dari Gemini ke HTML Telegram dan pemecah pesan panjang.
//
// Telegram hanya menerima subset HTML (b, i, s, code, pre, a, blockquote, ...)
// dan membatasi panjang pesan 4096 karakter (UTF-16). Modul ini mengubah
// Markdown biasa menjadi HTML yang aman, lalu memecahnya per blok agar tiap
// potongan dijamin muat dalam satu pesan.

export const TELEGRAM_MESSAGE_LIMIT = 4096;
export const DEFAULT_CHUNK_LIMIT = 4000;

// --- Pola inline -----------------------------------------------------------
const CODE_SPAN_RE = /(`+)([^\n]+?)\1(?!`)/g;
const LINK_RE = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
const BOLD_RE = /\*\*(?=\S)(.+?)(?<=\S)\*\*/g;
const STRIKE_RE = /~~(?=\S)(.+?)(?<=\S)~~/g;
const ITALIC_STAR_RE = /(?<![\w*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![\w*])/g;
const ITALIC_UNDERSCORE_RE = /(?<![\w_])_(?=\S)([^_\n]+?)(?<=\S)_(?![\w_])/g;
const PLACEHOLDER_RE = /\x00(\d+)\x00/g;

// --- Pola level baris ------------------------------------------------------
const FENCE_OPEN_RE = /^\s*(`{3,}|~{3,})(.*)$/;
const HEADING_RE = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;
const ULIST_RE = /^(\s*)[-*+]\s+(.*)$/;
const OLIST_RE = /^(\s*)(\d{1,3})[.)]\s+(.*)$/;
const HR_RE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_RE = /^\s*\|.*\|\s*$/;
const LANG_RE = /^[A-Za-z0-9_+#.-]{1,20}$/;
const TAG_RE = /<[^>]+>/g;

// --- Perbaikan sarang tag --------------------------------------------------
const HTML_TOKEN_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^<>]*)?>/g;
const EMPTY_TAG_RE = /<([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^<>]*)?><\/\1>/g;

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function htmlToPlain(html: string): string {
  return html.replace(TAG_RE, "").replace(/&(amp|lt|gt|quot|#39);/g, (_m, entity: string) => {
    switch (entity) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      default:
        return "'";
    }
  });
}

function balanceHtml(fragment: string): string {
  // Pastikan tag HTML bersarang benar (Telegram menolak tag yang bersilangan).
  // Contoh: `<b>a <i>b</b> c</i>` menjadi `<b>a <i>b</i></b><i> c</i>`.
  const output: string[] = [];
  const stack: Array<{ name: string; open: string }> = [];
  let position = 0;

  for (const match of fragment.matchAll(HTML_TOKEN_RE)) {
    const index = match.index ?? 0;
    output.push(fragment.slice(position, index));
    position = index + match[0].length;
    const rawTag = match[0];
    const name = match[2].toLowerCase();
    if (match[1] !== "/") {
      stack.push({ name, open: rawTag });
      output.push(rawTag);
      continue;
    }
    if (!stack.some((entry) => entry.name === name)) {
      continue; // tag penutup tanpa pembuka: abaikan
    }
    const reopened: Array<{ name: string; open: string }> = [];
    while (stack.length && stack[stack.length - 1].name !== name) {
      const top = stack.pop()!;
      output.push(`</${top.name}>`);
      reopened.push(top);
    }
    stack.pop();
    output.push(`</${name}>`);
    for (const entry of reopened.reverse()) {
      stack.push(entry);
      output.push(entry.open);
    }
  }

  output.push(fragment.slice(position));
  while (stack.length) {
    const top = stack.pop()!;
    output.push(`</${top.name}>`);
  }

  let result = output.join("");
  let previous: string | null = null;
  while (previous !== result) {
    previous = result;
    result = result.replace(EMPTY_TAG_RE, "");
  }
  return result;
}

function inline(rawText: string): string {
  // Ubah markdown inline pada satu baris menjadi HTML Telegram.
  let text = rawText.includes("\x00") ? rawText.replace(/\x00/g, "") : rawText;
  const codeSpans: string[] = [];

  text = text.replace(CODE_SPAN_RE, (_match, _ticks: string, content: string) => {
    codeSpans.push(`<code>${escapeHtml(content.trim())}</code>`);
    return `\x00${codeSpans.length - 1}\x00`;
  });
  text = escapeHtml(text);
  text = text.replace(LINK_RE, (_match, label: string, url: string) => `<a href="${url}">${label}</a>`);
  text = text.replace(BOLD_RE, (_match, content: string) => `<b>${content}</b>`);
  text = text.replace(STRIKE_RE, (_match, content: string) => `<s>${content}</s>`);
  text = text.replace(ITALIC_STAR_RE, (_match, content: string) => `<i>${content}</i>`);
  text = text.replace(ITALIC_UNDERSCORE_RE, (_match, content: string) => `<i>${content}</i>`);
  text = text.replace(PLACEHOLDER_RE, (_match, index: string) => codeSpans[Number(index)]);
  return balanceHtml(text);
}

function convertLine(raw: string): string {
  // Ubah satu baris markdown (non-blok) menjadi HTML.
  const line = raw.trimEnd();
  if (!line.trim()) return "";
  if (HR_RE.test(line)) return "──────────";

  const heading = HEADING_RE.exec(line);
  if (heading) {
    const content = heading[1].trim();
    return content ? `<b>${inline(content)}</b>` : "";
  }

  const quote = QUOTE_RE.exec(line);
  if (quote) return `<blockquote>${inline(quote[1])}</blockquote>`;

  const ulist = ULIST_RE.exec(line);
  if (ulist) {
    const indent = ulist[1];
    const rest = ulist[2].trim();
    if (rest.startsWith("[ ] ")) return `${indent}☐ ${inline(rest.slice(4))}`;
    if (rest.startsWith("[x] ") || rest.startsWith("[X] ")) return `${indent}☑ ${inline(rest.slice(4))}`;
    return `${indent}• ${inline(rest)}`;
  }

  const olist = OLIST_RE.exec(line);
  if (olist) {
    const indent = olist[1];
    const number = olist[2];
    const rest = olist[3].trim();
    return `${indent}${number}. ${inline(rest)}`;
  }

  return inline(line);
}

interface Block {
  kind: "line" | "code" | "table" | "quote";
  html: string;
  rawLines: string[];
  prefix: string;
  suffix: string;
  renderer: "inline" | "escape";
}

function parseBlocks(text: string): Block[] {
  const lines = text.split("\n");
  const blocks: Block[] = [];
  let i = 0;
  const total = lines.length;

  while (i < total) {
    const line = lines[i];

    const fence = FENCE_OPEN_RE.exec(line);
    if (fence) {
      const token = fence[1];
      const info = fence[2].trim();
      const lang = info ? info.split(/\s+/)[0] : "";
      const closing = token[0].repeat(token.length);
      const inner: string[] = [];
      i += 1;
      while (i < total) {
        const stripped = lines[i].trimStart();
        if (stripped.startsWith(closing) && !stripped.slice(closing.length).trim()) {
          i += 1;
          break;
        }
        inner.push(lines[i]);
        i += 1;
      }
      const prefix =
        lang && LANG_RE.test(lang) ? `<pre><code class="language-${escapeHtml(lang)}">` : "<pre><code>";
      const suffix = "</code></pre>";
      const body = inner.map((innerLine) => escapeHtml(innerLine)).join("\n");
      blocks.push({ kind: "code", html: prefix + body + suffix, rawLines: inner, prefix, suffix, renderer: "escape" });
      continue;
    }

    if (TABLE_RE.test(line)) {
      const rows: string[] = [];
      while (i < total && TABLE_RE.test(lines[i])) {
        rows.push(lines[i].trimEnd());
        i += 1;
      }
      const body = rows.map((row) => escapeHtml(row)).join("\n");
      blocks.push({
        kind: "table",
        html: "<pre>" + body + "</pre>",
        rawLines: rows,
        prefix: "<pre>",
        suffix: "</pre>",
        renderer: "escape",
      });
      continue;
    }

    if (QUOTE_RE.test(line)) {
      const quotes: string[] = [];
      while (i < total) {
        const quote = QUOTE_RE.exec(lines[i]);
        if (!quote) break;
        quotes.push(quote[1]);
        i += 1;
      }
      const body = quotes.map((q) => inline(q)).join("\n");
      blocks.push({
        kind: "quote",
        html: "<blockquote>" + body + "</blockquote>",
        rawLines: quotes,
        prefix: "<blockquote>",
        suffix: "</blockquote>",
        renderer: "inline",
      });
      continue;
    }

    blocks.push({ kind: "line", html: convertLine(line), rawLines: [line], prefix: "", suffix: "", renderer: "inline" });
    i += 1;
  }

  return blocks;
}

function avoidSplitSurrogate(text: string, cut: number): number {
  if (cut <= 0 || cut >= text.length) return cut;
  const before = text.charCodeAt(cut - 1);
  const after = text.charCodeAt(cut);
  const isPair = before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
  if (!isPair) return cut;
  if (cut > 1) return cut - 1;
  return Math.min(text.length, cut + 1);
}

function renderLongRaw(raw: string, limit: number, render: (value: string) => string): string[] {
  // Potong satu baris mentah yang kepanjangan menjadi beberapa HTML <= limit.
  const pieces: string[] = [];
  let remaining = raw;
  while (remaining) {
    const rendered = render(remaining);
    if (rendered.length <= limit) {
      pieces.push(rendered);
      break;
    }
    let low = 1;
    let high = remaining.length - 1;
    let best = 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (render(remaining.slice(0, mid)).length <= limit) {
        best = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    let cut = best;
    const space = remaining.lastIndexOf(" ", cut);
    if (space >= Math.max(1, Math.floor(cut / 2))) cut = space + 1;
    cut = Math.max(1, Math.min(cut, remaining.length - 1));
    cut = avoidSplitSurrogate(remaining, cut);
    const piece = remaining.slice(0, cut).trimEnd();
    remaining = remaining.slice(cut).trimStart();
    const renderedPiece = render(piece);
    if (renderedPiece) pieces.push(renderedPiece);
  }
  return pieces;
}

function wrapLines(
  rawLines: string[],
  render: (value: string) => string,
  prefix: string,
  suffix: string,
  limit: number,
): string[] {
  // Bungkus baris-baris dengan prefix/suffix (mis. <pre>), pecah bila perlu.
  const innerLimit = limit - prefix.length - suffix.length;
  if (innerLimit <= 0) throw new Error("limit terlalu kecil untuk membungkus blok");

  const pieces: string[] = [];
  let current: string[] = [];
  let currentLen = 0;

  const flush = () => {
    if (current.length) {
      pieces.push(prefix + current.join("\n") + suffix);
      current = [];
      currentLen = 0;
    }
  };

  for (const raw of rawLines) {
    const rendered = render(raw);
    if (rendered.length > innerLimit) {
      flush();
      for (const part of renderLongRaw(raw, innerLimit, render)) {
        pieces.push(prefix + part + suffix);
      }
      continue;
    }
    let extra = rendered.length + (current.length ? 1 : 0);
    if (current.length && currentLen + extra > innerLimit) {
      flush();
      extra = rendered.length;
    }
    current.push(rendered);
    currentLen += extra;
  }
  flush();

  if (!pieces.length) pieces.push(prefix + suffix);
  return pieces;
}

function splitBlock(block: Block, limit: number): string[] {
  if (block.kind === "line") {
    return renderLongRaw(block.rawLines[0], limit, convertLine);
  }
  const render = block.renderer === "inline" ? inline : escapeHtml;
  return wrapLines(block.rawLines, render, block.prefix, block.suffix, limit);
}

function normalize(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/^\n+|\n+$/g, "");
}

export function markdownToHtml(text: string): string {
  // Render seluruh markdown menjadi satu string HTML (tanpa memecah).
  const normalized = normalize(text);
  if (!normalized.trim()) return "";
  return parseBlocks(normalized)
    .map((block) => block.html)
    .join("\n");
}

export function renderChunks(text: string, limit: number = DEFAULT_CHUNK_LIMIT): string[] {
  // Render markdown menjadi potongan HTML Telegram yang masing-masing <= limit.
  if (!Number.isFinite(limit) || limit <= 0) throw new Error("limit harus positif");
  const effectiveLimit = Math.min(Math.floor(limit), TELEGRAM_MESSAGE_LIMIT);
  if (effectiveLimit <= 0) throw new Error("limit harus positif");
  const normalized = normalize(text);
  if (!normalized.trim()) return [];

  const chunks: string[] = [];
  let buffer: string[] = [];
  let bufferLen = 0;

  const flush = () => {
    if (buffer.length) {
      const chunk = buffer.join("\n").replace(/^\n+|\n+$/g, "");
      if (chunk.trim()) chunks.push(chunk);
    }
    buffer = [];
    bufferLen = 0;
  };

  for (const block of parseBlocks(normalized)) {
    const blockHtml = block.html;
    if (!blockHtml) {
      if (buffer.length) {
        buffer.push("");
        bufferLen += 1;
      }
      continue;
    }
    if (blockHtml.length > effectiveLimit) {
      flush();
      for (let piece of splitBlock(block, effectiveLimit)) {
        piece = piece.replace(/^\n+|\n+$/g, "");
        if (piece.trim()) chunks.push(piece);
      }
      continue;
    }
    let extra = blockHtml.length + (buffer.length ? 1 : 0);
    if (buffer.length && bufferLen + extra > effectiveLimit) {
      flush();
      extra = blockHtml.length;
    }
    buffer.push(blockHtml);
    bufferLen += extra;
  }

  flush();
  return chunks;
}
