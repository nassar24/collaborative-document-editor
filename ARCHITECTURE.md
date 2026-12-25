# Architecture and decisions

## The shape of it

```
┌──────────────────────────── browser ────────────────────────────┐
│  React 19 (Vite)                                                 │
│   Sidebar · Editor (Tiptap) · ShareModal · toasts                │
│   autosave timer (1.2 s)   WebSocket (presence + "someone saved")│
└──────────────┬───────────────────────────────┬──────────────────┘
               │ JSON over HTTPS               │ WS
┌──────────────▼───────────────────────────────▼──────────────────┐
│  FastAPI (one uvicorn worker, serves the built UI as static/)    │
│   auth: x-user header → USERS tuple (mocked)                     │
│   Pydantic content schema (the same subset Tiptap can produce)   │
│   routes: documents CRUD · shares CRUD · import · history ·      │
│           export · /health                                       │
│   Hub: in-memory rooms {doc_id: {socket: (user, client_id)}}     │
└──────────────┬───────────────────────────────────────────────────┘
               │ psycopg3, parameterized SQL, JSONB
┌──────────────▼───────────────────────────────────────────────────┐
│  Postgres (Neon): users · documents(id, owner, title,            │
│  content jsonb, version, updated_at) · shares(doc, user, role)   │
│  document_versions(doc, version, title, content, saved_by, at)   │
└──────────────────────────────────────────────────────────────────┘
```

One deployable service. The React app is built inside the Docker image and FastAPI serves
`static/` after the API routes. Neon provides the database over SSL. A single process is
enough, which keeps the live presence hub (plain dict of WebSocket objects) valid; saves do
not depend on it.

## What I prioritised, and what I cut

The brief is open-ended, so the first decision was what "done" means. I optimised for **a
product where every state is honest**: a viewer can't edit, a stale save can't overwrite, a
failed save is visible, an unsupported file says why. Depth went into permissions,
persistence correctness and the editing loop; breadth stayed narrow.

| Area | Decision | Why |
| --- | --- | --- |
| Auth | Mocked: three seeded users, `x-user` header | The brief allows it. A real auth flow would have eaten the timebox without changing what is interesting about the task. Documented loudly. |
| Content model | Store Tiptap/ProseMirror JSON, validated by an explicit Pydantic schema (`extra="forbid"`) | Preserves structure and marks losslessly, unlike HTML, and the server refuses anything the editor cannot reproduce. It makes the "what's allowed" surface auditable in one file. |
| Concurrency | `version` column + `UPDATE ... WHERE version = %s`; 0 rows → `409` | No locks, no last-write-wins. Tested. |
| Autosave | Debounced `PUT` after 1.2 s idle; explicit Ctrl/Cmd+S; queued while a save is in flight; conflict banner offers "Load latest" | Removes the save button from the user's way but keeps the possible failure states visible. |
| Live collaboration | WebSocket used for presence and notifications only; content still saved via HTTP | Real CRDT sync (Yjs) is a different project. This gives the product the visible "we're in it together" signal at a fraction of the risk, and version checks still protect the data. |
| Import | Server-side parsing of `.txt`, `.md`, `.docx` into the editor JSON, multipart upload | Same validation path as typed content; the client never parses files. `.docx` reads `word/document.xml` with `zipfile` + `xml.etree` so no dependency was added for it. `.docx` was a late addition once the workflow was stable. |
| Roles | Two roles (editor/viewer) + owner, enforced server-side with a single `document_access()` helper | Every route goes through one function that returns the caller's role or `None`; "stranger → 404" is one rule, not per-route code. |
| History | A `document_versions` row per save (author, timestamp, title, content), newest 50 kept | A snapshot per save is trivial with JSONB and is exactly what "undo a bad edit" needs. Storing a diff would be more work for no product gain at this scale. |
| Restore | Restoring is a normal `PUT` with the old content | Reuses the role check, the 409 conflict rule, the live broadcast and the autosave state machine. There is no second code path that could bypass permissions, and "restore" is simply the next version. |
| Export | Server-side JSON → Markdown | The stored JSON is the source of truth, so export is a pure function of it (`markdown.py`), testable without a browser; the browser just downloads the response. |
| UI | Hand-written CSS, no component library, inline SVG icons | Keeps the bundle and the dependency surface small and gives a designed feel: paper page, serif document type, one accent colour, a real share dialog and a history drawer rather than `prompt()`. |

Deprioritised on purpose: real login, share links, comments, document images/tables, nested
lists, native mobile app, a diff view between versions. Each is listed in the README's limits.

## Backend

**`db.py`** — one connection factory (`dict_row`) and an idempotent schema. `CREATE TABLE IF
NOT EXISTS` plus `ALTER TABLE shares ADD COLUMN IF NOT EXISTS role ...` is how the older
database (created before roles existed) was upgraded in place; existing shares default to
`editor` because that matched the old behaviour.

**`main.py`** — everything is in one module because the whole backend is ~350 lines; splitting
it would add import ceremony without adding a boundary. The parts that matter:

- `current_user` — `x-user` must be one of `USERS`, otherwise 401.
- `document_access(doc_id, user)` — the single authorization read: returns the document with
  `role` (`owner` | `editor` | `viewer`), or `None`. `accessible_document` turns `None` into
  404. `require_owner` is the second rule.
- `save_document` — viewer → 403; rename by a non-owner → 403; size cap → 413; the SQL update
  is guarded by `version` and a miss → 409. On success it broadcasts `updated` to every other
  socket in the room (except the saving tab, identified by `x-client`).
- `Hub` — a `dict[int, dict[WebSocket, (user, client)]]`. `announce` pushes the presence list,
  `broadcast` pushes saves/role changes/deletes. Single process, so no Redis; that is the first
  thing to replace when scaling out.

**Validation** is the part I would defend most. The server does not trust the editor: every
node and mark type, attribute and length is declared. Anything outside the toolbar (links,
tables, images, code blocks) is rejected rather than silently stored and later rendered as
unformatted mush. A 500 KB body cap and a 2,000-block cap protect the database.

**History** is written inside the same connection block as the update, so a version row exists
if and only if the save committed. Documents that predate the feature are backfilled at startup
with their current state as version 1 (the `BACKFILL` statement), so the history view is never
empty. `snapshot()` also prunes anything older than `version - 50`. Export is a single function
`to_markdown(document, title)` in `markdown.py`: headings become `#`/`##`, marks become
`**`/`*`/`<u>` (underline has no Markdown form), lists become `-`/`1.`. Unknown nodes are
skipped rather than raising, so an export never 500s on legacy content. The title is prepended
as an H1 only when the body does not already open with a heading with the same text.

**WebSocket auth** happens before `accept()`: a socket for a document the user cannot read is
closed with 4404 before the upgrade completes. Presence is derived from the room membership, so
a dropped tab cleans itself up in the `finally` branch.

## Frontend

`main.jsx` owns document state, autosave, conflict and live handling; the rest are presentational.

- **Autosave** is a debounce (`SAVE_DELAY = 1200 ms`) plus a small state machine
  (`idle → dirty → saving → saved | error | conflict`). Edits during a save set `dirtyRef`; when
  the response returns, a follow-up save is scheduled instead of dropping keystrokes. Save
  responses update `version` only if the document hasn't been replaced meanwhile.
- **Remote updates**: on an `updated` frame with a newer version, a clean tab swaps the
  content (remounting the editor via a `rev` key); a dirty tab keeps its text and shows
  "alice saved a newer version" with *Load their version*. It never silently discards typing.
- **Roles in the UI**: `doc.role` drives everything — the title is `readOnly` unless owner, the
  toolbar and the `contenteditable` are disabled for viewers, Share/Delete exist only for the
  owner. The UI is a convenience; the server repeats every check.
- **Formatting** is limited to what the server accepts: `StarterKit.configure({ heading:
  {levels:[1,2]}, blockquote:false, code:false, codeBlock:false, hardBreak:false,
  horizontalRule:false, link:false, strike:false, trailingNode:false })`. Underline comes from
  StarterKit v3, which is why there is no separate extension package.
- **Import** posts `FormData`; the same call is used by the sidebar button, the empty state and
  drag-and-drop. Client-side checks exist to give immediate feedback, not as the boundary.
- **History modal** fetches the version list, then lazily fetches the selected version's content
  and renders it with the same Tiptap component in read-only, toolbar-less mode. Restore calls
  back into the app's normal `PUT` path (`restoreVersion`), flushes unsaved edits first, and
  re-fetches the list because `doc.version` changed.
- **Export** is a plain `fetch` (the endpoint needs the `x-user` header, so not an `<a href>`),
  turned into a blob and a temporary download link with the document title as the filename.
- **UI** is a CSS-first design (custom properties, one accent, serif for the document, system
  sans for chrome). Below 920px the sidebar becomes an off-canvas drawer and the paper loses
  its margins. `prefers-reduced-motion` turns the animations off.

## Testing and what is *not* verified

- `backend/test_api.py` starts uvicorn on port 8765 in-process and talks to it over HTTP, so
  the tests exercise routing, headers, validation and SQL exactly as production would. Twelve
  tests, standard library only. The export test asserts the exact Markdown string and the
  `Content-Disposition` filename; the history test asserts the `(version, saved_by)` sequence,
  that a viewer's restore is a 403 and that restoring creates a new version rather than
  rewriting the old one.
- Browser checks were done against a local server with two tabs (alice + bob) for presence,
  live updates, role change, viewer restrictions, autosave, conflict banner, import, delete,
  the history modal (two saves → restore → new version on top), a viewer's read-only history
  view, and a real Markdown download.
- Not verified locally: the Docker image build (the container runtime on the machine would not
  start). It is verified in production: Railway builds the same `Dockerfile` on push, and the
  live URL was checked after deployment (health, user lists, sample document, live presence
  from two tabs). The Neon migration was applied and inspected directly with `init_db()`.

## If there were another few hours

1. Real auth (magic link or OAuth) mapped to a `users` table, keeping `x-user` for tests.
2. A three-way merge or lock-on-focus so two people typing in the same paragraph don't hit the
   "Load latest" banner — or move to Yjs and make the WebSocket carry operations.
3. A diff view in the history drawer ("what changed between v3 and v4") and version labels;
   PDF export alongside Markdown.
4. Seed script + CI: run the twelve tests and a Docker build on every push; a smoke test
   against the deployed URL.
5. Move the hub to Redis pub/sub (or Postgres `LISTEN/NOTIFY`) before running more than one
   instance.
