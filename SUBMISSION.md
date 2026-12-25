# Submission

**Ajaia — Collaborative document editor** · nassar24

| | |
| --- | --- |
| Live app | <https://collaborative-document-editor-production-7d50970a.up.railway.app/> |
| Source | <https://github.com/nassar24/collaborative-document-editor> |
| Walkthrough video | See `VIDEO_URL.txt` |
| Stack | React 19 + Vite + Tiptap · FastAPI · Postgres (Neon) · Railway (Docker) |

## What is in this folder

| File | What it is |
| --- | --- |
| `README.md` | Setup, run, test and deploy instructions; feature list; access matrix; import limits; API reference |
| `ARCHITECTURE.md` | The architecture note: shape of the system, decisions and tradeoffs, what was cut, how it was verified |
| `AI_WORKFLOW.md` | The AI workflow note: tools, where AI helped, what was changed or rejected, how it was verified |
| `SUBMISSION.md` | This file |
| `VIDEO_URL.txt` | Link to the 3–5 minute walkthrough |
| `docs/screenshots/` | Four screenshots of the running app (editor, sharing, read-only view, phone width) |
| `backend/` | FastAPI service (`main.py`, `db.py`, `importer.py`), tests (`test_api.py`), requirements |
| `frontend/` | React app (`src/…`), Vite config, lockfile |
| `Dockerfile`, `.dockerignore`, `docker-compose.yml` | Single-service build used by Railway, plus a local one-command stack |
| `.env.example` | The one environment variable the backend needs (`DATABASE_URL`) |
| `.gitignore` | Keeps `.env`, `node_modules`, `dist` and `__pycache__` out |

## Seeded users / test accounts

There are no passwords. The login is mocked: switch between **alice**, **bob** and **carol** in
the bottom-left of the sidebar. alice owns the sample document (`Q1 launch plan`) on the live
deployment; bob is a **viewer** on it and carol is an **editor**, so the three roles can be
compared immediately.

## A five-minute review path

1. Open the live URL on the **Q1 launch plan** document. The top bar shows "Saved"; start
   typing. The status goes *Unsaved changes → Saving… → Saved* and the change survives a reload.
   Try the toolbar: bold, italic, underline, H1/H2, bulleted and numbered lists.
2. Click **Share**. Change carol's role, remove/re-add bob, or add someone as *View only*.
3. Open the same URL in a second tab/browser, switch that tab to **bob** (bottom-left). The
   document is listed under *Shared with me* and opens read-only (banner + disabled toolbar).
4. Back in alice's tab, type. The second tab shows **bob is here** in the top bar and receives
   the text within a second. Type in both tabs quickly to see the conflict handling: the tab
   that saved second gets a 409, keeps its text, and offers **Load latest** instead of
   overwriting.
5. Switch the second tab to **carol**: she can edit, but the title is read-only and there is no
   Share or Delete button. She does not see documents that were not shared with her.
6. **Import file** — sidebar, the empty state, or drag a file onto the page. `.txt`, `.md` and
   `.docx`, max 100 KB. Importing a `.pdf` produces a clear error (blocked by the picker and
   rejected by the API with `415`).
7. **Delete** (trash icon, owner only) asks for confirmation and closes the document for anyone
   who has it open.

To prove the server-side rules without the UI:

```bash
# stranger cannot read someone else's document → 404
curl -i -H "x-user: bob" https://collaborative-document-editor-production-7d50970a.up.railway.app/api/documents/1
# a viewer's save is refused → 403 (use the document id bob can view)
curl -i -X PUT -H "x-user: bob" -H "content-type: application/json" \
  -d '{"title":"x","version":1,"content":{"type":"doc","content":[]}}' \
  https://collaborative-document-editor-production-7d50970a.up.railway.app/api/documents/1
```

(Document ids in the live database are not guaranteed to be `1`; take an id from the sidebar or
from `GET /api/documents` with an `x-user` header.)

## Status

**Working, end to end:** create, rename, rich-text editing (bold, italic, underline, H1/H2,
bullet and numbered lists, undo/redo), autosave + Ctrl/Cmd+S, reopen, persistence, delete,
sharing as editor or viewer, change role, revoke access, "My documents" / "Shared with me"
separation, search, import of `.txt` / `.md` / `.docx` with server-side validation and clear
errors, live presence, live updates between open tabs, conflict detection (409) with a recovery
path, responsive layout, 9 backend integration tests, deployed URL, README, architecture note,
this file.

**Incomplete / known limitations:** mocked auth (a user switcher, not a login); no real-time
keystroke merging — other tabs update when a save lands and simultaneous edits surface as a
conflict; live presence is single-instance (in-memory hub); `.docx` import keeps paragraphs,
headings and lists but not bold/italic, tables or images; `.md` import keeps headings and flat
lists only; no share links, comments, version history or PDF/Markdown export; no images in
documents.

**With another 2–4 hours I would build:** (1) focus/claim locks or a Yjs-based merge so two
people can type in the same paragraph without a conflict banner; (2) real auth (magic link) on
top of the existing `users` table so the demo can be shared safely; (3) Markdown/PDF export
and inline images; (4) CI running the 9 tests + a Docker build, with a smoke test against the
deployed URL; (5) move the presence hub to Postgres `LISTEN/NOTIFY` or Redis before running
more than one instance.
