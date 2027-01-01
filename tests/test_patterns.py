"""Unit-Tests fuer den Muster-Check (patterns.py). Nur Standardbibliothek."""
import hashlib
import os
import random
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "hailmary-sharewatch", "app"))
import patterns as pt  # noqa: E402


def fake_rows(n, seed=1, zeros=11, rate=2.0, bias=None, every=None):
    """n erfundene Shares: Hash aus SHA-256, davor feste Nullen, Zeiten exponentialverteilt.
    bias: Hex-Ziffer, die am Ende jedes Hashes erzwungen wird. every: fester Abstand."""
    rnd = random.Random(seed)
    rows, t = [], 1000.0
    for i in range(n):
        t += every if every else rnd.expovariate(1 / rate)
        h = "0" * zeros + hashlib.sha256(b"%d-%d" % (seed, i)).hexdigest()[zeros:]
        if bias:
            h = h[:-1] + bias
        z = zeros
        while h[z] == "0":
            z += 1
        rows.append((t, h, z))
    return rows


class TestStatistik(unittest.TestCase):
    def test_chi2_p_bekannte_werte(self):
        # Tabellenwerte: 3.841 bei 1 Freiheitsgrad und 24.996 bei 15 sind die 5-%-Schwellen
        self.assertAlmostEqual(pt.chi2_p(3.8415, 1), 0.05, places=3)
        self.assertAlmostEqual(pt.chi2_p(24.996, 15), 0.05, places=3)
        self.assertAlmostEqual(pt.chi2_p(0.0, 15), 1.0, places=6)
        self.assertLess(pt.chi2_p(200.0, 15), 1e-30)

    def test_normal_p(self):
        self.assertAlmostEqual(pt.normal_p(1.959964), 0.05, places=4)
        self.assertAlmostEqual(pt.normal_p(0.0), 1.0, places=6)

    def test_verdict(self):
        self.assertEqual(pt.verdict([0.9, 0.2]), "green")
        self.assertEqual(pt.verdict([0.9, 0.02]), "yellow")
        self.assertEqual(pt.verdict([0.9, 0.0001]), "red")
        self.assertIsNone(pt.verdict([]))


class TestAuswertungen(unittest.TestCase):
    def test_zufall_faellt_nicht_auf(self):
        out = pt.analyse(fake_rows(5000))
        self.assertEqual(out["verdict"], "green")
        self.assertEqual(out["digits"]["df"], 15)
        self.assertEqual(sum(out["digits"]["counts"]), out["digits"]["n"])
        self.assertEqual(out["digits"]["n"], 5000 * pt.TAIL)

    def test_ziffern_mit_schlagseite(self):
        out = pt.digit_test([r[1] for r in fake_rows(2000, bias="a")])
        self.assertLess(out["p"], 1e-6)

    def test_gleiche_abstaende_fallen_auf(self):
        out = pt.gap_test([r[0] for r in fake_rows(2000, every=3.0)])
        self.assertLess(out["p"], 1e-6)
        self.assertAlmostEqual(out["mean"], 3.0, places=6)

    def test_gedaechtnis_bei_wechselnden_muenzen(self):
        # Hashes, deren letzte Stelle abwechselnd klein und gross ist: nie dieselbe Seite
        hashes = [("0" * 11 + "f" * 52 + ("1" if i % 2 else "e")) for i in range(500)]
        out = pt.memory_test(hashes)
        self.assertEqual(out["same"], 0)
        self.assertLess(out["p"], 1e-30)
        self.assertEqual(out["longest_run"], 1)

    def test_nullen_stufen(self):
        out = pt.zeros_test([11] * 1600 + [12] * 100 + [13] * 6)
        self.assertEqual(out["start"], 11)
        self.assertEqual([lv["zeros"] for lv in out["levels"]], [12, 13])
        self.assertEqual(out["levels"][0]["count"], 106)
        self.assertAlmostEqual(out["levels"][0]["expected"], 1706 / 16)
        self.assertAlmostEqual(out["levels"][1]["expected"], 106 / 16)

    def test_zu_wenige_daten(self):
        out = pt.analyse(fake_rows(10))
        self.assertIsNone(out["digits"])
        self.assertIsNone(out["gaps"])
        self.assertIsNone(out["memory"])
        self.assertIsNone(out["verdict"])
        self.assertEqual(pt.analyse([])["shares"], 0)


class TestVorlagenwechsel(unittest.TestCase):
    def test_grenzen_bei_gleich_langen_vorlagen(self):
        edges = pt._exposure_edges([30.0] * 50, 10)
        self.assertEqual(len(edges), 9)
        for k, e in enumerate(edges, 1):
            self.assertAlmostEqual(e, 3.0 * k, places=6)

    def test_grenzen_bei_verschieden_langen_vorlagen(self):
        # Halbe Vorlagen dauern 10 s, halbe 30 s: die ersten 10 s wiegen doppelt
        edges = pt._exposure_edges([10.0] * 50 + [30.0] * 50, 4)
        total = 50 * 10 + 50 * 30
        for k, a in enumerate(edges, 1):
            belegt = sum(min(g, a) for g in [10.0] * 50 + [30.0] * 50)
            self.assertAlmostEqual(belegt, total * k / 4, places=6)

    def test_gleichmaessige_shares_fallen_nicht_auf(self):
        rnd = random.Random(3)
        gaps = [30.0] * 200
        ages = [rnd.uniform(0, 30) for _ in range(5000)]
        out = pt.template_test(ages, gaps)
        self.assertGreater(out["p"], 0.01)
        self.assertEqual(out["n"], 5000)
        self.assertEqual(out["df"], 9)

    def test_shares_kurz_nach_dem_wechsel_fallen_auf(self):
        rnd = random.Random(4)
        gaps = [30.0] * 200
        ages = [rnd.uniform(0, 10) for _ in range(2000)]
        out = pt.template_test(ages, gaps)
        self.assertLess(out["p"], 1e-20)

    def test_ohne_vorlagen_keine_auswertung(self):
        rows = [(r[0], r[1], r[2], 1000.0, 5.0) for r in fake_rows(2000)]
        self.assertIsNone(pt.analyse(rows)["template"])
        self.assertIsNone(pt.template_test([1.0] * 500, []))

    def test_analyse_mit_vorlagen(self):
        rnd = random.Random(5)
        rows = [(r[0], r[1], r[2], 1e6 / (int(r[1][:16], 16) or 1), rnd.uniform(0, 30))
                for r in fake_rows(3000)]
        out = pt.analyse(rows, [30.0] * 200)
        self.assertIsNotNone(out["template"])
        self.assertIsNotNone(out["template_best"])
        self.assertEqual(out["template_best"]["n"], 100)
        self.assertGreater(out["template_best"]["min_diff"], 0)


class TestZiffernInDenBesten(unittest.TestCase):
    def rows(self, n=4000, seed=6, last=None):
        rnd = random.Random(seed)
        out = []
        for t, h, z in fake_rows(n, seed=seed):
            if last:
                h = h[:-1] + last
            diff = 2 ** 64 / (int(h[:16], 16) or 1)
            out.append((t, h, z, diff, rnd.uniform(0, 30), "%08x" % rnd.getrandbits(32)))
        return out

    def test_saubere_daten_fallen_nicht_auf(self):
        out = pt.analyse(self.rows(), [30.0] * 200)
        self.assertEqual(out["verdict"], "green")
        bd = out["best_digits"]
        self.assertEqual(bd["n"], out["best_n"])
        self.assertEqual(bd["places"]["df"], pt.TAIL * 15)
        self.assertGreater(min(bd["ps"]), 0.001)

    def test_immer_dieselbe_letzte_stelle_faellt_auf(self):
        out = pt.analyse(self.rows(last="7"), [30.0] * 200)
        self.assertLess(out["best_digits"]["last"]["p"], 1e-30)
        self.assertEqual(out["verdict"], "red")

    def test_erste_stelle_nur_ueber_der_untersten_stufe(self):
        # fake_rows setzt 11 feste Nullen: gezaehlt werden nur Shares mit 12 und mehr
        rows = self.rows(n=20000)
        fd = pt.first_digit_test(rows)
        self.assertEqual(fd["above"], 12)
        self.assertEqual(sum(fd["counts"]), fd["n"])
        self.assertEqual(fd["df"], 14)
        self.assertGreater(fd["p"], 0.001)
        self.assertEqual(fd["n"], sum(1 for r in rows if r[2] > 11))

    def test_nonce_immer_im_selben_bereich_faellt_auf(self):
        rows = [(r[0], r[1], r[2], r[3], r[4], "0000ffff") for r in self.rows()]
        out = pt.best_digits_test([r[1] for r in rows], [r[5] for r in rows])
        self.assertLess(out["nonce"]["p"], 1e-30)

    def test_zu_wenige_gute_shares(self):
        self.assertIsNone(pt.best_digits_test(["0" * 64] * 20, []))
        self.assertEqual(pt.best_rows(self.rows(n=100)), [])


class TestZutaten(unittest.TestCase):
    """Die Felder, aus denen ein Share entsteht: Nonce, Extranonce 2, ntime, Version-Bits."""

    def rows(self, n=20000, seed=12, planted=False):
        rnd = random.Random(seed)
        out, t = [], 1000.0
        for i in range(n):
            t += rnd.expovariate(1 / 2.0)
            nonce = rnd.getrandbits(32)
            h = "0" * 11 + hashlib.sha256(b"f%d" % i).hexdigest()[11:]
            if planted and nonce >> 31:
                # Gepflanztes Muster: mit gesetztem obersten Nonce-Bit wird der Hash besser
                h = "0" * 13 + h[13:]
            z = 11
            while h[z] == "0":
                z += 1
            out.append((t, h, z, 2 ** 64 / max(1, int(h[:16], 16)), rnd.uniform(0, 30),
                        "%08x" % nonce, "%016x" % (i * 7919 % 2 ** 40), int(t) + rnd.randint(0, 25),
                        rnd.choice(["00000000", "00400000", "1fffe000", "00200000"])))
        return out

    def test_saubere_zutaten_fallen_nicht_auf(self):
        out = pt.analyse(self.rows(), [30.0] * 300)
        f = out["fields"]
        self.assertIsNotNone(f)
        for k in ("nonce", "en2", "ntime", "vbits", "nonce_bits"):
            self.assertIsNotNone(f[k], k)
            self.assertGreater(f[k]["p"], 0.001, k)
        self.assertEqual(len(f["pairs"]), 5)
        self.assertTrue(all(v["p"] > 0.001 for v in f["pairs"].values()))

    def test_gepflanztes_nonce_muster_wird_gefunden(self):
        f = pt.analyse(self.rows(planted=True), [30.0] * 300)["fields"]
        self.assertLess(f["nonce_bits"]["p"], 1e-10)
        self.assertEqual(f["nonce_bits"]["worst_bit"], 31)
        self.assertLess(f["nonce"]["p"], 1e-10)          # halber Zahlenraum ueberrepraesentiert
        self.assertLess(min(v["p"] for v in f["pairs"].values()), 0.01)

    def test_vergleich_braucht_genug_daten(self):
        self.assertIsNone(pt.compare_to_all(list(range(100)), list(range(10))))
        self.assertIsNone(pt.bit_test([1] * 1000, [1] * 100))   # Bit immer gleich: nichts zu vergleichen
        self.assertIsNone(pt.pair_test([(1, 2)] * 100, [(1, 2)] * 10))

    def test_konstantes_feld_gibt_kein_ergebnis(self):
        rnd = random.Random(2)
        allv = [7] * 5000
        self.assertIsNone(pt.compare_to_all(allv, [7] * 200))
        # Ein Feld mit zwei Werten: zwei Faecher reichen
        allv = [rnd.choice([3, 9]) for _ in range(5000)]
        res = pt.compare_to_all(allv, [rnd.choice([3, 9]) for _ in range(300)])
        self.assertEqual(res["df"], 1)


if __name__ == "__main__":
    unittest.main()
