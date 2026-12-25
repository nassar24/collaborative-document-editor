"""Run against a throwaway database: DATABASE_URL=... python -m unittest"""
import json
import threading
import time
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import uvicorn

from db import connect
from main import app


def call(user, method, path, body=None):
    request = Request(
        f"http://127.0.0.1:8765/api/documents{path}",
        method=method,
        data=json.dumps(body).encode() if body else None,
        headers={"x-user": user, "content-type": "application/json"},
    )
    try:
        with urlopen(request) as response:
            return response.status, json.load(response)
    except HTTPError as error:
        return error.code, json.load(error)


def call_delete(doc_id):
    with connect() as conn:
        conn.execute("DELETE FROM documents WHERE id = %s", (doc_id,))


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

    def edit(self, text="Hello"):
        paragraph = {"type": "paragraph", "content": [{"type": "text", "text": text}]}
        return {"title": "Plan", "version": 1, "content": {"type": "doc", "content": [paragraph]}}

    def test_stranger_gets_404(self):
        self.assertEqual(call("bob", "GET", self.path)[0], 404)
        self.assertEqual(call("bob", "PUT", self.path, self.edit())[0], 404)

    def test_stale_save_gets_409_and_keeps_first_save(self):
        self.assertEqual(call("alice", "PUT", self.path, self.edit("first"))[0], 200)
        self.assertEqual(call("alice", "PUT", self.path, self.edit("second"))[0], 409)
        saved = call("alice", "GET", self.path)[1]
        self.assertEqual(saved["content"]["content"][0]["content"][0]["text"], "first")

    def test_shared_user_can_edit_but_not_rename_or_share(self):
        share = f"{self.path}/shares"
        self.assertEqual(call("alice", "POST", share, {"username": "bob"})[0], 200)
        self.assertEqual(call("bob", "PUT", self.path, {**self.edit(), "title": "Untitled"})[0], 200)
        rename = {**self.edit(), "title": "Bob's title", "version": 2}
        self.assertEqual(call("bob", "PUT", self.path, rename)[0], 403)
        self.assertEqual(call("bob", "POST", share, {"username": "carol"})[0], 403)
        saved = call("alice", "GET", self.path)[1]
        self.assertEqual((saved["title"], saved["version"], saved["shared_with"]), ("Untitled", 2, ["bob"]))
        self.assertEqual(call("carol", "GET", self.path)[0], 404)

    def test_import_markdown_and_reject_other_types(self):
        status, doc = call("alice", "POST", "/import", {"filename": "notes.md", "text": "# Goals\n- ship"})
        self.addCleanup(call_delete, doc["id"])
        self.assertEqual((status, doc["title"]), (201, "notes"))
        self.assertEqual([b["type"] for b in doc["content"]["content"]], ["heading", "bulletList"])
        self.assertEqual(call("alice", "POST", "/import", {"filename": "a.pdf", "text": "x"})[0], 415)
