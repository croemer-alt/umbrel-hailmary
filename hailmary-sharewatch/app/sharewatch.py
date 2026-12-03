#!/usr/bin/env python3
"""Share Watch - liest den Stratum-V1-Verkehr zwischen Miner und Pool mit
(nur lesend, per Packet-Socket), rechnet jeden Share nach und zeigt alles
live im Browser an. Keine Abhaengigkeiten ausser der Python-Standardbibliothek."""
import hashlib, json, os, re, socket, struct, sys, threading, time
from collections import deque
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

import store

STRATUM_PORT = int(os.environ.get("STRATUM_PORT", "3456"))
WEB_PORT = int(os.environ.get("WEB_PORT", "5090"))
DATA_DIR = os.environ.get("DATA_DIR", "/data")
HISTORY_DAYS = float(os.environ.get("HISTORY_DAYS", "30"))
STALE_AFTER = 30  # Sekunden ohne neuen Snapshot -> Mitleser gilt als ausgefallen
STATE_FILE = os.path.join(DATA_DIR, "state.json")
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
    "enonce1": None,
    "share_diff": None,
    "shares": 0,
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
jobs, job_order, seen_submits = {}, deque(), deque(maxlen=5000)
seen_set = set()


def dsha(b):
    return hashlib.sha256(hashlib.sha256(b).digest()).digest()


def target_from_bits(bits_hex):
    b = int(bits_hex, 16)
    return (b & 0xffffff) * 2 ** (8 * ((b >> 24) - 3))


# Neue Shares und Ereignisse, die der sniffer noch in die Datenbank schreiben muss
outbox = {"shares": [], "events": []}


def event(msg):
    e = {"t": time.time(), "msg": msg}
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
        reward = 0
        for _ in range(nout):
            reward += struct.unpack_from("<Q", tx, i)[0]
            i += 8
            pl, i = varint(tx, i)
            i += pl
        return height, reward, text
    except Exception:
        return None, None, None


# ---------- Share nachrechnen ----------
def share_hash(job, en1, params):
    prev, cb1, cb2, branches, version, nbits = job[:6]
    en2, ntime, nonce = params[2], params[3], params[4]
    vbits = params[5] if len(params) > 5 else "00000000"
    m = dsha(bytes.fromhex(cb1 + en1 + en2 + cb2))
    for br in branches:
        m = dsha(m + bytes.fromhex(br))
    pb = bytes.fromhex(prev)
    pb = b"".join(pb[i:i + 4][::-1] for i in range(0, 32, 4))
    ver = (int(version, 16) & ~MASK) | (int(vbits, 16) & MASK)
    hdr = (struct.pack("<I", ver) + pb + m + bytes.fromhex(ntime)[::-1]
           + bytes.fromhex(nbits)[::-1] + bytes.fromhex(nonce)[::-1])
    return dsha(hdr)[::-1]


def candidates(job_id, start):
    """ckpool startet den extranonce1-Zaehler mit der Startzeit des Pools (Unix-Sekunden)
    und zaehlt pro Verbindung hoch. Die Startzeit steht vorne in der Job-ID, kann aber
    ein paar Sekunden spaeter liegen. extranonce1 = Zaehler in umgekehrter Bytefolge."""
    base = int(job_id[:8], 16)
    seen = set()
    order = [base + k for k in range(-0x1000, 0x1000)]
    order += [base + k for k in range(0x1000, 0x40000)]
    if start:
        last = struct.unpack("<I", bytes.fromhex(start))[0]
        order += [last + k for k in range(-0x2000, 0x2000)]
    for c in order:
        c &= 0xffffffff
        if c not in seen:
            seen.add(c)
            yield struct.pack("<I", c).hex()


search = {"running": False, "pending": deque(maxlen=200)}


def search_worker(job_id, job, params, start):
    found = None
    for en in candidates(job_id, start):
        if share_hash(job, en, params)[:4] == b"\0\0\0\0":
            found = en
            break
    with lock:
        search["running"] = False
        if not found:
            state["search_pause"] = time.time() + 300
            search["pending"].clear()
            event("extranonce1 nicht gefunden - neuer Versuch in 5 Minuten")
            return
        state["enonce1"] = found
        event(f"extranonce1 gefunden: {found}")
        pending = list(search["pending"])
        search["pending"].clear()
        for p in pending:
            on_submit(p, replay=True)


def on_submit(params, replay=False):
    key = tuple(params[1:6])
    if not replay:
        if key in seen_set:
            return
        if len(seen_submits) == seen_submits.maxlen:
            seen_set.discard(seen_submits[0])
        seen_submits.append(key)
        seen_set.add(key)
    job = jobs.get(params[1])
    if job is None:
        return
    if search["running"]:
        search["pending"].append(params)
        return
    h = share_hash(job, state["enonce1"] or "00000000", params)
    if h[:4] != b"\0\0\0\0":
        if replay or time.time() < state.get("search_pause", 0):
            return
        en1_len = int(job[1][-2:], 16) - len(params[2]) // 2
        if en1_len != 4:
            state["search_pause"] = time.time() + 300
            event(f"extranonce1 hat {en1_len} Bytes - Suche nicht moeglich, bitte Miner neu verbinden lassen")
            return
        search["running"] = True
        search["pending"].append(params)
        event("Suche extranonce1 im Hintergrund ...")
        threading.Thread(target=search_worker, args=(params[1], job, params, state["enonce1"]),
                         daemon=True).start()
        return
    hv = int.from_bytes(h, "big")
    diff = DIFF1 / hv if hv else float("inf")
    zeros = len(h.hex()) - len(h.hex().lstrip("0"))
    now = time.time()
    is_block = hv <= target_from_bits(job[5])
    state["shares"] += 1
    state["total_ever"] += 1
    state["zeros"][str(zeros)] = state["zeros"].get(str(zeros), 0) + 1
    rec = {"t": now, "hash": h.hex(), "diff": diff, "zeros": zeros,
           "nonce": params[4], "worker": params[0], "best": False, "block": is_block}
    if diff > state["best_session"]:
        state["best_session"] = diff
        rec["best"] = True
    if diff > state["best_ever"]:
        state["best_ever"], state["best_ever_hash"], state["best_ever_time"] = diff, h.hex(), now
        event(f"Neuer Allzeit-Bestwert: {diff:,.0f}".replace(",", "."))
    if is_block:
        state["blocks"].append({"t": now, "hash": h.hex(), "height": job[6]})
        event(f"!!! BLOCK GEFUNDEN !!! Hoehe {job[6]}  {h.hex()}")
        save_state()
    state["last_share"] = now
    state["recent"].appendleft(rec)
    outbox["shares"].append({**rec, "height": job[6]})


def on_message(o):
    meth, res = o.get("method"), o.get("result")
    with lock:
        if meth == "mining.notify":
            p = o["params"]
            if p[0] in jobs:
                return
            height, reward, text = parse_coinbase(p[2], p[3], coinbase_en_len(p[2]))
            jobs[p[0]] = (p[1], p[2], p[3], p[4], p[5], p[6], height)
            job_order.append(p[0])
            while len(job_order) > 200:
                jobs.pop(job_order.popleft(), None)
            nd = DIFF1 / target_from_bits(p[6])
            state["job"] = {"id": p[0], "height": height, "reward": reward, "text": text,
                            "tx_branches": len(p[4]), "net_diff": nd, "t": time.time()}
            if p[8]:
                event(f"Neuer Block im Netzwerk - Miner arbeitet jetzt an Hoehe {height}")
        elif meth == "mining.set_difficulty":
            if state["share_diff"] != o["params"][0]:
                state["share_diff"] = o["params"][0]
                event(f"Share-Schwierigkeit jetzt {o['params'][0]:,}".replace(",", "."))
        elif meth == "mining.submit":
            on_submit(o["params"])
        elif isinstance(res, list) and len(res) >= 2 and isinstance(res[1], str):
            state["enonce1"] = res[1].lower()
            state["search_pause"] = 0
            event(f"Miner angemeldet, extranonce1 = {res[1]}")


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


def parse_packet(pkt, ifindex, port):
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
    if port not in (sport, dport):
        return None
    off = (t[12] >> 4) * 4
    key = (ifindex, pkt[12:16], sport, pkt[16:20], dport)
    return key, seq, t[13], t[off:]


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


def capture():
    s = socket.socket(socket.AF_PACKET, socket.SOCK_DGRAM, socket.htons(0x0003))
    s.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 8 * 1024 * 1024)
    ra = Reassembler()
    event(f"Lausche auf Stratum-Port {STRATUM_PORT}")
    while True:
        pkt, addr = s.recvfrom(262144)
        if addr[1] != 0x0800:
            continue
        p = parse_packet(pkt, addr[0], STRATUM_PORT)
        if p is None:
            continue
        for line in ra.feed(*p):
            line = line.strip()
            if not line.startswith(b"{"):
                continue
            o = parse_line(line)
            if o is None:
                continue
            try:
                on_message(o)
            except Exception:
                pass


# ---------- Speichern ----------
def save_state():
    try:
        os.makedirs(DATA_DIR, exist_ok=True)
        with open(STATE_FILE + ".tmp", "w") as fh:
            json.dump({k: state[k] for k in ("best_ever", "best_ever_hash", "best_ever_time",
                                             "total_ever", "zeros", "blocks", "share_diff")}, fh)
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
    out = {k: (list(v) if isinstance(v, deque) else v) for k, v in state.items()}
    out["recent"] = out["recent"][:100]
    diffs = [r["diff"] for r in out["recent"]]
    out["share_diff_est"] = min(diffs) if len(diffs) >= 10 else None
    return out


def publisher(writer, interval=1.0):
    """sniffer: jede Sekunde Snapshot, neue Shares und Ereignisse in die Datenbank schreiben."""
    last_prune = 0
    while True:
        with lock:
            snap = snapshot()
            shares, events = outbox["shares"], outbox["events"]
            outbox["shares"], outbox["events"] = [], []
        try:
            writer.write(snap, shares, events)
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
    return snap


class Web(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/api/state"):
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
    writer = store.Writer(DATA_DIR)
    threading.Thread(target=capture, daemon=True).start()
    threading.Thread(target=saver, daemon=True).start()
    publisher(writer)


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
