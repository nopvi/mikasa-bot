// Ekstraksi teks dari file dokumen yang didukung Mikasa (file teks & .docx).

export const MAX_TEXT_FILE_CHARS = 40_000;
export const MAX_DOCX_XML_BYTES = 10 * 1024 * 1024;
export const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export const TEXT_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".markdown",
  ".csv",
  ".tsv",
  ".json",
  ".jsonl",
  ".ndjson",
  ".xml",
  ".yaml",
  ".yml",
  ".toml",
  ".ini",
  ".cfg",
  ".conf",
  ".log",
  ".py",
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".html",
  ".htm",
  ".css",
  ".scss",
  ".sql",
  ".sh",
  ".bash",
  ".zsh",
  ".java",
  ".c",
  ".h",
  ".cpp",
  ".hpp",
  ".cc",
  ".cs",
  ".go",
  ".rs",
  ".rb",
  ".php",
  ".kt",
  ".kts",
  ".swift",
  ".lua",
  ".r",
  ".dart",
  ".vue",
  ".svelte",
  ".properties",
  ".bat",
  ".ps1",
  ".env",
]);

export const TEXT_MIME_TYPES = new Set([
  "application/json",
  "application/ld+json",
  "application/x-ndjson",
  "application/xml",
  "application/xhtml+xml",
  "application/yaml",
  "application/x-yaml",
  "application/toml",
  "application/javascript",
  "application/x-javascript",
  "application/x-sh",
  "application/x-shellscript",
  "application/sql",
  "application/csv",
]);

export class FileExtractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FileExtractError";
  }
}

function normalizeMime(mimeType: string | undefined): string {
  return (mimeType ?? "").split(";", 1)[0].trim().toLowerCase();
}

function cleanFileName(fileName: string | undefined): string {
  return (fileName ?? "").trim();
}

export function isDocxFile(fileName: string | undefined, mimeType: string | undefined): boolean {
  return (
    cleanFileName(fileName).toLowerCase().endsWith(".docx") ||
    normalizeMime(mimeType) === DOCX_MIME_TYPE
  );
}

export function isTextFile(fileName: string | undefined, mimeType: string | undefined): boolean {
  if (isDocxFile(fileName, mimeType)) return false;
  const mime = normalizeMime(mimeType);
  if (mime.startsWith("text/") || TEXT_MIME_TYPES.has(mime)) return true;
  const name = cleanFileName(fileName).toLowerCase();
  const dot = name.lastIndexOf(".");
  if (dot < 0) return false;
  return TEXT_EXTENSIONS.has(name.slice(dot));
}

export function decodeTextFile(data: Uint8Array): string {
  let text: string;
  if (data.length >= 2 && data[0] === 0xff && data[1] === 0xfe) {
    text = new TextDecoder("utf-16le").decode(data);
  } else if (data.length >= 2 && data[0] === 0xfe && data[1] === 0xff) {
    text = new TextDecoder("utf-16be").decode(data);
  } else {
    text = new TextDecoder("utf-8").decode(data);
  }
  return text.replace(/\r\n?/g, "\n");
}

export function truncateExtractedText(text: string, limit = MAX_TEXT_FILE_CHARS): string {
  const trimmed = text.trim();
  if (trimmed.length <= limit) return trimmed;
  return `${trimmed.slice(0, limit).trimEnd()}\n…[isi file dipotong karena terlalu panjang]`;
}

function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (match, entity: string) => {
    switch (entity) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      case "apos":
        return "'";
      default: {
        const code = entity.startsWith("#x") || entity.startsWith("#X")
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);
        if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
          return String.fromCodePoint(code);
        }
        return match;
      }
    }
  });
}

function extractDocxXmlText(xml: string): string {
  const paragraphs: string[] = [];
  const paragraphRe = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
  const tokenRe =
    /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>/g;

  let paragraphMatch: RegExpExecArray | null;
  while ((paragraphMatch = paragraphRe.exec(xml)) !== null) {
    const inner = paragraphMatch[1];
    let line = "";
    let tokenMatch: RegExpExecArray | null;
    while ((tokenMatch = tokenRe.exec(inner)) !== null) {
      if (tokenMatch[1] !== undefined) {
        line += decodeXmlEntities(tokenMatch[1]);
      } else if (tokenMatch[0].startsWith("<w:tab")) {
        line += "\t";
      } else {
        line += "\n";
      }
    }
    if (line) paragraphs.push(line);
  }
  return paragraphs.join("\n").trim();
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  });
  const reader = input.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_DOCX_XML_BYTES) {
        throw new FileExtractError("Dokumen Word terlalu besar untuk diproses.");
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof FileExtractError) throw err;
    throw new FileExtractError("Dokumen Word (.docx) tidak valid atau rusak.");
  } finally {
    reader.releaseLock();
  }

  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function invalidDocx(): FileExtractError {
  return new FileExtractError("Dokumen Word (.docx) tidak valid atau rusak.");
}

export async function extractDocxText(data: Uint8Array): Promise<string> {
  if (data.byteLength < 22) throw invalidDocx();
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let eocdOffset = -1;
  const minOffset = Math.max(0, data.byteLength - 22 - 0xffff);
  for (let offset = data.byteLength - 22; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      eocdOffset = offset;
      break;
    }
  }
  if (eocdOffset < 0) throw invalidDocx();

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);
  if (centralDirOffset >= data.byteLength) throw invalidDocx();

  const decoder = new TextDecoder("utf-8");
  let offset = centralDirOffset;
  for (let index = 0; index < totalEntries; index += 1) {
    if (offset + 46 > data.byteLength || view.getUint32(offset, true) !== 0x02014b50) {
      throw invalidDocx();
    }
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const nameEnd = offset + 46 + nameLength;
    if (nameEnd > data.byteLength) throw invalidDocx();
    const entryName = decoder.decode(data.subarray(offset + 46, nameEnd));
    offset = nameEnd + extraLength + commentLength;

    if (entryName !== "word/document.xml") continue;

    if (uncompressedSize > MAX_DOCX_XML_BYTES) {
      throw new FileExtractError("Dokumen Word terlalu besar untuk diproses.");
    }
    if (localOffset + 30 > data.byteLength || view.getUint32(localOffset, true) !== 0x04034b50) {
      throw invalidDocx();
    }
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > data.byteLength) throw invalidDocx();
    const compressed = data.subarray(dataStart, dataEnd);

    let xmlBytes: Uint8Array;
    if (method === 0) {
      xmlBytes = compressed;
    } else if (method === 8) {
      xmlBytes = await inflateRaw(compressed);
    } else {
      throw invalidDocx();
    }
    if (xmlBytes.byteLength > MAX_DOCX_XML_BYTES) {
      throw new FileExtractError("Dokumen Word terlalu besar untuk diproses.");
    }
    const text = extractDocxXmlText(decoder.decode(xmlBytes));
    if (!text) {
      throw new FileExtractError("Dokumen Word kosong atau tidak berisi teks yang bisa dibaca.");
    }
    return text;
  }

  throw invalidDocx();
}
