import json
import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

import psycopg
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.staticfiles import StaticFiles
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError
from typing_extensions import Annotated

from db import USERS, connect, init_db
from importer import to_blocks

STATIC_DIR = Path(__file__).parent / "static"
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Mark(Strict):
    type: Literal["bold", "italic", "underline"]


class Text(Strict):
    type: Literal["text"]
    text: str = Field(min_length=1, max_length=20_000)
    marks: list[Mark] = []


class Paragraph(Strict):
    type: Literal["paragraph"]
    content: list[Text] = []


class Level(Strict):
    level: Literal[1, 2]


class Heading(Strict):
    type: Literal["heading"]
    attrs: Level
    content: list[Text] = []


class ListItem(Strict):
    type: Literal["listItem"]
    content: list["Block"]


class BulletList(Strict):
    type: Literal["bulletList"]
    content: list[ListItem]


class Numbering(Strict):
    start: int = 1
    type: str | None = None


class OrderedList(Strict):
    type: Literal["orderedList"]
    attrs: Numbering = Numbering()
    content: list[ListItem]


Block = Paragraph | Heading | BulletList | OrderedList
ListItem.model_rebuild()


class Doc(Strict):
    type: Literal["doc"]
    content: list[Block] = Field(max_length=2_000)


class Save(Strict):
    title: Title
    content: Doc
    version: int


class Import(Strict):
    filename: str = Field(max_length=255)
    text: str


class Share(Strict):
    username: str


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


app = FastAPI(lifespan=lifespan)


def current_user(x_user: str = Header(default="")) -> str:
    if x_user not in USERS:
        raise HTTPException(401, "Unknown user")
    return x_user


def accessible_document(doc_id: int, user: str = Depends(current_user)) -> dict:
    """The owner or a shared user. Strangers get 404, so they cannot tell it exists."""
    with connect() as conn:
        row = conn.execute(
            "SELECT id, owner, title, content, version, "
            "ARRAY(SELECT username FROM shares WHERE document_id = d.id ORDER BY username) AS shared_with "
            "FROM documents d WHERE id = %s",
            (doc_id,),
        ).fetchone()
    if row is None or user not in (row["owner"], *row["shared_with"]):
        raise HTTPException(404, "Document not found")
    return row


@app.get("/health")
def health() -> dict[str, str]:
    try:
        with connect() as conn:
            conn.execute("SELECT 1")
    except psycopg.Error:
        logging.exception("Health check failed")
        raise HTTPException(503, "Database unreachable")
    return {"status": "ok", "database": "ok"}


@app.get("/api/documents")
def list_documents(user: str = Depends(current_user)) -> list[dict]:
    with connect() as conn:
        return conn.execute(
            "SELECT id, title, owner FROM documents d WHERE owner = %s "
            "OR EXISTS (SELECT 1 FROM shares WHERE document_id = d.id AND username = %s) "
            "ORDER BY updated_at DESC",
            (user, user),
        ).fetchall()


@app.post("/api/documents", status_code=201)
def create_document(user: str = Depends(current_user)) -> dict:
    empty = {"type": "doc", "content": []}
    with connect() as conn:
        row = conn.execute(
            "INSERT INTO documents (owner, title, content) VALUES (%s, %s, %s) "
            "RETURNING id, owner, title, content, version",
            (user, "Untitled", Jsonb(empty)),
        ).fetchone()
    return {**row, "shared_with": []}


@app.post("/api/documents/import", status_code=201)
def import_document(body: Import, user: str = Depends(current_user)) -> dict:
    name = Path(body.filename)
    if name.suffix.lower() not in (".txt", ".md"):
        raise HTTPException(415, "Only .txt and .md files can be imported")
    if len(body.text.encode(errors="replace")) > 100_000:
        raise HTTPException(413, "File is too large (limit 100 KB)")
    if "\x00" in body.text:
        raise HTTPException(422, "This does not look like a text file")
    blocks = to_blocks(body.text.removeprefix("\ufeff"), name.suffix.lower() == ".md")
    try:
        content = Doc.model_validate({"type": "doc", "content": blocks}).model_dump(exclude_unset=True)
    except ValidationError:
        raise HTTPException(422, "File has over 2,000 blocks or a line over 20,000 characters")
    with connect() as conn:
        row = conn.execute(
            "INSERT INTO documents (owner, title, content) VALUES (%s, %s, %s) "
            "RETURNING id, owner, title, content, version",
            (user, name.stem.strip()[:120] or "Untitled", Jsonb(content)),
        ).fetchone()
    return {**row, "shared_with": []}


@app.get("/api/documents/{doc_id}")
def read_document(document: dict = Depends(accessible_document)) -> dict:
    return document


@app.put("/api/documents/{doc_id}")
def save_document(
    body: Save, user: str = Depends(current_user), document: dict = Depends(accessible_document)
) -> dict:
    # A stale title is a conflict (409 below), not a rename attempt.
    is_rename = body.version == document["version"] and body.title != document["title"]
    if is_rename and user != document["owner"]:
        raise HTTPException(403, "Only the owner can rename this document")
    content = body.content.model_dump(exclude_unset=True)
    if len(json.dumps(content)) > 500_000:
        raise HTTPException(413, "Document is too large (limit 500 KB)")
    with connect() as conn:
        row = conn.execute(
            "UPDATE documents SET title = %s, content = %s, version = version + 1, updated_at = now() "
            "WHERE id = %s AND version = %s RETURNING version",
            (body.title, Jsonb(content), document["id"], body.version),
        ).fetchone()
    if row is None:
        raise HTTPException(409, "A newer version exists. Copy your text, then reopen the document.")
    return row


@app.post("/api/documents/{doc_id}/shares")
def share_document(
    body: Share, user: str = Depends(current_user), document: dict = Depends(accessible_document)
) -> dict:
    if user != document["owner"]:
        raise HTTPException(403, "Only the owner can share this document")
    if body.username not in USERS:
        raise HTTPException(422, "Unknown user")
    if body.username == user:
        raise HTTPException(422, "You already own this document")
    with connect() as conn:
        conn.execute(
            "INSERT INTO shares VALUES (%s, %s) ON CONFLICT DO NOTHING", (document["id"], body.username)
        )
    return {"shared_with": sorted({*document["shared_with"], body.username})}


# Mounted last so API routes take priority over the React build.
if STATIC_DIR.is_dir():
    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True))
