from __future__ import annotations

import io
import zipfile

import pytest

from mikasa.files import (
    DOCX_MIME_TYPE,
    MAX_TEXT_FILE_CHARS,
    FileExtractError,
    decode_text_file,
    extract_docx_text,
    is_docx_file,
    is_text_file,
    truncate_extracted_text,
)


def _docx_bytes(document_xml: str | None = None) -> bytes:
    if document_xml is None:
        document_xml = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            "<w:body>"
            "<w:p><w:r><w:t>Halo dari Word</w:t></w:r></w:p>"
            "<w:p><w:r><w:t>Baris &amp; kedua</w:t><w:tab/><w:t>kolom</w:t><w:br/><w:t>baris baru</w:t></w:r></w:p>"
            "</w:body></w:document>"
        )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("word/document.xml", document_xml)
    return buffer.getvalue()


def test_detects_supported_file_types():
    assert is_text_file("catatan.txt", "text/plain")
    assert is_text_file("README.md", "application/octet-stream")
    assert is_text_file("data.csv", None)
    assert is_text_file("config.json", "application/json")
    assert is_text_file("tanpa-nama", "text/plain; charset=utf-8")
    assert not is_text_file("dokumen.docx", DOCX_MIME_TYPE)
    assert not is_text_file("arsip.zip", "application/zip")
    assert not is_text_file("gambar.png", "image/png")

    assert is_docx_file("surat.docx", None)
    assert is_docx_file("file.bin", DOCX_MIME_TYPE)
    assert not is_docx_file("surat.doc", "application/msword")


def test_decodes_text_files_with_bom_and_newlines():
    assert decode_text_file(b"\xef\xbb\xbfline1\r\nline2\rline3") == "line1\nline2\nline3"
    utf16 = "halo dunia".encode("utf-16")
    assert decode_text_file(utf16) == "halo dunia"


def test_truncates_long_text_with_marker():
    text = "a" * (MAX_TEXT_FILE_CHARS * 2)
    result = truncate_extracted_text(text)
    assert len(result) < len(text)
    assert result.endswith("…[isi file dipotong karena terlalu panjang]")
    assert truncate_extracted_text("  pendek  ") == "pendek"


def test_extracts_docx_paragraphs_tabs_and_breaks():
    text = extract_docx_text(_docx_bytes())
    assert text == "Halo dari Word\nBaris & kedua\tkolom\nbaris baru"


def test_invalid_or_empty_docx_raises_friendly_error():
    with pytest.raises(FileExtractError, match="tidak valid"):
        extract_docx_text(b"bukan zip")

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("other.xml", "<root/>")
    with pytest.raises(FileExtractError, match="tidak valid"):
        extract_docx_text(buffer.getvalue())

    empty_xml = (
        '<?xml version="1.0"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<w:body><w:p/></w:body></w:document>"
    )
    with pytest.raises(FileExtractError, match="kosong"):
        extract_docx_text(_docx_bytes(empty_xml))
