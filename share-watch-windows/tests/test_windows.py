"""python -m unittest discover -s share-watch-windows/tests"""
import ctypes
import http.client
import os
import socket
import sqlite3
import sys
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..")]
# Sonderzeichen wie in einem echten Benutzernamen
os.environ["SHAREWATCH_DATA"] = os.path.join(tempfile.mkdtemp(), "Jörg Müller #1 100%")
import core  # noqa: E402
import relay as rl  # noqa: E402
from core import sw  # noqa: E402
from fakes import FakeMiner, FakePool, fixture  # noqa: E402


def wait(fn, sec=10):
    end = time.time() + sec
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(0.05)
    raise AssertionError("Zeitüberschreitung")


class PoolAddressTest(unittest.TestCase):
    def test_ok(self):
        for s in ("umbrel.local:3456", " stratum+tcp://umbrel.local:3456/ ", "STRATUM+TCP://umbrel.local:3456"):
            self.assertEqual(rl.parse_pool(s), ("umbrel.local", 3456))

    def test_bad(self):
        for s, code in (("", "empty"), ("umbrel.local", "port"), ("a:0", "port"), ("a:99999", "port"),
                        ("a b:1", "format"), ("stratum+ssl://a:1", "tls"), ("stratum2+tcp://a:1/key", "v2")):
            with self.assertRaises(rl.PoolAddressError) as e:
                rl.parse_pool(s)
            self.assertEqual(str(e.exception), code, s)


class RelayTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        core.start_engine()
        cls.web = core.start_web(0)
        cls.pool = FakePool()
        cls.relay = rl.Relay(("127.0.0.1", cls.pool.port), 0, bind="127.0.0.1")
        cls.relay.start()

    def get(self, path, host=None):
        c = http.client.HTTPConnection("127.0.0.1", self.web.server_address[1], timeout=5)
        c.request("GET", path, headers={"Host": host} if host else {})
        r = c.getresponse()
        return r.status, r.read()

    def test_1_end_to_end(self):
        import json
        m = FakeMiner(self.relay.listen_port)
        m.mine()
        # Byte fuer Byte unveraendert, in beide Richtungen
        self.assertEqual(self.pool.got, m.sent)
        self.assertEqual(self.pool.sent, m.got)
        state = wait(lambda: (lambda s: s if s["shares"] == 2 and s["miners"] and s["miners"][0]["accepted"] == 2
                              else None)(json.loads(self.get("/api/state")[1])))
        self.assertEqual([round(x["diff"]) for x in state["recent"]][::-1], [362301, 289699])
        self.assertEqual(state["job"]["height"], 978616)
        w = state["miners"][0]
        self.assertEqual((w["payout"], w["ips"], w["pool"]), (True, ["127.0.0.1"], f"127.0.0.1:{self.pool.port}"))
        self.assertIsNotNone(w["latency"])
        self.assertTrue(state["sniffer_ok"])
        m.sock.close()
        wait(lambda: not self.relay.links)
        wait(lambda: any(e.get("key") == "miner_off" for e in list(sw.state["events"])))

    def test_2_pool_down_drops_miner(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            dead = s.getsockname()[1]
        r = rl.Relay(("127.0.0.1", dead), 0, bind="127.0.0.1")
        r.start()
        with self.assertRaises(OSError):
            FakeMiner(r.listen_port).mine()
        self.assertTrue(wait(lambda: r.pool_error))
        r.stop()

    def test_3_loop_is_detected(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        r = rl.Relay(("127.0.0.1", port), port, bind="127.0.0.1")
        r.start()
        with self.assertRaises(OSError):
            FakeMiner(port).mine()
        self.assertEqual(wait(lambda: r.pool_error), "loop")
        r.stop()

    def test_4_stop_disconnects_and_frees_port(self):
        r = rl.Relay(("127.0.0.1", self.pool.port), 0, bind="127.0.0.1")
        r.start()
        port = r.listen_port
        m = FakeMiner(port)
        m.send({"id": 1, "method": "mining.subscribe", "params": []})
        with self.assertRaises(OSError):   # Port belegt
            rl.Relay(("127.0.0.1", self.pool.port), port, bind="127.0.0.1").start()
        r.stop()
        self.assertEqual(m.sock.recv(10), b"")
        wait(lambda: not r.links)
        r2 = rl.Relay(("127.0.0.1", self.pool.port), port, bind="127.0.0.1")
        r2.start()
        r2.stop()

    def test_5_small_miner_starts_no_search(self):
        """Share unter Schwierigkeit 1: keine extranonce1-Suche starten."""
        m = FakeMiner(self.relay.listen_port)
        _, submits = fixture()
        m.send({"id": 1, "method": "mining.subscribe", "params": []})
        m.send({"id": 2, "method": "mining.authorize", "params": ["mini", "x"]}, 3)
        p = ["mini"] + submits[0]["params"][1:]
        p[4] = "00000001"
        m.send({"id": 3, "method": "mining.submit", "params": p})
        time.sleep(0.5)
        self.assertFalse(any(e.get("key") == "en1_search" for e in list(sw.state["events"])))
        m.sock.close()

    def test_6_web(self):
        st, page = self.get("/")
        self.assertEqual(st, 200)
        self.assertIn(b"pool_down", page)
        self.assertEqual(self.get("/", "evil.example:5090")[0], 403)
        self.assertEqual(self.get("/api/settings", "evil.example")[0], 403)
        with self.assertRaises(sqlite3.Error):   # nur lesend, auch mit Sonderzeichen im Pfad
            sw.reader._connect().execute("DELETE FROM shares")


@unittest.skipUnless(core.WINDOWS, "nur Windows")
class WindowsTest(unittest.TestCase):
    def test_local_time_is_system_time(self):
        class T(ctypes.Structure):
            _fields_ = [(n, ctypes.c_ushort) for n in ("y", "mo", "wd", "d", "h", "mi", "s", "ms")]
        t = T()
        ctypes.windll.kernel32.GetLocalTime(ctypes.byref(t))
        self.assertEqual(time.localtime().tm_hour, t.h)
        # Der Build-Rechner steht auf Berliner Zeit (siehe Workflow), sonst beweist der Test nichts
        if os.environ.get("CI"):
            self.assertNotEqual(time.gmtime().tm_hour, t.h)


if __name__ == "__main__":
    unittest.main()
