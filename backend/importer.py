"""Turns .txt or .md text into editor JSON. Only headings and flat lists are read from Markdown."""
import re

HEADING = re.compile(r"(#{1,6})\s+(.*)")
ITEM = {"bulletList": re.compile(r"\s*[-*+]\s+(.*)"), "orderedList": re.compile(r"\s*\d+[.)]\s+(.*)")}


def paragraph(text: str) -> dict:
    return {"type": "paragraph", **({"content": [{"type": "text", "text": text}]} if text else {})}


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
            item = paragraph(ITEM[kind].match(line).group(1))
            open_list["content"].append({"type": "listItem", "content": [item]})
            continue
        open_list = None
        if heading := HEADING.match(line):
            level = min(len(heading.group(1)), 2)
            blocks.append({**paragraph(heading.group(2)), "type": "heading", "attrs": {"level": level}})
        elif line.strip():
            blocks.append(paragraph(line))
    return blocks
