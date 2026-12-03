# Demo-Zustand fuer die Store-Screenshots: echte Fixtures, LAN-IPs, gespeicherte Zeitreihe
import json, os, sys, time
D = sys.argv[1]
os.environ["DATA_DIR"] = D
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
sys.path.insert(0, os.path.join(ROOT, "hailmary-sharewatch", "app"))
sys.path.insert(0, os.path.join(ROOT, "tests"))
import sharewatch as sw
import test_sharewatch as T
sw.load_state()
seed = json.load(open(os.path.join(D, "state.json")))
A = (bytes([192, 168, 0, 20]), 40001, 3456)
B = (bytes([192, 168, 0, 21]), 40002, 3456)
C = (bytes([192, 168, 0, 34]), 40003, 2018)
ADDR = "bc1q0s7gc5usdsxg2ttrtfqprjcuyjh87ecesz4aj4"
T.feed_fixture("capture_bassin_v1_job_dd78.txt", A, "1d3ff76a", worker=ADDR + ".s19xp")
T.feed_fixture("capture_bassin_v2_job_2d.txt", B, "3e5a116b", worker=ADDR + ".bitaxe",
               answers=[(True, None), (False, [21, "Stale share", None])])
T.feed_fixture("capture_bassin_v2_job_2d.txt", C, "3e5a116b", worker=ADDR + ".nerdqaxe")
# Etwas Geschichte fuer Hashrate und Bestwerte der Miner
now = time.time()
for w, rate, best in ((ADDR + ".s19xp", 234000 / 3.6, 2.1e9), (ADDR + ".bitaxe", 1.1e12 / 2**32, 8.7e6), (ADDR + ".nerdqaxe", 4.8e12 / 2**32, 4.2e7)):
    m = sw.miners[w]
    m.work.clear()
    for k in range(60):
        m.work.append((now - 590 + k * 10, rate * 10))
    sw.state["miners_ever"][w]["best"] = best
sw.state["buckets"] = seed["buckets"]
sw.state["best_days"] = seed["best_days"]
sw.apply_settings(sw.clean_settings({"ntfy_url": "https://ntfy.sh/my-share-watch", "n_zeros": 15}))
sw.save_settings(sw.clean_settings({"ntfy_url": "https://ntfy.sh/my-share-watch", "n_zeros": 15}))
w = sw.store.Writer(D)
with sw.lock:
    snap = sw.snapshot()
# Fuer die Bilder: echte Auszahlungsadresse aus den Mitschnitten durch eine Beispieladresse (BIP 173) ersetzen
EXAMPLE = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4"
snap = json.loads(json.dumps(snap).replace(ADDR, EXAMPLE))
w.write(snap)
print("ok", len(snap["miners"]))
