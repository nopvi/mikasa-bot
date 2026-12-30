"""Ekstraksi teks dari file dokumen yang didukung Mikasa."""

from __future__ import annotations

import io
import zipfile
import xml.etree.ElementTree as ET

MAX_TEXT_FILE_CHARS = 40_000
MAX_DOCX_XML_BYTES = 10 * 1024 * 1024

TEXT_EXTENSIONS = frozenset(
    {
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
    }
)

TEXT_MIME_TYPES = frozenset(
    {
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
    }
)

DOCX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
_W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
_W = "{" + _W_NS + "}"


class FileExtractError(ValueError):
    """Pesan ramah pengguna saat file gagal diekstrak."""


def _clean_file_name(filename: str | None) -> str:
    return (filename or "").strip()


def _normalize_mime(mime_type: str | None) -> str:
    return (mime_type or "").split(";", 1)[0].strip().lower()


def is_docx_file(filename: str | None, mime_type: str | None) -> bool:
    name = _clean_file_name(filename).lower()
    return name.endswith(".docx") or _normalize_mime(mime_type) == DOCX_MIME_TYPE


def is_text_file(filename: str | None, mime_type: str | None) -> bool:
    if is_docx_file(filename, mime_type):
        return False
    mime = _normalize_mime(mime_type)
    if mime.startswith("text/") or mime in TEXT_MIME_TYPES:
        return True
    name = _clean_file_name(filename).lower()
    if "." not in name:
        return False
    extension = "." + name.rsplit(".", 1)[-1]
    return extension in TEXT_EXTENSIONS


def decode_text_file(data: bytes) -> str:
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        text = data.decode("utf-16", errors="replace")
    else:
        text = data.decode("utf-8-sig", errors="replace")
    return text.replace("\r\n", "\n").replace("\r", "\n")


def truncate_extracted_text(text: str, limit: int = MAX_TEXT_FILE_CHARS) -> str:
    text = text.strip()
    if len(text) <= limit:
        return text
    return text[:limit].rstrip() + "\n…[isi file dipotong karena terlalu panjang]"


def extract_docx_text(data: bytes) -> str:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            try:
                info = archive.getinfo("word/document.xml")
            except KeyError as exc:
                raise FileExtractError("Dokumen Word (.docx) tidak valid atau rusak.") from exc
            if info.file_size > MAX_DOCX_XML_BYTES:
                raise FileExtractError("Dokumen Word terlalu besar untuk diproses.")
            xml_data = archive.read(info)
    except FileExtractError:
        raise
    except (zipfile.BadZipFile, zipfile.LargeZipFile, OSError, RuntimeError, ValueError) as exc:
        raise FileExtractError("Dokumen Word (.docx) tidak valid atau rusak.") from exc

    try:
        root = ET.fromstring(xml_data)
    except ET.ParseError as exc:
        raise FileExtractError("Dokumen Word (.docx) tidak valid atau rusak.") from exc

    paragraphs: list[str] = []
    for paragraph in root.iter(_W + "p"):
        parts: list[str] = []
        for element in paragraph.iter():
            if element.tag == _W + "t" and element.text:
                parts.append(element.text)
            elif element.tag == _W + "tab":
                parts.append("\t")
            elif element.tag in (_W + "br", _W + "cr"):
                parts.append("\n")
        line = "".join(parts)
        if line:
            paragraphs.append(line)

    text = "\n".join(paragraphs).strip()
    if not text:
        raise FileExtractError("Dokumen Word kosong atau tidak berisi teks yang bisa dibaca.")
    return text
