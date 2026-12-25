"""Run against a throwaway database: DATABASE_URL=... python -m unittest"""
import io
import json
import threading
import time
import unittest
import zipfile
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import uvicorn

from db import connect
from main import app

BASE = "http://127.0.0.1:8765/api/documents"


def call(user, method, path, body=None, headers=None):
    request = Request(
        f"{BASE}{path}",
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"x-user": user, "content-type": "application/json", **(headers or {})},
    )
    try:
        with urlopen(request) as response:
            raw = response.read()
            return response.status, json.loads(raw) if raw else None
    except HTTPError as error:
        raw = error.read()
        return error.code, json.loads(raw) if raw else None


def upload(user, filename, data: bytes):
    boundary = "----docs-test-boundary"
    body = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="file"; filename="{filename}"\r\n'
        "Content-Type: application/octet-stream\r\n\r\n"
    ).encode() + data + f"\r\n--{boundary}--\r\n".encode()
    request = Request(
        f"{BASE}/import",
        method="POST",
        data=body,
        headers={"x-user": user, "content-type": f"multipart/form-data; boundary={boundary}"},
    )
    try:
        with urlopen(request) as response:
            return response.status, json.load(response)
    except HTTPError as error:
        return error.code, json.load(error)


def minimal_docx() -> bytes:
    """A one-heading, one-list-item .docx, built by hand so no library is needed."""
    ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    xml = (
        f"<w:document {ns}><w:body>"
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Plan</w:t></w:r></w:p>'
        "<w:p><w:pPr><w:numPr><w:ilvl w:val='0'/></w:numPr></w:pPr><w:r><w:t>Ship it</w:t></w:r></w:p>"
        "</w:body></w:document>"
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("word/document.xml", xml)
    return buffer.getvalue()


class DocumentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = uvicorn.Server(uvicorn.Config(app, port=8765, log_level="error"))
        threading.Thread(target=cls.server.run, daemon=True).start()
        while not cls.server.started:
            time.sleep(0.05)

    @classmethod
    def tearDownClass(cls):
        cls.server.should_exit = True

    def setUp(self):
        self.doc = call("alice", "POST", "")[1]
        self.path = f"/{self.doc['id']}"

    def tearDown(self):
        with connect() as conn:
            conn.execute("DELETE FROM documents WHERE id = %s", (self.doc["id"],))

    def edit(self, text="Hello", **overrides):
        paragraph = {"type": "paragraph", "content": [{"type": "text", "text": text}]}
        body = {"title": "Plan", "version": 1, "content": {"type": "doc", "content": [paragraph]}}
        return {**body, **overrides}

    def share(self, username, role="editor"):
        return call("alice", "POST", f"{self.path}/shares", {"username": username, "role": role})

    def export(self, user="alice"):
        request = Request(f"{BASE}{self.path}/export", headers={"x-user": user})
        try:
            with urlopen(request) as response:
                return response.status, response.read().decode(), dict(response.headers)
        except HTTPError as error:
            return error.code, None, {}

    def versions(self, user="alice"):
        return call(user, "GET", f"{self.path}/versions")[1]

    def test_stranger_gets_404(self):
        self.assertEqual(call("bob", "GET", self.path)[0], 404)
        self.assertEqual(call("bob", "PUT", self.path, self.edit())[0], 404)
        self.assertEqual(call("bob", "DELETE", self.path)[0], 404)
        self.assertEqual(call("bob", "POST", f"{self.path}/shares", {"username": "carol"})[0], 404)
        self.assertNotIn(self.doc["id"], [d["id"] for d in call("bob", "GET", "")[1]])

    def test_list_marks_owner_and_shared(self):
        self.assertEqual(call("alice", "GET", "")[1][0]["role"], "owner")
        self.share("bob", "viewer")
        mine = next(d for d in call("bob", "GET", "")[1] if d["id"] == self.doc["id"])
        self.assertEqual((mine["owner"], mine["role"]), ("alice", "viewer"))

    def test_stale_save_gets_409_and_keeps_first_save(self):
        self.assertEqual(call("alice", "PUT", self.path, self.edit("first"))[0], 200)
        self.assertEqual(call("alice", "PUT", self.path, self.edit("second"))[0], 409)
        saved = call("alice", "GET", self.path)[1]
        self.assertEqual(saved["content"]["content"][0]["content"][0]["text"], "first")
        self.assertEqual(saved["version"], 2)

    def test_editor_can_edit_but_not_rename_share_or_delete(self):
        self.assertEqual(self.share("bob")[0], 200)
        self.assertEqual(call("bob", "PUT", self.path, {**self.edit(), "title": "Untitled"})[0], 200)
        rename = {**self.edit(), "title": "Bob's title", "version": 2}
        self.assertEqual(call("bob", "PUT", self.path, rename)[0], 403)
        self.assertEqual(call("bob", "POST", f"{self.path}/shares", {"username": "carol"})[0], 403)
        self.assertEqual(call("bob", "DELETE", self.path)[0], 403)
        saved = call("alice", "GET", self.path)[1]
        self.assertEqual((saved["title"], saved["version"]), ("Untitled", 2))
        self.assertEqual(saved["shared_with"], [{"username": "bob", "role": "editor"}])

    def test_viewer_can_read_but_not_save(self):
        self.share("bob", "viewer")
        status, document = call("bob", "GET", self.path)
        self.assertEqual((status, document["role"]), (200, "viewer"))
        self.assertEqual(call("bob", "PUT", self.path, {**self.edit(), "title": "Untitled"})[0], 403)
        self.assertEqual(call("alice", "GET", self.path)[1]["version"], 1)

    def test_owner_can_change_role_and_revoke(self):
        self.share("bob", "viewer")
        self.assertEqual(self.share("bob", "editor")[1]["shared_with"], [{"username": "bob", "role": "editor"}])
        self.assertEqual(call("alice", "DELETE", f"{self.path}/shares/bob")[0], 200)
        self.assertEqual(call("bob", "GET", self.path)[0], 404)
        self.assertEqual(call("bob", "PUT", self.path, self.edit())[0], 404)
        self.assertEqual(call("alice", "POST", f"{self.path}/shares", {"username": "dave"})[0], 422)
        self.assertEqual(call("alice", "POST", f"{self.path}/shares", {"username": "alice"})[0], 422)

    def test_owner_deletes_document(self):
        self.share("bob", "editor")
        self.assertEqual(call("alice", "DELETE", self.path)[0], 204)
        self.assertEqual(call("alice", "GET", self.path)[0], 404)
        self.assertEqual(call("bob", "GET", self.path)[0], 404)

    def test_import_markdown_and_reject_other_types(self):
        status, doc = upload("alice", "notes.md", b"# Goals\n- ship\n- learn")
        self.addCleanup(lambda: call("alice", "DELETE", f"/{doc['id']}"))
        self.assertEqual((status, doc["title"]), (201, "notes"))
        self.assertEqual([b["type"] for b in doc["content"]["content"]], ["heading", "bulletList"])
        self.assertEqual(len(doc["content"]["content"][1]["content"]), 2)
        self.assertEqual(upload("alice", "a.pdf", b"%PDF-1.4")[0], 415)
        self.assertEqual(upload("alice", "big.txt", b"x" * 100_001)[0], 413)
        self.assertEqual(upload("alice", "binary.txt", b"\x00\x01\x02")[0], 422)
        self.assertEqual(upload("alice", "broken.docx", b"not a zip")[0], 422)

    def test_export_markdown(self):
        content = {"type": "doc", "content": [
            {"type": "heading", "attrs": {"level": 1}, "content": [{"type": "text", "text": "Plan"}]},
            {"type": "paragraph", "content": [
                {"type": "text", "text": "Ship "},
                {"type": "text", "text": "bold", "marks": [{"type": "bold"}]},
                {"type": "text", "text": " and "},
                {"type": "text", "text": "underlined", "marks": [{"type": "underline"}]},
                {"type": "text", "text": " and "},
                {"type": "text", "text": "italic", "marks": [{"type": "italic"}]},
            ]},
            {"type": "bulletList", "content": [{"type": "listItem", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "first"}]}]}]},
            {"type": "orderedList", "content": [{"type": "listItem", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "one"}]}]}]},
        ]}
        body = {"title": "Plan", "version": 1, "content": content}
        self.assertEqual(call("alice", "PUT", self.path, body)[0], 200)
        status, text, headers = self.export("alice")
        self.assertEqual(status, 200)
        self.assertTrue(headers["content-type"].startswith("text/markdown"))
        self.assertTrue(headers["content-disposition"].startswith('attachment; filename="Plan.md"'))
        self.assertEqual(text, "# Plan\n\nShip **bold** and <u>underlined</u> and *italic*\n\n- first\n\n1. one\n")

        # a title that is not the first heading is added on top
        self.assertEqual(call("alice", "PUT", self.path, {**body, "title": "Q1 plan", "version": 2})[0], 200)
        self.assertTrue(self.export("alice")[1].startswith("# Q1 plan\n\n# Plan\n"))

        # strangers cannot export; viewers can
        self.assertEqual(self.export("bob")[0], 404)
        self.share("bob", "viewer")
        self.assertEqual(self.export("bob")[0], 200)

    def test_history_records_each_save_and_restoring_is_a_new_version(self):
        self.assertEqual([(v["version"], v["saved_by"]) for v in self.versions()], [(1, "alice")])
        self.assertEqual(call("alice", "PUT", self.path, self.edit("first"))[0], 200)
        self.assertEqual(call("alice", "PUT", self.path, self.edit("second", version=2))[0], 200)
        self.assertEqual([v["version"] for v in self.versions()], [3, 2, 1])
        self.assertEqual(self.versions()[0]["title"], "Plan")

        text = lambda content: content["content"][0]["content"][0]["text"]
        self.assertEqual(call("alice", "GET", f"{self.path}/versions/1")[1]["content"]["content"], [])
        v2 = call("alice", "GET", f"{self.path}/versions/2")[1]
        self.assertEqual(text(v2["content"]), "first")

        # restoring v2 over the current document creates v4 carrying v2's text
        self.assertEqual(call("alice", "PUT", self.path, {"title": "Plan", "version": 3, "content": v2["content"]})[0], 200)
        saved = call("alice", "GET", self.path)[1]
        self.assertEqual((saved["version"], text(saved["content"])), (4, "first"))
        self.assertEqual(self.versions()[0]["version"], 4)
        self.assertEqual(call("alice", "GET", f"{self.path}/versions/99")[0], 404)

        # an editor's save is attributed to them; a viewer can read history but not restore
        self.share("bob", "editor")
        self.assertEqual(call("bob", "PUT", self.path, {**self.edit("by bob"), "title": "Plan", "version": 4})[0], 200)
        self.assertEqual(self.versions()[0]["saved_by"], "bob")
        self.share("carol", "viewer")
        self.assertEqual(call("carol", "GET", f"{self.path}/versions")[0], 200)
        self.assertEqual(call("carol", "GET", f"{self.path}/versions/2")[0], 200)
        self.assertEqual(call("carol", "PUT", self.path, {"title": "Plan", "version": 5, "content": v2["content"]})[0], 403)

    def test_history_and_export_are_hidden_from_strangers(self):
        self.assertEqual(call("bob", "GET", f"{self.path}/versions")[0], 404)
        self.assertEqual(call("bob", "GET", f"{self.path}/versions/1")[0], 404)
        self.assertEqual(self.export("bob")[0], 404)

    def test_import_docx_keeps_headings_and_lists(self):
        status, doc = upload("alice", "spec.docx", minimal_docx())
        self.addCleanup(lambda: call("alice", "DELETE", f"/{doc['id']}"))
        self.assertEqual((status, doc["title"]), (201, "spec"))
        blocks = doc["content"]["content"]
        self.assertEqual([b["type"] for b in blocks], ["heading", "bulletList"])
        self.assertEqual(blocks[0]["content"][0]["text"], "Plan")
        self.assertEqual(blocks[1]["content"][0]["content"][0]["content"][0]["text"], "Ship it")


if __name__ == "__main__":
    unittest.main()
