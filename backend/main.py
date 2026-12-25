import io
import json
import logging
import re
import zipfile
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal
from urllib.parse import quote
from xml.etree import ElementTree

import psycopg
from fastapi import Depends, FastAPI, File, Header, HTTPException, Response, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError
from typing_extensions import Annotated

from db import USERS, connect, init_db
from importer import docx_to_blocks, to_blocks
from markdown import to_markdown

STATIC_DIR = Path(__file__).parent / "static"
MAX_UPLOAD = 100_000
ALLOWED_IMPORTS = (".txt", ".md", ".docx")
HISTORY_LIMIT = 50  # snapshots kept per document; older ones are pruned on save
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


class Share(Strict):
    username: str
    role: Literal["viewer", "editor"] = "editor"


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


app = FastAPI(lifespan=lifespan)


# --- live presence ---------------------------------------------------------
# Single-process hub: Railway runs one uvicorn worker, so an in-memory room map
# is enough. Swapping this for Redis pub/sub would be the first step to scale.
class Hub:
    def __init__(self) -> None:
        self.rooms: dict[int, dict[WebSocket, tuple[str, str]]] = {}

    def peers(self, doc_id: int) -> list[dict]:
        return [{"user": user, "client": client} for _, (user, client) in self.rooms.get(doc_id, {}).items()]

    async def send(self, ws: WebSocket, payload: dict) -> None:
        try:
            await ws.send_json(payload)
        except Exception:  # the socket is going away; cleanup happens in the handler
            pass

    async def broadcast(self, doc_id: int, payload: dict, exclude_client: str = "") -> None:
        for ws, (_, client) in list(self.rooms.get(doc_id, {}).items()):
            if client != exclude_client:
                await self.send(ws, payload)

    async def announce(self, doc_id: int) -> None:
        await self.broadcast(doc_id, {"type": "presence", "peers": self.peers(doc_id)})


hub = Hub()


def current_user(x_user: str = Header(default="")) -> str:
    if x_user not in USERS:
        raise HTTPException(401, "Unknown user")
    return x_user


def document_access(doc_id: int, user: str) -> dict | None:
    """The document plus the caller's role, or None when they may not see it.

    The owner has full control; a shared user has the role on their share row
    (editor or viewer). Strangers get None so routes can answer 404 and avoid
    leaking whether a document exists.
    """
    with connect() as conn:
        row = conn.execute(
            "SELECT id, owner, title, content, version, updated_at FROM documents WHERE id = %s",
            (doc_id,),
        ).fetchone()
        if row is None:
            return None
        shares = conn.execute(
            "SELECT username, role FROM shares WHERE document_id = %s ORDER BY username", (doc_id,)
        ).fetchall()
    if user == row["owner"]:
        role = "owner"
    else:
        share = next((s for s in shares if s["username"] == user), None)
        if share is None:
            return None
        role = share["role"]
    return {**row, "role": role, "shared_with": shares}


def accessible_document(doc_id: int, user: str = Depends(current_user)) -> dict:
    document = document_access(doc_id, user)
    if document is None:
        raise HTTPException(404, "Document not found")
    return document


def require_owner(document: dict, user: str) -> None:
    if document["owner"] != user:
        raise HTTPException(403, "Only the owner can do that")


def snapshot(conn: psycopg.Connection, doc_id: int, version: int, title: str, content: dict, user: str) -> None:
    """Records one saved state and keeps the newest HISTORY_LIMIT snapshots."""
    conn.execute(
        "INSERT INTO document_versions (document_id, version, title, content, saved_by) "
        "VALUES (%s, %s, %s, %s, %s) ON CONFLICT DO NOTHING",
        (doc_id, version, title, Jsonb(content), user),
    )
    conn.execute(
        "DELETE FROM document_versions WHERE document_id = %s AND version <= %s",
        (doc_id, version - HISTORY_LIMIT),
    )


# --- routes ----------------------------------------------------------------


@app.get("/health")
def health() -> dict[str, str]:
    try:
        with connect() as conn:
            conn.execute("SELECT 1")
    except psycopg.Error:
        logging.exception("Health check failed")
        raise HTTPException(503, "Database unreachable")
    return {"status": "ok", "database": "ok"}


@app.get("/api/users")
def list_users() -> list[str]:
    """The seeded accounts, so the UI never hardcodes them."""
    return list(USERS)


@app.get("/api/documents")
def list_documents(user: str = Depends(current_user)) -> list[dict]:
    with connect() as conn:
        return conn.execute(
            "SELECT d.id, d.title, d.owner, d.updated_at, "
            "CASE WHEN d.owner = %s THEN 'owner' ELSE s.role END AS role "
            "FROM documents d LEFT JOIN shares s ON s.document_id = d.id AND s.username = %s "
            "WHERE d.owner = %s OR s.username IS NOT NULL "
            "ORDER BY d.updated_at DESC",
            (user, user, user),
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
        snapshot(conn, row["id"], row["version"], row["title"], row["content"], user)
    return {**row, "role": "owner", "shared_with": []}


@app.post("/api/documents/import", status_code=201)
async def import_document(file: UploadFile = File(...), user: str = Depends(current_user)) -> dict:
    """.txt, .md and .docx become a new editable document owned by the uploader."""
    name = Path(file.filename or "")
    suffix = name.suffix.lower()
    if suffix not in ALLOWED_IMPORTS:
        raise HTTPException(415, "Only .txt, .md and .docx files can be imported")
    data = await file.read(MAX_UPLOAD + 1)
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "File is too large (limit 100 KB)")
    try:
        if suffix == ".docx":
            blocks = docx_to_blocks(data)
        else:
            if b"\x00" in data:
                raise HTTPException(422, "This does not look like a text file")
            try:
                text = data.decode("utf-8-sig")
            except UnicodeDecodeError:
                raise HTTPException(422, "File must be UTF-8 text")
            blocks = to_blocks(text, markdown=suffix == ".md")
    except (zipfile.BadZipFile, KeyError, ElementTree.ParseError):
        raise HTTPException(422, "This does not look like a valid .docx file")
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
        snapshot(conn, row["id"], row["version"], row["title"], row["content"], user)
    return {**row, "role": "owner", "shared_with": []}


@app.get("/api/documents/{doc_id}")
def read_document(document: dict = Depends(accessible_document)) -> dict:
    return document


@app.put("/api/documents/{doc_id}")
async def save_document(
    body: Save,
    user: str = Depends(current_user),
    x_client: str = Header(default=""),
    document: dict = Depends(accessible_document),
) -> dict:
    if document["role"] == "viewer":
        raise HTTPException(403, "You have view-only access to this document")
    # A stale title is a conflict (409 below), not a rename attempt.
    is_rename = body.version == document["version"] and body.title != document["title"]
    if is_rename and document["role"] != "owner":
        raise HTTPException(403, "Only the owner can rename this document")
    content = body.content.model_dump(exclude_unset=True)
    if len(json.dumps(content)) > 500_000:
        raise HTTPException(413, "Document is too large (limit 500 KB)")
    with connect() as conn:
        row = conn.execute(
            "UPDATE documents SET title = %s, content = %s, version = version + 1, updated_at = now() "
            "WHERE id = %s AND version = %s RETURNING version, updated_at",
            (body.title, Jsonb(content), document["id"], body.version),
        ).fetchone()
        if row is not None:
            snapshot(conn, document["id"], row["version"], body.title, content, user)
    if row is None:
        raise HTTPException(409, "A newer version exists. Copy your text, then reopen the document.")
    await hub.broadcast(
        document["id"],
        {"type": "updated", "version": row["version"], "title": body.title, "content": content, "by": user},
        exclude_client=x_client,
    )
    return row


@app.delete("/api/documents/{doc_id}", status_code=204)
async def delete_document(user: str = Depends(current_user), document: dict = Depends(accessible_document)):
    require_owner(document, user)
    with connect() as conn:
        conn.execute("DELETE FROM documents WHERE id = %s", (document["id"],))
    await hub.broadcast(document["id"], {"type": "deleted", "by": user})
    for ws in list(hub.rooms.get(document["id"], {}).keys()):
        await ws.close(code=4404)
    hub.rooms.pop(document["id"], None)


@app.post("/api/documents/{doc_id}/shares")
async def share_document(
    body: Share, user: str = Depends(current_user), document: dict = Depends(accessible_document)
) -> dict:
    """Grant access, or change the role of someone who already has it."""
    require_owner(document, user)
    if body.username not in USERS:
        raise HTTPException(422, "Unknown user")
    if body.username == user:
        raise HTTPException(422, "You already own this document")
    with connect() as conn:
        conn.execute(
            "INSERT INTO shares (document_id, username, role) VALUES (%s, %s, %s) "
            "ON CONFLICT (document_id, username) DO UPDATE SET role = EXCLUDED.role",
            (document["id"], body.username, body.role),
        )
        shares = conn.execute(
            "SELECT username, role FROM shares WHERE document_id = %s ORDER BY username", (document["id"],)
        ).fetchall()
    await hub.broadcast(document["id"], {"type": "access", "shared_with": shares})
    return {"shared_with": shares}


@app.delete("/api/documents/{doc_id}/shares/{username}")
async def revoke_share(
    username: str, user: str = Depends(current_user), document: dict = Depends(accessible_document)
) -> dict:
    require_owner(document, user)
    with connect() as conn:
        conn.execute("DELETE FROM shares WHERE document_id = %s AND username = %s", (document["id"], username))
        shares = conn.execute(
            "SELECT username, role FROM shares WHERE document_id = %s ORDER BY username", (document["id"],)
        ).fetchall()
    await hub.broadcast(document["id"], {"type": "access", "shared_with": shares})
    return {"shared_with": shares}


# --- history and export ----------------------------------------------------
# Both are read-only views of what is already stored, so viewers and editors
# can use them too. Restoring a version is a normal PUT with that version's
# content, which means it becomes a new version and still goes through the
# permission check and the version-conflict rule.


@app.get("/api/documents/{doc_id}/versions")
def list_versions(document: dict = Depends(accessible_document)) -> list[dict]:
    with connect() as conn:
        return conn.execute(
            "SELECT version, title, saved_by, saved_at FROM document_versions "
            "WHERE document_id = %s ORDER BY version DESC",
            (document["id"],),
        ).fetchall()


@app.get("/api/documents/{doc_id}/versions/{version}")
def read_version(version: int, document: dict = Depends(accessible_document)) -> dict:
    with connect() as conn:
        row = conn.execute(
            "SELECT version, title, content, saved_by, saved_at FROM document_versions "
            "WHERE document_id = %s AND version = %s",
            (document["id"], version),
        ).fetchone()
    if row is None:
        raise HTTPException(404, "Version not found")
    return row


@app.get("/api/documents/{doc_id}/export")
def export_markdown(document: dict = Depends(accessible_document)) -> Response:
    markdown = to_markdown(document["content"], document["title"])
    stem = re.sub(r"[^A-Za-z0-9._-]+", "-", document["title"]).strip("-.")[:80] or "document"
    utf8_name = quote(f"{document['title']}.md")
    headers = {"Content-Disposition": f"attachment; filename=\"{stem}.md\"; filename*=UTF-8''{utf8_name}"}
    return Response(markdown, media_type="text/markdown; charset=utf-8", headers=headers)


# --- websocket -------------------------------------------------------------
# The socket only carries presence and "someone saved" notifications. Saves
# still go through PUT, so version conflicts stay a plain HTTP response.


@app.websocket("/api/documents/{doc_id}/ws")
async def document_socket(ws: WebSocket, doc_id: int, user: str = "", client: str = "") -> None:
    if user not in USERS or document_access(doc_id, user) is None:
        await ws.close(code=4404)
        return
    await ws.accept()
    room = hub.rooms.setdefault(doc_id, {})
    room[ws] = (user, client or str(id(ws)))
    await hub.announce(doc_id)
    try:
        while True:
            await ws.receive_text()  # clients only send keepalives; ignore content
    except WebSocketDisconnect:
        pass
    finally:
        room.pop(ws, None)
        if room:
            await hub.announce(doc_id)
        else:
            hub.rooms.pop(doc_id, None)


# Mounted last so API routes take priority over the React build.
if STATIC_DIR.is_dir():
    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True))
