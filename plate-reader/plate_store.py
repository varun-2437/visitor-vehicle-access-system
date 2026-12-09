"""Store plate reads and their processed JPEG crops in SQLite."""
import base64
import sqlite3
from contextlib import contextmanager
from pathlib import Path


@contextmanager
def connect(database):
    path = Path(database)
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(path, timeout=10)
    connection.row_factory = sqlite3.Row
    try:
        with connection:
            connection.execute("""
                CREATE TABLE IF NOT EXISTS plate_reads (
                    id INTEGER PRIMARY KEY,
                    capture_id TEXT UNIQUE,
                    tag TEXT NOT NULL,
                    confidence INTEGER NOT NULL CHECK (confidence BETWEEN 0 AND 100),
                    crop BLOB NOT NULL,
                    source TEXT NOT NULL CHECK (source IN ('photo', 'camera')),
                    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
                )
            """)
            yield connection
    finally:
        connection.close()


def save_reads(database, plates, source, capture_id=None):
    if not plates:
        return
    rows = [
        (capture_id, plate["number"], plate["confidence"], decode_crop(plate["crop"]), source)
        for plate in plates
    ]
    with connect(database) as connection:
        connection.executemany("""
            INSERT INTO plate_reads (capture_id, tag, confidence, crop, source)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (capture_id) DO NOTHING
        """, rows)


def decode_crop(data_url):
    prefix = "data:image/jpeg;base64,"
    if not data_url.startswith(prefix):
        raise ValueError("Expected a JPEG plate crop.")
    return base64.b64decode(data_url[len(prefix):], validate=True)
