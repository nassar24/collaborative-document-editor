import logging
import os
from pathlib import Path

import psycopg
from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles

DATABASE_URL = os.environ["DATABASE_URL"]  # fail at startup if missing
STATIC_DIR = Path(__file__).parent / "static"

app = FastAPI()


@app.get("/health")
def health() -> dict[str, str]:
    try:
        with psycopg.connect(DATABASE_URL, connect_timeout=10) as conn:
            conn.execute("SELECT 1")
    except psycopg.Error:
        logging.exception("Health check failed")
        raise HTTPException(503, "Database unreachable")
    return {"status": "ok", "database": "ok"}


# Mounted last so API routes take priority over the React build.
if STATIC_DIR.is_dir():
    app.mount("/", StaticFiles(directory=STATIC_DIR, html=True))
