"""Store plate reads and their processed JPEG crops in SQLite."""
import base64
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path

_init_lock = threading.Lock()
_initialized_paths = set()
_local = threading.local()


def _get_connection(database):
    path = Path(database).resolve()
    key = str(path)
    conns = getattr(_local, "conns", None)
    if conns is None:
        conns = {}
        _local.conns = conns

    conn = conns.get(key)
    if conn is not None:
        try:
            if path.exists():
                return conn
            conn.close()
        except sqlite3.Error:
            pass
        conns.pop(key, None)

    existed = path.exists()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute("PRAGMA busy_timeout=5000")

    with _init_lock:
        if key not in _initialized_paths or not existed:
            with conn:
                conn.execute("""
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
                conn.execute("""
                    CREATE INDEX IF NOT EXISTS idx_plate_reads_confidence_id
                    ON plate_reads (confidence, id)
                """)
            _initialized_paths.add(key)

    conns[key] = conn
    return conn


@contextmanager
def connect(database):
    connection = _get_connection(database)
    with connection:
        yield connection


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
