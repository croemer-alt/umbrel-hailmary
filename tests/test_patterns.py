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


if __name__ == "__main__":
    unittest.main()
