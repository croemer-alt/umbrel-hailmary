"""Prueft das fertige Programm auf Windows: starten, einen nachgebauten Miner ueber das Programm mit
einem nachgebauten Pool verbinden, Ergebnis in der Oberflaeche abfragen, Bildschirmfoto machen.
Aufruf: python smoke_exe.py <ShareWatch.exe> <screenshot.png>"""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request

from fakes import FakeMiner, FakePool

exe, shot = sys.argv[1:3]
data = tempfile.mkdtemp()
pool = FakePool()
with open(os.path.join(data, "windows.json"), "w") as fh:
    json.dump({"pool": f"127.0.0.1:{pool.port}", "listen_port": 3333}, fh)
proc = subprocess.Popen([exe], env={**os.environ, "SHAREWATCH_DATA": data})


def retry(fn, sec=60):
    end = time.time() + sec
    while True:
        try:
            v = fn()
            if v:
                return v
        except OSError:
            pass
        if time.time() > end or proc.poll() is not None:
            log = os.path.join(data, "sharewatch.log")
            if os.path.exists(log):
                with open(log, encoding="utf-8") as fh:
                    print(fh.read())
            sys.exit(f"Fehlgeschlagen (Programm beendet: {proc.poll()})")
        time.sleep(0.5)


def state():
    with urllib.request.urlopen("http://127.0.0.1:5090/api/state", timeout=5) as r:
        return json.load(r)


try:
    miner = retry(lambda: FakeMiner(3333))
    miner.mine()
    assert pool.got == miner.sent and pool.sent == miner.got, "Daten wurden veraendert"
    s = retry(lambda: (lambda s: s if s["shares"] == 2 else None)(state()))
    assert sorted(round(x["diff"]) for x in s["recent"]) == [289699, 362301], s["recent"]
    assert s["miners"][0]["payout"] is True
    with urllib.request.urlopen("http://127.0.0.1:5090/", timeout=5) as r:
        assert b"<title>Share Watch</title>" in r.read()
    time.sleep(2)
    # Zweiter Start: beendet sich selbst, das erste Programm laeuft weiter
    assert subprocess.run([exe], env={**os.environ, "SHAREWATCH_DATA": data}, timeout=60).returncode == 0
    assert proc.poll() is None
    from PIL import ImageGrab
    ImageGrab.grab().save(shot)
    print("OK: 2 Shares richtig nachgerechnet, Daten unveraendert weitergeleitet")
finally:
    subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], capture_output=True)
