"""Eigene Blockvorlagen direkt vom Bitcoin-Node (getblocktemplate / submitblock).

Statt pro Nutzer eine Stratum-Verbindung zu einem Pool zu oeffnen, holt das Gateway EINE
Vorlage vom Node und baut fuer jeden Nutzer nur die Coinbase neu:
  - Ausgang 1: (100 - FEE_PERCENT) % der Belohnung an die Adresse des Nutzers
  - Ausgang 2: FEE_PERCENT % an die Betreiber-Adresse (Gebuehr)
  - Ausgang 3: Witness-Commitment (BIP 141), falls der Node eins liefert
Die Coinbase wird wie bei Stratum in coinb1 + extranonce1 + extranonce2 + coinb2 geteilt.
So rechnet header.py genau wie bei einem Pool-Job, und die Werkbank merkt keinen Unterschied.
Trifft ein Hash das Netzwerkziel, wird der ganze Block gebaut und per submitblock eingereicht.

Nur Standardbibliothek.
"""
import asyncio
import base64
import hashlib
import json
import os
import struct
import time
import urllib.error
import urllib.request

import header

TAG = b"/Bitcoin per Hand/"
EN1_SIZE = 4
EN2_SIZE = 8


def dsha(b):
    return hashlib.sha256(hashlib.sha256(b).digest()).digest()


def varint(n):
    if n < 0xfd:
        return bytes([n])
    if n <= 0xffff:
        return b"\xfd" + struct.pack("<H", n)
    if n <= 0xffffffff:
        return b"\xfe" + struct.pack("<I", n)
    return b"\xff" + struct.pack("<Q", n)


def push(data):
    """Daten in ein Script schieben (nur kurze Daten, < 76 Bytes)."""
    assert len(data) < 0x4c
    return bytes([len(data)]) + data


def script_num(n):
    """Zahl als Script-Push wie CScript() << n (BIP 34: Blockhoehe in der Coinbase)."""
    if n == 0:
        return b"\x00"
    if 1 <= n <= 16:
        return bytes([0x50 + n])
    out = bytearray()
    while n:
        out.append(n & 0xff)
        n >>= 8
    if out[-1] & 0x80:
        out.append(0)
    return push(bytes(out))


def merkle_branches(txids_le):
    """Merkle-Zweige fuer die Coinbase (Position 0) aus den uebrigen txids (interne Bytefolge).
    Wie bei Stratum: Die Coinbase wird nacheinander mit jedem Zweig zusammengehasht."""
    branches = []
    level = [None] + list(txids_le)
    while len(level) > 1:
        branches.append(level[1])
        if len(level) % 2:
            level.append(level[-1])
        level = [None] + [dsha(level[i] + level[i + 1]) for i in range(2, len(level), 2)]
    return branches


def merkle_root(hashes_le):
    """Vollstaendige Merkle-Root (zum Gegenpruefen in den Tests)."""
    level = list(hashes_le)
    while len(level) > 1:
        if len(level) % 2:
            level.append(level[-1])
        level = [dsha(level[i] + level[i + 1]) for i in range(0, len(level), 2)]
    return level[0]


def split_reward(total, fee_percent):
    fee = total * fee_percent // 100 if fee_percent else 0
    return total - fee, fee


def build_coinbase(height, total, user_script, fee_script, fee_percent, witness_commitment):
    """Gibt (coinb1, coinb2, outputs) zurueck. Die Coinbase ohne Witness ist
    coinb1 + extranonce1 + extranonce2 + coinb2 (daraus die txid)."""
    user_value, fee_value = split_reward(total, fee_percent if fee_script else 0)
    outs = [(user_value, user_script)]
    if fee_script and fee_value > 0:
        outs.append((fee_value, fee_script))
    if witness_commitment:
        outs.append((0, witness_commitment))
    head = script_num(height) + bytes([EN1_SIZE + EN2_SIZE])
    tail = push(TAG)
    script_len = len(head) + EN1_SIZE + EN2_SIZE + len(tail)
    assert script_len <= 100
    cb1 = (struct.pack("<i", 2) + b"\x01" + b"\0" * 32 + b"\xff\xff\xff\xff"
           + varint(script_len) + head)
    cb2 = tail + b"\xff\xff\xff\xff" + varint(len(outs))
    for value, script in outs:
        cb2 += struct.pack("<q", value) + varint(len(script)) + script
    cb2 += b"\0\0\0\0"
    return cb1, cb2, outs


def coinbase_with_witness(coinbase_nowit):
    """Coinbase fuer den Block: mit Witness-Markierung und dem Witness-Reserve-Wert (32 Null-Bytes)."""
    return coinbase_nowit[:4] + b"\x00\x01" + coinbase_nowit[4:-4] + b"\x01\x20" + b"\0" * 32 + coinbase_nowit[-4:]


class Template:
    """Eine Vorlage vom Node (Ergebnis von getblocktemplate), fuer alle Nutzer gemeinsam."""

    def __init__(self, gbt, serial):
        self.gbt = gbt
        self.serial = serial
        self.height = gbt["height"]
        self.prev = gbt["previousblockhash"]
        self.txs = gbt.get("transactions", [])
        self.tx_data = [bytes.fromhex(t["data"]) for t in self.txs]
        self.branches = merkle_branches([bytes.fromhex(t["txid"])[::-1] for t in self.txs])
        self.witness_commitment = bytes.fromhex(gbt["default_witness_commitment"]) if gbt.get("default_witness_commitment") else None
        hb = bytes.fromhex(self.prev)[::-1]                      # so steht er im Header
        self.prev_stratum = b"".join(hb[i:i + 4][::-1] for i in range(0, 32, 4)).hex()
        self.received = time.time()


class NodeJob(header.Job):
    """Ein Job wie von einem Pool, aber selbst gebaut. Haelt alles, was zum Einreichen noetig ist."""

    def __init__(self, tpl, job_id, en1, user_script, fee_script, fee_percent, clean):
        cb1, cb2, outs = build_coinbase(tpl.height, tpl.gbt["coinbasevalue"], user_script, fee_script,
                                        fee_percent, tpl.witness_commitment)
        params = [job_id, tpl.prev_stratum, cb1.hex(), cb2.hex(), [b.hex() for b in tpl.branches],
                  f"{tpl.gbt['version']:08x}", tpl.gbt["bits"], f"{tpl.gbt['curtime']:08x}", clean]
        super().__init__(params, en1, EN2_SIZE, None, tpl.received)
        self.tpl = tpl
        self.fee_value = outs[1][0] if fee_script and len(outs) > 1 and outs[1][1] == fee_script else 0

    def view(self, address_script=None):
        v = super().view(address_script)
        v["fee_value"] = self.fee_value
        v["tx_count"] = len(self.tpl.txs)
        v["source"] = "node"
        return v

    def block_hex(self, header_hex, en2):
        cb = bytes.fromhex(self.cb1 + self.en1 + en2 + self.cb2)
        if self.tpl.witness_commitment:
            cb = coinbase_with_witness(cb)
        return (bytes.fromhex(header_hex) + varint(1 + len(self.tpl.tx_data)) + cb
                + b"".join(self.tpl.tx_data)).hex()


class Node:
    """JSON-RPC an Bitcoin Core (blockierend, wird in einem Thread aufgerufen)."""

    def __init__(self, url, user, password):
        self.url = url.rstrip("/")
        self.auth = base64.b64encode(f"{user}:{password}".encode()).decode()

    def call(self, method, *params, timeout=60):
        body = json.dumps({"jsonrpc": "1.0", "id": "bph", "method": method, "params": list(params)}).encode()
        req = urllib.request.Request(self.url, body, {"Authorization": "Basic " + self.auth,
                                                      "Content-Type": "application/json"})
        try:
            out = json.load(urllib.request.urlopen(req, timeout=timeout))
        except urllib.error.HTTPError as e:
            try:
                out = json.load(e)
            except ValueError:
                raise ConnectionError(f"RPC {method}: HTTP {e.code}") from None
        if out.get("error"):
            raise RuntimeError(f"{method}: {out['error'].get('message', out['error'])}")
        return out["result"]

    async def acall(self, method, *params, timeout=60):
        return await asyncio.get_running_loop().run_in_executor(None, lambda: self.call(method, *params, timeout=timeout))


class TemplateSource:
    """Holt Vorlagen vom Node: sofort bei einem neuen Block (Abfrage alle 2 s),
    sonst alle REFRESH Sekunden eine neue mit aktuellen Transaktionen."""

    REFRESH = 30

    def __init__(self, node, fee_address=None, fee_percent=2, log=print):
        self.node = node
        self.fee_address = fee_address
        self.fee_percent = fee_percent
        self.fee_script = None
        self.log = log
        self.tpl = None
        self.serial = 0
        self.chain = None
        self.connected = False
        self.connected_since = None
        self.error = None
        self.listeners = set()
        self._task = None
        self._event = asyncio.Event()

    def start(self):
        if self._task is None:
            self._task = asyncio.ensure_future(self._run())

    async def address_script(self, addr):
        """Output-Script einer Adresse, geprueft vom Node (richtiges Netz: main/test/regtest)."""
        r = await self.node.acall("validateaddress", addr, timeout=15)
        return bytes.fromhex(r["scriptPubKey"]) if r.get("isvalid") else None

    async def _run(self):
        last_fetch = 0
        while True:
            try:
                if self.chain is None:
                    info = await self.node.acall("getblockchaininfo", timeout=15)
                    self.chain = info["chain"]
                    if self.fee_address and self.fee_percent:
                        self.fee_script = await self.address_script(self.fee_address)
                        if not self.fee_script:
                            self.log(f"Gebuehren-Adresse passt nicht zum Netz {self.chain}, keine Gebuehr.")
                if not self.connected:
                    self.connected, self.connected_since, self.error = True, time.time(), None
                    self.log("Node verbunden:", self.node.url, "Netz", self.chain)
                best = await self.node.acall("getbestblockhash", timeout=15)
                new_block = self.tpl is None or best != self.tpl.prev
                if new_block or time.time() - last_fetch > self.REFRESH:
                    gbt = await self.node.acall("getblocktemplate", {"rules": ["segwit"]})
                    last_fetch = time.time()
                    self.serial += 1
                    clean = self.tpl is None or gbt["previousblockhash"] != self.tpl.prev
                    self.tpl = Template(gbt, self.serial)
                    if clean:
                        self.log("Neue Vorlage, Hoehe", self.tpl.height, f"({len(self.tpl.txs)} Transaktionen)")
                    for cb in list(self.listeners):
                        cb(self.tpl, clean)
                    self._event.set()
            except asyncio.CancelledError:
                raise
            except Exception as e:
                if self.connected or self.error != str(e):
                    self.log("Node-Fehler:", e)
                self.connected, self.connected_since, self.error = False, None, f"{type(e).__name__}: {e}"
                await asyncio.sleep(5)
                continue
            await asyncio.sleep(2)

    async def wait(self, timeout):
        if self.tpl is None:
            try:
                await asyncio.wait_for(self._event.wait(), timeout)
            except asyncio.TimeoutError:
                pass
        return self.tpl


class NodeSession:
    """Gleiche Schnittstelle wie gateway.PoolSession, aber mit eigenen Vorlagen."""

    min_block_diff = 0   # der Node nimmt jeden Hash, der das Netzwerkziel trifft

    def __init__(self, addr, source, name="Bitcoin-Node"):
        self.addr = addr
        self.source = source
        self.name = name
        self.en1 = os.urandom(EN1_SIZE).hex()
        self.en2_size = EN2_SIZE
        self.share_diff = None
        self.mask = header.MASK
        self.job = None
        self.jobs = {}
        self.script = None
        self.error = None
        self.last_job = None
        self.last_used = time.time()
        self._n = 0
        self._task = None

    def start(self):
        if self._task is None:
            self._task = asyncio.ensure_future(self._init())

    async def _init(self):
        while self.script is None:
            try:
                self.script = await self.source.address_script(self.addr)
                if self.script is None:
                    self.error = f"Der Node kennt diese Adresse nicht (falsches Netz? Node laeuft auf {self.source.chain})."
                    return
            except Exception as e:
                self.error = f"{type(e).__name__}: {e}"
                await asyncio.sleep(5)
        self.error = None
        self.source.listeners.add(self._on_template)
        if self.source.tpl:
            self._on_template(self.source.tpl, True)

    def _on_template(self, tpl, clean):
        self._n += 1
        job = NodeJob(tpl, f"{tpl.serial:x}{self._n:04x}", self.en1, self.script,
                      self.source.fee_script, self.source.fee_percent, clean)
        if clean:
            self.jobs.clear()
        self.jobs[job.job_id] = job
        while len(self.jobs) > 200:
            self.jobs.pop(next(iter(self.jobs)))
        self.job = job
        self.last_job = job.received

    async def wait_job(self, timeout):
        end = time.time() + timeout
        while self.job is None and self.error is None and time.time() < end:
            await asyncio.sleep(0.2)
        return self.job

    async def close(self):
        self.source.listeners.discard(self._on_template)
        if self._task:
            self._task.cancel()

    async def submit(self, job_id, en2, ntime_hex, nonce_hex, vbits_hex):
        job = self.jobs.get(job_id)
        if job is None:
            return False, "Vorlage veraltet"
        r = header.compute(job, en2, int(ntime_hex, 16), int(nonce_hex, 16), int(vbits_hex, 16))
        res = await self.source.node.acall("submitblock", job.block_hex(r["header"], en2))
        return res is None, res

    def status(self):
        s = self.source
        return {"connected": s.connected and self.script is not None, "authorized": None if self.script is None and not self.error else self.script is not None,
                "error": self.error or s.error, "pool": s.node.url.split("@")[-1], "pool_name": self.name,
                "mode": "node", "chain": s.chain, "worker": self.addr,
                "connected_since": s.connected_since, "last_job": self.last_job, "share_diff": None,
                "fee_percent": s.fee_percent if s.fee_script else 0, "fee_address": s.fee_address if s.fee_script else None,
                "height": s.tpl.height if s.tpl else None,
                "mask": f"{self.mask:08x}", "demo": False}


# ---------- Netzwerk live (Seite netz.html) ----------
EPOCH = 2016


async def network_info(node, recent=6):
    """Letzte Bloecke, Schwierigkeit, Hashrate und Stand der naechsten Anpassung, alles vom eigenen Node."""
    mi = await node.acall("getmininginfo", timeout=15)
    height = mi["blocks"]
    best = await node.acall("getbestblockhash", timeout=15)
    blocks, h = [], best
    for _ in range(min(recent, height + 1)):
        b = await node.acall("getblockheader", h, timeout=15)
        blocks.append({"height": b["height"], "hash": b["hash"], "time": b["time"], "ntx": b.get("nTx")})
        h = b.get("previousblockhash")
        if not h:
            break
    start_h = height - height % EPOCH
    start = await node.acall("getblockheader", await node.acall("getblockhash", start_h, timeout=15), timeout=15)
    done = height - start_h
    elapsed = blocks[0]["time"] - start["time"] if blocks else 0
    # Schaetzung wie bei Block-Explorern: Zielzeit / tatsaechliche Zeit (Bitcoin begrenzt auf Faktor 4)
    change = None
    if done >= 1 and elapsed > 0:
        change = max(0.25, min(4.0, done * 600 / elapsed)) - 1
    return {"available": True, "chain": mi.get("chain"), "height": height, "difficulty": mi["difficulty"],
            "hashrate": mi.get("networkhashps"), "blocks": blocks,
            "epoch": {"start_height": start_h, "start_time": start["time"], "done": done, "left": EPOCH - done,
                      "avg_block_seconds": elapsed / done if done else None, "change_estimate": change},
            "server_time": time.time()}
