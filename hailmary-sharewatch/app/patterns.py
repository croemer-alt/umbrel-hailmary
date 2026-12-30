"""Muster-Check: prueft die eigenen Shares gegen reinen Zufall.

Die Oberflaeche zeigt damit, wie nah die echten Shares an dem liegen, was reiner Zufall
erwarten laesst. Vier Auswertungen:

  1. Hex-Ziffern: alle 16 Ziffern sollten gleich haeufig sein (Chi-Quadrat).
  2. Fuehrende Nullen: jede weitere Null sollte 16-mal seltener sein.
  3. Abstaende zwischen Shares: sollten exponentialverteilt sein (Chi-Quadrat).
  4. Gedaechtnis-Test: aus jedem Hash wird ein Muenzwurf gemacht; auf Kopf sollte
     genauso oft Kopf wie Zahl folgen.

Nur Standardbibliothek. Alle Funktionen sind rein (Eingabe -> Ergebnis) und damit testbar.
"""
import math

DIGITS = "0123456789abcdef"
# Die letzten 48 Hex-Stellen eines Hashes sind von der Share-Schwierigkeit unberuehrt:
# die Schwierigkeit begrenzt nur den vorderen Teil. Nur diese Stellen werden gezaehlt.
TAIL = 48
GAP_BUCKETS = 10
# Ampel: ab diesen p-Werten gilt eine Auswertung als auffaellig
P_YELLOW = 0.05
P_RED = 0.001


# ---------- Statistik-Hilfen (ohne numpy/scipy) ----------
def _gser(a, x):
    """Untere regularisierte unvollstaendige Gammafunktion P(a, x) als Reihe."""
    term = total = 1.0 / a
    for n in range(1, 500):
        term *= x / (a + n)
        total += term
        if abs(term) < abs(total) * 1e-14:
            break
    return total * math.exp(-x + a * math.log(x) - math.lgamma(a))


def _gcf(a, x):
    """Obere regularisierte unvollstaendige Gammafunktion Q(a, x) als Kettenbruch."""
    tiny = 1e-300
    b, c, d = x + 1.0 - a, 1.0 / tiny, 1.0 / (x + 1.0 - a)
    h = d
    for i in range(1, 500):
        an = -i * (i - a)
        b += 2.0
        d = an * d + b
        if abs(d) < tiny:
            d = tiny
        c = b + an / c
        if abs(c) < tiny:
            c = tiny
        d = 1.0 / d
        delta = d * c
        h *= delta
        if abs(delta - 1.0) < 1e-14:
            break
    return h * math.exp(-x + a * math.log(x) - math.lgamma(a))


def chi2_p(chi2, df):
    """Wahrscheinlichkeit, bei reinem Zufall einen mindestens so grossen Chi-Quadrat-Wert
    zu sehen (p-Wert). 1.0 = passt perfekt zum Zufall, klein = auffaellig."""
    if df <= 0 or chi2 <= 0:
        return 1.0
    a, x = df / 2.0, chi2 / 2.0
    return 1.0 - _gser(a, x) if x < a + 1.0 else _gcf(a, x)


def normal_p(z):
    """Zweiseitiger p-Wert zu einem z-Wert der Normalverteilung."""
    return math.erfc(abs(z) / math.sqrt(2))


def verdict(ps):
    """Ampel ueber mehrere p-Werte: green / yellow / red."""
    ps = [p for p in ps if p is not None]
    if not ps:
        return None
    lo = min(ps)
    return "red" if lo < P_RED else "yellow" if lo < P_YELLOW else "green"


# ---------- Die vier Auswertungen ----------
def digit_test(hashes):
    """1. Alle 16 Hex-Ziffern sollten gleich haeufig sein (nur die hinteren Stellen)."""
    if len(hashes) < 100:
        return None
    blob = "".join(h[-TAIL:] for h in hashes)
    n = len(blob)
    counts = [blob.count(d) for d in DIGITS]
    exp = n / 16.0
    chi2 = sum((c - exp) ** 2 / exp for c in counts)
    return {"n": n, "shares": len(hashes), "counts": counts, "expected": exp,
            "chi2": chi2, "df": 15, "p": chi2_p(chi2, 15)}


def zeros_test(zeros):
    """2. Fuehrende Nullen: jede Stufe sollte etwa ein Sechzehntel der vorigen sein.
    Die unterste Stufe gibt die Share-Schwierigkeit vor, deshalb nur ein Vergleich
    Stufe fuer Stufe (beschreibend, ohne Gesamturteil)."""
    zeros = [z for z in zeros if z is not None]
    if len(zeros) < 32:
        return None
    lo, hi = min(zeros), max(zeros)
    rows, n_at = [], len(zeros)
    for k in range(lo + 1, hi + 1):
        above = sum(1 for z in zeros if z >= k)
        exp = n_at / 16.0
        rows.append({"zeros": k, "count": above, "expected": exp,
                     "sigma": (abs(above - exp) / math.sqrt(exp)) if exp > 0 else None})
        n_at = above
    return {"start": lo, "total": len(zeros), "levels": rows}


def gap_test(times):
    """3. Abstaende zwischen aufeinanderfolgenden Shares: bei reinem Zufall
    exponentialverteilt. Zehn gleich wahrscheinliche Klassen, Chi-Quadrat."""
    gaps = [b - a for a, b in zip(times, times[1:]) if b > a]
    n = len(gaps)
    if n < GAP_BUCKETS * 10:
        return None
    mean = sum(gaps) / n
    if mean <= 0:
        return None
    # Grenzen so, dass bei exakter Exponentialverteilung jede Klasse gleich oft trifft
    edges = [-math.log(1 - k / GAP_BUCKETS) * mean for k in range(1, GAP_BUCKETS)]
    counts = [0] * GAP_BUCKETS
    for g in gaps:
        i = 0
        while i < len(edges) and g > edges[i]:
            i += 1
        counts[i] += 1
    exp = n / GAP_BUCKETS
    chi2 = sum((c - exp) ** 2 / exp for c in counts)
    df = GAP_BUCKETS - 2   # eine Klasse weniger, und der Mittelwert kommt aus den Daten
    return {"n": n, "mean": mean, "median": sorted(gaps)[n // 2], "edges": edges,
            "counts": counts, "expected": exp, "chi2": chi2, "df": df, "p": chi2_p(chi2, df)}


def memory_test(hashes):
    """4. Gedaechtnis-Test: die letzte Hex-Stelle jedes Hashes wird zum Muenzwurf
    (0-7 = Kopf, 8-f = Zahl). Auf Kopf sollte genauso oft Kopf wie Zahl folgen."""
    coins = [int(h[-1], 16) >= 8 for h in hashes if h]
    n = len(coins)
    if n < 100:
        return None
    pairs = n - 1
    same = sum(1 for a, b in zip(coins, coins[1:]) if a == b)
    z = (same - pairs / 2) / math.sqrt(pairs / 4)
    # Laengste Serie gleicher Seiten, nur als Beobachtung (kein Test)
    longest = run = 1
    for a, b in zip(coins, coins[1:]):
        run = run + 1 if a == b else 1
        longest = max(longest, run)
    return {"n": n, "pairs": pairs, "same": same, "heads": sum(1 for c in coins if not c),
            "z": z, "p": normal_p(z), "longest_run": longest,
            "longest_expected": math.log(pairs, 2) if pairs > 1 else 0}


def analyse(rows):
    """rows: Liste von (Zeit, Hash, fuehrende Nullen), aelteste zuerst."""
    hashes = [r[1] for r in rows if r[1]]
    out = {"shares": len(rows),
           "from": rows[0][0] if rows else None, "to": rows[-1][0] if rows else None,
           "digits": digit_test(hashes), "zeros": zeros_test([r[2] for r in rows]),
           "gaps": gap_test([r[0] for r in rows]), "memory": memory_test(hashes)}
    out["verdict"] = verdict([out[k]["p"] for k in ("digits", "gaps", "memory") if out[k]])
    return out
