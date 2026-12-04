#!/usr/bin/env python3
"""Ende-zu-Ende-Test auf regtest: Bitcoin Core + ckpool (das Image von Bassin) + Gateway.

Ablauf (siehe .github/workflows/bitcoin-per-hand.yml, Job "regtest"):
  1. prepare: Wallets anlegen, 101 Bloecke erzeugen, Nutzeradresse in ADDR_FILE schreiben
  2. (ckpool wird gestartet)
  3. run:     Gateway starten, ueber dessen HTTP-API per Hand hashen (Nonce 0, 1, 2, ...),
              bis ein Hash das regtest-Ziel trifft. Dann pruefen:
              - Bitcoin Core hat den Block angenommen (Hoehe +1, gleicher Hash wie in der Werkbank)
              - die Coinbase zahlt an die Nutzeradresse, die Wallet sieht die (unreife) Belohnung
              - die Werkbank bekommt danach die neue Vorlage fuer den naechsten Block

Nur Standardbibliothek. Einstellungen per Umgebung: RPC_URL, RPC_USER, RPC_PASS, POOL_PORT, WEB_PORT.
"""
import base64
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
RPC_URL = os.environ.get("RPC_URL", "http://127.0.0.1:18443")
RPC_AUTH = base64.b64encode(f"{os.environ.get('RPC_USER', 'u')}:{os.environ.get('RPC_PASS', 'p')}".encode()).decode()
POOL_PORT = os.environ.get("POOL_PORT", "3333")
WEB_PORT = os.environ.get("WEB_PORT", "5091")
ADDR_FILE = os.environ.get("ADDR_FILE", "/tmp/regtest_addr")
WEB = f"http://127.0.0.1:{WEB_PORT}"


def rpc(method, *params, wallet=None):
    url = RPC_URL + (f"/wallet/{wallet}" if wallet else "")
    body = json.dumps({"jsonrpc": "1.0", "id": 1, "method": method, "params": list(params)}).encode()
    req = urllib.request.Request(url, body, {"Authorization": "Basic " + RPC_AUTH, "Content-Type": "application/json"})
    try:
        out = json.load(urllib.request.urlopen(req, timeout=30))
    except urllib.error.HTTPError as e:
        out = json.load(e)
    if out.get("error"):
        raise RuntimeError(f"{method}: {out['error']}")
    return out["result"]


def wait(what, fn, timeout=60, every=1):
    end = time.time() + timeout
    last = None
    while time.time() < end:
        try:
            r = fn()
            if r:
                return r
        except Exception as e:  # noch nicht bereit
            last = e
        time.sleep(every)
    raise SystemExit(f"FEHLER: {what} (zuletzt: {last})")


def http(path, data=None):
    req = urllib.request.Request(WEB + path, json.dumps(data).encode() if data is not None else None,
                                 {"Content-Type": "application/json"})
    try:
        return json.load(urllib.request.urlopen(req, timeout=30))
    except urllib.error.HTTPError as e:
        return json.load(e)


def prepare():
    wait("Bitcoin Core antwortet", lambda: rpc("getblockchaininfo")["chain"] == "regtest")
    rpc("createwallet", "miner")
    rpc("createwallet", "hand")
    rpc("generatetoaddress", 101, rpc("getnewaddress", wallet="miner"))
    addr = rpc("getnewaddress", "werkbank", "bech32", wallet="hand")
    with open(ADDR_FILE, "w") as fh:
        fh.write(addr)
    print("Nutzeradresse:", addr, "· Hoehe:", rpc("getblockcount"))


def run():
    addr = open(ADDR_FILE).read().strip()
    start_height = rpc("getblockcount")
    env = dict(os.environ, POOL_HOST="127.0.0.1", POOL_PORT=POOL_PORT, WEB_PORT=WEB_PORT,
               RATE_PER_SEC="0", DAILY_LIMIT="100000", POOL_NAME="ckpool (regtest)")
    gw = subprocess.Popen([sys.executable, "-u", os.path.join(HERE, "..", "gateway", "gateway.py")], env=env)
    try:
        wait("Werkbank laeuft", lambda: http("/healthz").get("version"), 20)
        job = wait("Vorlage vom Pool", lambda: http(f"/api/job?address={addr}").get("job"), 90, 2)
        status = http(f"/api/job?address={addr}")["status"]
        print("Status:", json.dumps(status))
        assert status["connected"] and status["authorized"], status
        assert job["height"] == start_height + 1, (job["height"], start_height)
        assert job["pays_you"], "Die Vorlage zahlt nicht an die Nutzeradresse"
        print(f"Vorlage fuer Block {job['height']}, Ziel {job['nbits']}, Pool-Schwierigkeit {status['share_diff']}")

        found = None
        for nonce in range(200):
            r = http("/api/hash", {"address": addr, "job_id": job["job_id"], "en2": "00" * job["en2_size"],
                                   "ntime": job["ntime"], "nonce": nonce, "vbits": 0})
            assert "hash" in r, r
            print(f"  Nonce {nonce:3d}: {r['hash'][:24]}…  Null-Bits {r['zero_bits']:3d}  Block: {r['block']}")
            if r["block"]:
                found = r
                break
        assert found, "In 200 Versuchen kein Block (statistisch fast unmoeglich)"
        print("Antwort des Pools:", found["submitted"])

        wait("Bitcoin Core nimmt den Block an", lambda: rpc("getblockcount") == start_height + 1, 30)
        best = rpc("getbestblockhash")
        block = rpc("getblock", best, 2)
        assert best == found["hash"], (best, found["hash"])
        assert block["nonce"] == found["inputs"]["nonce"], block["nonce"]
        cb = block["tx"][0]
        paid = [o for o in cb["vout"] if o["scriptPubKey"].get("address") == addr]
        assert paid, json.dumps(cb["vout"])
        bal = rpc("getbalances", wallet="hand")["mine"]
        assert bal["immature"] > 0, bal
        print(f"Block {block['height']} angenommen: {best}")
        print(f"Coinbase zahlt {paid[0]['value']} BTC an {addr}; Wallet sieht unreif {bal['immature']} BTC")

        nxt = wait("neue Vorlage nach dem Block",
                   lambda: (lambda j: j if j and j["height"] == start_height + 2 else None)(
                       http(f"/api/job?address={addr}").get("job")), 30)
        print(f"Neue Vorlage fuer Block {nxt['height']} ist da.")
        print("OK: Hand-Hash -> Block -> Belohnung an die Nutzeradresse")
    finally:
        gw.terminate()
        gw.wait(10)


if __name__ == "__main__":
    {"prepare": prepare, "run": run}[sys.argv[1]]()
