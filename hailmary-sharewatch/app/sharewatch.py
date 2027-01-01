#!/usr/bin/env python3
"""Share Watch - liest den Stratum-V1-Verkehr zwischen Miner und Pool mit
(nur lesend, per Packet-Socket), rechnet jeden Share nach und zeigt alles
live im Browser an. Keine Abhaengigkeiten ausser der Python-Standardbibliothek."""
import fcntl, hashlib, json, os, re, socket, struct, sys, threading, time
from collections import deque
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

import address
import notify
import patterns
import store

# Bekannte Pool-Ports auf dem Umbrel. Eigene Ports per STRATUM_PORTS="3456,2018,4000".
KNOWN_POOLS = {3456: "Bassin", 2018: "Public Pool", 23334: "DATUM"}


def parse_ports(text):
    ports = set()
    for part in re.split(r"[,\s]+", text or ""):
        if part.isdigit() and 0 < int(part) < 65536:
            ports.add(int(part))
    return ports


BASE_PORTS = (parse_ports(os.environ.get("STRATUM_PORTS")) or set(KNOWN_POOLS)) \
    | parse_ports(os.environ.get("STRATUM_PORT"))
STRATUM_PORTS = set(BASE_PORTS)   # + eigene Ports aus den Einstellungen
IGNORED = set()                   # Miner (IP oder Worker), die nicht ausgewertet werden
WEB_PORT = int(os.environ.get("WEB_PORT", "5090"))
DATA_DIR = os.environ.get("DATA_DIR", "/data")
HISTORY_DAYS = float(os.environ.get("HISTORY_DAYS", "30"))
STALE_AFTER = 30  # Sekunden ohne neuen Snapshot -> Mitleser gilt als ausgefallen
STATE_FILE = os.path.join(DATA_DIR, "state.json")
SETTINGS_FILE = os.path.join(DATA_DIR, "settings.json")
APP_DIR = os.path.dirname(os.path.abspath(__file__))
os.environ.setdefault("TZ", "Europe/Berlin")
try:
    time.tzset()
except AttributeError:
    pass

DIFF1 = 0xffff * 2 ** 208
MASK = 0x1fffe000
lock = threading.Lock()

state = {
    "started": time.time(),
    "enonce1": None,     # der zuletzt aktiven Verbindung (fuer die Anzeige)
    "share_diff": None,  # der zuletzt aktiven Verbindung
    "shares": 0,
    "rejected": 0,
    "best_days": {},     # "YYYY-MM-DD" -> bester Share des Tages
    "miners_ever": {},   # Worker -> {"best", "total"} (Allzeit, gespeichert)
    "buckets": [],       # 10-Minuten-Bloecke der letzten 24 h: [t, Arbeit (Σ Diff), bester Share, Shares, Share-Diff]
    "best_session": 0.0,
    "best_ever": 0.0,
    "best_ever_hash": None,
    "best_ever_time": None,
    "total_ever": 0,
    "zeros": {},
    "job": None,
    "last_share": None,
    "events": deque(maxlen=50),
    "recent": deque(maxlen=300),
    "blocks": [],
}
seen_submits, seen_set = deque(maxlen=5000), set()
conns = {}    # (Miner-IP, Miner-Port, Pool-Port) -> Conn
miners = {}   # Worker-Name -> Miner
DEFAULT_CONN = ("test", 0, 0)


def dsha(b):
    return hashlib.sha256(hashlib.sha256(b).digest()).digest()


def target_from_bits(bits_hex):
    b = int(bits_hex, 16)
    return (b & 0xffffff) * 2 ** (8 * ((b >> 24) - 3))


# Neue Shares und Ereignisse, die der sniffer noch in die Datenbank schreiben muss
outbox = {"shares": [], "events": [], "updates": [], "fame": [], "notifies": []}


def event(msg, key=None, **args):
    """Ereignis fuer Log und Oberflaeche. key + args erlauben der Oberflaeche die Uebersetzung
    (Englisch/Deutsch), msg ist der deutsche Text fuer das Log und als Rueckfall."""
    e = {"t": time.time(), "msg": msg}
    if key:
        e["key"], e["args"] = key, args
    state["events"].appendleft(e)
    outbox["events"].append(e)
    print(time.strftime("%H:%M:%S"), msg, flush=True)


# ---------- Coinbase lesen (Hoehe, Auszahlung, Text) ----------
def varint(b, i):
    n = b[i]
    if n < 0xfd:
        return n, i + 1
    if n == 0xfd:
        return struct.unpack_from("<H", b, i + 1)[0], i + 3
    if n == 0xfe:
        return struct.unpack_from("<I", b, i + 1)[0], i + 5
    return struct.unpack_from("<Q", b, i + 1)[0], i + 9


def coinbase_en_len(cb1):
    """Gesamtlaenge extranonce1 + extranonce2 = letzter Push-Opcode in coinb1 (z. B. 0x0c = 12)."""
    try:
        n = int(cb1[-2:], 16)
        return n if 1 <= n <= 75 else 12
    except ValueError:
        return 12


def parse_coinbase(cb1, cb2, en_len):
    i = parse_coinbase_full(cb1, cb2, en_len)
    return i["height"], i["reward"], i["text"]


def parse_coinbase_full(cb1, cb2, en_len):
    """Hoehe, Belohnung, Text und Output-Scripts (hex -> Betrag) der Coinbase."""
    try:
        tx = bytes.fromhex(cb1) + b"\0" * en_len + bytes.fromhex(cb2)
        i = 4
        if tx[4] == 0 and tx[5] == 1:  # segwit marker
            i = 6
        _, i = varint(tx, i)
        i += 36
        slen, i = varint(tx, i)
        script = tx[i:i + slen]
        i += slen + 4
        hl = script[0]
        height = int.from_bytes(script[1:1 + hl], "little")
        runs = re.findall(rb"[ -~]{4,}", script[1 + hl:])
        text = "  ".join(r.decode().strip() for r in runs)
        nout, i = varint(tx, i)
        reward, outputs = 0, {}
        for _ in range(nout):
            value = struct.unpack_from("<Q", tx, i)[0]
            reward += value
            i += 8
            pl, i = varint(tx, i)
            script = tx[i:i + pl].hex()
            outputs[script] = outputs.get(script, 0) + value
            i += pl
        return {"height": height, "reward": reward, "text": text, "outputs": outputs}
    except Exception:
        return {"height": None, "reward": None, "text": None, "outputs": None}


# ---------- Share nachrechnen ----------
def share_header(job, en1, params):
    """Der 80 Byte lange Blockkopf, den der Miner gehasht hat."""
    prev, cb1, cb2, branches, version, nbits = job[:6]
    en2, ntime, nonce = params[2], params[3], params[4]
    vbits = params[5] if len(params) > 5 else "00000000"
    m = dsha(bytes.fromhex(cb1 + en1 + en2 + cb2))
    for br in branches:
        m = dsha(m + bytes.fromhex(br))
    pb = bytes.fromhex(prev)
    pb = b"".join(pb[i:i + 4][::-1] for i in range(0, 32, 4))
    ver = (int(version, 16) & ~MASK) | (int(vbits, 16) & MASK)
    return (struct.pack("<I", ver) + pb + m + bytes.fromhex(ntime)[::-1]
            + bytes.fromhex(nbits)[::-1] + bytes.fromhex(nonce)[::-1])


def share_hash(job, en1, params):
    return dsha(share_header(job, en1, params))[::-1]


def share_details(job, en1, params):
    """Alle Einzelwerte, aus denen sich der Hash nachrechnen laesst (fuer die Hall of Fame).
    Vorheriger Block, Merkle-Root, Zeit und nBits stecken im Blockkopf (header)."""
    return {"header": share_header(job, en1, params).hex(), "job": params[1],
            "coinb1": job[1], "en1": en1, "en2": params[2], "coinb2": job[2], "branches": list(job[3]),
            "version": job[4], "vbits": params[5] if len(params) > 5 else None, "nonce": params[4]}


def candidates(job_id, start, length=4):
    """ckpool startet den extranonce1-Zaehler mit der Startzeit des Pools (Unix-Sekunden)
    und zaehlt pro Verbindung hoch. Die Startzeit steht vorne in der Job-ID, kann aber
    ein paar Sekunden spaeter liegen. Der Zaehler ist eine 64-Bit-Zahl in umgekehrter
    Bytefolge, davon die ersten `length` Bytes (nonce1length, Standard 4, in Bassin 2-8 einstellbar).
    Bei 8 Bytes haengen also vier Null-Bytes am bekannten 4-Byte-Wert."""
    base = int(job_id[:8], 16)
    seen = set()
    order = []
    if start:  # zuerst rund um einen bekannten Wert (andere Verbindung oder frueher)
        last = struct.unpack("<I", (bytes.fromhex(start) + bytes(4))[:4])[0]
        order += [last + k for k in range(-0x2000, 0x2000)]
    order += [base + k for k in range(-0x1000, 0x1000)]
    order += [base + k for k in range(0x1000, 0x40000)]
    for c in order:
        c &= 0xffffffff
        if c not in seen:
            seen.add(c)
            yield struct.pack("<Q", c)[:length].hex()


def ip_text(ip):
    return socket.inet_ntoa(ip) if isinstance(ip, bytes) and len(ip) == 4 else str(ip)


EST_MIN = 10  # so viele Shares braucht die Schaetzung der Share-Schwierigkeit


class Conn:
    """Eine Stratum-Verbindung Miner <-> Pool. extranonce1, Jobs und Schwierigkeit
    gelten pro Verbindung (bei Solo-Pools hat jeder Miner seine eigene Coinbase)."""

    def __init__(self, key):
        self.key = key
        self.ip = ip_text(key[0])
        self.pool_port = key[2]
        self.pool = KNOWN_POOLS.get(key[2], f"Port {key[2]}")
        self.enonce1 = None
        self.share_diff = None       # vom Pool zugewiesen; unbekannt, wenn wir mitten in der Verbindung dazukommen
        self.diff_samples = deque(maxlen=100)  # Shares, solange share_diff unbekannt ist
        self.unbooked = []           # Zeiten von Shares, die im Diagramm noch ohne Arbeit stehen
        self.jobs = {}
        self.job_t = {}              # Job-ID -> Zeitpunkt der mining.notify (Vorlagenwechsel)
        self.job_order = deque()
        self.job = None              # Anzeige-Infos zum letzten Job
        self.worker = None
        self.submits = {}            # Stratum-id -> Share-Datensatz (oder None, solange unbekannt)
        self.submit_order = deque()
        self.answers = {}            # Antworten, die vor dem Nachrechnen ankamen
        self.submit_t = {}           # Stratum-id -> Zeitpunkt des Submits (fuer die Antwortzeit)
        self.search_running = False
        self.search_pending = deque(maxlen=200)
        self.search_pause = 0
        self.last_seen = time.time()

    def valid_samples(self):
        """Abgelehnte Shares zaehlen nicht: sie koennen unter der zugewiesenen Schwierigkeit liegen."""
        return [r["diff"] for r in self.diff_samples if r["status"] not in ("rejected", "stale")]

    def est_diff(self):
        """Zugewiesene Schwierigkeit aus den Shares schaetzen. Der Pool meldet sie nur bei Aenderungen,
        nach einem Neustart der App fehlt sie also oft stundenlang. Der kleinste von n Shares liegt im
        Mittel um den Faktor n/(n-1) ueber der Grenze, das wird herausgerechnet."""
        vals = self.valid_samples()
        n = len(vals)
        return min(vals) * (n - 1) / n if n >= EST_MIN else None

    def add_job(self, job_id, job, t=None):
        self.jobs[job_id] = job
        self.job_t[job_id] = t or time.time()
        self.job_order.append(job_id)
        while len(self.job_order) > 100:
            old = self.job_order.popleft()
            self.jobs.pop(old, None)
            self.job_t.pop(old, None)


def conn_for(key):
    c = conns.get(key)
    if c is None:
        c = conns[key] = Conn(key)
        if len(conns) > 256:  # alte Verbindungen vergessen
            for k in sorted(conns, key=lambda k: conns[k].last_seen)[:64]:
                conns.pop(k, None)
    c.last_seen = time.time()
    return c


class Miner:
    """Zahlen pro Worker (ein Geraet kann mehrere Verbindungen haben)."""

    def __init__(self, worker):
        self.worker = worker
        self.ips = []
        self.pool = None
        self.shares = 0
        self.accepted = 0
        self.rejected = 0
        self.stale = 0
        self.last_error = None
        self.best = 0.0
        self.best_hash = None
        self.last_share = None
        self.first_share = None
        self.work = deque()          # (Zeit, zugewiesene Schwierigkeit oder Conn, solange unbekannt)
        self.lat = deque()           # (Zeit, Antwortzeit des Pools in ms)
        self.address = address.from_worker(worker)
        self.script = address.script_for(self.address)
        self.payout = None           # None = unbekannt, True = passt, False = falsch
        self.warned = False
        self.offline_sent = False

    def hashrate(self, now, window=600):
        while self.work and now - self.work[0][0] > window:
            self.work.popleft()
        if len(self.work) < 3:
            return None
        est = {}
        for _, d in self.work:
            if isinstance(d, Conn) and d not in est:
                est[d] = d.est_diff()
        diffs = [est[d] if isinstance(d, Conn) else d for _, d in self.work]
        known = [d for d in diffs if d]
        if not known:
            return None
        span = max(now - self.work[0][0], 60)
        # Shares ohne Schaetzung (z. B. kurz vor einem Neuverbinden) mit dem letzten bekannten Wert rechnen
        return sum(d or known[-1] for d in diffs) * 2 ** 32 / span

    def shares_missing(self):
        """So viele Shares fehlen noch, bis eine Hashrate angezeigt werden kann (nach hashrate() aufrufen)."""
        missing = 3 - len(self.work)
        if self.work and isinstance(self.work[-1][1], Conn):
            missing = max(missing, EST_MIN - len(self.work[-1][1].valid_samples()))
        return max(missing, 1)

    def latency(self, now, window=600):
        """Antwortzeit des Pools der letzten 10 Minuten: (Mittel, Hoechstwert) in ms oder (None, None)."""
        while self.lat and now - self.lat[0][0] > window:
            self.lat.popleft()
        if not self.lat:
            return None, None
        vals = [ms for _, ms in self.lat]
        return sum(vals) / len(vals), max(vals)

    def view(self, now):
        ever = state["miners_ever"].get(self.worker, {})
        lat, lat_max = self.latency(now)
        rate = self.hashrate(now)
        return {"worker": self.worker, "ips": self.ips, "pool": self.pool,
                "shares": self.shares, "accepted": self.accepted, "rejected": self.rejected,
                "stale": self.stale, "last_error": self.last_error,
                "best": self.best, "best_hash": self.best_hash,
                "best_ever": ever.get("best", 0.0), "total_ever": ever.get("total", 0),
                "last_share": self.last_share, "hashrate": rate,
                "hashrate_missing": self.shares_missing() if rate is None and self.work else None,
                "latency": lat, "latency_max": lat_max,
                "address": self.address if self.script else None, "payout": self.payout}


def miner_for(worker, conn):
    m = miners.get(worker)
    if m is None:
        m = miners[worker] = Miner(worker)
    if conn.ip not in m.ips and conn.key != DEFAULT_CONN:
        m.ips.append(conn.ip)
    m.pool = conn.pool
    return m


def check_payout(m, conn):
    """Geht die Belohnung in der aktuellen Blockvorlage an die Adresse im Worker-Namen?"""
    if not m.script or not conn.job or conn.job.get("outputs") is None:
        return
    ok = m.script.hex() in conn.job["outputs"]
    if ok != m.payout:
        m.payout = ok
        if not ok and not m.warned:
            m.warned = True
            event(f"ACHTUNG: Die Blockvorlage fuer {m.worker} zahlt NICHT an {m.address}!", "payout_wrong",
                  worker=m.worker, address=m.address)
            if (state.get("settings") or {}).get("n_payout", True):
                note("payout", 5, "warning", 3600, worker=m.worker, address=m.address)
        elif ok:
            m.warned = False


def search_worker(conn, job_id, job, params, start, length=4):
    found = None
    for en in candidates(job_id, start, length):
        if share_hash(job, en, params)[:4] == b"\0\0\0\0":
            found = en
            break
    with lock:
        conn.search_running = False
        if not found:
            conn.search_pause = time.time() + 300
            conn.search_pending.clear()
            event(f"extranonce1 fuer {conn.ip} nicht gefunden - neuer Versuch in 5 Minuten", "en1_not_found", ip=conn.ip)
            return
        conn.enonce1 = found
        state["enonce1"] = found
        event(f"extranonce1 fuer {conn.ip} gefunden: {found}", "en1_found", ip=conn.ip, en1=found)
        pending = list(conn.search_pending)
        conn.search_pending.clear()
        for p, sid in pending:
            on_submit(p, conn, sid, replay=True)


def known_enonce1(conn):
    if conn.enonce1:
        return conn.enonce1
    others = sorted((c for c in conns.values() if c.enonce1), key=lambda c: -c.last_seen)
    return others[0].enonce1 if others else None


def on_submit(params, conn=None, sid=None, replay=False, t=None):
    conn = conn or conn_for(DEFAULT_CONN)
    key = tuple(params[:6])
    if not replay:
        if key in seen_set:
            return
        if len(seen_submits) == seen_submits.maxlen:
            seen_set.discard(seen_submits[0])
        seen_submits.append(key)
        seen_set.add(key)
        if sid is not None:
            conn.submits[sid] = None
            conn.submit_t[sid] = t or time.time()
            conn.submit_order.append(sid)
            while len(conn.submit_order) > 500:
                old = conn.submit_order.popleft()
                conn.submits.pop(old, None)
                conn.answers.pop(old, None)
                conn.submit_t.pop(old, None)
    job = conn.jobs.get(params[1])
    if job is None or is_ignored(conn, params[0]):
        return
    if conn.search_running:
        conn.search_pending.append((params, sid))
        return
    h = share_hash(job, conn.enonce1 or "00000000", params)
    if h[:4] != b"\0\0\0\0":
        if replay or time.time() < conn.search_pause:
            return
        en1_len = int(job[1][-2:], 16) - len(params[2]) // 2
        if not 2 <= en1_len <= 8:
            conn.search_pause = time.time() + 300
            event(f"extranonce1 hat {en1_len} Bytes - Suche nicht moeglich, bitte Miner {conn.ip} neu verbinden lassen",
                  "en1_len", ip=conn.ip, n=en1_len)
            return
        conn.search_running = True
        conn.search_pending.append((params, sid))
        event(f"Suche extranonce1 fuer {conn.ip} im Hintergrund ...", "en1_search", ip=conn.ip)
        threading.Thread(target=search_worker, args=(conn, params[1], job, params, known_enonce1(conn), en1_len),
                         daemon=True).start()
        return
    hv = int.from_bytes(h, "big")
    diff = DIFF1 / hv if hv else float("inf")
    zeros = len(h.hex()) - len(h.hex().lstrip("0"))
    now = time.time()
    is_block = hv <= target_from_bits(job[5])
    worker = params[0]
    m = miner_for(worker, conn)
    state["shares"] += 1
    state["total_ever"] += 1
    state["zeros"][str(zeros)] = state["zeros"].get(str(zeros), 0) + 1
    m.shares += 1
    m.last_share = now
    m.first_share = m.first_share or now
    m.work.append((now, conn.share_diff or conn))
    ever = state["miners_ever"].setdefault(worker, {"best": 0.0, "total": 0})
    ever["total"] += 1
    job_t = conn.job_t.get(params[1])
    age = now - job_t if job_t and now >= job_t else None
    # Die "Zutaten" des Shares: aus ihnen entsteht der Hash. Fuer den Muster-Check werden sie
    # mitgespeichert, damit sich die guten Shares mit allen anderen vergleichen lassen.
    try:
        ntime = int(params[3], 16)
    except (TypeError, ValueError, IndexError):
        ntime = None
    rec = {"t": now, "hash": h.hex(), "diff": diff, "zeros": zeros, "nonce": params[4],
           "worker": worker, "ip": conn.ip, "best": False, "block": is_block, "status": None,
           "error": None, "age": age, "en2": params[2], "ntime": ntime,
           "vbits": params[5] if len(params) > 5 else None}
    if not conn.share_diff:
        conn.diff_samples.append(rec)
    if diff > state["best_session"]:
        state["best_session"] = diff
        rec["best"] = True
    day = time.strftime("%Y-%m-%d", time.localtime(now))
    if diff > state["best_days"].get(day, 0):
        state["best_days"][day] = diff
        for d in sorted(state["best_days"])[:-60]:
            del state["best_days"][d]
    if diff > m.best:
        m.best, m.best_hash = diff, h.hex()
    if diff > ever["best"]:
        ever["best"] = diff
    if diff > state["best_ever"]:
        state["best_ever"], state["best_ever_hash"], state["best_ever_time"] = diff, h.hex(), now
        if (state.get("settings") or {}).get("n_best", True) and state["total_ever"] > 1:
            note("best", 4, "trophy", 300, worker=worker, diff=diff, zeros=zeros)
        event(f"Neuer Allzeit-Bestwert: {diff:,.0f} ({worker})".replace(",", "."), "best_ever", diff=diff, worker=worker)
    cfg = state.get("settings") or {}
    if is_block and cfg.get("n_block", True):
        note("block", 5, "tada", 0, worker=worker, height=job[6], hash=h.hex())
    elif cfg.get("n_zeros") and zeros >= cfg["n_zeros"]:
        note("zeros", 4, "zap", 60, worker=worker, zeros=zeros, diff=diff)
    if is_block or zeros >= cfg.get("fame_zeros", 16):
        outbox["fame"].append({**rec, "height": job[6],
                               "details": {**share_details(job, conn.enonce1 or "00000000", params),
                                           "age": age}})
        event(f"Neu in der Hall of Fame: {zeros} Nullen, {diff:,.0f} ({worker})".replace(",", "."), "fame",
              zeros=zeros, diff=diff, worker=worker)
    if m.offline_sent:
        m.offline_sent = False
        note("online", 2, "white_check_mark", 0, worker=worker)
    if is_block:
        state["blocks"].append({"t": now, "hash": h.hex(), "height": job[6], "worker": worker})
        event(f"!!! BLOCK GEFUNDEN !!! Hoehe {job[6]}  {h.hex()}  ({worker})", "block_found",
              height=job[6], hash=h.hex(), worker=worker)
        save_state()
    add_to_bucket(now, conn.share_diff, diff)
    book_estimated(conn, now)
    state["last_share"] = now
    state["recent"].appendleft(rec)
    outbox["shares"].append({**rec, "height": job[6]})
    if sid is not None and sid in conn.submits:
        conn.submits[sid] = rec
        if sid in conn.answers:
            apply_answer(conn, sid, *conn.answers.pop(sid))


BUCKET = 600


def current_bucket(now):
    """10-Minuten-Block zu now: [t, Arbeit, bester Share, Shares, Share-Diff,
    Σ Antwortzeit ms, Anzahl Antworten, laengste Antwortzeit ms]. Haelt 24 h."""
    t = int(now // BUCKET * BUCKET)
    b = state["buckets"]
    if not b or b[-1][0] != t:
        b.append([t, 0.0, 0.0, 0, None, 0.0, 0, 0.0])
        cut = t - 86400
        while b and b[0][0] <= cut:
            b.pop(0)
    cur = b[-1]
    while len(cur) < 8:  # Bloecke aus aelteren Versionen haben nur 5 Felder
        cur.append(0)
    return cur


def add_latency(conn, sid, now):
    """Antwortzeit = Zeit zwischen Submit des Miners und Antwort des Pools (erste Sichtung)."""
    t0 = conn.submit_t.pop(sid, None)
    if t0 is None:
        return
    ms = max(0.0, (now - t0) * 1000)
    if ms > 60000:  # keine sinnvolle Antwortzeit mehr (z. B. Uhrsprung)
        return
    worker = conn.worker or (conn.submits.get(sid) or {}).get("worker")
    if worker:
        miner_for(worker, conn).lat.append((now, ms))
    cur = current_bucket(now)
    cur[5] += ms
    cur[6] += 1
    cur[7] = max(cur[7], ms)


def add_to_bucket(now, assigned, diff):
    """Zeitreihe fuer die Diagramme: pro 10 Minuten Arbeit (fuer die Hashrate), bester Share,
    Anzahl Shares und zuletzt zugewiesene Share-Schwierigkeit. Haelt 24 h."""
    cur = current_bucket(now)
    cur[1] += assigned or 0
    cur[2] = max(cur[2], diff)
    cur[3] += 1
    if assigned:
        cur[4] = assigned


def book_estimated(conn, now):
    """Shares ohne bekannte Schwierigkeit im Diagramm nachtragen, sobald es einen Wert gibt."""
    if not conn.share_diff:
        conn.unbooked.append(now)
    if not conn.unbooked:
        return
    d = conn.share_diff or conn.est_diff()
    if not d:
        return
    by_time = {b[0]: b for b in state["buckets"]}
    for ts in conn.unbooked:
        b = by_time.get(int(ts // BUCKET * BUCKET))
        if b:
            b[1] += d
    conn.unbooked = []


def error_text(err):
    if isinstance(err, list) and len(err) >= 2:
        return str(err[1])
    if isinstance(err, dict):
        return str(err.get("message") or err)
    return str(err) if err else "abgelehnt"


def apply_answer(conn, sid, ok, err):
    rec = conn.submits.get(sid)
    if rec is None:  # Share noch nicht nachgerechnet -> Antwort merken
        conn.answers[sid] = (ok, err)
        return
    if rec["status"] is not None:
        return
    m = miner_for(rec["worker"], conn)
    if ok:
        rec["status"] = "ok"
        m.accepted += 1
        return
    text = error_text(err)
    rec["status"] = "stale" if "stale" in text.lower() else "rejected"
    rec["error"] = text
    m.rejected += 1
    state["rejected"] += 1
    if rec["status"] == "stale":
        m.stale += 1
    m.last_error = text
    outbox["updates"].append({"hash": rec["hash"], "t": rec["t"], "status": rec["status"], "error": text})
    event(f"Share von {rec['worker']} abgelehnt: {text}", "rejected", worker=rec["worker"], error=text)


def on_message(o, conn_key=None, from_pool=None, t=None):
    meth, res = o.get("method"), o.get("result")
    with lock:
        conn = conn_for(conn_key or DEFAULT_CONN)
        if meth == "mining.notify":
            p = o["params"]
            if p[0] in conn.jobs:
                return
            info = parse_coinbase_full(p[2], p[3], coinbase_en_len(p[2]))
            now_notify = t or time.time()
            conn.add_job(p[0], (p[1], p[2], p[3], p[4], p[5], p[6], info["height"]), now_notify)
            # Fuer den Muster-Check: wann kam welche Vorlage (pro Verbindung)
            outbox["notifies"].append({"t": now_notify, "conn": conn.ip, "height": info["height"],
                                       "clean": 1 if p[8] else 0})
            nd = DIFF1 / target_from_bits(p[6])
            new_height = not conn.job or conn.job.get("height") != info["height"]
            conn.job = {"id": p[0], "height": info["height"], "reward": info["reward"],
                        "text": info["text"], "outputs": info["outputs"],
                        "tx_branches": len(p[4]), "net_diff": nd, "t": time.time(), "pool": conn.pool}
            prev = state["job"]
            state["job"] = {k: v for k, v in conn.job.items() if k != "outputs"}
            if p[8] and (not prev or prev.get("height") != info["height"]) and new_height:
                event(f"Neuer Block im Netzwerk - Miner arbeiten jetzt an Hoehe {info['height']}", "new_block",
                      height=info["height"])
            if conn.worker:
                check_payout(miner_for(conn.worker, conn), conn)
        elif meth == "mining.set_difficulty":
            d = o["params"][0]
            if conn.share_diff != d:
                conn.share_diff = d
                state["share_diff"] = d
                who = conn.worker or conn.ip
                event(f"Share-Schwierigkeit fuer {who} jetzt {d:,}".replace(",", "."), "share_diff", who=who, diff=d)
        elif meth == "mining.authorize":
            conn.worker = (o.get("params") or [None])[0]
            if conn.worker:
                m = miner_for(conn.worker, conn)
                check_payout(m, conn)
        elif meth == "mining.submit":
            p = o["params"]
            if conn.worker != p[0]:
                conn.worker = p[0]
                check_payout(miner_for(p[0], conn), conn)
            on_submit(p, conn, o.get("id"), t=t)
        elif from_pool is not False and "result" in o and meth is None:
            sid = o.get("id")
            if isinstance(res, list) and len(res) >= 2 and isinstance(res[1], str):
                conn.enonce1 = res[1].lower()
                conn.search_pause = 0
                state["enonce1"] = conn.enonce1
                event(f"Miner {conn.ip} angemeldet, extranonce1 = {res[1]}", "subscribed", ip=conn.ip, en1=res[1])
            elif sid in conn.submits:
                add_latency(conn, sid, t or time.time())
                apply_answer(conn, sid, res is True, o.get("error"))


# ---------- Mitschnitt (nur lesend) ----------
def parse_line(line):
    """Eine Stratum-Zeile als JSON lesen. Alles vor der ersten '{' wird ignoriert
    (z. B. Header-Reste in tcpdump-Ausgaben). Gibt None zurueck, wenn es kein JSON ist."""
    if isinstance(line, bytes):
        line = line.decode("utf-8", "replace")
    i = line.find("{")
    if i < 0:
        return None
    try:
        o = json.loads(line[i:].strip())
    except ValueError:
        return None
    return o if isinstance(o, dict) else None


def parse_packet(pkt, ifindex, ports):
    """IPv4/TCP-Paket (ohne Ethernet-Header, wie bei SOCK_DGRAM) zerlegen.
    Gibt (flow_key, seq, flags, payload) zurueck oder None, wenn es nicht zum Port gehoert."""
    if len(pkt) < 40 or pkt[0] >> 4 != 4 or pkt[9] != 6:
        return None
    ihl = (pkt[0] & 15) * 4
    tot = struct.unpack_from("!H", pkt, 2)[0] or len(pkt)
    t = pkt[ihl:tot]
    if len(t) < 20:
        return None
    sport, dport, seq = struct.unpack_from("!HHI", t, 0)
    if isinstance(ports, int):
        ports = (ports,)
    if sport not in ports and dport not in ports:
        return None
    off = (t[12] >> 4) * 4
    key = (ifindex, pkt[12:16], sport, pkt[16:20], dport)
    return key, seq, t[13], t[off:]


def conn_of(flow_key, ports):
    """Aus einem Flow (ifindex, src_ip, sport, dst_ip, dport) die Verbindung und die Richtung."""
    _, src, sport, dst, dport = flow_key
    if sport in ports and dport not in ports:
        return (dst, dport, sport), True
    return (src, sport, dport), False


class Reassembler:
    """Einfache TCP-Reassemblierung pro Flow: Duplikate und Wiederholungen werden
    verworfen, bei einer Luecke wird neu aufgesetzt. feed() liefert fertige Zeilen."""
    MAX_FLOWS = 64
    MAX_BUF = 1 << 20

    def __init__(self):
        self.flows = {}

    def feed(self, key, seq, flags, data):
        if flags & 0x05:  # FIN oder RST
            self.flows.pop(key, None)
        if not data:
            return []
        f = self.flows.get(key)
        if f is None:
            f = self.flows[key] = {"next": seq, "buf": b""}
        d = ((seq - f["next"] + 2 ** 31) % 2 ** 32) - 2 ** 31  # vorzeichenbehafteter Abstand
        if d > 0:  # Luecke im Mitschnitt -> neu aufsetzen
            f["next"], f["buf"], d = seq, b"", 0
        if d < 0:  # (teilweise) wiederholtes Paket
            if -d >= len(data):
                return []
            data = data[-d:]
        f["next"] = (f["next"] + len(data)) % 2 ** 32
        f["buf"] += data
        if len(self.flows) > self.MAX_FLOWS:
            self.flows.clear()
        if len(f["buf"]) > self.MAX_BUF:
            f["buf"] = b""
        *lines, f["buf"] = f["buf"].split(b"\n")
        return lines


SIOCGSTAMP = 0x8906


def packet_time(sock):
    """Empfangszeit des letzten Pakets laut Kernel (genauer als die Uhr beim Auswerten,
    falls Pakete kurz im Puffer warten). Rueckfall: jetzt."""
    try:
        sec, usec = struct.unpack("@ll", fcntl.ioctl(sock, SIOCGSTAMP, b"\0" * struct.calcsize("@ll")))
        return sec + usec / 1e6
    except (OSError, struct.error):
        return time.time()


def capture():
    s = socket.socket(socket.AF_PACKET, socket.SOCK_DGRAM, socket.htons(0x0003))
    s.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 8 * 1024 * 1024)
    ra = Reassembler()
    names = ", ".join(f"{p} ({KNOWN_POOLS[p]})" if p in KNOWN_POOLS else str(p) for p in sorted(STRATUM_PORTS))
    event(f"Lausche auf Stratum-Ports {names}", "listening", ports=names)
    while True:
        pkt, addr = s.recvfrom(262144)
        if addr[1] != 0x0800:
            continue
        ts = packet_time(s)
        p = parse_packet(pkt, addr[0], STRATUM_PORTS)
        if p is None:
            continue
        ckey, from_pool = conn_of(p[0], STRATUM_PORTS)
        for line in ra.feed(*p):
            line = line.strip()
            if not line.startswith(b"{"):
                continue
            o = parse_line(line)
            if o is None:
                continue
            try:
                on_message(o, ckey, from_pool, ts)
            except Exception as e:
                print("Fehler bei Nachricht:", repr(e), flush=True)


# ---------- Einstellungen (/data/settings.json, geschrieben von web, gelesen vom sniffer) ----------
class SettingsError(ValueError):
    """Fehler in den Einstellungen: deutscher Text plus Schluessel fuer die Uebersetzung."""

    def __init__(self, msg, code, **args):
        super().__init__(msg)
        self.code, self.args_ = code, args


def default_settings():
    return {"extra_ports": [], "history_days": HISTORY_DAYS, "shorten": True, "ignore": [],
            "language": "auto", "theme": "auto",
            # Benachrichtigungen
            "ntfy_url": "", "telegram_token": "", "telegram_chat": "",
            "n_block": True, "n_best": True, "n_zeros": 0, "n_payout": True, "n_offline": 10,
            # Hall of Fame: Shares ab so vielen fuehrenden Nullen dauerhaft speichern
            "fame_zeros": 16}


TOKEN_MASK = "***"


def public_settings(cfg):
    """Einstellungen ohne Geheimnisse (fuer Oberflaeche, Snapshot und Datenbank)."""
    out = dict(cfg)
    tok = out.get("telegram_token") or ""
    out["telegram_token"] = (TOKEN_MASK + tok[-4:]) if tok else ""
    return out


def clean_settings(raw, old=None):
    """Eingaben pruefen. Wirft ValueError mit einer verstaendlichen Meldung.
    old: bisherige Einstellungen, damit ein maskierter Telegram-Token erhalten bleibt."""
    if not isinstance(raw, dict):
        raise SettingsError("Ungueltige Daten", "invalid")
    out = default_settings()
    ports = raw.get("extra_ports", [])
    if isinstance(ports, str):
        ports = re.split(r"[,\s]+", ports.strip()) if ports.strip() else []
    clean = []
    for p in ports:
        try:
            n = int(p)
        except (TypeError, ValueError):
            raise SettingsError(f"Port '{p}' ist keine Zahl", "port_nan", port=str(p))
        if not 1 <= n <= 65535:
            raise SettingsError(f"Port {n} liegt nicht zwischen 1 und 65535", "port_range", port=n)
        if n not in clean:
            clean.append(n)
    if len(clean) > 16:
        raise SettingsError("Hoechstens 16 eigene Ports", "port_count")
    out["extra_ports"] = sorted(clean)
    try:
        days = float(raw.get("history_days", out["history_days"]))
    except (TypeError, ValueError):
        raise SettingsError("Historie muss eine Zahl sein", "days_nan")
    if not 1 <= days <= 365:
        raise SettingsError("Historie muss zwischen 1 und 365 Tagen liegen", "days_range")
    out["history_days"] = days
    out["shorten"] = bool(raw.get("shorten", True))
    ignore = raw.get("ignore", [])
    if isinstance(ignore, str):
        ignore = [x for x in re.split(r"[,\s]+", ignore.strip()) if x]
    if not isinstance(ignore, list) or len(ignore) > 50 or any(len(str(x)) > 120 for x in ignore):
        raise SettingsError("Ignorierliste ist zu lang", "ignore_long")
    out["ignore"] = [str(x) for x in ignore]
    lang = raw.get("language", "auto")
    if lang not in ("auto", "en", "de"):
        raise SettingsError("Sprache muss auto, en oder de sein", "language")
    out["language"] = lang
    theme = raw.get("theme", "auto")
    if theme not in ("auto", "light", "dark"):
        raise SettingsError("Darstellung muss auto, light oder dark sein", "theme")
    out["theme"] = theme
    url = str(raw.get("ntfy_url") or "").strip()
    if url and not notify.valid_url(url):
        raise SettingsError("Die ntfy-Adresse muss mit http:// oder https:// beginnen", "ntfy_url")
    out["ntfy_url"] = url
    tok = str(raw.get("telegram_token") or "").strip()
    if tok.startswith(TOKEN_MASK):
        tok = (old or {}).get("telegram_token", "")
    if tok and not re.fullmatch(r"\d{5,15}:[A-Za-z0-9_-]{20,80}", tok):
        raise SettingsError("Der Telegram-Token sieht nicht richtig aus (Zahl:Zeichen)", "tg_token")
    out["telegram_token"] = tok
    chat = str(raw.get("telegram_chat") or "").strip()
    if chat and not re.fullmatch(r"-?\d{1,20}|@[A-Za-z0-9_]{4,64}", chat):
        raise SettingsError("Die Telegram-Chat-ID muss eine Zahl oder @kanal sein", "tg_chat")
    if bool(tok) != bool(chat):
        raise SettingsError("Fuer Telegram braucht es Token und Chat-ID", "tg_both")
    out["telegram_chat"] = chat
    for k in ("n_block", "n_best", "n_payout"):
        out[k] = bool(raw.get(k, out[k]))
    try:
        for k in ("n_zeros", "n_offline", "fame_zeros"):
            v = raw.get(k, out[k])
            out[k] = int(v) if v not in (None, "") else 0
    except (TypeError, ValueError):
        raise SettingsError("Zahl erwartet", "nan")
    if not 0 <= out["n_zeros"] <= 64:
        raise SettingsError("Nullen muessen zwischen 0 und 64 liegen", "zeros_range")
    if not 0 <= out["n_offline"] <= 1440:
        raise SettingsError("Minuten muessen zwischen 0 und 1440 liegen", "offline_range")
    if not 1 <= out["fame_zeros"] <= 64:
        raise SettingsError("Hall of Fame: Nullen muessen zwischen 1 und 64 liegen", "fame_range")
    return out


# Texte der Benachrichtigungen (Sprache aus den Einstellungen, "auto" = Englisch)
NOTE = {
    "en": {"block": ("Block found!", "{worker} found a block at height {height}. Hash {hash}"),
           "best": ("New all-time best share", "{worker}: {diff} ({zeros} zeros)"),
           "zeros": ("Share with {zeros} zeros", "{worker}: {diff}"),
           "payout": ("Payout address wrong", "The block template for {worker} does not pay {address}."),
           "offline": ("Miner offline", "{worker} has sent no share for {min} minutes."),
           "online": ("Miner back", "{worker} is sending shares again."),
           "test": ("Share Watch test", "Notifications work.")},
    "de": {"block": ("Block gefunden!", "{worker} hat einen Block gefunden, Hoehe {height}. Hash {hash}"),
           "best": ("Neuer Allzeit-Bestwert", "{worker}: {diff} ({zeros} Nullen)"),
           "zeros": ("Share mit {zeros} Nullen", "{worker}: {diff}"),
           "payout": ("Auszahlungsadresse falsch", "Die Blockvorlage fuer {worker} zahlt nicht an {address}."),
           "offline": ("Miner offline", "{worker} hat seit {min} Minuten keinen Share geschickt."),
           "online": ("Miner wieder da", "{worker} schickt wieder Shares."),
           "test": ("Share Watch Test", "Benachrichtigungen funktionieren.")},
}


def note(kind, priority=3, tags="", min_gap=60, cfg=None, **args):
    cfg = cfg or state.get("settings") or {}
    lang = "de" if cfg.get("language") == "de" else "en"
    title, text = NOTE[lang][kind]
    if "diff" in args:
        args["diff"] = f"{args['diff']:,.0f}".replace(",", "." if lang == "de" else ",")
    return notify.send(cfg, kind if kind != "zeros" else f"zeros{args.get('zeros')}",
                       title.format(**args), text.format(**args), priority, tags, min_gap)


def load_settings():
    try:
        with open(SETTINGS_FILE) as fh:
            return clean_settings(json.load(fh))
    except FileNotFoundError:
        return default_settings()
    except Exception as e:
        print("Einstellungen nicht lesbar, nutze Standard:", e, flush=True)
        return default_settings()


def save_settings(cfg):
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = SETTINGS_FILE + ".tmp"
    with open(tmp, "w") as fh:
        json.dump(cfg, fh, indent=2)
    os.replace(tmp, SETTINGS_FILE)


def apply_settings(cfg):
    """sniffer: Einstellungen uebernehmen (Ports wirken sofort beim naechsten Paket)."""
    global STRATUM_PORTS, HISTORY_DAYS, IGNORED
    STRATUM_PORTS = set(BASE_PORTS) | set(cfg["extra_ports"])
    HISTORY_DAYS = cfg["history_days"]
    IGNORED = set(cfg["ignore"])
    state["settings"] = cfg   # nur im Speicher; nach aussen geht public_settings()


def is_ignored(conn, worker=None):
    return bool(IGNORED) and (conn.ip in IGNORED or (worker or conn.worker) in IGNORED
                              or address.from_worker(worker or conn.worker) in IGNORED)


def settings_watcher(interval=5):
    last = None
    while True:
        try:
            mtime = os.stat(SETTINGS_FILE).st_mtime
        except OSError:
            mtime = None
        if mtime != last:
            last = mtime
            cfg = load_settings()
            with lock:
                apply_settings(cfg)
                if mtime is not None:
                    ports = ", ".join(str(p) for p in sorted(STRATUM_PORTS))
                    event("Einstellungen uebernommen: Ports " + ports, "settings", ports=ports)
        time.sleep(interval)


# ---------- Speichern ----------
def save_state():
    try:
        os.makedirs(DATA_DIR, exist_ok=True)
        with open(STATE_FILE + ".tmp", "w") as fh:
            json.dump({k: state[k] for k in ("best_ever", "best_ever_hash", "best_ever_time",
                                             "total_ever", "zeros", "blocks", "best_days",
                                             "miners_ever", "buckets")}, fh)
        os.replace(STATE_FILE + ".tmp", STATE_FILE)
    except Exception as e:
        print("Speichern fehlgeschlagen:", e, flush=True)


def load_state():
    try:
        with open(STATE_FILE) as fh:
            state.update(json.load(fh))
    except Exception:
        pass


def saver():
    while True:
        time.sleep(30)
        with lock:
            save_state()


def snapshot():
    """Zustand fuer die Oberflaeche (JSON-faehig). Aufruf mit gehaltenem lock."""
    now = time.time()
    out = {k: (list(v) if isinstance(v, deque) else v) for k, v in state.items()}
    out["recent"] = out["recent"][:100]
    out["miners"] = sorted((m.view(now) for m in miners.values()),
                           key=lambda v: -(v["last_share"] or 0))
    rates = [v["hashrate"] for v in out["miners"] if v["hashrate"] and now - (v["last_share"] or 0) < 600]
    out["hashrate"] = sum(rates) if rates else None
    lats = [ms for m in miners.values() for _, ms in m.lat]   # schon auf 10 min gekuerzt (view)
    out["latency"] = sum(lats) / len(lats) if lats else None
    out["latency_max"] = max(lats) if lats else None
    out["best_today"] = state["best_days"].get(time.strftime("%Y-%m-%d", time.localtime(now)), 0.0)
    out["ports"] = sorted(STRATUM_PORTS)
    if out.get("settings"):
        out["settings"] = public_settings(out["settings"])
    out["miners"] = [v for v in out["miners"] if not (v["worker"] in IGNORED or address.from_worker(v["worker"]) in IGNORED
                                                     or any(ip in IGNORED for ip in v["ips"]))]
    out["payout_warning"] = [v["worker"] for v in out["miners"] if v["payout"] is False]
    missing = [v["hashrate_missing"] for v in out["miners"] if v["hashrate_missing"]]
    out["hashrate_missing"] = min(missing) if missing and not out["hashrate"] else None
    ests = (c.est_diff() for c in sorted(conns.values(), key=lambda c: -c.last_seen) if not c.share_diff)
    out["share_diff_est"] = next((d for d in ests if d), None)
    return out


def check_offline(now):
    """Benachrichtigen, wenn ein Miner laenger als n_offline Minuten keinen Share geschickt hat."""
    mins = (state.get("settings") or {}).get("n_offline") or 0
    if not mins:
        return
    for m in miners.values():
        if m.last_share and not m.offline_sent and now - m.last_share > mins * 60:
            m.offline_sent = True
            note("offline", 4, "warning", 0, worker=m.worker, min=mins)


def publisher(writer, interval=1.0):
    """sniffer: jede Sekunde Snapshot, neue Shares und Ereignisse in die Datenbank schreiben."""
    last_prune = 0
    while True:
        with lock:
            check_offline(time.time())
            snap = snapshot()
            shares, events, updates = outbox["shares"], outbox["events"], outbox["updates"]
            fame, notifies = outbox["fame"], outbox["notifies"]
            outbox["shares"], outbox["events"], outbox["updates"] = [], [], []
            outbox["fame"], outbox["notifies"] = [], []
        try:
            writer.write(snap, shares, events, updates, fame, notifies)
            if time.time() - last_prune > 3600:
                writer.prune(HISTORY_DAYS)
                last_prune = time.time()
        except Exception as e:
            print("Datenbank-Schreiben fehlgeschlagen:", e, flush=True)
        time.sleep(interval)


# ---------- Web-Oberflaeche (liest nur aus der Datenbank) ----------
reader = None


def api_state():
    t, snap = reader.snapshot() if reader else (None, None)
    now = time.time()
    if snap is None:
        snap = {"started": None, "shares": 0, "recent": [], "events": [], "zeros": {},
                "blocks": [], "best_session": 0, "best_ever": 0, "total_ever": 0}
    snap["now"] = now
    snap["snapshot_age"] = None if t is None else now - t
    snap["sniffer_ok"] = t is not None and now - t < STALE_AFTER
    snap["fame_key"] = reader.fame_key() if reader else None
    return snap


def api_fame():
    n, rows = reader.fame() if reader else (0, [])
    return {"count": n, "fame": rows}


# Muster-Check: teuer (bis PATTERN_LIMIT Shares), deshalb kurz zwischenspeichern
PATTERN_LIMIT = 50000
PATTERN_CACHE = {"t": 0.0, "data": None}
PATTERN_TTL = 60


def api_patterns():
    now = time.time()
    if PATTERN_CACHE["data"] is not None and now - PATTERN_CACHE["t"] < PATTERN_TTL:
        return PATTERN_CACHE["data"]
    rows = reader.pattern_rows(PATTERN_LIMIT) if reader else []
    gaps = reader.notify_gaps(rows[0][0] if rows else None) if reader else []
    out = patterns.analyse(rows, gaps)
    out["limit"] = PATTERN_LIMIT
    out["now"] = now
    PATTERN_CACHE.update(t=now, data=out)
    return out


class Web(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if not (self.path.startswith("/api/settings") or self.path.startswith("/api/notify-test")):
            self.send(404, b"not found", "text/plain")
            return
        # Schutz gegen fremde Seiten: nur JSON mit eigenem Header (loest im Browser einen
        # CORS-Preflight aus, den wir nicht beantworten). Die Anmeldung macht der app_proxy.
        if self.headers.get("X-Share-Watch") != "1" or \
                not (self.headers.get("Content-Type") or "").startswith("application/json"):
            self.send(403, b'{"error":"forbidden"}', "application/json")
            return
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n > 10000:
                raise SettingsError("Zu viele Daten", "too_big")
            body = json.loads(self.rfile.read(n) or b"{}")
            cfg = clean_settings(body, load_settings())
            if self.path.startswith("/api/notify-test"):
                errors = notify.send_now(cfg, *[x for x in NOTE["de" if cfg["language"] == "de" else "en"]["test"]])
                if not notify.enabled(cfg):
                    errors = ["nothing configured"]
                self.send(200 if not errors else 502, json.dumps({"ok": not errors, "errors": errors}).encode(),
                          "application/json")
                return
            save_settings(cfg)
        except ValueError as e:
            out = {"error": str(e)}
            if isinstance(e, SettingsError):
                out.update(code=e.code, args=e.args_)
            self.send(400, json.dumps(out).encode(), "application/json")
            return
        except OSError as e:
            self.send(500, json.dumps({"error": f"Speichern fehlgeschlagen: {e}"}).encode(), "application/json")
            return
        self.send(200, json.dumps({"ok": True, "settings": public_settings(cfg)}).encode(), "application/json")

    def do_GET(self):
        if self.path.startswith("/api/settings"):
            out = {"settings": public_settings(load_settings()), "base_ports": sorted(BASE_PORTS),
                   "known_pools": {str(k): v for k, v in KNOWN_POOLS.items()}}
            self.send(200, json.dumps(out).encode(), "application/json")
        elif self.path.startswith("/api/fame/"):   # ein Eintrag mit allen Einzelwerten
            h = self.path[len("/api/fame/"):]
            row = reader.fame_entry(h) if reader and re.fullmatch(r"[0-9a-f]{64}", h) else None
            self.send(200 if row else 404, json.dumps(row or {"error": "not found"}).encode(), "application/json")
        elif self.path.startswith("/api/fame"):
            self.send(200, json.dumps(api_fame()).encode(), "application/json")
        elif self.path.startswith("/api/patterns"):
            self.send(200, json.dumps(api_patterns()).encode(), "application/json")
        elif self.path.startswith("/api/state"):
            self.send(200, json.dumps(api_state()).encode(), "application/json")
        elif self.path.startswith("/healthz"):
            self.send(200, b"ok", "text/plain")
        elif self.path in ("/", "/index.html"):
            with open(os.path.join(APP_DIR, "index.html"), "rb") as fh:
                self.send(200, fh.read(), "text/html; charset=utf-8")
        else:
            self.send(404, b"not found", "text/plain")


# ---------- Start ----------
def run_sniffer():
    load_state()
    cfg = load_settings()
    apply_settings(cfg)
    writer = store.Writer(DATA_DIR, cfg["fame_zeros"])
    seed_fame(writer, cfg["fame_zeros"])
    threading.Thread(target=settings_watcher, daemon=True).start()
    threading.Thread(target=capture, daemon=True).start()
    threading.Thread(target=saver, daemon=True).start()
    publisher(writer)


def seed_fame(writer, min_zeros):
    """Den gespeicherten Allzeit-Bestwert in die Hall of Fame uebernehmen, falls er schon
    aus der Share-Liste geloescht ist (dann ohne Worker und Blockhoehe)."""
    h = state.get("best_ever_hash")
    if not h or not state.get("best_ever"):
        return
    zeros = len(h) - len(h.lstrip("0"))
    if zeros >= min_zeros:
        with writer.db:
            writer.add_fame([{"hash": h, "t": state.get("best_ever_time") or time.time(),
                              "diff": state["best_ever"], "zeros": zeros}])


def run_web():
    global reader
    reader = store.Reader(DATA_DIR)
    print(f"Web-Oberflaeche auf Port {WEB_PORT}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", WEB_PORT), Web).serve_forever()


def health_sniffer():
    """Healthcheck fuer den sniffer: Snapshot juenger als STALE_AFTER?"""
    t, _ = store.Reader(DATA_DIR).snapshot()
    return 0 if t is not None and time.time() - t < STALE_AFTER else 1


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("MODE", "all")
    if mode == "sniffer":
        run_sniffer()
    elif mode == "web":
        run_web()
    elif mode == "health-sniffer":
        sys.exit(health_sniffer())
    elif mode == "all":  # beides in einem Prozess (wie bis v1.0.x, z. B. zum Testen)
        threading.Thread(target=run_sniffer, daemon=True).start()
        run_web()
    else:
        sys.exit(f"Unbekannter Modus: {mode} (sniffer, web, health-sniffer, all)")
