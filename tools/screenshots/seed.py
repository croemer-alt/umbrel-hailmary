# Testdaten fuer Screenshots: 24 h Zeitreihe, 30 Tage Bestwerte, zwei Miner
import json, random, time, sys
random.seed(7)
now = time.time(); t0 = int(now // 600 * 600)
b = []
for i in range(143, -1, -1):
    t = t0 - i * 600
    d = 234000 if i < 130 else 42 * 2 ** min(13, 130 - i + 13)
    work = d * (600 / 3.6) * random.uniform(.85, 1.15)
    b.append([t, work, d * random.uniform(1.5, 40), int(work / d), d])
days = {}
for i in range(29, -1, -1):
    day = time.strftime("%Y-%m-%d", time.localtime(now - i * 86400))
    days[day] = 10 ** random.uniform(8.2, 10.6)
st = {"best_ever": max(days.values()), "best_ever_hash": "0000000000000000" + "a" * 48, "best_ever_time": now - 3 * 86400,
      "total_ever": 1234567, "zeros": {"12": 990000, "13": 61000, "14": 3900, "15": 240, "16": 15, "17": 1},
      "blocks": [], "best_days": days, "miners_ever": {}, "buckets": b}
json.dump(st, open(sys.argv[1], "w"))
