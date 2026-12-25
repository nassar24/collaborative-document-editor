"""Turns uploaded files into editor JSON.

Text files: .txt becomes one paragraph per line, .md adds headings and flat
lists (other Markdown syntax stays as literal text). .docx keeps paragraphs,
headings and bullet/numbered items; character formatting and tables are not
carried over.
"""
import io
import re
import zipfile
from xml.etree import ElementTree as ET

WORD = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
HEADING = re.compile(r"(#{1,6})\s+(.*)")
HEADING_STYLE = re.compile(r"heading\s*(\d)", re.I)
ITEM = {"bulletList": re.compile(r"\s*[-*+]\s+(.*)"), "orderedList": re.compile(r"\s*\d+[.)]\s+(.*)")}


def paragraph(text: str) -> dict:
    return {"type": "paragraph", **({"content": [{"type": "text", "text": text}]} if text else {})}


def heading(level: int, text: str) -> dict:
    return {"type": "heading", "attrs": {"level": level}, "content": [{"type": "text", "text": text}]}


def list_item(text: str) -> dict:
    return {"type": "listItem", "content": [paragraph(text)]}


def to_blocks(text: str, markdown: bool) -> list[dict]:
    lines = text.splitlines()
    if not markdown:
        return [paragraph(line) for line in lines]
    blocks: list[dict] = []
    open_list = None  # the list still collecting items
    for line in lines:
        kind = next((k for k, pattern in ITEM.items() if pattern.match(line)), None)
        if kind:
            if open_list is None or open_list["type"] != kind:
                open_list = {"type": kind, "content": []}
                blocks.append(open_list)
            open_list["content"].append(list_item(ITEM[kind].match(line).group(1)))
            continue
        open_list = None
        if match := HEADING.match(line):
            blocks.append(heading(min(len(match.group(1)), 2), match.group(2)))
        elif line.strip():
            blocks.append(paragraph(line))
    return blocks


def docx_to_blocks(data: bytes) -> list[dict]:
    """Reads word/document.xml from the .docx zip. Raises BadZipFile/KeyError/ParseError on junk."""
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        root = ET.fromstring(archive.read("word/document.xml"))
    blocks: list[dict] = []
    open_list = None
    for node in root.iter(WORD + "p"):
        props = node.find(WORD + "pPr")
        style = props.find(WORD + "pStyle") if props is not None else None
        text = "".join(run.text or "" for run in node.iter(WORD + "t")).strip()
        if props is not None and props.find(WORD + "numPr") is not None:
            if open_list is None:
                open_list = {"type": "bulletList", "content": []}
                blocks.append(open_list)
            open_list["content"].append(list_item(text))
            continue
        open_list = None
        if not text:
            continue
        level = HEADING_STYLE.search(style.get(WORD + "val", "")) if style is not None else None
        blocks.append(heading(min(int(level.group(1)), 2), text) if level else paragraph(text))
    return blocks
