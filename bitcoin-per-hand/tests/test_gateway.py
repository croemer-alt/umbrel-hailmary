"""Tests fuer das Gateway von Bitcoin per Hand. Nur Standardbibliothek:
    python -m unittest discover -s bitcoin-per-hand/tests -v
Grundlage sind die echten Bassin-Mitschnitte aus tests/fixtures/ (siehe PLAN.md, Abschnitt 7)."""
import asyncio
import json
import os
import shutil
import subprocess
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "gateway"))
import gateway as gw  # noqa: E402
import header  # noqa: E402

FIX = os.path.join(HERE, "..", "..", "tests", "fixtures")
ADDR = "bc1q0s7gc5usdsxg2ttrtfqprjcuyjh87ecesz4aj4"   # Auszahlungsadresse aus den Mitschnitten

# Mitschnitt -> (extranonce1, Hoehe, [(Hash-Anfang, Diff)])
CASES = {
    "capture_bassin_v1_job_dd78.txt": ("1d3ff76a", 978609, [("0000000000001e5b94bb", 552642), ("00000000000032c5ded0", 330431)]),
    "capture_bassin_v2_job_2d.txt": ("3e5a116b", 978616, [("0000000000002e4e874e", 362301), ("00000000000039e96067", 289699)]),
}


def load(name):
    notify, submits = None, []
    with open(os.path.join(FIX, name), "rb") as fh:
        for raw in fh:
            line = raw.decode("utf-8", "replace")
            i = line.find("{")
            if i < 0:
                continue
            try:
                o = json.loads(line[i:])
            except ValueError:
                continue
            if o.get("method") == "mining.notify":
                notify = o["params"]
            elif o.get("method") == "mining.submit":
                submits.append(o["params"])
    return notify, submits


class HeaderTest(unittest.TestCase):
    def test_fixture_hashes(self):
        for name, (en1, height, expected) in CASES.items():
            notify, submits = load(name)
            job = header.Job(notify, en1, 8)
            self.assertEqual(job.cb["height"], height)
            for p, (start, diff) in zip(submits, expected):
                r = header.compute(job, p[2], int(p[3], 16), int(p[4], 16), int(p[5], 16))
                self.assertTrue(r["hash"].startswith(start), name)
                self.assertEqual(round(r["diff"]), diff)
                self.assertEqual(len(bytes.fromhex(r["header"])), 80)
                self.assertFalse(r["block"])

    def test_steps_are_consistent(self):
        notify, submits = load("capture_bassin_v1_job_dd78.txt")
        job = header.Job(notify, "1d3ff76a", 8)
        p = submits[0]
        r = header.compute(job, p[2], int(p[3], 16), int(p[4], 16), int(p[5], 16))
        self.assertEqual("".join(x["hex"] for x in r["header_parts"]), r["header"])
        self.assertEqual(header.sha256(bytes.fromhex(r["header"])).hex(), r["sha1"])
        self.assertEqual(header.sha256(bytes.fromhex(r["sha1"])).hex(), r["sha2"])
        self.assertEqual(bytes.fromhex(r["sha2"])[::-1].hex(), r["hash"])
        self.assertEqual(r["merkle_steps"][-1]["result"], r["merkle_root"])
        self.assertEqual(len(r["merkle_steps"]), 12)
        self.assertEqual(r["zero_bits"], 51)

    def test_job_view_pays_you(self):
        notify, _ = load("capture_bassin_v1_job_dd78.txt")
        job = header.Job(notify, "1d3ff76a", 8)
        v = job.view(gw.address.script_for(ADDR))
        self.assertTrue(v["pays_you"])
        self.assertIn("/mined by Bassin on Umbrel/", v["text"])
        self.assertTrue(v["prevhash"].startswith("0000000000000000"))
        self.assertGreater(v["network_bits"], 70)
        other = gw.address.script_for("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq")
        self.assertFalse(job.view(other)["pays_you"])

    def test_input_checks(self):
        notify, _ = load("capture_bassin_v1_job_dd78.txt")
        job = header.Job(notify, "1d3ff76a", 8)
        t = int(job.ntime, 16)
        bad = [("00", t, 0, 0), ("zz" * 8, t, 0, 0), ("00" * 8, t - 1, 0, 0),
               ("00" * 8, t + header.NTIME_MAX_AHEAD + 1, 0, 0), ("00" * 8, t, -1, 0),
               ("00" * 8, t, 2 ** 32, 0), ("00" * 8, t, 0, 1)]
        for args in bad:
            with self.assertRaises(header.InputError, msg=str(args)):
                header.compute(job, *args)
        r = header.compute(job, "00" * 8, t + header.NTIME_MAX_AHEAD, 2 ** 32 - 1, header.MASK)
        self.assertEqual(r["version"], f"{0x20000000 | header.MASK:08x}")


class LimitsTest(unittest.TestCase):
    def test_rate_and_daily(self):
        lim = gw.Limits(per_sec=1, daily=3)
        t = 1_800_000_000.0
        self.assertTrue(lim.check(("ip:a",), t)[0])
        self.assertFalse(lim.check(("ip:a",), t + 0.5)[0])        # zu schnell
        self.assertTrue(lim.check(("ip:b",), t + 0.5)[0])         # anderer Besucher
        self.assertTrue(lim.check(("ip:a",), t + 2)[0])
        ok, _, left = lim.check(("ip:a",), t + 4)
        self.assertTrue(ok)
        self.assertEqual(left, 0)
        self.assertFalse(lim.check(("ip:a",), t + 6)[0])          # Tageslimit
        # Das Limit gilt auch pro Adresse, selbst von einer neuen IP aus
        lim2 = gw.Limits(per_sec=0, daily=1)
        self.assertTrue(lim2.check(("ip:x", "addr:A"), t)[0])
        self.assertFalse(lim2.check(("ip:y", "addr:A"), t + 5)[0])


class FakePool:
    """Ein winziger Stratum-Pool, der den Mitschnitt v1 abspielt und Submits mitschreibt."""

    def __init__(self, diff):
        self.notify, _ = load("capture_bassin_v1_job_dd78.txt")
        self.diff = diff
        self.submits = []
        self.authorized = []

    async def handle(self, reader, writer):
        def send(o):
            writer.write((json.dumps(o) + "\n").encode())
        while True:
            line = await reader.readline()
            if not line:
                break
            m = json.loads(line)
            mid, meth, p = m.get("id"), m.get("method"), m.get("params")
            if meth == "mining.configure":
                send({"id": mid, "result": {"version-rolling": True, "version-rolling.mask": "1fffe000"}, "error": None})
            elif meth == "mining.subscribe":
                send({"id": mid, "result": [[["mining.notify", "x"]], "1d3ff76a", 8], "error": None})
            elif meth == "mining.authorize":
                self.authorized.append(p[0])
                send({"id": mid, "result": True, "error": None})
                send({"id": None, "method": "mining.set_difficulty", "params": [self.diff]})
                send({"id": None, "method": "mining.notify", "params": self.notify})
            elif meth == "mining.submit":
                self.submits.append(p)
                send({"id": mid, "result": True, "error": None})
            await writer.drain()
        writer.close()


class EndToEndTest(unittest.TestCase):
    def test_pool_job_hash_and_submit(self):
        async def run():
            pool = FakePool(diff=1000)
            srv = await asyncio.start_server(pool.handle, "127.0.0.1", 0)
            port = srv.sockets[0].getsockname()[1]
            s = gw.PoolSession(ADDR, "127.0.0.1", port)
            gw.sessions[ADDR] = s
            s.start()
            job = await s.wait_job(5)
            self.assertIsNotNone(job)
            self.assertEqual(pool.authorized, [ADDR + "." + gw.WORKER])
            self.assertEqual(s.mask, header.MASK)
            self.assertEqual(s.share_diff, 1000)

            code, out = await gw.api_job({"address": [ADDR]})
            self.assertEqual(code, 200)
            self.assertTrue(out["job"]["pays_you"])
            self.assertEqual(out["job"]["height"], 978609)

            # Der Pool schickt eine neue Vorlage fuer denselben Block (clean_jobs = false):
            # Die alte gilt weiter und Shares darauf werden eingereicht.
            newer = list(pool.notify)
            newer[0], newer[8] = "6af73ee10000dd79", False
            s._new_job(newer)
            self.assertIsNot(s.job, job)
            # Bekannter echter Share aus dem Mitschnitt: Diff 552.642 >= 1000 -> wird eingereicht
            gw.limits = gw.Limits(per_sec=0, daily=10)
            body = json.dumps({"address": ADDR, "job_id": job.job_id, "en2": "0ebb000000000000",
                               "ntime": 0x6b114b9f, "nonce": 0x628aad0b, "vbits": 0x000de000}).encode()
            code, r = await gw.api_hash(body, "1.2.3.4")
            self.assertEqual(code, 200, r)
            self.assertTrue(r["hash"].startswith("0000000000001e5b94bb"))
            self.assertTrue(r["share_ok"])
            self.assertEqual(r["submitted"], {"accepted": True, "error": None})
            self.assertEqual(pool.submits[0][1:], [job.job_id, "0ebb000000000000", "6b114b9f", "628aad0b", "000de000"])

            # Ein gewoehnlicher Hand-Hash: kein Share, nichts eingereicht
            body = json.dumps({"address": ADDR, "job_id": job.job_id, "en2": "00" * 8,
                               "ntime": 0x6b114b9f, "nonce": 1, "vbits": 0}).encode()
            code, r = await gw.api_hash(body, "1.2.3.4")
            self.assertEqual(code, 200)
            self.assertFalse(r["share_ok"])
            self.assertIsNone(r["submitted"])
            self.assertEqual(len(pool.submits), 1)

            # Ungueltige Adresse
            code, r = await gw.api_job({"address": ["kein-bitcoin"]})
            self.assertEqual(code, 400)

            await s.close()
            gw.sessions.clear()
            srv.close()
            await srv.wait_closed()
        asyncio.run(run())

    def test_regtest_block_below_diff1_not_submitted(self):
        """regtest: Das Netzwerkziel ist leichter als Schwierigkeit 1. ckpool verlangt fuer einen
        Block aber mindestens 1 ("Above target"), also wird so ein Hash nicht eingereicht."""
        async def run():
            pool = FakePool(diff=1)
            pool.notify = list(pool.notify)
            pool.notify[6] = "207fffff"   # regtest-Ziel
            srv = await asyncio.start_server(pool.handle, "127.0.0.1", 0)
            s = gw.PoolSession(ADDR, "127.0.0.1", srv.sockets[0].getsockname()[1])
            gw.sessions[ADDR] = s
            s.start()
            job = await s.wait_job(5)
            gw.limits = gw.Limits(per_sec=0, daily=1000)
            found = None
            for nonce in range(64):
                body = json.dumps({"address": ADDR, "job_id": job.job_id, "en2": "00" * 8,
                                   "ntime": int(job.ntime, 16), "nonce": nonce, "vbits": 0}).encode()
                code, r = await gw.api_hash(body, "1.2.3.4")
                self.assertEqual(code, 200)
                self.assertFalse(r["share_ok"])
                self.assertIsNone(r["submitted"])
                if r["block"]:
                    found = r
                    break
            self.assertIsNotNone(found)
            self.assertFalse(found["pool_block"])
            self.assertIsNone(found["submitted"])
            self.assertEqual(pool.submits, [])
            st = s.status()
            self.assertTrue(st["connected"] and st["authorized"])
            self.assertEqual(st["worker"], ADDR + "." + gw.WORKER)
            self.assertIsNotNone(st["connected_since"])
            self.assertIsNotNone(st["last_job"])
            await s.close()
            gw.sessions.clear()
            srv.close()
            await srv.wait_closed()
        asyncio.run(run())

    def test_http_server_serves_page(self):
        async def run():
            srv = await asyncio.start_server(gw.handle, "127.0.0.1", 0)
            port = srv.sockets[0].getsockname()[1]

            async def get(path):
                r, w = await asyncio.open_connection("127.0.0.1", port)
                w.write(f"GET {path} HTTP/1.1\r\nHost: x\r\n\r\n".encode())
                await w.drain()
                data = await r.read()
                w.close()
                return data
            page = await get("/")
            self.assertIn(b"200 OK", page.split(b"\r\n")[0])
            self.assertIn(b"Hash berechnen", page)
            self.assertIn(b"404", (await get("/../gateway.py")).split(b"\r\n")[0])
            self.assertIn(b'"version"', await get("/healthz"))
            learn = await get("/lernen.html")
            self.assertIn(b"200 OK", learn.split(b"\r\n")[0])
            self.assertIn(b"Lernpfad", learn)
            js = await get("/bph.js")
            self.assertIn(b"text/javascript", js)
            self.assertIn(b"function buildHeader", js)
            srv.close()
            await srv.wait_closed()
        asyncio.run(run())


@unittest.skipUnless(shutil.which("node"), "node nicht installiert")
class BrowserCodeTest(unittest.TestCase):
    """bph.js (Werkbank und Erklaerfilme) muss denselben Header und Hash bauen wie header.py."""

    def test_js_header_matches_python(self):
        s = gw.DemoSession("bc1q8rt0nj5kxl83zdjvc5tjujpm3yt5pj0ymh9662")
        s.start()
        job = s.job
        view = job.view()
        cases = [("0000000000000000", 0, 0, 0), ("00000000000000ab", 5, 12345, 0x2000), ("ffffffffffffffff", 600, 4294967295, 0x1fffe000)]
        js = os.path.join(os.path.dirname(__file__), "..", "gateway", "static", "bph.js")
        code = ("const vm=require('vm'),fs=require('fs');const c={localStorage:{getItem:()=>null,setItem:()=>{}},navigator:{language:'de'},document:{documentElement:{},querySelectorAll:()=>[],querySelector:()=>null},console};"
                "vm.createContext(c);vm.runInContext(fs.readFileSync(process.argv[1],'utf8')+';this.buildHeader=buildHeader',c);"
                "const [job,cases]=JSON.parse(process.argv[2]);"
                "console.log(JSON.stringify(cases.map(([en2,dt,nonce,vbits])=>{const h=c.buildHeader(job,{en2,ntime:job.ntime+dt,nonce,vbits});return [h.header,h.hash,h.zb,h.root]})))")
        out = subprocess.run(["node", "-e", code, js, json.dumps([view, cases])], capture_output=True, text=True, check=True).stdout
        for (en2, dt, nonce, vbits), (hdr, h, zb, root) in zip(cases, json.loads(out)):
            r = header.compute(job, en2, view["ntime"] + dt, nonce, vbits)
            self.assertEqual(hdr, r["header"])
            self.assertEqual(h, r["hash"])
            self.assertEqual(zb, r["zero_bits"])
            self.assertEqual(root, r["merkle_root"])


if __name__ == "__main__":
    unittest.main()
