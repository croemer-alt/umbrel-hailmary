"""Datenablage zwischen Mitleser (sniffer) und Oberflaeche (web): SQLite im WAL-Modus.
Nur Standardbibliothek. Der sniffer schreibt, die Oberflaeche liest nur."""
import json
import os
import sqlite3
import time

SCHEMA = """
CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), t REAL NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shares (
    t REAL NOT NULL, hash TEXT NOT NULL, diff REAL NOT NULL, zeros INTEGER NOT NULL,
    nonce TEXT, worker TEXT, height INTEGER, best INTEGER NOT NULL DEFAULT 0, block INTEGER NOT NULL DEFAULT 0,
    ip TEXT, status TEXT, error TEXT);
CREATE INDEX IF NOT EXISTS shares_t ON shares (t);
CREATE TABLE IF NOT EXISTS events (t REAL NOT NULL, msg TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS events_t ON events (t);
"""


def db_path(data_dir):
    return os.path.join(data_dir, "sharewatch.db")


class Writer:
    """Fuer den sniffer: Snapshot ersetzen, Shares und Ereignisse anhaengen, alte Eintraege loeschen."""

    def __init__(self, data_dir):
        os.makedirs(data_dir, exist_ok=True)
        self.db = sqlite3.connect(db_path(data_dir), check_same_thread=False)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA synchronous=NORMAL")
        self.db.executescript(SCHEMA)
        # Spalten, die nach v1.1.0 dazugekommen sind
        have = {r[1] for r in self.db.execute("PRAGMA table_info(shares)")}
        for col in ("ip", "status", "error"):
            if col not in have:
                self.db.execute(f"ALTER TABLE shares ADD COLUMN {col} TEXT")
        self.db.execute("CREATE INDEX IF NOT EXISTS shares_hash ON shares (hash)")
        self.db.commit()

    def write(self, snapshot, shares=(), events=(), updates=()):
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO snapshot (id, t, data) VALUES (1, ?, ?)",
                            (time.time(), json.dumps(snapshot)))
            self.db.executemany(
                "INSERT INTO shares (t, hash, diff, zeros, nonce, worker, height, best, block, ip, status, error) "
                "VALUES (:t, :hash, :diff, :zeros, :nonce, :worker, :height, :best, :block, :ip, :status, :error)",
                [{"height": None, "ip": None, "status": None, "error": None, **r} for r in shares])
            # Antworten des Pools (abgelehnt/veraltet) nachtragen
            self.db.executemany("UPDATE shares SET status = :status, error = :error WHERE hash = :hash",
                                updates)
            self.db.executemany("INSERT INTO events (t, msg) VALUES (:t, :msg)", events)

    def prune(self, keep_days):
        cut = time.time() - keep_days * 86400
        with self.db:
            self.db.execute("DELETE FROM shares WHERE t < ?", (cut,))
            self.db.execute("DELETE FROM events WHERE t < ?", (cut,))


class Reader:
    """Fuer die Oberflaeche: nur lesend geoeffnet."""

    def __init__(self, data_dir):
        self.path = db_path(data_dir)

    def _connect(self):
        # mode=ro: die Oberflaeche kann nichts veraendern
        return sqlite3.connect(f"file:{self.path}?mode=ro", uri=True, timeout=2)

    def snapshot(self):
        """(Zeitpunkt, Daten) des letzten Snapshots oder (None, None)."""
        if not os.path.exists(self.path):
            return None, None
        try:
            db = self._connect()
            try:
                row = db.execute("SELECT t, data FROM snapshot WHERE id = 1").fetchone()
            finally:
                db.close()
        except sqlite3.Error:
            return None, None
        if not row:
            return None, None
        return row[0], json.loads(row[1])
