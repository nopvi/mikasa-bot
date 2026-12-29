import { describe, expect, it } from "vitest";

import {
  DEFAULT_CHUNK_LIMIT,
  TELEGRAM_MESSAGE_LIMIT,
  escapeHtml,
  htmlToPlain,
  markdownToHtml,
  renderChunks,
} from "../src/formatting";

const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^<>]*)?>/g;

function assertBalancedHtml(text: string): void {
  const stack: string[] = [];
  for (const match of text.matchAll(TAG_RE)) {
    const closing = match[1] === "/";
    const name = match[2].toLowerCase();
    if (closing) {
      expect(stack.pop(), `tag penutup </${name}> tidak cocok di: ${text.slice(0, 120)}`).toBe(name);
    } else {
      stack.push(name);
    }
  }
  expect(stack, `tag belum ditutup: ${stack.join(", ")} di: ${text.slice(0, 120)}`).toEqual([]);
}

describe("escaping", () => {
  it("escapes html", () => {
    expect(escapeHtml('<b>&"x"')).toBe("&lt;b&gt;&amp;&quot;x&quot;");
  });

  it("roundtrips html to plain", () => {
    expect(htmlToPlain(escapeHtml('a < b & "c"'))).toBe('a < b & "c"');
  });
});

describe("inline markdown", () => {
  it("renders bold, italic, and strike", () => {
    expect(markdownToHtml("**Halo** dunia")).toBe("<b>Halo</b> dunia");
    expect(markdownToHtml("Ini *miring* dan _miring juga_.")).toBe("Ini <i>miring</i> dan <i>miring juga</i>.");
    expect(markdownToHtml("~~coret~~")).toBe("<s>coret</s>");
  });

  it("renders inline code and escapes html", () => {
    expect(markdownToHtml("Pakai `pip install` ya")).toBe("Pakai <code>pip install</code> ya");
    expect(markdownToHtml("`<b>&`")).toBe("<code>&lt;b&gt;&amp;</code>");
    expect(markdownToHtml("**jalankan `pip install` dulu**")).toBe(
      "<b>jalankan <code>pip install</code> dulu</b>",
    );
    expect(markdownToHtml("<script>alert(1)</script>")).toBe("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("renders links", () => {
    expect(markdownToHtml("[Google](https://google.com?a=1&b=2)")).toBe(
      '<a href="https://google.com?a=1&amp;b=2">Google</a>',
    );
    expect(markdownToHtml("[**tebal**](https://example.com)")).toBe(
      '<a href="https://example.com"><b>tebal</b></a>',
    );
  });

  it("does not italicize snake_case or math", () => {
    expect(markdownToHtml("nama_variabel_ini tetap")).toBe("nama_variabel_ini tetap");
    expect(markdownToHtml("__init__ dan __main__")).toBe("__init__ dan __main__");
    expect(markdownToHtml("2 * 3 * 4 = 24")).toBe("2 * 3 * 4 = 24");
  });

  it("supports bold with nested italic", () => {
    expect(markdownToHtml("**tebal dan *miring***")).toBe("<b>tebal dan <i>miring</i></b>");
  });

  it.each([
    "**tidak ditutup",
    "*miring tapi tidak ditutup",
    "`kode tanpa penutup",
    "~~coret",
    "campuran **tebal *miring** aneh*",
    "*",
    "**",
    "``",
    "code `a` and `b` and ``c ` d``",
  ])("keeps weird markdown balanced: %s", (markdown) => {
    assertBalancedHtml(markdownToHtml(markdown));
  });
});

describe("block markdown", () => {
  it("renders headings and lists", () => {
    expect(markdownToHtml("## Judul")).toBe("<b>Judul</b>");
    expect(markdownToHtml("### Sub **bagian**")).toBe("<b>Sub <b>bagian</b></b>");
    expect(markdownToHtml("- satu\n- dua")).toBe("• satu\n• dua");
    expect(markdownToHtml("* item")).toBe("• item");
    expect(markdownToHtml("1. pertama\n2. kedua")).toBe("1. pertama\n2. kedua");
    expect(markdownToHtml("- [x] selesai\n- [ ] belum")).toBe("☑ selesai\n☐ belum");
  });

  it("groups blockquotes", () => {
    expect(markdownToHtml("> halo **dunia**\n> baris kedua")).toBe(
      "<blockquote>halo <b>dunia</b>\nbaris kedua</blockquote>",
    );
  });

  it("renders horizontal rules", () => {
    expect(markdownToHtml("---")).toBe("──────────");
    expect(markdownToHtml("* * *")).toBe("──────────");
  });

  it("renders fenced code blocks", () => {
    const html = markdownToHtml('```python\nprint("<hi>")\n```');
    expect(html).toBe('<pre><code class="language-python">print(&quot;&lt;hi&gt;&quot;)</code></pre>');
    assertBalancedHtml(html);
  });

  it("renders fenced code without language and tilde fences", () => {
    expect(markdownToHtml("```\na < b\n```")).toBe("<pre><code>a &lt; b</code></pre>");
    expect(markdownToHtml("~~~js\nlet x = 1;\n~~~")).toBe('<pre><code class="language-js">let x = 1;</code></pre>');
  });

  it("closes unclosed code fences", () => {
    const html = markdownToHtml("```js\nlet x = 1;");
    expect(html).toBe('<pre><code class="language-js">let x = 1;</code></pre>');
    assertBalancedHtml(html);
  });

  it("ignores weird language names", () => {
    expect(markdownToHtml('```py"><script>\nx\n```')).toBe("<pre><code>x</code></pre>");
  });

  it("renders tables as pre", () => {
    expect(markdownToHtml("| a | b |\n|---|---|\n| 1 | 2 |")).toBe("<pre>| a | b |\n|---|---|\n| 1 | 2 |</pre>");
  });

  it("does not parse markdown inside code blocks", () => {
    expect(markdownToHtml("```\n**bukan bold** [link](https://x.com)\n```")).toBe(
      "<pre><code>**bukan bold** [link](https://x.com)</code></pre>",
    );
  });

  it("handles blank input", () => {
    expect(markdownToHtml("")).toBe("");
    expect(markdownToHtml("   \n\n ")).toBe("");
    expect(renderChunks("")).toEqual([]);
    expect(renderChunks("  \n ")).toEqual([]);
  });

  it("normalizes crlf", () => {
    expect(markdownToHtml("**a**\r\n**b**")).toBe("<b>a</b>\n<b>b</b>");
  });
});

describe("chunking", () => {
  it("keeps short text in a single chunk", () => {
    const md = "**Halo** dunia!\n\n- satu\n- dua";
    expect(renderChunks(md)).toEqual([markdownToHtml(md)]);
  });

  it("respects limit and preserves content", () => {
    const paragraphs = Array.from({ length: 4 }, () => "kata ".repeat(300));
    const md = paragraphs.map((p) => p.trim()).join("\n\n");
    const chunks = renderChunks(md, 2000);
    expect(chunks.length).toBeGreaterThanOrEqual(4);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(2000);
      assertBalancedHtml(chunk);
    }
    const words = chunks.join(" ").split(/\s+/);
    expect(words.filter((w) => w === "kata").length).toBe(1200);
  });

  it("splits long code blocks with balanced fences", () => {
    const lines = Array.from({ length: 120 }, (_, i) => `print("halo dunia ${String(i).padStart(3, "0")}")`);
    const md = "```python\n" + lines.join("\n") + "\n```";
    const chunks = renderChunks(md, 400);
    expect(chunks.length).toBeGreaterThan(5);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(400);
      expect(chunk.startsWith('<pre><code class="language-python">')).toBe(true);
      expect(chunk.endsWith("</code></pre>")).toBe(true);
      assertBalancedHtml(chunk);
    }
    const plain = chunks.map(htmlToPlain).join("\n");
    for (const line of lines) expect(plain).toContain(line);
  });

  it("splits a very long single line without losing text", () => {
    const words = Array.from({ length: 1500 }, (_, i) => `kata${i}`);
    const md = "**" + words.join(" ") + "**";
    const chunks = renderChunks(md, 500);
    expect(chunks.length).toBeGreaterThan(5);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(500);
      assertBalancedHtml(chunk);
    }
    const found = chunks
      .map(htmlToPlain)
      .join(" ")
      .split(/\s+/)
      .map((w) => w.replace(/^\*+|\*+$/g, ""));
    for (const word of words) expect(found).toContain(word);
  });

  it("respects utf16 limit for emoji-heavy text", () => {
    const md = "😀".repeat(3000); // 6000 unit UTF-16
    const chunks = renderChunks(md, 4000);
    expect(chunks.length).toBe(2);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(4000);
    expect(chunks.reduce((total, chunk) => total + (chunk.match(/😀/g)?.length ?? 0), 0)).toBe(3000);
  });

  it("clamps limit to telegram max", () => {
    const chunks = renderChunks("a".repeat(9000), 999_999);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(TELEGRAM_MESSAGE_LIMIT);
  });

  it("never exceeds limit with mixed blocks", () => {
    const lines: string[] = [];
    for (let i = 0; i < 60; i += 1) {
      lines.push(`## Bagian ${i}`);
      lines.push(`Paragraf **penting** nomor ${i} dengan \`kode_${i}\` dan [tautan](https://example.com/${i}).`);
      lines.push("");
    }
    const md = lines.join("\n");
    const chunks = renderChunks(md, 600);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(600);
      assertBalancedHtml(chunk);
    }
    const joined = chunks.join("\n");
    for (const i of [0, 17, 59]) {
      expect(joined).toContain(`Bagian ${i}`);
      expect(joined).toContain(`kode_${i}`);
    }
  });

  it("rejects invalid limit", () => {
    expect(() => renderChunks("halo", 0)).toThrow();
    expect(DEFAULT_CHUNK_LIMIT).toBe(4000);
  });
});
