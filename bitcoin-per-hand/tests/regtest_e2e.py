#!/usr/bin/env python3
"""Ende-zu-Ende-Test auf regtest: Bitcoin Core + ckpool (das Image von Bassin) + Gateway.

Ablauf (siehe .github/workflows/bitcoin-per-hand.yml, Job "regtest"):
  1. prepare: Wallets anlegen, 101 Bloecke erzeugen, Nutzeradresse in ADDR_FILE schreiben
  2. (ckpool wird gestartet)
  3. run:     Gateway starten, ueber dessen HTTP-API per Hand hashen. ckpool verlangt fuer einen
              Block mindestens Schwierigkeit 1 (auch auf regtest). Deshalb sucht nonce_search.c
              eine passende Nonce, die dann ueber die Werkbank eingereicht wird. Dann pruefen:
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


NONCE_SEARCH = os.environ.get("NONCE_SEARCH", "/tmp/nonce_search")


def hand_hash(addr, job, en2, nonce):
    r = http("/api/hash", {"address": addr, "job_id": job["job_id"], "en2": en2,
                           "ntime": job["ntime"], "nonce": nonce, "vbits": 0})
    assert "hash" in r, r
    print(f"  extranonce2 {en2} Nonce {nonce:10d}: {r['hash'][:24]}…  Null-Bits {r['zero_bits']:3d}"
          f"  regtest-Ziel: {r['block']}  eingereicht: {r['submitted']}")
    return r


def prepare():
    wait("Bitcoin Core antwortet", lambda: rpc("getblockchaininfo")["chain"] == "regtest")
    rpc("createwallet", "miner")
    rpc("createwallet", "hand")
    rpc("generatetoaddress", 101, rpc("getnewaddress", wallet="miner"))
    rpc("createwallet", "operator")
    addr = rpc("getnewaddress", "werkbank", "bech32", wallet="hand")
    fee = rpc("getnewaddress", "gebuehr", "bech32", wallet="operator")
    with open(ADDR_FILE, "w") as fh:
        fh.write(addr)
    with open(ADDR_FILE + ".fee", "w") as fh:
        fh.write(fee)
    print("Nutzeradresse:", addr, "· Gebuehren-Adresse:", fee, "· Hoehe:", rpc("getblockcount"))


def run_node():
    """MODE=node: eigene Vorlagen vom Node, fast jeder Hand-Hash ist ein Block."""
    addr = open(ADDR_FILE).read().strip()
    fee_addr = open(ADDR_FILE + ".fee").read().strip()
    start_height = rpc("getblockcount")
    # Eine echte (SegWit-)Transaktion in den Mempool, damit Merkle-Baum und Witness-Commitment
    # mit Inhalt geprueft werden
    txid = rpc("sendtoaddress", rpc("getnewaddress", wallet="miner"), 1.5, wallet="miner")
    env = dict(os.environ, MODE="node", RPC_URL=RPC_URL, RPC_USER=os.environ.get("RPC_USER", "u"),
               RPC_PASS=os.environ.get("RPC_PASS", "p"), FEE_ADDRESS=fee_addr, FEE_PERCENT="2",
               WEB_PORT=WEB_PORT, RATE_PER_SEC="0", DAILY_LIMIT="100000", NODE_NAME="Bitcoin Core (regtest)")
    gw = subprocess.Popen([sys.executable, "-u", os.path.join(HERE, "..", "gateway", "gateway.py")], env=env)
    try:
        wait("Werkbank laeuft", lambda: http("/healthz").get("version"), 20)
        job = wait("eigene Vorlage", lambda: http(f"/api/job?address={addr}").get("job"), 60, 1)
        status = http(f"/api/job?address={addr}")["status"]
        print("Status:", json.dumps(status))
        assert status["connected"] and status["authorized"] and status["fee_percent"] == 2, status
        assert job["height"] == start_height + 1 and job["pays_you"], job
        assert job["tx_count"] == 1, job["tx_count"]
        print(f"Vorlage fuer Block {job['height']} mit {job['tx_count']} Transaktion, Gebuehr {job['fee_value']} sat")

        found = None
        for nonce in range(64):
            r = hand_hash(addr, job, "00" * job["en2_size"], nonce)
            if r["block"]:
                found = r
                break
            assert r["submitted"] is None
        assert found, "In 64 Versuchen kein Block (statistisch fast unmoeglich)"
        assert found["submitted"] == {"accepted": True, "error": None}, found["submitted"]

        wait("Bitcoin Core nimmt den Block an", lambda: rpc("getblockcount") == start_height + 1, 30)
        best = rpc("getbestblockhash")
        block = rpc("getblock", best, 2)
        assert best == found["hash"], (best, found["hash"])
        assert [t["txid"] for t in block["tx"][1:]] == [txid], block["tx"]
        cb = block["tx"][0]
        total = sum(round(o["value"] * 1e8) for o in cb["vout"])
        by_addr = {o["scriptPubKey"].get("address"): round(o["value"] * 1e8) for o in cb["vout"]}
        assert by_addr[fee_addr] == total * 2 // 100, (by_addr, total)
        assert by_addr[addr] == total - total * 2 // 100, (by_addr, total)
        assert any(o["scriptPubKey"]["hex"].startswith("6a24aa21a9ed") for o in cb["vout"]), "kein Witness-Commitment"
        assert rpc("gettransaction", txid, wallet="miner")["confirmations"] == 1
        bal = rpc("getbalances", wallet="hand")["mine"]["immature"]
        print(f"Block {block['height']} angenommen: {best} ({len(block['tx'])} Transaktionen)")
        print(f"Coinbase: {by_addr[addr] / 1e8} BTC an die Nutzeradresse (98 %), {by_addr[fee_addr] / 1e8} BTC Gebuehr (2 %)")
        print(f"Wallet des Nutzers sieht unreif {bal} BTC")

        nxt = wait("neue Vorlage nach dem Block",
                   lambda: (lambda j: j if j and j["height"] == start_height + 2 else None)(
                       http(f"/api/job?address={addr}").get("job")), 30)
        print(f"Neue Vorlage fuer Block {nxt['height']} ist da.")
        net = wait("Netzwerk live", lambda: (lambda n: n if n.get("available") and n["height"] == start_height + 1 else None)(http("/api/network")), 30)
        assert net["blocks"][0]["hash"] == best and net["epoch"]["done"] == (start_height + 1) % 2016, net
        print(f"Netzwerk live: Hoehe {net['height']}, Schwierigkeit {net['difficulty']}, {net['epoch']['left']} Bloecke bis zur Anpassung")
        print("OK: eigene Vorlage -> Hand-Hash -> Block -> 98 % an den Nutzer, 2 % Gebuehr")
    finally:
        gw.terminate()
        gw.wait(10)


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

        # 1. Ein paar gewoehnliche Hand-Hashes. Etwa jeder zweite trifft das regtest-Ziel,
        #    ckpool verlangt fuer einen Block aber mindestens Schwierigkeit 1: nichts wird eingereicht.
        for nonce in range(8):
            r = hand_hash(addr, job, "00" * job["en2_size"], nonce)
            assert r["submitted"] is None, r["submitted"]
            assert r["pool_block"] is False

        # 2. Der Testrechner sucht eine Nonce mit Schwierigkeit >= 1 (etwa 4 Milliarden Versuche)
        #    und gibt sie dann wie ein Mensch in die Werkbank ein.
        found = None
        for en2 in range(1, 6):
            en2_hex = f"{en2:0{job['en2_size'] * 2}x}"
            r = hand_hash(addr, job, en2_hex, 0)
            t = time.time()
            p = subprocess.run([NONCE_SEARCH, r["header"], str(os.cpu_count() or 2)], capture_output=True, text=True)
            print(f"  Suche mit extranonce2 {en2_hex}: {'Nonce ' + p.stdout.strip() if p.returncode == 0 else 'nichts'}"
                  f" nach {time.time() - t:.0f} s")
            if p.returncode == 0:
                found = hand_hash(addr, job, en2_hex, int(p.stdout))
                break
        assert found and found["pool_block"], found
        print("Antwort des Pools:", found["submitted"])
        assert found["submitted"] and found["submitted"]["accepted"], found["submitted"]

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
        net = wait("Netzwerk live", lambda: (lambda n: n if n.get("available") and n["height"] == start_height + 1 else None)(http("/api/network")), 30)
        assert net["blocks"][0]["hash"] == best and net["epoch"]["done"] == (start_height + 1) % 2016, net
        print(f"Netzwerk live: Hoehe {net['height']}, Schwierigkeit {net['difficulty']}, {net['epoch']['left']} Bloecke bis zur Anpassung")
        print("OK: Hand-Hash -> Block -> Belohnung an die Nutzeradresse")
    finally:
        gw.terminate()
        gw.wait(10)


if __name__ == "__main__":
    {"prepare": prepare, "run": run, "run-node": run_node}[sys.argv[1]]()
