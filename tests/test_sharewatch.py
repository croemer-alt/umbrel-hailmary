"""Unit-Tests fuer Share Watch auf Basis echter Mitschnitte (tests/fixtures/).
Nur Standardbibliothek: python -m unittest discover -s tests"""
import os
import struct
import sys
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "hailmary-sharewatch", "app"))
import sharewatch as sw  # noqa: E402

FIX = os.path.join(HERE, "fixtures")

# Erwartete Werte siehe PLAN.md, Abschnitt 7
CASES = {
    "capture_bassin_v1_job_dd78.txt": {
        "enonce1": "1d3ff76a", "pool_start": 0x6af73ee1, "height": 978609,
        "shares": [("0000000000001e5b94bb", 552642), ("00000000000032c5ded0", 330431)],
    },
    "capture_bassin_v2_job_2d.txt": {
        "enonce1": "3e5a116b", "pool_start": 0x6b115a3d, "height": 978616,
        "shares": [("0000000000002e4e874e", 362301), ("00000000000039e96067", 289699)],
    },
}
COINBASE_TEXT = ["ckpool", "/mined by Bassin on Umbrel/"]
PAYOUT_SCRIPT = "00147c3c8c53906c0c852d635a4011cb1c24ae7f6719"


def load(name):
    """Fixture lesen: (notify-params, [submit-params])."""
    notify, submits = None, []
    with open(os.path.join(FIX, name), "rb") as fh:
        for raw in fh:
            o = sw.parse_line(raw)
            if o is None:
                continue
            if o.get("method") == "mining.notify":
                notify = o["params"]
            elif o.get("method") == "mining.submit":
                submits.append(o["params"])
    return notify, submits


def job_tuple(p):
    return (p[1], p[2], p[3], p[4], p[5], p[6], None)


def diff_of(h):
    return sw.DIFF1 / int.from_bytes(h, "big")


def find_enonce1(job_id, job, params, start=None):
    for en in sw.candidates(job_id, start):
        if sw.share_hash(job, en, params)[:4] == b"\0\0\0\0":
            return en
    return None


class ParserTest(unittest.TestCase):
    def test_garbage_before_json(self):
        o = sw.parse_line(b'E..x..@.@....{"id":1,"method":"mining.notify","params":[]}\n')
        self.assertEqual(o["method"], "mining.notify")

    def test_no_json(self):
        self.assertIsNone(sw.parse_line(b"just noise"))
        self.assertIsNone(sw.parse_line(b"..{kaputt"))
        self.assertIsNone(sw.parse_line(b"[1,2,3]"))

    def test_fixtures_contain_notify_and_submits(self):
        for name in CASES:
            notify, submits = load(name)
            self.assertIsNotNone(notify, name)
            self.assertEqual(len(submits), 2, name)


class HashTest(unittest.TestCase):
    def test_known_enonce1(self):
        for name, exp in CASES.items():
            notify, submits = load(name)
            job = job_tuple(notify)
            for params, (prefix, diff) in zip(submits, exp["shares"]):
                h = sw.share_hash(job, exp["enonce1"], params)
                self.assertTrue(h.hex().startswith(prefix), (name, h.hex()))
                self.assertEqual(round(diff_of(h)), diff, name)

    def test_wrong_enonce1_gives_no_share(self):
        notify, submits = load("capture_bassin_v2_job_2d.txt")
        h = sw.share_hash(job_tuple(notify), "00000000", submits[0])
        self.assertNotEqual(h[:4], b"\0\0\0\0")

    def test_not_a_block(self):
        for name, exp in CASES.items():
            notify, submits = load(name)
            h = sw.share_hash(job_tuple(notify), exp["enonce1"], submits[0])
            self.assertGreater(int.from_bytes(h, "big"), sw.target_from_bits(notify[6]))


class SearchTest(unittest.TestCase):
    def test_pool_start_is_job_id_prefix(self):
        for name, exp in CASES.items():
            notify, _ = load(name)
            self.assertEqual(int(notify[0][:8], 16), exp["pool_start"])

    def test_search_without_enonce1(self):
        for name, exp in CASES.items():
            notify, submits = load(name)
            t = time.time()
            en = find_enonce1(notify[0], job_tuple(notify), submits[0])
            self.assertEqual(en, exp["enonce1"], name)
            self.assertLess(time.time() - t, 5)

    def test_search_with_wrong_start(self):
        notify, submits = load("capture_bassin_v1_job_dd78.txt")
        en = find_enonce1(notify[0], job_tuple(notify), submits[0], start="deadbeef")
        self.assertEqual(en, "1d3ff76a")

    def test_search_value_below_pool_start(self):
        # Job-ID mit spaeterer "Startzeit": der echte Zaehler liegt dann darunter
        notify, submits = load("capture_bassin_v2_job_2d.txt")
        later = "%08x" % (int(notify[0][:8], 16) + 0x100) + notify[0][8:]
        en = find_enonce1(later, job_tuple(notify), submits[0])
        self.assertEqual(en, "3e5a116b")

    def test_enonce1_is_little_endian_counter(self):
        for exp in CASES.values():
            c = struct.unpack("<I", bytes.fromhex(exp["enonce1"]))[0]
            self.assertTrue(0 <= c - exp["pool_start"] <= 0x1000)


class CoinbaseTest(unittest.TestCase):
    def test_en_len(self):
        for name in CASES:
            notify, submits = load(name)
            self.assertEqual(sw.coinbase_en_len(notify[2]), 12)
            self.assertEqual(sw.coinbase_en_len(notify[2]) - len(submits[0][2]) // 2, 4)

    def test_height_reward_text(self):
        for name, exp in CASES.items():
            notify, _ = load(name)
            height, reward, text = sw.parse_coinbase(notify[2], notify[3], 12)
            self.assertEqual(height, exp["height"], name)
            self.assertGreater(reward, 3_1250_0000)  # Subsidy 3,125 BTC + Gebuehren
            # Einzelne Textstuecke werden mit zwei Leerzeichen verbunden
            self.assertEqual(text.split("  "), COINBASE_TEXT)

    def test_payout_script_in_coinbase(self):
        # Adresse bc1q0s7gc5usdsxg2ttrtfqprjcuyjh87ecesz4aj4 (P2WPKH)
        for name in CASES:
            notify, _ = load(name)
            self.assertIn(PAYOUT_SCRIPT, notify[3])


def ip_tcp(payload, seq, sport=50000, dport=3456, flags=0x18):
    tcp = struct.pack("!HHIIBBHHH", sport, dport, seq, 0, 5 << 4, flags, 65535, 0, 0)
    tot = 20 + len(tcp) + len(payload)
    ip = struct.pack("!BBHHHBBH4s4s", 0x45, 0, tot, 0, 0, 64, 6, 0,
                     bytes([192, 168, 0, 20]), bytes([192, 168, 0, 7]))
    return ip + tcp + payload


class ReassemblyTest(unittest.TestCase):
    MSG = b'{"id":1,"method":"mining.submit","params":["w","j","00","01","02"]}\n'

    def feed(self, ra, pkt):
        p = sw.parse_packet(pkt, 2, 3456)
        return ra.feed(*p) if p else []

    def test_other_port_ignored(self):
        self.assertIsNone(sw.parse_packet(ip_tcp(self.MSG, 1, dport=80), 2, 3456))

    def test_split_packets(self):
        ra = sw.Reassembler()
        a, b = self.MSG[:20], self.MSG[20:]
        self.assertEqual(self.feed(ra, ip_tcp(a, 1000)), [])
        self.assertEqual(self.feed(ra, ip_tcp(b, 1000 + len(a))), [self.MSG[:-1]])

    def test_duplicate_and_retransmission(self):
        ra = sw.Reassembler()
        a, b = self.MSG[:30], self.MSG[30:]
        self.assertEqual(self.feed(ra, ip_tcp(a, 5)), [])
        self.assertEqual(self.feed(ra, ip_tcp(a, 5)), [])          # Duplikat
        self.assertEqual(self.feed(ra, ip_tcp(self.MSG, 5)), [self.MSG[:-1]])  # teilweise wiederholt
        self.assertEqual(self.feed(ra, ip_tcp(b, 35)), [])         # schon gesehen

    def test_gap_resyncs(self):
        ra = sw.Reassembler()
        self.feed(ra, ip_tcp(self.MSG[:10], 100))
        out = self.feed(ra, ip_tcp(self.MSG, 500))  # Luecke -> neu aufsetzen
        self.assertEqual(out, [self.MSG[:-1]])

    def test_seq_wraparound(self):
        ra = sw.Reassembler()
        a, b = self.MSG[:10], self.MSG[10:]
        start = 2 ** 32 - 10
        self.feed(ra, ip_tcp(a, start))
        self.assertEqual(self.feed(ra, ip_tcp(b, 0)), [self.MSG[:-1]])

    def test_fixture_through_packets(self):
        """Ganzer Mitschnitt in kleinen Paketen durch Reassemblierung und on_message."""
        notify, submits = load("capture_bassin_v2_job_2d.txt")
        import json
        stream = b"".join(json.dumps(o).encode() + b"\n" for o in (
            {"id": None, "method": "mining.notify", "params": notify},
            {"id": 9, "result": [[["mining.notify", "x"]], "3e5a116b", 8], "error": None},
            *({"id": i, "method": "mining.submit", "params": s} for i, s in enumerate(submits))))
        ra = sw.Reassembler()
        sw.state["recent"].clear()
        seq = 7
        for i in range(0, len(stream), 97):
            chunk = stream[i:i + 97]
            for line in self.feed(ra, ip_tcp(chunk, seq)):
                o = sw.parse_line(line)
                if o:
                    sw.on_message(o)
            seq += len(chunk)
        hashes = sorted(r["hash"][:20] for r in sw.state["recent"])
        self.assertEqual(hashes, ["0000000000002e4e874e", "00000000000039e96067"])
        self.assertEqual(sw.state["job"]["height"], 978616)


class StoreTest(unittest.TestCase):
    def setUp(self):
        import tempfile
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name

    def tearDown(self):
        self.tmp.cleanup()

    def test_reader_without_db(self):
        self.assertEqual(sw.store.Reader(self.dir).snapshot(), (None, None))

    def test_write_read_prune(self):
        import sqlite3
        w = sw.store.Writer(self.dir)
        old = time.time() - 40 * 86400
        share = {"t": old, "hash": "00" * 32, "diff": 1.5, "zeros": 8, "nonce": "01",
                 "worker": "w", "height": 1, "best": True, "block": False}
        w.write({"shares": 1}, [share, {**share, "t": time.time()}], [{"t": old, "msg": "x"}])
        t, snap = sw.store.Reader(self.dir).snapshot()
        self.assertEqual(snap, {"shares": 1})
        self.assertLess(time.time() - t, 5)
        w.prune(30)
        db = sqlite3.connect(sw.store.db_path(self.dir))
        self.assertEqual(db.execute("SELECT count(*) FROM shares").fetchone()[0], 1)
        self.assertEqual(db.execute("SELECT count(*) FROM events").fetchone()[0], 0)

    def test_reader_is_read_only(self):
        import sqlite3
        sw.store.Writer(self.dir).write({})
        db = sw.store.Reader(self.dir)._connect()
        with self.assertRaises(sqlite3.OperationalError):
            db.execute("DELETE FROM snapshot")

    def test_api_state_from_sniffer_snapshot(self):
        """Weg sniffer -> Datenbank -> web, inklusive Ausfall-Erkennung."""
        w = sw.store.Writer(self.dir)
        with sw.lock:
            snap = sw.snapshot()
        w.write(snap)
        sw.reader = sw.store.Reader(self.dir)
        try:
            out = sw.api_state()
            self.assertTrue(out["sniffer_ok"])
            self.assertIn("recent", out)
            w.db.execute("UPDATE snapshot SET t = t - 600")
            w.db.commit()
            self.assertFalse(sw.api_state()["sniffer_ok"])
        finally:
            sw.reader = None

    def test_api_state_before_first_snapshot(self):
        sw.reader = sw.store.Reader(self.dir)
        try:
            out = sw.api_state()
            self.assertFalse(out["sniffer_ok"])
            self.assertIsNone(out["snapshot_age"])
        finally:
            sw.reader = None


if __name__ == "__main__":
    unittest.main()
