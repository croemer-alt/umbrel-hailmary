#!/usr/bin/env python3
"""Bitcoin per Hand - Gateway (Prototyp).

Holt echte Blockvorlagen, zeigt sie auf der Werkbank-Seite und berechnet auf Knopfdruck
genau einen doppelten SHA-256. Zwei Betriebsarten:
  MODE=node  eigene Vorlagen direkt vom Bitcoin-Node (getblocktemplate), Coinbase pro Nutzer
             mit FEE_PERCENT Gebuehr an FEE_ADDRESS; ein Treffer wird per submitblock eingereicht
             (siehe template.py)
  MODE=pool  Stratum V1 an einen Solo-Pool (Bassin/ckpool), eine Verbindung pro Adresse;
             Hashes ab der Pool-Schwierigkeit werden beim Pool eingereicht

Nur Python-Standardbibliothek (asyncio). Einstellungen per Umgebungsvariablen:
  MODE        node oder pool           (Standard: node, wenn RPC_URL gesetzt ist, sonst pool)
  RPC_URL, RPC_USER, RPC_PASS          Bitcoin Core RPC (MODE=node)
  FEE_ADDRESS, FEE_PERCENT             Gebuehr in der Coinbase (Standard: Spendenadresse, 2 %)
  POOL_HOST   Pool-Rechner             (Standard: bassin_ckpool_1, der ckpool-Container auf dem Umbrel)
  POOL_PORT   Stratum-Port             (Standard: 3333; vom Heimnetz aus ist es umbrel.local:3456)
  WEB_PORT    Port der Werkbank-Seite  (Standard: 5091)
  DEMO=1      ohne Pool: eine mitgeschnittene echte Vorlage (Block 978.609) zum Ausprobieren
  RATE_PER_SEC, DAILY_LIMIT   Grenzen pro Besucher (Standard 1 pro Sekunde, 500 pro Tag)
"""
import asyncio
import json
import os
import sys
import time
from urllib.parse import urlsplit, parse_qs

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import address  # noqa: E402
import header  # noqa: E402
import template  # noqa: E402

RPC_URL = os.environ.get("RPC_URL", "")
MODE = os.environ.get("MODE") or ("node" if RPC_URL else "pool")
FEE_ADDRESS = os.environ.get("FEE_ADDRESS", "bc1q8rt0nj5kxl83zdjvc5tjujpm3yt5pj0ymh9662")
FEE_PERCENT = int(os.environ.get("FEE_PERCENT", "2"))
NODE_NAME = os.environ.get("NODE_NAME", "deinem Bitcoin-Node")

POOL_HOST = os.environ.get("POOL_HOST", "bassin_ckpool_1")
POOL_PORT = int(os.environ.get("POOL_PORT", "3333"))
POOL_NAME = os.environ.get("POOL_NAME", "Bassin")
WEB_PORT = int(os.environ.get("WEB_PORT", "5091"))
DEMO = os.environ.get("DEMO", "") not in ("", "0", "false", "no")
RATE_PER_SEC = float(os.environ.get("RATE_PER_SEC", "1"))
DAILY_LIMIT = int(os.environ.get("DAILY_LIMIT", "500"))
IDLE_CLOSE = int(os.environ.get("IDLE_CLOSE", "900"))   # Pool-Verbindung nach 15 min ohne Besuch schliessen
WORKER = os.environ.get("WORKER", "handhash")
STATIC = os.path.join(HERE, "static")
VERSION = "0.5.0"


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


# ---------- Verbindung zum Pool (eine pro Auszahlungsadresse) ----------
class PoolSession:
    """Eine Stratum-V1-Verbindung mit username = <Adresse>.<WORKER>. ckpool baut damit
    eine Coinbase, die an diese Adresse auszahlt."""

    def __init__(self, addr, host=None, port=None):
        self.addr = addr
        self.host = host or POOL_HOST
        self.port = port or POOL_PORT
        self.en1 = None
        self.en2_size = None
        self.share_diff = None
        self.mask = 0              # vom Pool erlaubte Versionsbits (0 = kein Version Rolling)
        self.job = None
        self.jobs = {}             # job_id -> Job (die letzten paar, fuer Einreichungen)
        self.job_count = 0
        self.connected = False
        self.connected_since = None
        self.last_job = None
        self.authorized = None
        self.error = None
        self.last_used = time.time()
        self._writer = None
        self._next_id = 1
        self._pending = {}
        self._task = None
        self._job_event = asyncio.Event()

    def start(self):
        if self._task is None:
            self._task = asyncio.ensure_future(self._run())

    async def close(self):
        if self._task:
            self._task.cancel()
        if self._writer:
            self._writer.close()

    async def wait_job(self, timeout):
        if self.job is None:
            try:
                await asyncio.wait_for(self._job_event.wait(), timeout)
            except asyncio.TimeoutError:
                pass
        return self.job

    async def _run(self):
        delay = 2
        while True:
            try:
                await self._session()
                delay = 2
            except asyncio.CancelledError:
                raise
            except Exception as e:  # Verbindung weg -> neu versuchen
                self.error = f"{type(e).__name__}: {e}"
                log("Pool", self.host, self.port, self.addr[:12], "Fehler:", self.error)
            self.connected = False
            self.connected_since = None
            self.authorized = None
            for f in self._pending.values():
                if not f.done():
                    f.set_exception(ConnectionError("Verbindung zum Pool getrennt"))
            self._pending.clear()
            await asyncio.sleep(delay)
            delay = min(delay * 2, 60)

    async def _call(self, method, params, timeout=10):
        rid = self._next_id
        self._next_id += 1
        fut = asyncio.get_running_loop().create_future()
        self._pending[rid] = fut
        self._writer.write((json.dumps({"id": rid, "method": method, "params": params}) + "\n").encode())
        await self._writer.drain()
        try:
            return await asyncio.wait_for(fut, timeout)
        finally:
            self._pending.pop(rid, None)

    async def _session(self):
        reader, self._writer = await asyncio.wait_for(asyncio.open_connection(self.host, self.port), 10)
        self.connected = True
        self.connected_since = time.time()
        self.error = None
        log("Pool verbunden:", self.host, self.port, "fuer", self.addr)
        reader_task = asyncio.ensure_future(self._read(reader))
        try:
            # Version Rolling (BIP 310). Antwortet der Pool nicht, geht es ohne weiter.
            try:
                r = await self._call("mining.configure",
                                     [["version-rolling"], {"version-rolling.mask": f"{header.MASK:08x}",
                                                            "version-rolling.min-bit-count": 2}], 5)
                res = r.get("result") or {}
                if res.get("version-rolling"):
                    self.mask = int(res.get("version-rolling.mask", "0"), 16) & header.MASK
            except (asyncio.TimeoutError, ValueError):
                pass
            r = await self._call("mining.subscribe", [f"bitcoin-per-hand/{VERSION}"])
            res = r.get("result")
            if not res:
                raise ConnectionError(f"subscribe abgelehnt: {r.get('error')}")
            self.en1, self.en2_size = res[1], int(res[2])
            r = await self._call("mining.authorize", [f"{self.addr}.{WORKER}", "x"])
            self.authorized = bool(r.get("result"))
            if not self.authorized:
                self.error = f"Der Pool hat die Adresse abgelehnt: {r.get('error')}"
                log(self.error)
            await reader_task
        finally:
            reader_task.cancel()
            self._writer.close()

    async def _read(self, reader):
        while True:
            line = await reader.readline()
            if not line:
                raise ConnectionError("Pool hat die Verbindung beendet")
            try:
                msg = json.loads(line)
            except ValueError:
                continue
            if msg.get("id") in self._pending and "method" not in msg:
                f = self._pending.get(msg["id"])
                if f and not f.done():
                    f.set_result(msg)
                continue
            m, p = msg.get("method"), msg.get("params") or []
            if m == "mining.notify" and self.en1 is not None:
                self._new_job(p)
            elif m == "mining.set_difficulty" and p:
                self.share_diff = float(p[0])
                if self.job:
                    self.job.share_diff = self.share_diff
            elif m == "mining.set_version_mask" and p:
                self.mask = int(p[0], 16) & header.MASK

    def _new_job(self, p):
        job = header.Job(p, self.en1, self.en2_size, self.share_diff)
        if job.clean:
            self.jobs.clear()
        self.jobs[job.job_id] = job
        while len(self.jobs) > 200:   # ckpool schickt etwa alle 30 s eine neue Vorlage derselben Hoehe
            self.jobs.pop(next(iter(self.jobs)))
        old = self.job
        self.job = job
        self.job_count += 1
        self.last_job = job.received
        self._job_event.set()
        if old is None or old.prevhash != job.prevhash:
            log("Neue Vorlage, Hoehe", job.cb["height"], "fuer", self.addr[:12])

    async def submit(self, job_id, en2, ntime_hex, nonce_hex, vbits_hex):
        params = [f"{self.addr}.{WORKER}", job_id, en2, ntime_hex, nonce_hex]
        if self.mask:
            params.append(vbits_hex)
        r = await self._call("mining.submit", params)
        return bool(r.get("result")), r.get("error")

    def status(self):
        return {"connected": self.connected, "authorized": self.authorized, "error": self.error,
                "pool": f"{self.host}:{self.port}", "pool_name": POOL_NAME, "worker": f"{self.addr}.{WORKER}",
                "connected_since": self.connected_since, "last_job": self.last_job,
                "share_diff": self.share_diff, "mask": f"{self.mask:08x}", "demo": False}


class DemoSession(PoolSession):
    """Eine echte, mitgeschnittene Vorlage von Bassin (Block 978.609) ohne Pool-Verbindung."""

    FIXTURE = ["6af73ee10000dd78",
               "41ab538d121f158e3ab20d43152d3a896c1441bc0000be160000000000000000",
               "01000000010000000000000000000000000000000000000000000000000000000000000000ffffffff3f03b1ee0e00049f4b116b040a189f160c",
               "0a636b706f6f6c1b2f6d696e65642062792042617373696e206f6e20556d6272656c2ffffffffe0280b80c13000000001600147c3c8c53906c0c852d635a4011cb1c24ae7f67190000000000000000266a24aa21a9ed8ede92c5a427048850721be9ef3ddb7cb17327cb4c9852f82e10d2eea293efdcb0ee0e00",
               ["258b6e320f2a7ad019e72a2d0afa19c0711c1391305e23c7fd770c629ba18a15",
                "29b60fe170ff619e065a8d242d019a404b251b9c329d09b551af4a847811e828",
                "269d90ca9adb01a9b550c6ca471168ca54a471450de44d2b44bc9f3886bc6869",
                "5b77eff795537aa8624976d9dab3ae38f1a61294a32bb8a4c3bfe99ee56a0563",
                "b80a231a5890d763565d8c614360dd501925e10d2e486afd439345df5b95569c",
                "98dac9fb8ad54ff2fb31299270bb1f2b0dafc399fe4d7d6b5cb7bd030c84e2f1",
                "50edf1b1fb431fcba4832ca464423c323c468285effe282dac7cd9031200b7c5",
                "8bc7a381049a0880bb13438c6526349da69106d1642fbf92965c99459b00ca39",
                "aea4bfa477e81a597917f6f0719a09d2bfbf4de0e9ee348997be879f93980a57",
                "b80eb464c07046bc7656d830759c19ff781565bc02617d0fb0f7386c068f859a",
                "3ce1cf9711eebc0d7f04a6c8e1dc095b0e04499175b374a93cbae43ea8b2987d",
                "cd3fb41ad3912a48e22528c48f3d7841943887d0a77b253d80da51cb054a4150"],
               "20000000", "1701f0a3", "6b114b9f", False]

    def start(self):
        if self.job is None:
            self.en1, self.en2_size, self.share_diff, self.mask = "1d3ff76a", 8, 234000.0, header.MASK
            self.connected, self.authorized = True, True
            self._new_job(self.FIXTURE)

    async def close(self):
        pass

    async def submit(self, *a):
        return False, "Demo: nichts eingereicht"

    def status(self):
        s = super().status()
        s.update(pool="Demo (Mitschnitt Block 978.609)", pool_name="Demo", demo=True)
        return s


sessions = {}
source = None   # template.TemplateSource (nur MODE=node)


def get_source():
    global source
    if source is None:
        node = template.Node(RPC_URL, os.environ.get("RPC_USER", ""), os.environ.get("RPC_PASS", ""))
        source = template.TemplateSource(node, FEE_ADDRESS, FEE_PERCENT, log)
        source.start()
    return source


def new_session(addr):
    if DEMO:
        return DemoSession(addr)
    if MODE == "node":
        return template.NodeSession(addr, get_source(), NODE_NAME)
    return PoolSession(addr)


def session_for(addr):
    s = sessions.get(addr)
    if s is None:
        s = sessions[addr] = new_session(addr)
        s.start()
    s.last_used = time.time()
    return s


async def reaper():
    while True:
        await asyncio.sleep(60)
        now = time.time()
        for a, s in list(sessions.items()):
            if now - s.last_used > IDLE_CLOSE:
                log("Pool-Verbindung geschlossen (inaktiv):", a[:12])
                sessions.pop(a, None)
                await s.close()


# ---------- Grenzen pro Besucher ----------
class Limits:
    def __init__(self, per_sec=RATE_PER_SEC, daily=DAILY_LIMIT):
        self.per_sec, self.daily = per_sec, daily
        self.last = {}
        self.count = {}   # (schluessel, tag) -> anzahl

    def check(self, keys, now=None):
        """keys = z. B. ("ip:..", "addr:.."). Gibt (ok, grund, rest_heute) zurueck."""
        now = now or time.time()
        day = time.strftime("%Y-%m-%d", time.localtime(now))
        for k in keys:
            if self.per_sec and now - self.last.get(k, 0) < 1 / self.per_sec:
                return False, header.T("Langsam: hoechstens ein Hash pro Sekunde.", "Slow down: at most one hash per second."), None
            if self.count.get((k, day), 0) >= self.daily:
                return False, header.T(f"Tageslimit erreicht ({self.daily} Hashes). Morgen geht es weiter.",
                                      f"Daily limit reached ({self.daily} hashes). See you tomorrow."), 0
        for k in keys:
            self.last[k] = now
            self.count[(k, day)] = self.count.get((k, day), 0) + 1
        if len(self.count) > 10000:
            self.count = {key: v for key, v in self.count.items() if key[1] == day}
        return True, None, self.daily - max(self.count[(k, day)] for k in keys)


limits = Limits()


# ---------- API ----------
def bad(msg, code=400):
    return code, {"error": str(msg), "error_en": getattr(msg, "en", None)}


def valid_address(addr):
    addr = (addr or "").strip()
    return addr, address.script_for(addr)


async def api_job(query):
    addr, script = valid_address(query.get("address", [""])[0])
    if not script:
        return bad(header.T("Das ist keine gueltige Bitcoin-Adresse.", "That is not a valid Bitcoin address."))
    s = session_for(addr)
    job = await s.wait_job(8)
    out = {"status": s.status(), "job": job.view(script) if job else None,
           "en2_size": s.en2_size, "mask": f"{s.mask:08x}", "server_time": time.time(),
           "ntime_max_ahead": header.NTIME_MAX_AHEAD, "daily_limit": DAILY_LIMIT}
    if job:
        out["job"]["share_diff"] = s.share_diff
    return 200, out


async def api_hash(body, client_ip):
    try:
        req = json.loads(body or b"{}")
    except ValueError:
        return bad(header.T("Ungueltige Anfrage.", "Invalid request."))
    addr, script = valid_address(req.get("address"))
    if not script:
        return bad(header.T("Das ist keine gueltige Bitcoin-Adresse.", "That is not a valid Bitcoin address."))
    s = sessions.get(addr)
    if s is None or s.job is None:
        return bad(header.T("Noch keine Vorlage. Bitte Seite neu laden.", "No template yet. Please reload the page."), 409)
    s.last_used = time.time()
    job = s.jobs.get(req.get("job_id"))
    # Aeltere Jobs derselben Blockhoehe gelten beim Pool weiter. Veraltet ist ein Job erst,
    # wenn ein neuer Block ihn ungueltig gemacht hat (clean_jobs leert die Liste).
    stale = job is None
    if job is None:
        job = s.job
    ok, why, left = limits.check((f"ip:{client_ip}", f"addr:{addr}"))
    if not ok:
        return bad(why, 429)
    job.share_diff = s.share_diff
    vbits = int(req.get("vbits", 0) or 0) & (s.mask or 0)
    try:
        res = header.compute(job, req.get("en2"), req.get("ntime"), req.get("nonce"), vbits)
    except header.InputError as e:
        return bad(e.args[0])
    res["stale"] = stale
    res["share_diff"] = s.share_diff
    res["left_today"] = left
    res["submitted"] = None
    # ckpool rechnet mit mindestens Schwierigkeit 1, auch wenn das Netzwerkziel leichter ist
    # (regtest). Ein Block zaehlt beim Pool also erst ab Schwierigkeit 1.
    res["pool_block"] = res["block"] and res["diff"] >= getattr(s, "min_block_diff", 1)
    if (res["share_ok"] or res["pool_block"]) and not stale and not isinstance(s, DemoSession):
        i = res["inputs"]
        try:
            accepted, err = await s.submit(job.job_id, i["en2"], i["ntime_hex"], i["nonce_hex"], i["vbits_hex"])
            res["submitted"] = {"accepted": accepted, "error": err}
            log("BLOCK eingereicht:" if res["block"] else "Eingereicht:", res["hash"],
                "angenommen" if accepted else f"abgelehnt {err}")
        except Exception as e:
            res["submitted"] = {"accepted": False, "error": str(e)}
    return 200, res


_net_cache = {"t": 0, "out": None}
DEMO_NETWORK = {"available": True, "demo": True, "chain": "main", "height": 978608, "difficulty": 145088938867954.28,
                "hashrate": 1.04e21, "blocks": [{"height": 978608 - i, "hash": None, "time": 1796295000 - i * 590, "ntx": 3100 - i * 170} for i in range(6)],
                "epoch": {"start_height": 977760, "start_time": 1796295000 - 848 * 585, "done": 848, "left": 1168,
                          "avg_block_seconds": 585.0, "change_estimate": 600 / 585 - 1}}


async def api_network():
    if DEMO:
        now = time.time()   # Beispiel-Bloecke so verschieben, dass der letzte vor 4 Minuten kam
        shift = now - 240 - DEMO_NETWORK["blocks"][0]["time"]
        out = json.loads(json.dumps(DEMO_NETWORK))
        for b in out["blocks"]:
            b["time"] = int(b["time"] + shift)
        out["epoch"]["start_time"] = int(out["epoch"]["start_time"] + shift)
        return 200, dict(out, server_time=now)
    if MODE != "node":
        return 200, {"available": False, "reason": "Netzwerk-Daten gibt es nur mit eigenem Node (MODE=node).",
                     "reason_en": "Network data is only available with your own node (MODE=node)."}
    now = time.time()
    if _net_cache["out"] is None or now - _net_cache["t"] > 15:
        try:
            _net_cache["out"] = await template.network_info(get_source().node)
            _net_cache["t"] = now
        except Exception as e:
            return 200, {"available": False, "reason": f"Node nicht erreichbar: {type(e).__name__}",
                         "reason_en": f"Node unreachable: {type(e).__name__}"}
    return 200, _net_cache["out"]


def api_status():
    return 200, {"version": VERSION, "demo": DEMO, "mode": MODE,
                 "pool": RPC_URL.split("@")[-1] if MODE == "node" else f"{POOL_HOST}:{POOL_PORT}",
                 "sessions": len(sessions)}


# ---------- kleiner HTTP-Server ----------
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
         ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".json": "application/json"}


async def respond(writer, code, body, ctype="application/json"):
    if not isinstance(body, (bytes, bytearray)):
        body = json.dumps(body).encode()
    reason = {200: "OK", 400: "Bad Request", 404: "Not Found", 409: "Conflict",
              429: "Too Many Requests", 500: "Internal Server Error"}.get(code, "OK")
    writer.write((f"HTTP/1.1 {code} {reason}\r\nContent-Type: {ctype}\r\nContent-Length: {len(body)}\r\n"
                  "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n").encode()
                 + body)
    await writer.drain()


async def handle(reader, writer):
    try:
        head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 15)
        lines = head.decode("latin-1").split("\r\n")
        method, target, _ = lines[0].split(" ", 2)
        hdrs = {}
        for ln in lines[1:]:
            if ":" in ln:
                k, v = ln.split(":", 1)
                hdrs[k.strip().lower()] = v.strip()
        n = min(int(hdrs.get("content-length", "0") or 0), 65536)
        body = await asyncio.wait_for(reader.readexactly(n), 15) if n else b""
        url = urlsplit(target)
        q = parse_qs(url.query)
        peer = writer.get_extra_info("peername")
        client_ip = hdrs.get("x-forwarded-for", "").split(",")[0].strip() or (peer[0] if peer else "?")
        if method == "GET" and url.path == "/api/job":
            code, out = await api_job(q)
        elif method == "POST" and url.path == "/api/hash":
            code, out = await api_hash(body, client_ip)
        elif method == "GET" and url.path == "/api/network":
            code, out = await api_network()
        elif method == "GET" and url.path in ("/api/status", "/healthz"):
            code, out = api_status()
        elif method == "GET":
            name = "index.html" if url.path in ("/", "") else url.path.lstrip("/")
            path = os.path.realpath(os.path.join(STATIC, name))
            if not path.startswith(os.path.realpath(STATIC) + os.sep) or not os.path.isfile(path):
                await respond(writer, 404, {"error": "nicht gefunden"})
                return
            with open(path, "rb") as fh:
                data = fh.read()
            await respond(writer, 200, data, TYPES.get(os.path.splitext(path)[1], "application/octet-stream"))
            return
        else:
            code, out = 404, {"error": "nicht gefunden"}
        await respond(writer, code, out)
    except (asyncio.IncompleteReadError, asyncio.TimeoutError, ConnectionError, ValueError):
        pass
    except Exception as e:
        log("Fehler bei Anfrage:", type(e).__name__, e)
        try:
            await respond(writer, 500, {"error": "interner Fehler"})
        except Exception:
            pass
    finally:
        writer.close()


async def main():
    server = await asyncio.start_server(handle, "0.0.0.0", WEB_PORT)
    log(f"Werkbank laeuft auf Port {WEB_PORT}.",
        "DEMO-Modus (ohne Pool)." if DEMO else
        f"Eigene Vorlagen vom Node {RPC_URL}, Gebuehr {FEE_PERCENT} % an {FEE_ADDRESS}" if MODE == "node" else
        f"Pool: {POOL_HOST}:{POOL_PORT}")
    if MODE == "node" and not DEMO:
        get_source()
    asyncio.ensure_future(reaper())
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
