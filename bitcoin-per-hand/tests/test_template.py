"""Tests fuer den eigenen Vorlagen-Bau (gateway/template.py). Nur Standardbibliothek.
Der echte Ablauf mit Bitcoin Core laeuft im CI-Job regtest-node (regtest_e2e.py)."""
import asyncio
import hashlib
import json
import os
import struct
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "gateway"))
import address  # noqa: E402
import gateway as gw  # noqa: E402
import header  # noqa: E402
import template as tp  # noqa: E402

USER = "bcrt1qrle7ecjvw0yllksw70z7dqsw0jsrvtdzq4c2vs"
FEE = "bcrt1qetxkq2u943qd9wfsdmn4r87r08khjp9l0v750g"


def fake_tx(i):
    """Eine beliebige (nicht gueltige) Transaktion; fuer Merkle und Blockaufbau reicht das."""
    data = bytes([2, 0, 0, 0, 1]) + hashlib.sha256(bytes([i])).digest() + b"\0" * 9 + bytes([1]) + b"\0" * 12
    return {"data": data.hex(), "txid": tp.dsha(data)[::-1].hex()}


def gbt(n_tx=3, height=102, prev="11" * 32, bits="207fffff"):
    txs = [fake_tx(i) for i in range(n_tx)]
    return {"height": height, "previousblockhash": prev, "transactions": txs, "coinbasevalue": 5_000_000_000,
            "version": 0x20000000, "bits": bits, "curtime": 1_800_000_000,
            "default_witness_commitment": "6a24aa21a9ed" + "ab" * 32}


class FakeNode:
    url = "http://fake:18443"

    def __init__(self):
        self.tpl = gbt()
        self.submitted = []

    async def acall(self, method, *params, timeout=60):
        if method == "getblockchaininfo":
            return {"chain": "regtest"}
        if method == "validateaddress":
            s = address.script_for(params[0])
            return {"isvalid": bool(s), "scriptPubKey": s.hex() if s else None}
        if method == "getbestblockhash":
            return self.tpl["previousblockhash"]
        if method == "getblocktemplate":
            return self.tpl
        if method == "submitblock":
            self.submitted.append(params[0])
            return None
        raise AssertionError(method)


class NetworkInfoTest(unittest.TestCase):
    def test_epoch_and_recent_blocks(self):
        hdr = {}
        for h in range(4030, 4040):
            hdr[f"h{h}"] = {"height": h, "hash": f"h{h}", "time": 1000 + (h - 4032) * 500, "nTx": h, "previousblockhash": f"h{h - 1}"}

        class N:
            async def acall(self, method, *params, timeout=60):
                if method == "getmininginfo":
                    return {"blocks": 4039, "difficulty": 2.5, "networkhashps": 1e9, "chain": "regtest"}
                if method == "getbestblockhash":
                    return "h4039"
                if method == "getblockhash":
                    return f"h{params[0]}"
                return hdr[params[0]]
        out = asyncio.run(tp.network_info(N(), recent=3))
        self.assertEqual([b["height"] for b in out["blocks"]], [4039, 4038, 4037])
        e = out["epoch"]
        self.assertEqual((e["start_height"], e["done"], e["left"]), (4032, 7, 2016 - 7))
        self.assertEqual(e["avg_block_seconds"], 500)
        self.assertAlmostEqual(e["change_estimate"], 600 / 500 - 1)


class MerkleTest(unittest.TestCase):
    def test_branches_match_full_root(self):
        cb = tp.dsha(b"coinbase")
        for n in range(0, 12):
            txids = [tp.dsha(bytes([i])) for i in range(n)]
            m = cb
            for br in tp.merkle_branches(txids):
                m = tp.dsha(m + br)
            self.assertEqual(m, tp.merkle_root([cb] + txids), n)

    def test_script_num(self):
        self.assertEqual(tp.script_num(5), b"\x55")
        self.assertEqual(tp.script_num(102), b"\x01\x66")
        self.assertEqual(tp.script_num(128), b"\x02\x80\x00")
        self.assertEqual(tp.script_num(978609), b"\x03\xb1\xee\x0e")


class CoinbaseTest(unittest.TestCase):
    def test_split_and_parse(self):
        us, fs = address.script_for(USER), address.script_for(FEE)
        wc = bytes.fromhex("6a24aa21a9ed" + "ab" * 32)
        cb1, cb2, outs = tp.build_coinbase(978609, 312_500_000 + 1234, us, fs, 2, wc)
        self.assertEqual(cb1[-1], 12)   # Push-Opcode fuer extranonce1 + extranonce2
        info = header.parse_coinbase(cb1.hex(), cb2.hex(), 12)
        self.assertEqual(info["height"], 978609)
        self.assertIn("/Bitcoin per Hand/", info["text"])
        self.assertEqual(info["reward"], 312_501_234)
        vals = dict(info["outputs"])
        self.assertEqual(vals[fs.hex()], 312_501_234 * 2 // 100)
        self.assertEqual(vals[us.hex()], 312_501_234 - 312_501_234 * 2 // 100)
        self.assertEqual(vals[wc.hex()], 0)

    def test_no_fee(self):
        us = address.script_for(USER)
        _, _, outs = tp.build_coinbase(102, 5_000_000_000, us, None, 2, None)
        self.assertEqual(outs, [(5_000_000_000, us)])

    def test_witness_serialization(self):
        tx = bytes.fromhex("02000000" "01" + "00" * 32 + "ffffffff" "00" "ffffffff" "00" "00000000")
        w = tp.coinbase_with_witness(tx)
        self.assertEqual(w[4:6], b"\x00\x01")
        self.assertEqual(w[-4 - 34:-4], b"\x01\x20" + b"\0" * 32)
        self.assertEqual(len(w), len(tx) + 2 + 34)


class NodeFlowTest(unittest.TestCase):
    def test_hand_hash_finds_block_and_submits(self):
        async def run():
            node = FakeNode()
            src = tp.TemplateSource(node, FEE, 2, log=lambda *a: None)
            src.start()
            self.assertIsNotNone(await src.wait(5))
            s = tp.NodeSession(USER, src, "Test-Node")
            gw.sessions[USER] = s
            s.start()
            job = await s.wait_job(5)
            self.assertIsNotNone(job, s.error)
            v = job.view(address.script_for(USER))
            self.assertTrue(v["pays_you"])
            self.assertEqual(v["fee_value"], 100_000_000)
            self.assertEqual(v["tx_count"], 3)
            st = s.status()
            self.assertTrue(st["connected"] and st["authorized"])
            self.assertEqual(st["fee_percent"], 2)

            gw.limits = gw.Limits(per_sec=0, daily=1000)
            found = None
            for nonce in range(64):
                body = json.dumps({"address": USER, "job_id": job.job_id, "en2": "00" * 8,
                                   "ntime": int(job.ntime, 16), "nonce": nonce, "vbits": 0x2000}).encode()
                code, r = await gw.api_hash(body, "1.2.3.4")
                self.assertEqual(code, 200, r)
                if r["block"]:
                    found = r
                    break
                self.assertIsNone(r["submitted"])
            self.assertIsNotNone(found)
            self.assertTrue(found["pool_block"])
            self.assertEqual(found["submitted"], {"accepted": True, "error": None})

            # Den eingereichten Block zerlegen und pruefen
            blk = bytes.fromhex(node.submitted[0])
            hdr = blk[:80]
            self.assertEqual(tp.dsha(hdr)[::-1].hex(), found["hash"])
            self.assertEqual(blk[80], 4)                       # Coinbase + 3 Transaktionen
            cb_wit = blk[81:81 + len(blk) - 81 - sum(len(bytes.fromhex(t["data"])) for t in node.tpl["transactions"])]
            self.assertEqual(cb_wit[4:6], b"\x00\x01")
            cb = bytes.fromhex(job.cb1 + job.en1 + "00" * 8 + job.cb2)
            self.assertEqual(tp.coinbase_with_witness(cb), cb_wit)
            root = tp.merkle_root([tp.dsha(cb)] + [bytes.fromhex(t["txid"])[::-1] for t in node.tpl["transactions"]])
            self.assertEqual(hdr[36:68], root)
            self.assertEqual(hdr[4:36], bytes.fromhex(node.tpl["previousblockhash"])[::-1])
            self.assertEqual(struct.unpack("<I", hdr[:4])[0], 0x20000000 | 0x2000)

            # Neuer Block im Netz: neue Vorlage mit clean_jobs, alte Jobs sind veraltet
            node.tpl = gbt(n_tx=0, height=103, prev=found["hash"])
            for _ in range(40):
                await asyncio.sleep(0.1)
                if s.job.tpl.height == 103:
                    break
            self.assertEqual(s.job.tpl.height, 103)
            self.assertNotIn(job.job_id, s.jobs)
            await s.close()
            src._task.cancel()
            gw.sessions.clear()
        asyncio.run(run())

    def test_wrong_network_address(self):
        async def run():
            node = FakeNode()
            src = tp.TemplateSource(node, "bc1q8rt0nj5kxl83zdjvc5tjujpm3yt5pj0ymh9662", 2, log=lambda *a: None)
            node.acall_orig = node.acall

            async def acall(method, *params, timeout=60):   # regtest-Node kennt keine Mainnet-Adresse
                if method == "validateaddress":
                    return {"isvalid": params[0].startswith("bcrt1")}
                return await node.acall_orig(method, *params, timeout=timeout)
            node.acall = acall
            src.start()
            await src.wait(5)
            self.assertIsNone(src.fee_script)              # keine Gebuehr, wenn die Adresse nicht passt
            s = tp.NodeSession("bc1q8rt0nj5kxl83zdjvc5tjujpm3yt5pj0ymh9662", src)
            s.start()
            self.assertIsNone(await s.wait_job(2))
            self.assertIn("falsches Netz", s.error)
            src._task.cancel()
        asyncio.run(run())


if __name__ == "__main__":
    unittest.main()
