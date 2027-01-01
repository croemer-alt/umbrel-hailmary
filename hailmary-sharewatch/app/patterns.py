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
import bisect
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
    """Ampel ueber mehrere p-Werte: green / yellow / red. Je mehr geprueft wird, desto
    eher ist rein zufaellig etwas auffaellig, deshalb die Schwellen durch die Zahl der
    Pruefungen teilen (Bonferroni)."""
    ps = [p for p in ps if p is not None]
    if not ps:
        return None
    lo, k = min(ps), len(ps)
    return "red" if lo < P_RED / k else "yellow" if lo < P_YELLOW / k else "green"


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


def _chi(counts, exp):
    """Chi-Quadrat und p-Wert zu gezaehlten Werten mit gleicher Erwartung je Fach."""
    chi2 = sum((c - exp) ** 2 / exp for c in counts)
    df = len(counts) - 1
    return {"counts": counts, "expected": exp, "chi2": chi2, "df": df, "p": chi2_p(chi2, df)}


def first_digit_test(rows):
    """Die erste Stelle hinter den fuehrenden Nullen. Sie kann 1 bis f sein, und jede
    dieser 15 Ziffern ist gleich wahrscheinlich - aber nur bei Shares, die mehr Nullen
    haben als die Share-Schwierigkeit verlangt. Bei genau der untersten Stufe schneidet
    die Vorgabe des Pools in die Ziffer hinein, deshalb bleibt diese Stufe aussen vor."""
    zs = [r[2] for r in rows if r[2] is not None]
    if not zs:
        return None
    lo = min(zs)
    firsts = [h.lstrip("0")[0] for t, h, z, *rest in rows if h and z is not None and z > lo and h.strip("0")]
    if len(firsts) < 100:
        return None
    out = _chi([firsts.count(d) for d in DIGITS[1:]], len(firsts) / 15.0)
    out.update(n=len(firsts), above=lo + 1)
    return out


def best_digits_test(hashes, nonces, buckets=10):
    """6. Sind in den besten Shares bestimmte Ziffern auffaellig haeufig?
    Geprueft werden die letzte Stelle, jede der hinteren Stellen einzeln und die Nonce.
    Der vordere Teil des Hashes bleibt aussen vor: genau er macht einen Share zu einem
    guten, die Auswahl wuerde sich also selbst bestaetigen."""
    hs = [h for h in hashes if h and len(h) == 64]
    if len(hs) < 100:
        return None
    out = {"n": len(hs)}
    # Letzte Stelle: gleichmaessig ueber 0 bis f
    lasts = [h[-1] for h in hs]
    out["last"] = _chi([lasts.count(d) for d in DIGITS], len(lasts) / 16.0)
    # Jede der hinteren Stellen einzeln (Stelle und Ziffer zusammen)
    counts, exp = [], len(hs) / 16.0
    for pos in range(64 - TAIL, 64):
        col = [h[pos] for h in hs]
        counts.extend(col.count(d) for d in DIGITS)
    chi2 = sum((c - exp) ** 2 / exp for c in counts)
    df = TAIL * 15
    out["places"] = {"chi2": chi2, "df": df, "p": chi2_p(chi2, df), "places": TAIL, "expected": exp}
    # Nonce: gleichmaessig ueber den ganzen Zahlenraum?
    vals = [int(x, 16) for x in nonces if x and re_hex8(x)]
    if len(vals) >= 100:
        b = [0] * buckets
        for v in vals:
            b[min(buckets - 1, v * buckets // 2**32)] += 1
        out["nonce"] = _chi(b, len(vals) / buckets)
    out["ps"] = [r["p"] for r in (out.get("last"), out["places"], out.get("nonce")) if r]
    out["p"] = min(out["ps"])
    return out


def re_hex8(x):
    return len(x) == 8 and all(c in DIGITS for c in x.lower())


def _exposure_edges(gaps, buckets):
    """Grenzen, die die gesamte Arbeitszeit aller Vorlagen in gleich grosse Teile schneiden.
    Eine Vorlage, die nur 5 s gegolten hat, steuert eben nur 5 s bei; deshalb ist die
    erwartete Zahl der Shares in jedem Abschnitt gleich gross."""
    gs = sorted(g for g in gaps if g > 0)
    if len(gs) < 10:
        return None
    pre = [0.0]
    for g in gs:
        pre.append(pre[-1] + g)
    total, edges, i = pre[-1], [], 0
    for k in range(1, buckets):
        want = total * k / buckets
        while i < len(gs) and pre[i] + (len(gs) - i) * gs[i] < want:
            i += 1
        if i >= len(gs):
            return None
        edges.append((want - pre[i]) / (len(gs) - i))
    return edges if all(b > a for a, b in zip(edges, edges[1:])) else None


def template_test(ages, gaps, buckets=10, min_n=100):
    """5. Zeit zwischen Vorlagenwechsel (mining.notify) und Share. Bei reinem Zufall
    verteilen sich die Shares gleichmaessig ueber die Zeit, in der eine Vorlage gilt."""
    edges = _exposure_edges(gaps, buckets)
    if edges is None:
        return None
    top = max(gaps)
    known = [a for a in ages if a is not None and a >= 0]
    use = [a for a in known if a <= top]
    n = len(use)
    if n < min_n:
        return None
    counts = [0] * buckets
    for a in use:
        i = 0
        while i < len(edges) and a > edges[i]:
            i += 1
        counts[i] += 1
    exp = n / buckets
    chi2 = sum((c - exp) ** 2 / exp for c in counts)
    df = buckets - 1
    return {"n": n, "skipped": len(known) - n, "mean": sum(use) / n, "edges": edges,
            "counts": counts, "expected": exp, "chi2": chi2, "df": df, "p": chi2_p(chi2, df),
            "gap_mean": sum(gaps) / len(gaps), "gap_max": top, "gaps": len(gaps)}


def compare_to_all(all_vals, best_vals, bins=10, min_exp=5):
    """Vergleicht ein Feld der besten Shares mit demselben Feld aller Shares.

    Das loest das Zaehler-Problem: Extranonce 2 und Zeitstempel zaehlt der Miner selbst
    hoch, sie sind also mit Absicht nicht zufaellig. Ob der Zufall sauber ist, zeigt sich
    trotzdem - dann muessen die guten Shares bei diesen Feldern genauso verteilt sein wie
    alle anderen. Die Faecher kommen aus allen Shares (gleiche Haeufigkeit je Fach), die
    Erwartung fuer die guten Shares ebenso. Die guten Shares stecken in der Referenz mit
    drin; das macht den Test eher vorsichtig, nicht empfindlicher."""
    all_vals = [v for v in all_vals if v is not None]
    best_vals = [v for v in best_vals if v is not None]
    if len(all_vals) < 500 or len(best_vals) < 50:
        return None
    srt = sorted(all_vals)
    while bins >= 2:
        edges = sorted({srt[len(srt) * k // bins] for k in range(1, bins)})
        a, b = _bucket(all_vals, edges), _bucket(best_vals, edges)
        # Leere Faecher der Referenz weglassen (bei Zaehlern mit wenigen Werten kommt das vor)
        keep = [i for i, x in enumerate(a) if x]
        outside = sum(b[i] for i in range(len(b)) if i not in keep)
        a, b = [a[i] for i in keep], [b[i] for i in keep]
        exp = [len(best_vals) * x / len(all_vals) for x in a]
        if len(a) >= 2 and min(exp) >= min_exp:
            chi2 = sum((c - e) ** 2 / e for c, e in zip(b, exp))
            df = len(a) - 1
            return {"n": len(best_vals), "n_all": len(all_vals), "counts": b, "expected": exp,
                    "all_counts": a, "edges": edges, "outside": outside,
                    "chi2": chi2, "df": df, "p": chi2_p(chi2, df)}
        bins //= 2
    return None


def _bucket(vals, edges):
    out = [0] * (len(edges) + 1)
    for v in vals:
        out[bisect.bisect_left(edges, v)] += 1
    return out


def _hexval(x):
    try:
        return int(x, 16)
    except (TypeError, ValueError):
        return None


def pair_test(all_pairs, best_pairs, bins=4, min_exp=5):
    """Zwei Felder zusammen: das Wertepaar wird in ein Gitter einsortiert (Faecher aus allen
    Shares). Weicht das Gitter der guten Shares vom Gitter aller Shares ab?"""
    ap = [(a, b) for a, b in all_pairs if a is not None and b is not None]
    bp = [(a, b) for a, b in best_pairs if a is not None and b is not None]
    if len(ap) < 1000 or len(bp) < 100:
        return None
    while bins >= 2:
        ea = sorted({sorted(a for a, _ in ap)[len(ap) * k // bins] for k in range(1, bins)})
        eb = sorted({sorted(b for _, b in ap)[len(ap) * k // bins] for k in range(1, bins)})
        if ea and eb:
            nb = len(eb) + 1
            cells = (len(ea) + 1) * nb
            a_counts, b_counts = [0] * cells, [0] * cells
            for x, y in ap:
                a_counts[bisect.bisect_left(ea, x) * nb + bisect.bisect_left(eb, y)] += 1
            for x, y in bp:
                b_counts[bisect.bisect_left(ea, x) * nb + bisect.bisect_left(eb, y)] += 1
            keep = [i for i, x in enumerate(a_counts) if x]
            a_counts = [a_counts[i] for i in keep]
            b_counts = [b_counts[i] for i in keep]
            exp = [len(bp) * x / len(ap) for x in a_counts]
            if len(a_counts) >= 2 and min(exp) >= min_exp:
                chi2 = sum((c - e) ** 2 / e for c, e in zip(b_counts, exp))
                cells, df = len(a_counts), len(a_counts) - 1
                return {"n": len(bp), "cells": cells, "counts": b_counts, "expected": exp,
                        "chi2": chi2, "df": df, "p": chi2_p(chi2, df), "bins": (len(ea) + 1, len(eb) + 1)}
        bins -= 1
    return None


def bit_test(all_vals, best_vals, width=32, min_exp=5):
    """Jedes einzelne Bit: kommt es bei den guten Shares haeufiger als 1 vor als bei allen?
    Ein Bitmuster, das gute Hashes beguenstigt, muesste sich hier zeigen."""
    av = [v for v in all_vals if v is not None]
    bv = [v for v in best_vals if v is not None]
    if len(av) < 500 or len(bv) < 50:
        return None
    n = len(bv)
    chi2, used, worst = 0.0, 0, None
    for bit in range(width):
        p = sum((v >> bit) & 1 for v in av) / len(av)
        if not (0.02 <= p <= 0.98) or n * p < min_exp or n * (1 - p) < min_exp:
            continue   # Bit ist bei allen Shares (fast) immer gleich, dann gibt es nichts zu vergleichen
        k = sum((v >> bit) & 1 for v in bv)
        z = (k - n * p) / math.sqrt(n * p * (1 - p))
        chi2 += z * z
        used += 1
        if worst is None or abs(z) > abs(worst[1]):
            worst = (bit, z)
    if not used:
        return None
    single = normal_p(worst[1])
    return {"n": n, "bits": used, "chi2": chi2, "df": used, "p": chi2_p(chi2, used),
            "worst_bit": worst[0], "worst_z": worst[1],
            # Sidak: bei so vielen Bits ist ein Ausreisser normal
            "worst_p": 1 - (1 - single) ** used}


def fields_test(rows, best):
    """7. Die Zutaten der guten Shares: Nonce, Extranonce 2, Zeitstempel und Version-Bits.
    Jedes Feld im Vergleich gute Shares gegen alle Shares."""
    if not best:
        return None
    def col(src, i, fn):
        return [fn(r[i]) if len(r) > i else None for r in src]
    out = {"n": len(best)}
    out["nonce"] = compare_to_all(col(rows, 5, _hexval), col(best, 5, _hexval))
    out["en2"] = compare_to_all(col(rows, 6, _hexval), col(best, 6, _hexval))
    # Zeitstempel: der Miner darf ihn vorstellen (ntime rolling). Aussagekraeftig ist der
    # Abstand zur echten Uhrzeit, nicht der Zeitstempel selbst.
    off = lambda src: [r[7] - r[0] if len(r) > 7 and r[7] else None for r in src]
    out["ntime"] = compare_to_all(off(rows), off(best))
    # Version-Bits: wenige verschiedene Werte, deshalb als Kategorien
    out["vbits"] = compare_to_all(col(rows, 8, _hexval), col(best, 8, _hexval))
    # Bitmuster: jedes Bit der Nonce und der Version-Bits einzeln
    out["nonce_bits"] = bit_test(col(rows, 5, _hexval), col(best, 5, _hexval))
    out["vbits_bits"] = bit_test(col(rows, 8, _hexval), col(best, 8, _hexval))
    # Zusammenspiel von je zwei Feldern. Mehr als zwei gleichzeitig geht nicht: schon ein
    # Gitter aus drei Feldern hat mehr Faecher, als es gute Shares gibt.
    vals = {"nonce": (col(rows, 5, _hexval), col(best, 5, _hexval)),
            "en2": (col(rows, 6, _hexval), col(best, 6, _hexval)),
            "ntime": (off(rows), off(best)),
            "vbits": (col(rows, 8, _hexval), col(best, 8, _hexval))}
    out["pairs"] = {}
    for a, b in (("nonce", "en2"), ("nonce", "ntime"), ("nonce", "vbits"),
                 ("en2", "ntime"), ("en2", "vbits")):
        res = pair_test(list(zip(vals[a][0], vals[b][0])), list(zip(vals[a][1], vals[b][1])))
        if res:
            out["pairs"][a + "+" + b] = res
    out["ps"] = [r["p"] for k, r in out.items() if isinstance(r, dict) and k != "pairs"]
    out["ps"] += [r["p"] for r in out["pairs"].values()]
    return out if out["ps"] else None


def best_rows(rows, share=50, least=100):
    """Die besten Shares nach Schwierigkeit: ein Fuenfzigstel, mindestens 100."""
    with_diff = [r for r in rows if len(r) > 3 and r[3]]
    if len(with_diff) < least * 4:
        return []
    return sorted(with_diff, key=lambda r: -r[3])[:max(least, len(with_diff) // share)]


def analyse(rows, gaps=()):
    """rows: Liste von (Zeit, Hash, fuehrende Nullen[, Schwierigkeit, Alter seit
    Vorlagenwechsel, Nonce]), aelteste zuerst. gaps: Laufzeiten der Vorlagen in Sekunden."""
    hashes = [r[1] for r in rows if r[1]]
    out = {"shares": len(rows),
           "from": rows[0][0] if rows else None, "to": rows[-1][0] if rows else None,
           "digits": digit_test(hashes), "zeros": zeros_test([r[2] for r in rows]),
           "gaps": gap_test([r[0] for r in rows]), "memory": memory_test(hashes)}
    ages = [r[4] if len(r) > 4 else None for r in rows]
    out["template"] = template_test(ages, gaps) if gaps else None
    # Dieselbe Frage nur fuer die besten Shares: kamen die auffaellig frueh oder spaet?
    best = best_rows(rows)
    out["best_n"] = len(best)
    out["best_min_diff"] = min((r[3] for r in best), default=None)
    out["template_best"] = None
    if gaps and best:
        res = template_test([r[4] for r in best if len(r) > 4], gaps, min_n=100)
        if res:
            res["min_diff"] = out["best_min_diff"]
            out["template_best"] = res
    # Auffaellige Ziffern in den besten Shares (Hash und Nonce)
    out["best_digits"] = best_digits_test([r[1] for r in best],
                                          [r[5] for r in best if len(r) > 5]) if best else None
    out["first_digit"] = first_digit_test(rows)
    out["fields"] = fields_test(rows, best) if best else None
    ps = [out[k]["p"] for k in ("digits", "gaps", "memory", "template", "first_digit") if out[k]]
    if out["best_digits"]:
        ps += out["best_digits"]["ps"]
    if out["fields"]:
        ps += out["fields"]["ps"]
    out["verdict"] = verdict(ps)
    return out
