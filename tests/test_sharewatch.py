"""Unit-Tests fuer Share Watch auf Basis echter Mitschnitte (tests/fixtures/).
Nur Standardbibliothek: python -m unittest discover -s tests"""
import json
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


class Nonce1Length8Test(unittest.TestCase):
    """Bassin mit CKPool 1.9 erlaubt nonce1length 2-8. Bei 8 Bytes ist extranonce1 der
    64-Bit-Zaehler: bekannter 4-Byte-Wert plus vier Null-Bytes. Der Mitschnitt ist nachgebaut
    (Job aus capture_bassin_v2 mit 8-Byte-extranonce1, Nonce mit Diff >= 1 per SHA-NI gesucht)."""
    NAME = "synthetic_nonce1length8.txt"
    EN1 = "3e5a116b00000000"

    def setUp(self):
        reset()

    def tearDown(self):
        reset()

    def test_candidates_8_bytes(self):
        c = list(sw.candidates("6b115a3d0000002d", None, 8))
        self.assertTrue(all(len(x) == 16 and x.endswith("00000000") for x in c))
        self.assertIn(self.EN1, c)
        self.assertEqual(list(sw.candidates("6b115a3d0000002d", None))[:3], [x[:8] for x in c[:3]])

    def test_known_enonce1(self):
        notify, submits = load(self.NAME)
        h = sw.share_hash(job_tuple(notify), self.EN1, submits[0])
        self.assertEqual(h[:4], b"\0\0\0\0")
        self.assertEqual(find_enonce1(notify[0], job_tuple(notify), submits[0]), None)

    def test_search_in_running_session(self):
        """Ohne Anmeldung: Share Watch erkennt 8 Bytes und findet den Wert im Hintergrund."""
        notify, submits = load(self.NAME)
        sw.on_message({"method": "mining.notify", "params": notify}, MINER_A, True)
        sw.on_message({"id": 5, "method": "mining.submit", "params": submits[0]}, MINER_A, False)
        conn = sw.conns[MINER_A]
        for _ in range(300):
            with sw.lock:  # die Suche rechnet die gepufferten Shares nach, bevor sie den lock freigibt
                if not conn.search_running:
                    break
            time.sleep(0.05)
        self.assertEqual(conn.enonce1, self.EN1)
        self.assertEqual(sw.state["shares"], 1)
        keys = {e.get("key") for e in sw.state["events"]}
        self.assertIn("en1_found", keys)
        self.assertNotIn("en1_len", keys)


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


def reset():
    """Laufzeit-Zustand zwischen Tests leeren."""
    sw.conns.clear()
    sw.miners.clear()
    sw.seen_submits.clear()
    sw.seen_set.clear()
    for k in ("recent", "events"):
        sw.state[k].clear()
    sw.state.update(shares=0, rejected=0, best_session=0.0, best_ever=0.0, total_ever=0,
                    zeros={}, best_days={}, miners_ever={}, blocks=[], job=None)
    for k in sw.outbox:
        sw.outbox[k] = []


def feed_fixture(name, conn_key, enonce1, worker=None, answers=None):
    """Fixture ueber eine Verbindung abspielen, mit Anmeldung (subscribe-Antwort)."""
    import json
    sw.on_message({"id": 1, "result": [[["mining.notify", "x"]], enonce1, 8], "error": None},
                  conn_key, True)
    with open(os.path.join(FIX, name), "rb") as fh:
        msgs = [o for o in (sw.parse_line(r) for r in fh) if o]
    sid = 100
    for o in msgs:
        if o.get("method") == "mining.submit":
            o = json.loads(json.dumps(o))
            if worker:
                o["params"][0] = worker
            sid += 1
            o["id"] = sid
            sw.on_message(o, conn_key, False)
            if answers:
                ok, err = answers.pop(0)
                sw.on_message({"id": sid, "result": ok, "error": err}, conn_key, True)
        elif "method" in o:
            sw.on_message(o, conn_key, True)


MINER_A = (bytes([192, 168, 0, 20]), 40001, 3456)
MINER_B = (bytes([192, 168, 0, 21]), 40002, 3456)
ADDR = "bc1q0s7gc5usdsxg2ttrtfqprjcuyjh87ecesz4aj4"


class AddressTest(unittest.TestCase):
    def test_known_scripts(self):
        a = sw.address.script_for
        self.assertEqual(a(ADDR).hex(), PAYOUT_SCRIPT)
        self.assertEqual(a("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa").hex(),
                         "76a91462e907b15cbf27d5425399ebf6f0fb50ebb88f1888ac")
        self.assertEqual(a("3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy").hex(),
                         "a914b472a266d0bd89c13706a4132ccfb16f7c3b9fcb87")
        self.assertEqual(a("bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297").hex(),
                         "5120a37c3903c8d0db6512e2b40b0dffa05e5a3ab73603ce8c9c4b7771e5412328f9")

    def test_invalid(self):
        a = sw.address.script_for
        self.assertIsNone(a(ADDR[:-1] + "5"))       # Pruefsumme falsch
        self.assertIsNone(a("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb"))
        self.assertIsNone(a("worker1"))
        self.assertIsNone(a(""))

    def test_from_worker(self):
        self.assertEqual(sw.address.from_worker(ADDR + ".192"), ADDR)
        self.assertEqual(sw.address.from_worker(ADDR), ADDR)


class PortsTest(unittest.TestCase):
    def test_parse_ports(self):
        self.assertEqual(sw.parse_ports("3456, 2018 4000,abc,70000"), {3456, 2018, 4000})
        self.assertEqual(sw.parse_ports(None), set())

    def test_default_ports(self):
        self.assertTrue({3456, 2018, 23334} <= sw.STRATUM_PORTS)

    def test_direction(self):
        ports = {3456}
        miner, pool = bytes([192, 168, 0, 20]), bytes([192, 168, 0, 7])
        up = sw.conn_of((2, miner, 40001, pool, 3456), ports)
        down = sw.conn_of((2, pool, 3456, miner, 40001), ports)
        self.assertEqual(up, ((miner, 40001, 3456), False))
        self.assertEqual(down, ((miner, 40001, 3456), True))

    def test_packet_on_second_port(self):
        pkt = ip_tcp(b"{}\n", 1, dport=2018)
        self.assertIsNotNone(sw.parse_packet(pkt, 2, {3456, 2018}))
        self.assertIsNone(sw.parse_packet(pkt, 2, {3456}))


class MinersTest(unittest.TestCase):
    def setUp(self):
        reset()

    def tearDown(self):
        reset()

    def test_two_miners_separately(self):
        feed_fixture("capture_bassin_v1_job_dd78.txt", MINER_A, "1d3ff76a")
        feed_fixture("capture_bassin_v2_job_2d.txt", MINER_B, "3e5a116b", worker=ADDR + ".rig2")
        self.assertEqual(sw.conns[MINER_A].enonce1, "1d3ff76a")
        self.assertEqual(sw.conns[MINER_B].enonce1, "3e5a116b")
        with sw.lock:
            snap = sw.snapshot()
        by = {m["worker"]: m for m in snap["miners"]}
        a, b = by[ADDR + ".192"], by[ADDR + ".rig2"]
        self.assertEqual((a["shares"], b["shares"]), (2, 2))
        self.assertEqual(a["ips"], ["192.168.0.20"])
        self.assertEqual(b["ips"], ["192.168.0.21"])
        self.assertEqual(round(a["best"]), 552642)
        self.assertEqual(round(b["best"]), 362301)
        self.assertEqual(a["pool"], "Bassin")
        self.assertEqual(snap["shares"], 4)
        self.assertEqual(round(snap["best_today"]), 552642)
        self.assertEqual(round(sw.state["miners_ever"][ADDR + ".rig2"]["best"]), 362301)

    def test_hashrate_from_assigned_difficulty(self):
        m = sw.Miner("x")
        now = 1000.0
        for k in range(5):
            m.work.append((now - 300 + k * 60, 234000))
        # 5 Shares x 234000 x 2^32 in 300 s
        self.assertAlmostEqual(m.hashrate(now), 5 * 234000 * 2 ** 32 / 300, delta=1)
        self.assertIsNone(sw.Miner("y").hashrate(now))

    def join_midway(self, n, step=4.0, assigned=242000, last=None):
        """App startet mitten in der Verbindung: n Shares, aber kein mining.set_difficulty."""
        import random
        from unittest import mock
        rnd = random.Random(7)
        conn = sw.conn_for(MINER_A)
        conn.enonce1 = "00000000"
        conn.jobs["j"] = ("", "", "", [], "", "17022b8f", 1)
        start = (last or 1_800_000_000.0) - (n - 1) * step
        for k in range(n):
            hv = int(sw.DIFF1 / (assigned / (1 - rnd.random())))
            with mock.patch.object(sw, "share_hash", return_value=hv.to_bytes(32, "big")), \
                    mock.patch.object(sw.time, "time", return_value=start + k * step):
                sw.on_submit(["w.1", "j", "00", "0", f"{k:08x}"], conn, k)
        return conn, sw.miners["w.1"], start + (n - 1) * step

    def test_hashrate_without_set_difficulty(self):
        sw.state["buckets"] = []
        conn, m, now = self.join_midway(850)
        self.assertIsNone(conn.share_diff)
        self.assertAlmostEqual(conn.est_diff() / 242000, 1, delta=0.05)
        self.assertAlmostEqual(m.hashrate(now) / 260e12, 1, delta=0.06)
        full = sw.state["buckets"][-2]
        self.assertAlmostEqual(full[1] * 2 ** 32 / 600 / 260e12, 1, delta=0.06)
        self.assertEqual(conn.unbooked, [])

    def test_hashrate_missing_shares(self):
        conn, m, now = self.join_midway(4)
        v = m.view(now)
        self.assertEqual((v["hashrate"], v["hashrate_missing"]), (None, 6))
        # Pool meldet die Schwierigkeit: sofort eine Zahl, auch fuer die Shares davor
        sw.on_message({"method": "mining.set_difficulty", "params": [242000]}, MINER_A, True)
        m.work.append((now, conn.share_diff))
        v = m.view(now)
        self.assertAlmostEqual(v["hashrate"], 5 * 242000 * 2 ** 32 / 60, delta=1)
        self.assertIsNone(v["hashrate_missing"])
        # laenger nichts gekommen: weder Zahl noch "wird berechnet"
        v = m.view(now + 700)
        self.assertEqual((v["hashrate"], v["hashrate_missing"]), (None, None))

    def test_estimate_ignores_rejected(self):
        conn, _, _ = self.join_midway(20)
        before = conn.est_diff()
        conn.diff_samples.append({"diff": 5.0, "status": "rejected"})
        self.assertEqual(conn.est_diff(), before)

    def test_rejected_and_stale(self):
        feed_fixture("capture_bassin_v2_job_2d.txt", MINER_A, "3e5a116b",
                     answers=[(True, None), (False, [21, "Stale share", None])])
        m = sw.miners[ADDR + ".192"]
        self.assertEqual((m.accepted, m.rejected, m.stale), (1, 1, 1))
        self.assertEqual(m.last_error, "Stale share")
        self.assertEqual(sw.state["rejected"], 1)
        statuses = sorted(r["status"] for r in sw.state["recent"])
        self.assertEqual(statuses, ["ok", "stale"])
        self.assertEqual(len(sw.outbox["updates"]), 1)
        self.assertTrue(any("abgelehnt" in e["msg"] for e in sw.state["events"]))

    def test_answer_before_share_is_computed(self):
        conn = sw.conn_for(MINER_A)
        conn.submits[7] = None
        sw.apply_answer(conn, 7, False, "Duplicate share")
        self.assertIn(7, conn.answers)

    def test_payout_matches(self):
        feed_fixture("capture_bassin_v2_job_2d.txt", MINER_A, "3e5a116b")
        self.assertIs(sw.miners[ADDR + ".192"].payout, True)
        with sw.lock:
            self.assertEqual(sw.snapshot()["payout_warning"], [])

    def test_payout_mismatch_warns(self):
        other = "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"
        feed_fixture("capture_bassin_v2_job_2d.txt", MINER_A, "3e5a116b", worker=other + ".x")
        self.assertIs(sw.miners[other + ".x"].payout, False)
        self.assertTrue(any("NICHT" in e["msg"] for e in sw.state["events"]))
        with sw.lock:
            self.assertEqual(sw.snapshot()["payout_warning"], [other + ".x"])

    def test_payout_unknown_for_plain_worker_names(self):
        feed_fixture("capture_bassin_v2_job_2d.txt", MINER_A, "3e5a116b", worker="rig1")
        self.assertIsNone(sw.miners["rig1"].payout)

    def test_coinbase_outputs(self):
        notify, _ = load("capture_bassin_v2_job_2d.txt")
        info = sw.parse_coinbase_full(notify[2], notify[3], 12)
        self.assertIn(PAYOUT_SCRIPT, info["outputs"])
        self.assertEqual(sum(info["outputs"].values()), info["reward"])

    def test_store_status_update(self):
        import sqlite3
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            w = sw.store.Writer(d)
            rec = {"t": 1.0, "hash": "ab", "diff": 1.0, "zeros": 0, "nonce": "1", "worker": "w",
                   "best": False, "block": False, "ip": "1.2.3.4", "status": None, "error": None}
            w.write({}, [rec])
            w.write({}, updates=[{"hash": "ab", "t": 1.0, "status": "stale", "error": "Stale"}])
            row = sqlite3.connect(sw.store.db_path(d)).execute(
                "SELECT ip, status, error FROM shares").fetchone()
            self.assertEqual(row, ("1.2.3.4", "stale", "Stale"))

    def test_store_migrates_old_table(self):
        import sqlite3
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            db = sqlite3.connect(sw.store.db_path(d))
            db.execute("CREATE TABLE shares (t REAL NOT NULL, hash TEXT NOT NULL, diff REAL NOT NULL, "
                       "zeros INTEGER NOT NULL, nonce TEXT, worker TEXT, height INTEGER, "
                       "best INTEGER NOT NULL DEFAULT 0, block INTEGER NOT NULL DEFAULT 0)")
            db.commit()
            db.close()
            sw.store.Writer(d)
            cols = {r[1] for r in sqlite3.connect(sw.store.db_path(d)).execute("PRAGMA table_info(shares)")}
            self.assertTrue({"ip", "status", "error"} <= cols)


class SettingsTest(unittest.TestCase):
    def setUp(self):
        import tempfile
        reset()
        self.tmp = tempfile.TemporaryDirectory()
        self.old = sw.SETTINGS_FILE, sw.DATA_DIR
        sw.DATA_DIR = self.tmp.name
        sw.SETTINGS_FILE = os.path.join(self.tmp.name, "settings.json")

    def tearDown(self):
        sw.SETTINGS_FILE, sw.DATA_DIR = self.old
        sw.apply_settings(sw.default_settings())
        reset()
        self.tmp.cleanup()

    def test_clean_settings(self):
        c = sw.clean_settings({"extra_ports": "4000, 3333 4000", "history_days": "7",
                               "ignore": "192.168.0.99, rig9", "shorten": False})
        self.assertEqual(c["extra_ports"], [3333, 4000])
        self.assertEqual(c["history_days"], 7.0)
        self.assertEqual(c["ignore"], ["192.168.0.99", "rig9"])
        self.assertFalse(c["shorten"])
        self.assertEqual(sw.clean_settings({})["extra_ports"], [])

    def test_invalid_settings(self):
        for bad in ({"extra_ports": "abc"}, {"extra_ports": [70000]}, {"history_days": 0},
                    {"history_days": "x"}, {"ignore": ["x" * 200]}, []):
            with self.assertRaises(ValueError, msg=bad):
                sw.clean_settings(bad)

    def test_load_missing_and_broken(self):
        self.assertEqual(sw.load_settings(), sw.default_settings())
        with open(sw.SETTINGS_FILE, "w") as fh:
            fh.write("{kaputt")
        self.assertEqual(sw.load_settings(), sw.default_settings())

    def test_apply_ports_and_history(self):
        sw.apply_settings(sw.clean_settings({"extra_ports": [4000], "history_days": 5}))
        self.assertIn(4000, sw.STRATUM_PORTS)
        self.assertTrue(sw.BASE_PORTS <= sw.STRATUM_PORTS)
        self.assertEqual(sw.HISTORY_DAYS, 5)
        sw.apply_settings(sw.default_settings())
        self.assertNotIn(4000, sw.STRATUM_PORTS)

    def test_ignored_miner(self):
        sw.apply_settings(sw.clean_settings({"ignore": "192.168.0.20"}))
        feed_fixture("capture_bassin_v2_job_2d.txt", MINER_A, "3e5a116b")
        self.assertEqual(sw.state["shares"], 0)
        feed_fixture("capture_bassin_v1_job_dd78.txt", MINER_B, "1d3ff76a")
        self.assertEqual(sw.state["shares"], 2)
        sw.apply_settings(sw.clean_settings({"ignore": ADDR}))
        with sw.lock:
            self.assertEqual(sw.snapshot()["miners"], [])

    def http(self, method, body=None, headers=None):
        import http.client
        import threading as th
        srv = sw.ThreadingHTTPServer(("127.0.0.1", 0), sw.Web)
        t = th.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            c = http.client.HTTPConnection("127.0.0.1", srv.server_address[1], timeout=5)
            c.request(method, "/api/settings", body=body, headers=headers or {})
            r = c.getresponse()
            import json
            return r.status, json.loads(r.read() or b"{}")
        finally:
            srv.shutdown()
            srv.server_close()

    def test_web_get_and_post(self):
        import json
        st, d = self.http("GET")
        self.assertEqual(st, 200)
        self.assertEqual(d["settings"]["extra_ports"], [])
        self.assertIn(3456, d["base_ports"])
        hdr = {"Content-Type": "application/json", "X-Share-Watch": "1"}
        st, d = self.http("POST", json.dumps({"extra_ports": "4000"}), hdr)
        self.assertEqual((st, d["settings"]["extra_ports"]), (200, [4000]))
        with open(sw.SETTINGS_FILE) as fh:
            self.assertEqual(json.load(fh)["extra_ports"], [4000])
        st, d = self.http("POST", json.dumps({"extra_ports": "abc"}), hdr)
        self.assertEqual(st, 400)
        self.assertIn("keine Zahl", d["error"])

    def test_web_post_needs_header(self):
        import json
        # Ein einfaches Formular einer fremden Seite kann diesen Header nicht setzen
        st, _ = self.http("POST", json.dumps({"extra_ports": "4000"}), {"Content-Type": "application/json"})
        self.assertEqual(st, 403)
        st, _ = self.http("POST", "extra_ports=4000",
                          {"Content-Type": "application/x-www-form-urlencoded", "X-Share-Watch": "1"})
        self.assertEqual(st, 403)
        self.assertFalse(os.path.exists(sw.SETTINGS_FILE))


class SeriesAndI18nTest(unittest.TestCase):
    def setUp(self):
        reset()
        sw.state["buckets"] = []

    def tearDown(self):
        sw.state["buckets"] = []
        reset()

    def test_buckets(self):
        base = 1_800_000_000 // 600 * 600
        sw.add_to_bucket(base + 10, 1000, 5000.0)
        sw.add_to_bucket(base + 20, 1000, 9000.0)
        sw.add_to_bucket(base + 610, 2000, 100.0)
        b = sw.state["buckets"]
        self.assertEqual(b[0][:5], [base, 2000.0, 9000.0, 2, 1000])
        self.assertEqual(b[1][:5], [base + 600, 2000.0, 100.0, 1, 2000])
        sw.add_to_bucket(base + 86400 + 5, None, 1.0)  # 24 h spaeter: alte Bloecke fallen raus
        self.assertEqual([x[0] for x in sw.state["buckets"]], [base + 600, base + 86400])

    def test_share_fills_bucket(self):
        feed_fixture("capture_bassin_v1_job_dd78.txt", MINER_A, "1d3ff76a")
        b = sw.state["buckets"][-1]
        self.assertEqual(b[3], 2)
        self.assertEqual(b[4], 234000)
        self.assertEqual(round(b[2]), 552642)

    def test_events_have_keys(self):
        feed_fixture("capture_bassin_v1_job_dd78.txt", MINER_A, "1d3ff76a",
                     answers=[(False, [23, "Low difficulty share", None]), (True, None)])
        keys = {e.get("key") for e in sw.state["events"]}
        self.assertTrue({"subscribed", "share_diff", "best_ever", "rejected"} <= keys, keys)
        rej = [e for e in sw.state["events"] if e.get("key") == "rejected"][0]
        self.assertEqual(rej["args"]["error"], "Low difficulty share")
        self.assertIn("abgelehnt", rej["msg"])

    def test_language_setting(self):
        self.assertEqual(sw.clean_settings({})["language"], "auto")
        self.assertEqual(sw.clean_settings({"language": "de"})["language"], "de")
        with self.assertRaises(sw.SettingsError) as cm:
            sw.clean_settings({"language": "fr"})
        self.assertEqual(cm.exception.code, "language")

    def test_theme_setting(self):
        self.assertEqual(sw.clean_settings({})["theme"], "auto")
        self.assertEqual(sw.clean_settings({"theme": "light"})["theme"], "light")
        with self.assertRaises(sw.SettingsError) as cm:
            sw.clean_settings({"theme": "pink"})
        self.assertEqual(cm.exception.code, "theme")

    def test_settings_error_codes(self):
        with self.assertRaises(sw.SettingsError) as cm:
            sw.clean_settings({"extra_ports": "x1"})
        self.assertEqual((cm.exception.code, cm.exception.args_), ("port_nan", {"port": "x1"}))

    def test_ui_translations_complete(self):
        """Jeder Schluessel in der Oberflaeche hat Englisch und Deutsch."""
        import re as _re
        html = open(os.path.join(HERE, "..", "hailmary-sharewatch", "app", "index.html")).read()
        used = set(_re.findall(r'data-i="(\w+)"', html))
        for lang in ("en", "de"):
            block = html.split(f"  {lang}: {{", 1)[1]
            block = block.split("\n  },", 1)[0]
            have = set(_re.findall(r"(\w+):", block))
            self.assertFalse(used - have, (lang, used - have))
        src = open(os.path.join(HERE, "..", "hailmary-sharewatch", "app", "sharewatch.py")).read()
        ev_keys = set(_re.findall(r'event\([^\n]*?, "(\w+)"', src))
        ev_keys |= set(_re.findall(r'^\s+"(\w+)", (?:\w+=)', src, _re.M))
        for k in ev_keys:
            self.assertIn(k + ":", html, k)


class FameTest(unittest.TestCase):
    """Hall of Fame: besondere Shares dauerhaft in der Datenbank."""

    def setUp(self):
        import tempfile
        reset()
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name
        self.old_settings = sw.state.get("settings")

    def tearDown(self):
        sw.state["settings"] = self.old_settings
        reset()
        self.tmp.cleanup()

    def rec(self, h, zeros, t=None, **kw):
        return {"t": t or time.time(), "hash": h, "diff": 16.0 ** zeros, "zeros": zeros, "nonce": "1",
                "worker": "w", "height": 900000, "best": False, "block": False, **kw}

    def test_setting(self):
        self.assertEqual(sw.clean_settings({})["fame_zeros"], 16)
        self.assertEqual(sw.clean_settings({"fame_zeros": "12"})["fame_zeros"], 12)
        for bad in (0, 65):
            with self.assertRaises(sw.SettingsError) as cm:
                sw.clean_settings({"fame_zeros": bad})
            self.assertEqual(cm.exception.code, "fame_range")

    def test_share_goes_to_fame(self):
        """Beide Shares im Mitschnitt haben 12 Nullen: Schwelle 12 nimmt beide auf, 13 keinen."""
        sw.state["settings"] = sw.clean_settings({"fame_zeros": 12})
        feed_fixture("capture_bassin_v1_job_dd78.txt", MINER_A, "1d3ff76a")
        fame = sw.outbox["fame"]
        self.assertEqual([f["hash"][:20] for f in fame], ["0000000000001e5b94bb", "00000000000032c5ded0"])
        self.assertEqual(fame[0]["height"], 978609)
        self.assertTrue(any(e.get("key") == "fame" for e in sw.state["events"]))
        reset()
        sw.state["settings"] = sw.clean_settings({"fame_zeros": 13})
        feed_fixture("capture_bassin_v1_job_dd78.txt", MINER_A, "1d3ff76a")
        self.assertEqual(sw.outbox["fame"], [])

    def test_details_allow_recomputing(self):
        """Aus den gespeicherten Einzelwerten muss sich Merkle-Root und Hash ergeben (ohne share_hash)."""
        import hashlib

        def d2(b):
            return hashlib.sha256(hashlib.sha256(b).digest()).digest()
        sw.state["settings"] = sw.clean_settings({"fame_zeros": 12})
        w = sw.store.Writer(self.dir)
        for name, exp in CASES.items():
            reset()
            feed_fixture(name, MINER_A, exp["enonce1"])
            w.write({}, fame=sw.outbox["fame"])
            self.assertEqual(len(sw.outbox["fame"]), 2)
            for f in sw.outbox["fame"]:
                e = sw.store.Reader(self.dir).fame_entry(f["hash"])
                d = e["details"]
                hdr = bytes.fromhex(d["header"])
                self.assertEqual(len(hdr), 80)
                self.assertEqual(d2(hdr)[::-1].hex(), e["hash"])
                m = d2(bytes.fromhex(d["coinb1"] + d["en1"] + d["en2"] + d["coinb2"]))
                for b in d["branches"]:
                    m = d2(m + bytes.fromhex(b))
                self.assertEqual(hdr[36:68], m)
                self.assertEqual(hdr[76:][::-1].hex(), d["nonce"])

    def test_details_migration(self):
        """Datenbank aus v1.6: Spalte kommt dazu, die Nonce wird uebernommen, soweit noch vorhanden."""
        w = sw.store.Writer(self.dir)
        a, b = self.rec("a" * 64, 16, nonce="d00dfeed"), self.rec("b" * 64, 17)
        w.write({}, [a], fame=[a, b])
        w.db.execute("ALTER TABLE fame DROP COLUMN details")
        w.db.commit()
        w.db.close()
        for _ in range(2):  # auch ein zweiter Start aendert nichts mehr
            sw.store.Writer(self.dir).db.close()
            r = sw.store.Reader(self.dir)
            self.assertEqual(r.fame_entry("a" * 64)["details"], {"nonce": "d00dfeed"})
            self.assertIsNone(r.fame_entry("b" * 64)["details"])
            self.assertIsNone(r.fame_entry("c" * 64))

    def test_details_pruned_beyond_limit(self):
        w = sw.store.Writer(self.dir)
        w.write({}, fame=[self.rec("a" * 64, 16, details={"nonce": "1"}), self.rec("b" * 64, 17, details={"nonce": "2"}),
                          self.rec("c" * 64, 15, block=True, details={"nonce": "3"})])
        old, sw.store.FAME_DETAILS_KEEP = sw.store.FAME_DETAILS_KEEP, 1
        try:
            w.prune(30)
        finally:
            sw.store.FAME_DETAILS_KEEP = old
        r = sw.store.Reader(self.dir)
        self.assertEqual(r.fame()[0], 3)
        self.assertEqual([bool(r.fame_entry(h * 64)["details"]) for h in "abc"], [False, True, True])

    def test_default_threshold_ignores_normal_shares(self):
        feed_fixture("capture_bassin_v1_job_dd78.txt", MINER_A, "1d3ff76a")
        self.assertEqual(sw.outbox["fame"], [])

    def test_kept_after_prune_and_status(self):
        w = sw.store.Writer(self.dir)
        old = time.time() - 400 * 86400
        r = self.rec("00" * 8 + "ab" * 24, 16, t=old)
        w.write({}, [r], fame=[r])
        w.write({}, fame=[r])  # doppelt -> ignoriert
        w.write({}, updates=[{"hash": r["hash"], "t": old, "status": "stale", "error": "Stale"}])
        w.prune(30)
        n, rows = sw.store.Reader(self.dir).fame()
        self.assertEqual(n, 1)
        self.assertEqual((rows[0]["height"], rows[0]["status"], rows[0]["zeros"]), (900000, "stale", 16))

    def test_sorted_by_difficulty(self):
        w = sw.store.Writer(self.dir)
        rs = [self.rec("00" * 8 + "01" * 24, 16), self.rec("0" * 34 + "1" * 30, 17), self.rec("block", 18, block=True)]
        w.write({}, fame=rs)
        n, rows = sw.store.Reader(self.dir).fame(limit=2)
        self.assertEqual(n, 3)
        self.assertEqual([r["zeros"] for r in rows], [18, 17])
        self.assertTrue(rows[0]["block"])

    def test_backfill_from_existing_shares(self):
        """Beim ersten Start mit Hall of Fame werden vorhandene Shares ab der Schwelle uebernommen."""
        import sqlite3
        w = sw.store.Writer(self.dir)
        w.write({}, [self.rec("a" * 64, 16), self.rec("b" * 64, 15), self.rec("c" * 64, 9, block=True)])
        w.db.execute("DROP TABLE fame")  # Zustand wie vor der Hall of Fame
        w.db.commit()
        w.db.close()
        sw.store.Writer(self.dir, fame_zeros=16)
        n, rows = sw.store.Reader(self.dir).fame()
        self.assertEqual(sorted(r["hash"][0] for r in rows), ["a", "c"])
        # zweiter Start: nichts doppelt
        sw.store.Writer(self.dir, fame_zeros=1)
        self.assertEqual(sw.store.Reader(self.dir).fame()[0], 2)
        self.assertIsInstance(sqlite3.sqlite_version, str)

    def test_seed_best_ever(self):
        w = sw.store.Writer(self.dir)
        sw.state.update(best_ever=5e19, best_ever_hash="0" * 16 + "f" * 48, best_ever_time=123.0)
        sw.seed_fame(w, 16)
        sw.seed_fame(w, 16)
        n, rows = sw.store.Reader(self.dir).fame()
        self.assertEqual(n, 1)
        self.assertEqual((rows[0]["t"], rows[0]["worker"], rows[0]["zeros"]), (123.0, None, 16))
        sw.state.update(best_ever_hash="0" * 15 + "f" * 49)
        w2 = sw.store.Writer(self.tmp.name + "/x")
        sw.seed_fame(w2, 16)
        self.assertEqual(sw.store.Reader(self.tmp.name + "/x").fame()[0], 0)

    def test_web_endpoint(self):
        import http.client
        import threading
        from http.server import ThreadingHTTPServer
        w = sw.store.Writer(self.dir)
        w.write({}, fame=[self.rec("0" * 16 + "e" * 48, 16)])
        sw.reader = sw.store.Reader(self.dir)
        srv = ThreadingHTTPServer(("127.0.0.1", 0), sw.Web)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            c = http.client.HTTPConnection("127.0.0.1", srv.server_address[1])
            c.request("GET", "/api/fame")
            d = json.loads(c.getresponse().read())
            self.assertEqual(d["count"], 1)
            self.assertEqual(d["fame"][0]["zeros"], 16)
            self.assertTrue(sw.api_state()["fame_key"].startswith("1-"))
            for path, code in (("0" * 16 + "e" * 48, 200), ("f" * 64, 404), ("x' OR 1", 404)):
                c.request("GET", "/api/fame/" + path.replace(" ", "%20"))
                r = c.getresponse()
                d = json.loads(r.read())
                self.assertEqual(r.status, code)
            c.request("GET", "/api/fame/" + "0" * 16 + "e" * 48)
            self.assertEqual(json.loads(c.getresponse().read())["zeros"], 16)
        finally:
            srv.shutdown()
            sw.reader = None


class LatencyTest(unittest.TestCase):
    """Antwortzeit: Submit des Miners bis Antwort des Pools."""

    def setUp(self):
        reset()
        sw.state["buckets"] = []

    def tearDown(self):
        sw.state["buckets"] = []
        reset()

    def play(self, delays):
        """Fixture abspielen, Antworten mit den angegebenen Verzoegerungen (s)."""
        sw.on_message({"id": 1, "result": [[["mining.notify", "x"]], "3e5a116b", 8], "error": None}, MINER_A, True)
        notify, submits = load("capture_bassin_v2_job_2d.txt")
        sw.on_message({"method": "mining.notify", "params": notify}, MINER_A, True)
        now = time.time()
        for k, (p, d) in enumerate(zip(submits, delays)):
            t0 = now - 100 + k * 10
            sw.on_message({"id": 50 + k, "method": "mining.submit", "params": p}, MINER_A, False, t0)
            sw.on_message({"id": 50 + k, "result": True, "error": None}, MINER_A, True, t0 + d)
            # Antwort doppelt (zweites Interface) zaehlt nicht noch einmal
            sw.on_message({"id": 50 + k, "result": True, "error": None}, MINER_A, True, t0 + d + 1)

    def test_latency_per_miner_and_total(self):
        self.play([0.004, 0.012])
        m = sw.miners[ADDR + ".192"]
        self.assertEqual(len(m.lat), 2)
        avg, mx = m.latency(time.time())
        self.assertAlmostEqual(avg, 8.0, places=3)
        self.assertAlmostEqual(mx, 12.0, places=3)
        self.assertEqual(m.accepted, 2)
        with sw.lock:
            snap = sw.snapshot()
        self.assertAlmostEqual(snap["latency"], 8.0, places=3)
        self.assertAlmostEqual(snap["latency_max"], 12.0, places=3)
        self.assertAlmostEqual(snap["miners"][0]["latency"], 8.0, places=3)

    def test_latency_in_buckets(self):
        self.play([0.004, 0.012])
        cnt = sum(b[6] for b in sw.state["buckets"])
        total = sum(b[5] for b in sw.state["buckets"])
        self.assertEqual(cnt, 2)
        self.assertAlmostEqual(total, 16.0, places=3)
        self.assertAlmostEqual(max(b[7] for b in sw.state["buckets"]), 12.0, places=3)

    def test_old_values_expire(self):
        m = sw.Miner("x")
        m.lat.extend([(100.0, 50.0), (900.0, 5.0)])
        self.assertEqual(m.latency(1000.0), (5.0, 5.0))
        self.assertEqual(m.latency(5000.0), (None, None))

    def test_old_bucket_format_is_extended(self):
        base = int(time.time()) // 600 * 600
        sw.state["buckets"] = [[base, 1.0, 2.0, 3, 4]]
        conn = sw.conn_for(MINER_A)
        conn.submit_t[9] = base + 1.0
        sw.add_latency(conn, 9, base + 1.02)
        self.assertEqual(len(sw.state["buckets"][-1]), 8)
        self.assertAlmostEqual(sw.state["buckets"][-1][5], 20.0, places=3)

    def test_packet_time_fallback(self):
        import socket
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            self.assertLess(abs(sw.packet_time(s) - time.time()), 5)
        finally:
            s.close()


class FakeNtfy:
    """Kleiner HTTP-Server, der Benachrichtigungen wie ntfy annimmt und mitschreibt."""

    def __enter__(self):
        import http.server
        import threading as th
        got = self.got = []

        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                n = int(self.headers.get("Content-Length") or 0)
                got.append((self.path, dict(self.headers), self.rfile.read(n).decode()))
                self.send_response(200)
                self.end_headers()

        self.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        th.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.srv.server_address[1]}/sharewatch"
        return self

    def wait(self, n, timeout=5):
        end = time.time() + timeout
        while len(self.got) < n and time.time() < end:
            time.sleep(0.05)
        return self.got

    def __exit__(self, *a):
        self.srv.shutdown()
        self.srv.server_close()


TOKEN = "123456789:AAEhBP0av28eBdAbcdefghijkLMNOPqrstuvw"


class NotifyTest(unittest.TestCase):
    def setUp(self):
        reset()
        sw.notify._last.clear()

    def tearDown(self):
        sw.apply_settings(sw.default_settings())
        reset()

    def test_validation(self):
        c = sw.clean_settings({"ntfy_url": " https://ntfy.sh/x ", "telegram_token": TOKEN,
                               "telegram_chat": "-1001234", "n_zeros": "15", "n_offline": "10"})
        self.assertEqual((c["ntfy_url"], c["telegram_chat"], c["n_zeros"]), ("https://ntfy.sh/x", "-1001234", 15))
        for bad, code in (({"ntfy_url": "ftp://x"}, "ntfy_url"), ({"telegram_token": "abc", "telegram_chat": "1"}, "tg_token"),
                          ({"telegram_token": TOKEN}, "tg_both"), ({"telegram_token": TOKEN, "telegram_chat": "x y"}, "tg_chat"),
                          ({"n_zeros": 99}, "zeros_range"), ({"n_offline": "abc"}, "nan")):
            with self.assertRaises(sw.SettingsError, msg=bad) as cm:
                sw.clean_settings(bad)
            self.assertEqual(cm.exception.code, code)

    def test_defaults_kept_when_missing(self):
        c = sw.clean_settings({"ntfy_url": "https://ntfy.sh/x"})
        self.assertEqual((c["n_offline"], c["n_zeros"], c["n_block"]), (10, 0, True))
        self.assertEqual(sw.clean_settings({"n_offline": ""})["n_offline"], 0)

    def test_token_masked_and_kept(self):
        old = sw.clean_settings({"telegram_token": TOKEN, "telegram_chat": "42"})
        pub = sw.public_settings(old)
        self.assertEqual(pub["telegram_token"], "***" + TOKEN[-4:])
        self.assertNotIn(TOKEN, json.dumps(pub))
        again = sw.clean_settings(pub, old)            # Formular schickt die Maske zurueck
        self.assertEqual(again["telegram_token"], TOKEN)
        sw.apply_settings(old)
        with sw.lock:
            self.assertNotIn(TOKEN, json.dumps(sw.snapshot()))

    def test_ntfy_message(self):
        with FakeNtfy() as f:
            cfg = sw.clean_settings({"ntfy_url": f.url, "language": "de"})
            self.assertTrue(sw.note("block", 5, "tada", 0, cfg=cfg, worker="w", height=1, hash="00ab"))
            path, headers, body = f.wait(1)[0]
            self.assertEqual(path, "/sharewatch")
            self.assertEqual(headers["Priority"], "5")
            self.assertIn("Block gefunden", headers["Title"])
            self.assertIn("00ab", body)

    def test_rate_limit(self):
        with FakeNtfy() as f:
            cfg = sw.clean_settings({"ntfy_url": f.url})
            self.assertTrue(sw.note("best", cfg=cfg, min_gap=300, worker="w", diff=1.0, zeros=8))
            self.assertFalse(sw.note("best", cfg=cfg, min_gap=300, worker="w", diff=2.0, zeros=8))
            self.assertEqual(len(f.wait(1)), 1)

    def test_nothing_configured(self):
        self.assertFalse(sw.note("block", cfg=sw.default_settings(), worker="w", height=1, hash="x"))

    def test_zeros_trigger_from_share(self):
        with FakeNtfy() as f:
            sw.apply_settings(sw.clean_settings({"ntfy_url": f.url, "n_zeros": 12, "n_best": False}))
            feed_fixture("capture_bassin_v2_job_2d.txt", MINER_A, "3e5a116b")
            got = f.wait(1)
            self.assertEqual(len(got), 1)                 # zweiter Share mit 12 Nullen: gebremst
            self.assertIn("12 zeros", got[0][1]["Title"])

    def test_offline_and_back(self):
        with FakeNtfy() as f:
            sw.apply_settings(sw.clean_settings({"ntfy_url": f.url, "n_offline": 10, "n_best": False}))
            feed_fixture("capture_bassin_v2_job_2d.txt", MINER_A, "3e5a116b")
            m = sw.miners[ADDR + ".192"]
            sw.check_offline(m.last_share + 300)
            self.assertFalse(m.offline_sent)
            sw.check_offline(m.last_share + 601)
            sw.check_offline(m.last_share + 900)          # nur einmal melden
            self.assertTrue(m.offline_sent)
            got = f.wait(1)
            self.assertEqual(len(got), 1)
            self.assertIn("offline", got[0][1]["Title"])

    def test_web_test_endpoint(self):
        import http.client
        with FakeNtfy() as f:
            srv = sw.ThreadingHTTPServer(("127.0.0.1", 0), sw.Web)
            import threading as th
            th.Thread(target=srv.serve_forever, daemon=True).start()
            try:
                c = http.client.HTTPConnection("127.0.0.1", srv.server_address[1], timeout=10)
                hdr = {"Content-Type": "application/json", "X-Share-Watch": "1"}
                c.request("POST", "/api/notify-test", body=json.dumps({"ntfy_url": f.url}), headers=hdr)
                r = c.getresponse()
                self.assertEqual((r.status, json.loads(r.read())["ok"]), (200, True))
                self.assertIn("test", f.wait(1)[0][1]["Title"].lower())
                c.request("POST", "/api/notify-test", body=json.dumps({}), headers=hdr)
                r = c.getresponse()
                self.assertEqual(r.status, 502)
                r.read()
            finally:
                srv.shutdown()
                srv.server_close()

    def test_telegram_error_hides_token(self):
        cfg = {"telegram_token": TOKEN, "telegram_chat": "1"}
        orig = sw.notify._post

        def boom(url, data, headers):
            raise OSError(f"failed for {url}")
        sw.notify._post = boom
        try:
            errs = sw.notify.send_now(cfg, "t", "x")
        finally:
            sw.notify._post = orig
        self.assertEqual(len(errs), 1)
        self.assertNotIn(TOKEN, errs[0])


if __name__ == "__main__":
    unittest.main()
