# Docs — a lightweight collaborative document editor

A small full-stack document editor built for the Ajaia product-engineering assignment:
create a document, write with rich text, import a file, share it with another person as an
editor or a viewer, and watch their changes land live.

- **Live app:** <https://collaborative-document-editor-production-7d50970a.up.railway.app/>
- **Source:** <https://github.com/nassar24/collaborative-document-editor>
- **Stack:** React 19 + Vite + Tiptap (ProseMirror) · FastAPI · Postgres (Neon) · one Docker service on Railway

| Editor | Sharing |
| --- | --- |
| ![Editor with presence](docs/screenshots/01-editor.png) | ![Share dialog](docs/screenshots/02-sharing.png) |
| **Version history** | **View-only access** |
| ![Version history dialog](docs/screenshots/05-history.png) | ![Read-only view](docs/screenshots/03-viewer.png) |
| **Phone width** | |
| ![Mobile layout](docs/screenshots/04-mobile.png) | |

## Try it in two minutes

The login is mocked with a user switcher (bottom of the sidebar). Three seeded accounts:
**alice**, **bob**, **carol**. No passwords. Anyone can claim to be any of them — this is a
deliberate scope cut, not an oversight (see [ARCHITECTURE.md](ARCHITECTURE.md#auth)).

1. Open the live URL. You are **alice**.
2. Click **New document**, give it a title, type something. Use **B**, *I*, <u>U</u>, H1/H2 and
   the list buttons in the toolbar. The badge next to the title switches to **Saving…** and
   then **Saved** on its own — there is no Save button. Reload; the document is still there.
3. Click **Share**, add **bob** as *View only* and **carol** as *Can edit*. Change bob's role
   from the dropdown later; remove him with the ×.
4. Open the same URL in a second tab, switch that tab to **bob**. Open the shared document: it
   is read-only (banner, disabled toolbar, empty `contenteditable`). In alice's tab the top bar
   now shows **bob is here**. Type in alice's tab; within about a second bob's tab shows the
   new text without reloading.
5. In the second tab switch to **carol** (an editor): she can type, but the title is read-only
   and there is no Share or Delete button. Press Ctrl+S in two tabs at once to see the conflict
   handling.
6. **Import file** (sidebar, empty state, or drag a file anywhere onto the page) accepts
   `.txt`, `.md` and `.docx` up to 100 KB and turns the file into a new document.
7. Switch to **carol** and open a document alice never shared — it is not there, and asking
   the API for it returns 404.
8. Click the **clock** icon in the top bar. Every autosave is a version: pick an older one to
   preview it, then **Restore vN** — the current text comes back as a *new* version on top, so
   nothing is erased. A viewer can browse history but gets no Restore button.
9. Click the **download** icon to save the document as Markdown (`.md`) using the document
   title as the filename.

## What is in the product

| Area | What works |
| --- | --- |
| Documents | Create, rename, edit, delete, search the sidebar, reopen. Autosave 1.2 s after the last keystroke, plus Ctrl/Cmd+S. |
| Rich text | Bold, italic, underline, H1, H2, bulleted and numbered lists, undo/redo. Stored as ProseMirror/Tiptap JSON, not HTML. |
| Version history | Every save is snapshotted (author + timestamp, newest 50 kept per document). Preview any version, restore it as a new version. Viewers can read history; only owners and editors can restore. |
| Export | One click downloads the current document as Markdown (`#` headings, lists, `**bold**`, `*italic*`, `<u>underline</u>`). The document title becomes an H1 if the text does not already start with it. |
| Import | `.txt`, `.md` (headings + flat lists), `.docx` (paragraphs, headings, numbered/bulleted items) up to 100 KB. Upload button, empty-state button, or drag-and-drop. Limits are shown in the UI. |
| Sharing | Owner grants **editor** or **viewer** access to another seeded user, changes the role, or revokes it. "My documents" vs "Shared with me" lists. |
| Permissions | Enforced on the server for every route, not in the UI. See the matrix below. |
| Persistence | Postgres (`documents`, `shares`, `users`). Optimistic concurrency via a `version` column: a stale save gets `409`, never overwrites. |
| Live collaboration | A WebSocket per open document carries presence ("bob is here"), pushes saves to every other tab, and notifies about role changes and deletes. |
| Robustness | Strict server-side content schema, size caps, clear error copy, toasts, unsaved-changes guard, connection-loss tolerant autosave with retry. |

### Roles

| Action | Owner | Editor | Viewer | Stranger |
| --- | :---: | :---: | :---: | :---: |
| See the document in lists | ✅ | ✅ | ✅ | ❌ |
| Read content | ✅ | ✅ | ✅ | 404 |
| Edit / save content | ✅ | ✅ | 403 | 404 |
| Rename | ✅ | 403 | 403 | 404 |
| Share, change roles, revoke | ✅ | 403 | 403 | 404 |
| Delete | ✅ | 403 | 403 | 404 |

Strangers get **404** rather than 403 so the API does not leak whether a document exists.

### File-import limits

- Types: `.txt`, `.md`, `.docx`. Anything else is rejected client-side and server-side with `415`.
- Size: 100 KB per file (`413` above that), 2,000 blocks and 20,000 characters per text block.
- `.txt`: one paragraph per line. `.md`: `#`/`##` headings and `-`/`1.` lists; other Markdown
  (bold markers, links, tables, nested lists) is kept as literal text. `.docx`: paragraphs,
  Heading 1/2 styles, bulleted/numbered lists; character formatting, tables and images are not
  preserved. Every import becomes a **new** document; it is not merged into an open draft.
- Export is Markdown only. Underline has no Markdown syntax, so it is written as inline HTML
  (`<u>…</u>`). Export includes the current title; it does not include history or comments
  (there are none).

## Run it locally

Requirements: Python 3.11+ and Node 20+. For the database either Docker, or any local Postgres,
or a free Neon project.

### Option A — two terminals (what I used while developing)

```bash
# 1. Database: pick one
docker run --rm -d --name docs-db -p 5432:5432 \
  -e POSTGRES_USER=docs -e POSTGRES_PASSWORD=docs -e POSTGRES_DB=docs postgres:16-alpine
# ...or use a Neon connection string that includes ?sslmode=require

# 2. API on http://localhost:8000
cd backend
python -m venv .venv && . .venv/Scripts/activate    # Windows: .venv\Scripts\activate
pip install -r requirements.txt
export DATABASE_URL="postgresql://docs:docs@localhost:5432/docs"
uvicorn main:app --reload --port 8000

# 3. UI on http://localhost:5173 (Vite proxies /api and /health to :8000)
cd ../frontend
npm ci
npm run dev
```

Tables and the three seeded users are created automatically at startup (`db.init_db`).
`GET /health` returns `{"status":"ok","database":"ok"}` when the database is reachable and `503`
when it is not.

### Option B — one process / one Docker command

```bash
docker compose up --build        # app on http://localhost:8000, Postgres included
```

The image builds the React app and FastAPI serves it from `backend/static` — that is exactly
what runs on Railway.

### Tests

The API suite talks HTTP to a real server and needs a real Postgres (the local one from above):

```bash
cd backend
DATABASE_URL="postgresql://docs:docs@localhost:5432/docs" python -m unittest -v
```

Twelve tests cover: stranger 404s on read/write/delete/share (and on history/export), list
roles, stale save → 409 with the first save intact, editor can edit but not rename/share/delete,
viewer can read but not save, role change + revoke, owner delete, Markdown import with rejected
inputs (415/413/422), `.docx` parsing (a hand-built zip, so no extra dependency), Markdown
export output and headers, history recorded per save with the right author, and restoring an
old version producing a new version while a viewer's restore is refused with 403.

## Deploy

Railway builds the repository's `Dockerfile` on every push to `main` and injects one
environment variable, `DATABASE_URL` (Neon Postgres, pooled connection string). The schema
migration runs at boot (`CREATE TABLE IF NOT EXISTS` plus idempotent `ALTER TABLE ... ADD COLUMN
IF NOT EXISTS`), so an older database upgrades in place. No other services or secrets are needed.

## Project layout

```
backend/
  main.py          FastAPI app: content schema, routes, permission checks, WebSocket hub
  db.py            connection helper, schema + idempotent migrations, seeded users
  importer.py      .txt / .md / .docx → editor JSON
  markdown.py      editor JSON → Markdown (export)
  test_api.py      integration tests (unittest, stdlib HTTP client only)
  requirements.txt
frontend/
  src/main.jsx     App shell: autosave, conflict handling, live socket, dialogs
  src/Editor.jsx   Tiptap editor + toolbar
  src/Sidebar.jsx  document lists, search, import, account switcher
  src/ShareModal.jsx, src/HistoryModal.jsx, src/Dialogs.jsx
  src/api.js       fetch/upload/socket helpers
  src/icons.jsx, src/helpers.js, src/styles.css
docs/screenshots/  the images above
Dockerfile, docker-compose.yml, .env.example
```

## API

All JSON, all require an `x-user` header (one of `alice`, `bob`, `carol`); a `PUT` may also
send `x-client` to keep the live socket from echoing the save back to its own tab.

| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| `GET` | `/health` | anyone | DB check |
| `GET` | `/api/users` | anyone | seeded accounts, used to fill the switcher |
| `GET` | `/api/documents` | any user | own + shared, with `role` |
| `POST` | `/api/documents` | any user | creates "Untitled" |
| `POST` | `/api/documents/import` | any user | multipart `file`; `.txt`/`.md`/`.docx` ≤ 100 KB |
| `GET` | `/api/documents/{id}` | owner/editor/viewer | 404 for strangers |
| `PUT` | `/api/documents/{id}` | owner/editor | `{title, content, version}`; 403 viewer, 403 editor rename, 409 stale |
| `DELETE` | `/api/documents/{id}` | owner | `204`; notifies open tabs |
| `POST` | `/api/documents/{id}/shares` | owner | `{username, role}` upsert |
| `DELETE` | `/api/documents/{id}/shares/{username}` | owner | revoke |
| `GET` | `/api/documents/{id}/versions` | owner/editor/viewer | list `{version, title, saved_by, saved_at}` newest first |
| `GET` | `/api/documents/{id}/versions/{n}` | owner/editor/viewer | one snapshot incl. content; 404 if missing |
| `GET` | `/api/documents/{id}/export` | owner/editor/viewer | `text/markdown` attachment named after the title |
| `WS` | `/api/documents/{id}/ws?user=&client=` | anyone with access | presence + `updated` / `access` / `deleted` events |

## Known limits (deliberate)

- Mocked auth: the user switcher is the "login". Unsafe outside a demo.
- Presence and live pushes use an in-process hub, so they assume one app instance. Saving still
  goes through HTTP with version checks, so a second instance would stay correct — only the
  live indicators would miss.
- No real-time text sync: the other tab updates when a save lands (≈1 s), not keystroke by
  keystroke. Simultaneous edits surface as a conflict banner instead of being merged.
- History is per *save*, not per keystroke, and keeps the newest 50 snapshots per document.
  There is no side-by-side diff view, and restoring brings back the content, not the title of
  that version. Autosave means a burst of typing produces several versions.
- No comments, no PDF/HTML export, no share links, no images in documents.
- A conflict requires "Load latest" (or copying your text out); there is no three-way merge.
- `python -m unittest` needs a running Postgres; there is no SQLite fallback.

History and export are read-only views of stored data, so viewers can use them too; restoring
goes through the normal `PUT` (role check + version conflict) and therefore cannot be used to
sidestep the permissions.

Further reading: [ARCHITECTURE.md](ARCHITECTURE.md) for decisions and tradeoffs,
[AI_WORKFLOW.md](AI_WORKFLOW.md) for how AI was used, [SUBMISSION.md](SUBMISSION.md) for the
deliverable checklist.
