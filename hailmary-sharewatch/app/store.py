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
    ip TEXT, status TEXT, error TEXT, age REAL, en2 TEXT, ntime INTEGER, vbits TEXT);
CREATE INDEX IF NOT EXISTS shares_t ON shares (t);
CREATE TABLE IF NOT EXISTS events (t REAL NOT NULL, msg TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS events_t ON events (t);
-- Vorlagenwechsel (mining.notify) fuer den Muster-Check: wie lange nach einem Wechsel kam ein Share?
CREATE TABLE IF NOT EXISTS notifies (t REAL NOT NULL, conn TEXT, height INTEGER, clean INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS notifies_t ON notifies (t);
"""

# Hall of Fame: besondere Shares (ab X Nullen und Bloecke). Wird nie aufgeraeumt.
FAME_SCHEMA = """
CREATE TABLE fame (
    hash TEXT PRIMARY KEY, t REAL NOT NULL, diff REAL NOT NULL, zeros INTEGER NOT NULL,
    worker TEXT, ip TEXT, height INTEGER, block INTEGER NOT NULL DEFAULT 0, status TEXT, error TEXT);
CREATE INDEX fame_diff ON fame (diff);
"""
FAME_COLS = ("hash", "t", "diff", "zeros", "worker", "ip", "height", "block", "status", "error")
# Einzelwerte (Spalte fame.details, JSON) nur fuer so viele der besten Eintraege behalten, damit die
# Datenbank bei niedriger Schwelle nicht unbegrenzt waechst. Die Oberflaeche zeigt ohnehin nur 100.
FAME_DETAILS_KEEP = 1000


def db_path(data_dir):
    return os.path.join(data_dir, "sharewatch.db")


class Writer:
    """Fuer den sniffer: Snapshot ersetzen, Shares und Ereignisse anhaengen, alte Eintraege loeschen."""

    def __init__(self, data_dir, fame_zeros=16):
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
        if "age" not in have:   # neu in v1.9.0: Sekunden seit dem Vorlagenwechsel
            self.db.execute("ALTER TABLE shares ADD COLUMN age REAL")
        for col, typ in (("en2", "TEXT"), ("ntime", "INTEGER"), ("vbits", "TEXT")):
            if col not in have:   # neu in v1.10.0: die Zutaten des Shares
                self.db.execute(f"ALTER TABLE shares ADD COLUMN {col} {typ}")
        self.db.execute("CREATE INDEX IF NOT EXISTS shares_hash ON shares (hash)")
        if not self.db.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fame'").fetchone():
            # Neu angelegt: die noch vorhandenen Shares ab fame_zeros Nullen uebernehmen
            self.db.executescript(FAME_SCHEMA)
            self.db.execute(
                "INSERT OR IGNORE INTO fame (hash, t, diff, zeros, worker, ip, height, block, status, error) "
                "SELECT hash, t, diff, zeros, worker, ip, height, block, status, error FROM shares "
                "WHERE zeros >= ? OR block = 1", (fame_zeros,))
        if "details" not in {r[1] for r in self.db.execute("PRAGMA table_info(fame)")}:
            # Neu in v1.7.0. Aeltere Eintraege: nur die Nonce ist noch bekannt, solange der Share
            # nicht aus der Historie geloescht ist
            self.db.execute("ALTER TABLE fame ADD COLUMN details TEXT")
            old = self.db.execute("SELECT DISTINCT f.hash, s.nonce FROM fame f JOIN shares s ON s.hash = f.hash "
                                  "WHERE s.nonce IS NOT NULL").fetchall()
            self.db.executemany("UPDATE fame SET details = ? WHERE hash = ?",
                                [(json.dumps({"nonce": n}), h) for h, n in old])
        self.db.commit()

    def add_fame(self, rows):
        """Eintraege in die Hall of Fame (doppelte Hashes werden ignoriert)."""
        cols = FAME_COLS + ("details",)
        self.db.executemany(
            f"INSERT OR IGNORE INTO fame ({', '.join(cols)}) VALUES ({', '.join(':' + c for c in cols)})",
            [{**dict.fromkeys(cols), "block": False, **r,
              "details": json.dumps(r["details"]) if r.get("details") else None} for r in rows])

    def write(self, snapshot, shares=(), events=(), updates=(), fame=(), notifies=()):
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO snapshot (id, t, data) VALUES (1, ?, ?)",
                            (time.time(), json.dumps(snapshot)))
            self.db.executemany(
                "INSERT INTO shares (t, hash, diff, zeros, nonce, worker, height, best, block, ip, status, "
                "error, age, en2, ntime, vbits) VALUES (:t, :hash, :diff, :zeros, :nonce, :worker, :height, "
                ":best, :block, :ip, :status, :error, :age, :en2, :ntime, :vbits)",
                [{"height": None, "ip": None, "status": None, "error": None, "age": None, "en2": None,
                  "ntime": None, "vbits": None, **r} for r in shares])
            self.db.executemany(
                "INSERT INTO notifies (t, conn, height, clean) VALUES (:t, :conn, :height, :clean)",
                [{"conn": None, "height": None, "clean": 0, **r} for r in notifies])
            # Antworten des Pools (abgelehnt/veraltet) nachtragen
            self.add_fame(fame)
            self.db.executemany("UPDATE shares SET status = :status, error = :error WHERE hash = :hash",
                                updates)
            self.db.executemany("UPDATE fame SET status = :status, error = :error WHERE hash = :hash",
                                updates)
            self.db.executemany("INSERT INTO events (t, msg) VALUES (:t, :msg)", events)

    def prune(self, keep_days):
        cut = time.time() - keep_days * 86400
        with self.db:
            self.db.execute("DELETE FROM shares WHERE t < ?", (cut,))
            self.db.execute("DELETE FROM events WHERE t < ?", (cut,))
            self.db.execute("DELETE FROM notifies WHERE t < ?", (cut,))
            self.db.execute("UPDATE fame SET details = NULL WHERE details IS NOT NULL AND block = 0 AND hash NOT IN "
                            "(SELECT hash FROM fame ORDER BY diff DESC LIMIT ?)", (FAME_DETAILS_KEEP,))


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

    def fame(self, limit=100):
        """Hall of Fame: (Anzahl, die besten Eintraege nach Schwierigkeit)."""
        if not os.path.exists(self.path):
            return 0, []
        try:
            db = self._connect()
            try:
                n = db.execute("SELECT count(*) FROM fame").fetchone()[0]
                rows = db.execute(f"SELECT {', '.join(FAME_COLS)} FROM fame ORDER BY diff DESC LIMIT ?",
                                  (limit,)).fetchall()
            finally:
                db.close()
        except sqlite3.Error:
            return 0, []
        return n, [dict(zip(FAME_COLS, r)) for r in rows]

    def pattern_rows(self, limit=50000):
        """Die neuesten Shares fuer den Muster-Check, aelteste zuerst, als
        (Zeit, Hash, fuehrende Nullen, Schwierigkeit, Alter seit Vorlagenwechsel, Nonce,
        Extranonce 2, ntime, Version-Bits). Begrenzt, damit die
        Auswertung schnell bleibt."""
        if not os.path.exists(self.path):
            return []
        try:
            db = self._connect()
            try:
                have = {r[1] for r in db.execute("PRAGMA table_info(shares)")}
                cols = "t, hash, zeros, diff, " + ", ".join(
                    c if c in have else "NULL" for c in ("age", "nonce", "en2", "ntime", "vbits"))
                rows = db.execute(f"SELECT {cols} FROM shares ORDER BY t DESC LIMIT ?",
                                  (limit,)).fetchall()
            finally:
                db.close()
        except sqlite3.Error:
            return []
        rows.reverse()
        return rows

    def notify_gaps(self, since=None, limit=200000):
        """Abstaende zwischen aufeinanderfolgenden Vorlagenwechseln je Verbindung (Sekunden).
        Daraus ergibt sich, wie lange eine Vorlage jeweils gegolten hat."""
        if not os.path.exists(self.path):
            return []
        try:
            db = self._connect()
            try:
                if not db.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'notifies'"
                                  ).fetchone():
                    return []
                rows = db.execute("SELECT conn, t FROM notifies WHERE t >= ? ORDER BY t DESC LIMIT ?",
                                  (since or 0, limit)).fetchall()
            finally:
                db.close()
        except sqlite3.Error:
            return []
        last, gaps = {}, []
        for conn, t in rows:          # rueckwaerts: der naechste Wechsel ist schon bekannt
            nxt = last.get(conn)
            if nxt is not None and nxt > t:
                gaps.append(nxt - t)
            last[conn] = t
        return gaps

    def fame_entry(self, hash_hex):
        """Ein Eintrag der Hall of Fame mit Einzelwerten (details: dict oder None), None = unbekannt."""
        if not os.path.exists(self.path):
            return None
        try:
            db = self._connect()
            try:
                row = db.execute(f"SELECT {', '.join(FAME_COLS)}, details FROM fame WHERE hash = ?",
                                 (hash_hex,)).fetchone()
            finally:
                db.close()
        except sqlite3.Error:
            return None
        if not row:
            return None
        out = dict(zip(FAME_COLS, row))
        out["details"] = json.loads(row[-1]) if row[-1] else None
        return out

    def fame_key(self):
        """Kurzer Stand der Hall of Fame (Anzahl, letzter Zeitpunkt), damit die Oberflaeche
        die Liste nur bei Aenderungen neu laedt."""
        if not os.path.exists(self.path):
            return None
        try:
            db = self._connect()
            try:
                n, t, bad = db.execute("SELECT count(*), max(t), count(status) FROM fame").fetchone()
            finally:
                db.close()
        except sqlite3.Error:
            return None
        return f"{n}-{t}-{bad}"
