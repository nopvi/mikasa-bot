import { describe, expect, it } from "vitest";

import {
  FileExtractError,
  MAX_TEXT_FILE_CHARS,
  decodeTextFile,
  extractDocxText,
  isDocxFile,
  isTextFile,
  truncateExtractedText,
} from "../src/files";
import { base64ToBytes } from "../src/util";
import { SAMPLE_DOCX_BASE64 } from "./fixtures";

describe("files", () => {
  it("detects supported text and docx files", () => {
    expect(isTextFile("catatan.txt", "text/plain")).toBe(true);
    expect(isTextFile("README.md", "application/octet-stream")).toBe(true);
    expect(isTextFile("data.csv", undefined)).toBe(true);
    expect(isTextFile("config.json", "application/json")).toBe(true);
    expect(isTextFile("tanpa-nama", "text/plain; charset=utf-8")).toBe(true);
    expect(isTextFile("dokumen.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe(false);
    expect(isTextFile("arsip.zip", "application/zip")).toBe(false);

    expect(isDocxFile("surat.docx", undefined)).toBe(true);
    expect(isDocxFile("file.bin", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe(true);
    expect(isDocxFile("surat.doc", "application/msword")).toBe(false);
  });

  it("decodes BOM, UTF-16, and CRLF", () => {
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("a\r\nb\rc")]);
    expect(decodeTextFile(withBom)).toBe("a\nb\nc");
    // BOM + UTF-16LE bytes for "hi"
    const hi = new Uint8Array([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00]);
    expect(decodeTextFile(hi)).toBe("hi");
  });

  it("truncates long text with a marker", () => {
    const text = "a".repeat(MAX_TEXT_FILE_CHARS * 2);
    const result = truncateExtractedText(text);
    expect(result.length).toBeLessThan(text.length);
    expect(result.endsWith("…[isi file dipotong karena terlalu panjang]")).toBe(true);
    expect(truncateExtractedText("  pendek  ")).toBe("pendek");
  });

  it("extracts text from a deflated docx", async () => {
    const text = await extractDocxText(base64ToBytes(SAMPLE_DOCX_BASE64));
    expect(text).toBe("Halo dari DOCX\nBaris kedua & selesai");
  });

  it("rejects invalid or empty docx files", async () => {
    await expect(extractDocxText(new TextEncoder().encode("bukan zip"))).rejects.toBeInstanceOf(
      FileExtractError,
    );
  });
});
