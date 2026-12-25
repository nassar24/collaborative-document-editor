"""Serialises stored editor JSON to Markdown for the export endpoint.

The supported node set is small on purpose (it is the same set the editor can
produce). Underline has no Markdown equivalent, so it is written as inline HTML
`<u>…</u>`. Anything unexpected is skipped rather than raising, so an export
can never fail just because a document contains an old or unusual node.
"""


def _inline(nodes: list[dict] | None) -> str:
    parts: list[str] = []
    for node in nodes or []:
        if node.get("type") != "text":
            continue
        text = node.get("text", "")
        marks = {mark.get("type") for mark in node.get("marks") or []}
        if "bold" in marks:
            text = f"**{text}**"
        if "italic" in marks:
            text = f"*{text}*"
        if "underline" in marks:
            text = f"<u>{text}</u>"
        parts.append(text)
    return "".join(parts)


def _item_text(item: dict) -> str:
    paragraphs = [ _inline(block.get("content")) for block in item.get("content") or [] if block.get("type") == "paragraph"]
    return " ".join(part for part in paragraphs if part)


def to_markdown(document: dict, title: str = "") -> str:
    """`document` is the stored {"type":"doc","content":[…]}; `title` is the document's title."""
    blocks = document.get("content") or []
    lines: list[str] = []

    first = blocks[0] if blocks else None
    first_is_title = (
        first is not None
        and first.get("type") == "heading"
        and (first.get("attrs") or {}).get("level") == 1
        and _inline(first.get("content")).strip() == title.strip()
    )
    if title.strip() and not first_is_title:
        lines += [f"# {title.strip()}", ""]

    for block in blocks:
        kind = block.get("type")
        if kind == "heading":
            level = (block.get("attrs") or {}).get("level", 1)
            lines.append(f"{'#' * int(level)} {_inline(block.get('content'))}")
        elif kind == "paragraph":
            lines.append(_inline(block.get("content")))
        elif kind in ("bulletList", "orderedList"):
            start = int((block.get("attrs") or {}).get("start", 1)) if kind == "orderedList" else 1
            for offset, item in enumerate(block.get("content") or []):
                prefix = "- " if kind == "bulletList" else f"{start + offset}. "
                lines.append(prefix + _item_text(item))
        else:
            continue
        lines.append("")

    text = "\n".join(lines).strip()
    return (text + "\n") if text else ""
