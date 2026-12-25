import os

import psycopg
from psycopg.rows import dict_row

DATABASE_URL = os.environ["DATABASE_URL"]
USERS = ("alice", "bob", "carol")  # seeded accounts, auth is mocked
ROLES = ("viewer", "editor")

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (name TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS documents (
    id SERIAL PRIMARY KEY,
    owner TEXT NOT NULL REFERENCES users(name),
    title TEXT NOT NULL,
    content JSONB NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS shares (
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    username TEXT NOT NULL REFERENCES users(name),
    role TEXT NOT NULL DEFAULT 'editor' CHECK (role IN ('viewer', 'editor')),
    shared_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (document_id, username)
);
-- Step 6 migration: databases created before roles existed get the column added.
ALTER TABLE shares ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'editor';
ALTER TABLE shares ADD COLUMN IF NOT EXISTS shared_at TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE TABLE IF NOT EXISTS document_versions (
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    title TEXT NOT NULL,
    content JSONB NOT NULL,
    saved_by TEXT NOT NULL REFERENCES users(name),
    saved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (document_id, version)
);
"""

# Every document saved before history existed gets its current state as its first snapshot.
BACKFILL = """
INSERT INTO document_versions (document_id, version, title, content, saved_by, saved_at)
SELECT d.id, d.version, d.title, d.content, d.owner, d.updated_at
FROM documents d
WHERE NOT EXISTS (SELECT 1 FROM document_versions v WHERE v.document_id = d.id)
"""


def connect() -> psycopg.Connection:
    """A connection that commits on clean exit and returns rows as dicts."""
    return psycopg.connect(DATABASE_URL, connect_timeout=10, row_factory=dict_row)


def init_db() -> None:
    with connect() as conn:
        conn.execute(SCHEMA)
        for name in USERS:
            conn.execute("INSERT INTO users VALUES (%s) ON CONFLICT DO NOTHING", (name,))
        conn.execute(BACKFILL)
