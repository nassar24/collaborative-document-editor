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
