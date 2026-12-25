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
"""


def connect() -> psycopg.Connection:
    """A connection that commits on clean exit and returns rows as dicts."""
    return psycopg.connect(DATABASE_URL, connect_timeout=10, row_factory=dict_row)


def init_db() -> None:
    with connect() as conn:
        conn.execute(SCHEMA)
        for name in USERS:
            conn.execute("INSERT INTO users VALUES (%s) ON CONFLICT DO NOTHING", (name,))
