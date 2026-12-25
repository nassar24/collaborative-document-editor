# AI workflow note

The brief asks how AI was actually used, not how much. This is the honest account.

## Which tools

- **Claude** in a chat session for the first five steps (deployment skeleton, documents CRUD,
  Tiptap editor, sharing, first import + UI pass). Each step ended in a zip I copied into the
  repo and committed separately; the transcript was pasted into the next session so the
  assistant knew what existed.
- **Hermes** (an agentic coding assistant with terminal + browser access) for the final
  iteration: roles, autosave, delete, live presence, `.docx` import, full UI rewrite, tests and
  these documents. In that session the assistant read the repository, changed code, ran the
  test suite against a local Postgres, and drove two browser tabs to check the live features.
- **Hermes again** for the follow-up stretch: Markdown export and version history (new table,
  three endpoints, the history dialog, a restore flow, three more tests, and updates to every
  document).

I stayed the decision-maker: I chose the scope, deployed, tested steps on the live URL, and
rejected or asked for changes when the output was not good enough.

## Where AI materially sped things up

| Work | What the AI did | Time saved |
| --- | --- | --- |
| Boilerplate that is easy to get subtly wrong | FastAPI + psycopg wiring, Tiptap + Vite setup, Docker multi-stage file, README command blocks | Absorbed the setup work that is usually 20–30 minutes of each step |
| The content schema | Wrote the Pydantic models (`extra="forbid"`, 2,000-block cap, 20,000-char text cap) mirroring the toolbar | This is the part I would have under-specified under time pressure |
| Repetitive implementation | The Tiptap toolbar, icon set, CSS system, sidebar, share modal, toast/dialog plumbing | A first full draft of the UI in one pass, which I then reviewed and adjusted |
| Tests | Integration-test harness using `urlopen` against an in-process uvicorn, plus the 12 cases | Kept the suite dependency-free |
| Investigation | Debugged "presence not showing" down to the missing `websockets` package, and the CSS specificity bug hiding the sidebar close button | Two real bugs I would have spent much longer on |
| Writing | Drafting README / architecture / this note from the code | The docs exist at all, which is usually what slips |
| Follow-up features | Version snapshots (table + migration + backfill), the JSON→Markdown serializer, the history dialog with lazy preview, and the tests for both | Two stretch features in one pass, each fitting the existing permission and version model |

## What I changed or rejected from AI output

- **The plan to skip step 6.** Twice the assistant proposed leaving roles and autosave as
  "next steps" to protect the timebox. I overrode it: the brief asks for depth on sharing and a
  usable editing flow, so both were built. That decision is why `shares.role` and the migration
  exist.
- **The step-5 UI.** The first "paper page" design was clean but thin — no icon toolbar, no
  share dialog (it used a `<select>` + button inline), no presence. I called it weak and asked
  for a full redesign; the sidebar, top bar, modal, toasts, toolbar and empty state were
  rebuilt around a single accent and a serif document surface.
- **Import shape.** The earlier implementation posted JSON `{filename, text}` and left file
  reading entirely to the browser. For step 6 I changed it to a real multipart upload with
  server-side parsing, and added `.docx` support in Python (`zipfile` + `xml.etree`) instead of
  pulling in a library. The client still pre-checks extension and size for fast feedback, but
  the server is the boundary.
- **Conflict-socket bookkeeping.** The assistant's first draft of the live feature tried to
  identify the saving tab with a `ContextVar` set inside the WebSocket handler — which would
  never have worked across requests. I replaced it with an explicit `x-client` header before
  running anything.
- **Missing runtime dependency.** The first end-to-end socket check failed with a `1006` close.
  The cause was that bare `uvicorn` does not ship a WebSocket implementation; `websockets` was
  added and pinned. This is a good example of why the "ran it" rule matters: the unit tests
  could not have caught it.
- **A CSS specificity bug** (`.icon-btn` overriding `.sidebar-close { display:none }`) made an
  × appear in the desktop sidebar. Caught in the first screenshot review, fixed.
- Small rewrites for tone and restraint: generic error copy was made specific ("You have
  view-only access to this document"), the share dialog no longer pretends there are
  link-sharing options, and unreachable features (comments, history) were left out rather than
  stubbed.

## How correctness and UX were verified

1. **`npm run build`** after every frontend change — the only frontend "type check" available.
2. **`python -m unittest -v`** in `backend/` against a throwaway local Postgres
   (pgserver): 12/12 pass. It covers stranger 404s, stale-save 409 with the first save intact,
   editor-can-edit-but-not-rename/share/delete, viewer read-only, role change + revoke, owner
   delete, import accept/reject cases including a hand-built `.docx`, the exact Markdown export
   string and filename header, the version sequence and author per save, and that restoring
   an old version creates a new one while a viewer's restore is refused.
3. **Two-tab browser run** against a local server, using a real Chromium via CDP:
   create → type → bold → autosave → reload → reopen; share bob as viewer, carol as editor;
   open as bob in a second tab and confirm read-only UI; type as alice and watch bob's tab
   update without reload; change bob to editor and confirm his tab gains editing live; make
   both tabs dirty at once and confirm the "alice saved a newer version" banner with
   **Load their version**; import a `.md` file through the real file input; delete a shared
   document and confirm bob's tab is closed out of it; presence avatars appear and disappear.
   For the follow-up: edit → the history list gains a version → select an older one → preview
   → **Restore** → the editor shows the old text and the list gains a new "Current" version
   (the old one is still there); as bob the same dialog has no Restore button; and clicking the
   export icon produced a real `Q1 launch plan.md` download whose contents were opened and
   read back.
4. **Screenshots** (in `docs/screenshots/`) were taken from that same running app.
5. **Neon migration** was applied to the real database with the app's own `init_db()` and the
   `shares` rows were inspected: existing rows became `role = 'editor'`, which matches how
   they behaved before roles existed.
6. **Deployment:** the final push to `main` triggered Railway's Docker build, and the live URL
   was then checked end to end: `/health`, `/api/users`, the document lists for all three
   users, the new UI, the seeded sample document, and two live tabs showing presence
   ("bob is here") and the role-gated view. The Neon database was migrated in place by the
   app's own `init_db()` at boot. The only thing not exercised locally was `docker build`
   itself, because the container runtime on this machine would not start; Railway's build
   is the proof that the image works.

## What I would do differently with AI next time

- Ask for the *failure states* (viewer, conflict, import rejection) as explicit acceptance
  criteria up front rather than discovering them at the end.
- Run the real browser check immediately after the first draft of any realtime feature; a
  passing HTTP test tells you nothing about a WebSocket upgrade.
- Keep the AI's role as "write the draft, then prove it" — the two bugs that reached a browser
  were both found by looking at the screen, not at the diff.
