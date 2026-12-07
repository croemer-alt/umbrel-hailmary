"""Block-Header aus einem Stratum-V1-Job bauen und genau einmal hashen, mit allen
Zwischenschritten fuer die Lernansicht. Nur Standardbibliothek.

Die Rechenregeln stammen aus Share Watch (hailmary-sharewatch/app/sharewatch.py,
share_hash und parse_coinbase_full) und sind dort gegen echte Mitschnitte getestet.

    coinbase    = coinb1 + extranonce1 + extranonce2 + coinb2
    merkle_root = dsha256(coinbase); fuer jeden Zweig: dsha256(merkle_root + zweig)
    prevhash    = Stratum-prevhash, jedes 4-Byte-Wort byteweise umgedreht
    version     = (job.version & ~mask) | (versionsbits & mask)
    header      = LE32(version) + prevhash + merkle_root + LE32(ntime) + LE32(nbits) + LE32(nonce)
    hash        = reverse(sha256(sha256(header)))
"""
import hashlib
import re
import struct
import time

DIFF1 = 0xffff * 2 ** 208
MASK = 0x1fffe000          # Versionsbits, die ein Miner veraendern darf (BIP 320)
NTIME_MAX_AHEAD = 600      # so weit darf die Zeit in der Werkbank vorgestellt werden (Sekunden)


def sha256(b):
    return hashlib.sha256(b).digest()


def dsha(b):
    return sha256(sha256(b))


def target_from_bits(bits_hex):
    b = int(bits_hex, 16)
    return (b & 0xffffff) * 2 ** (8 * ((b >> 24) - 3))


def leading_zero_bits(h):
    """Fuehrende Null-Bits eines Hashs (bytes in Anzeige-Reihenfolge)."""
    n = int.from_bytes(h, "big")
    return len(h) * 8 - n.bit_length()


def bits_for_target(target):
    """Wie viele fuehrende Null-Bits ein Hash ungefaehr braucht, um dieses Ziel zu erreichen."""
    return 256 - target.bit_length()


# ---------- Coinbase lesen ----------
def _varint(b, i):
    n = b[i]
    if n < 0xfd:
        return n, i + 1
    if n == 0xfd:
        return struct.unpack_from("<H", b, i + 1)[0], i + 3
    if n == 0xfe:
        return struct.unpack_from("<I", b, i + 1)[0], i + 5
    return struct.unpack_from("<Q", b, i + 1)[0], i + 9


def parse_coinbase(cb1, cb2, en_len):
    """Hoehe, Belohnung (Satoshi), Text und Ausgaben [(script_hex, betrag)] der Coinbase."""
    try:
        tx = bytes.fromhex(cb1) + b"\0" * en_len + bytes.fromhex(cb2)
        i = 4
        if tx[4] == 0 and tx[5] == 1:  # segwit marker
            i = 6
        _, i = _varint(tx, i)
        i += 36
        slen, i = _varint(tx, i)
        script = tx[i:i + slen]
        i += slen + 4
        hl = script[0]
        height = int.from_bytes(script[1:1 + hl], "little")
        runs = re.findall(rb"[ -~]{4,}", script[1 + hl:])
        text = "  ".join(r.decode().strip() for r in runs)
        nout, i = _varint(tx, i)
        reward, outputs = 0, []
        for _ in range(nout):
            value = struct.unpack_from("<Q", tx, i)[0]
            reward += value
            i += 8
            pl, i = _varint(tx, i)
            outputs.append((tx[i:i + pl].hex(), value))
            i += pl
        return {"height": height, "reward": reward, "text": text, "outputs": outputs}
    except Exception:
        return {"height": None, "reward": None, "text": None, "outputs": []}


class Job:
    """Ein mining.notify vom Pool."""

    def __init__(self, params, en1, en2_size, share_diff=None, received=None):
        (self.job_id, self.prevhash, self.cb1, self.cb2, self.branches,
         self.version, self.nbits, self.ntime, self.clean) = params[:9]
        self.en1 = en1
        self.en2_size = en2_size
        self.share_diff = share_diff
        self.received = received or time.time()
        self.cb = parse_coinbase(self.cb1, self.cb2, len(en1) // 2 + en2_size)

    def prev_display(self):
        """Hash des Vorgaenger-Blocks so, wie ihn Block-Explorer zeigen."""
        return header_prevhash(self.prevhash)[::-1].hex()

    def view(self, address_script=None):
        target = target_from_bits(self.nbits)
        pays = None
        if address_script is not None:
            pays = any(s == address_script.hex() for s, _ in self.cb["outputs"])
        return {
            "job_id": self.job_id,
            "height": self.cb["height"],
            "reward": self.cb["reward"],
            "text": self.cb["text"],
            "outputs": [{"script": s, "value": v} for s, v in self.cb["outputs"]],
            "pays_you": pays,
            "prevhash": self.prev_display(),
            "version": self.version,
            "nbits": self.nbits,
            "ntime": int(self.ntime, 16),
            "branches": self.branches,
            "cb1": self.cb1, "cb2": self.cb2, "en1": self.en1, "en2_size": self.en2_size,
            "network_target": f"{target:064x}",
            "network_diff": DIFF1 / target,
            "network_bits": bits_for_target(target),
            "share_diff": self.share_diff,
            "received": self.received,
            "clean": bool(self.clean),
        }


def header_prevhash(prev_stratum):
    pb = bytes.fromhex(prev_stratum)
    return b"".join(pb[i:i + 4][::-1] for i in range(0, 32, 4))


class T(str):
    """Deutscher Text mit englischer Fassung in .en (fuer Fehlermeldungen an die Seite)."""
    def __new__(cls, de, en):
        o = str.__new__(cls, de)
        o.en = en
        return o


class InputError(ValueError):
    pass


def check_inputs(job, en2, ntime, nonce, vbits):
    """Eingaben pruefen und normalisieren. Gibt (en2_hex, ntime_int, nonce_int, vbits_int) zurueck."""
    en2 = (en2 or "").strip().lower()
    if len(en2) != job.en2_size * 2 or not re.fullmatch(r"[0-9a-f]*", en2):
        raise InputError(T(f"extranonce2 muss genau {job.en2_size * 2} Hex-Zeichen haben (0-9, a-f).",
                           f"extranonce2 must be exactly {job.en2_size * 2} hex characters (0-9, a-f)."))
    try:
        ntime, nonce, vbits = int(ntime), int(nonce), int(vbits)
    except (TypeError, ValueError):
        raise InputError(T("ntime, Nonce und Versionsbits muessen Zahlen sein.", "ntime, nonce and version bits must be numbers."))
    base = int(job.ntime, 16)
    if not base <= ntime <= base + NTIME_MAX_AHEAD:
        raise InputError(T(f"ntime darf hoechstens {NTIME_MAX_AHEAD} Sekunden nach der Vorlagen-Zeit liegen und nicht davor.",
                           f"ntime may be at most {NTIME_MAX_AHEAD} seconds after the template time and not before it."))
    if not 0 <= nonce <= 0xffffffff:
        raise InputError(T("Die Nonce muss zwischen 0 und 4.294.967.295 liegen.", "The nonce must be between 0 and 4,294,967,295."))
    if vbits & ~MASK or vbits < 0:
        raise InputError(T("Nur die 16 erlaubten Versionsbits (Maske 1fffe000) duerfen gesetzt sein.", "Only the 16 allowed version bits (mask 1fffe000) may be set."))
    return en2, ntime, nonce, vbits


def compute(job, en2, ntime, nonce, vbits=0):
    """Genau einen Hash berechnen und jeden Zwischenschritt zurueckgeben."""
    en2, ntime, nonce, vbits = check_inputs(job, en2, ntime, nonce, vbits)

    coinbase = bytes.fromhex(job.cb1 + job.en1 + en2 + job.cb2)
    m = dsha(coinbase)
    coinbase_txid = m[::-1].hex()
    steps = []
    for br in job.branches:
        left = m
        m = dsha(m + bytes.fromhex(br))
        steps.append({"left": left.hex(), "right": br, "result": m.hex()})
    merkle_root = m

    version = (int(job.version, 16) & ~MASK) | vbits
    parts = [
        ("version", struct.pack("<I", version)),
        ("prevhash", header_prevhash(job.prevhash)),
        ("merkle_root", merkle_root),
        ("ntime", struct.pack("<I", ntime)),
        ("nbits", bytes.fromhex(job.nbits)[::-1]),
        ("nonce", struct.pack("<I", nonce)),
    ]
    header = b"".join(p for _, p in parts)
    assert len(header) == 80
    first = sha256(header)
    second = sha256(first)
    h = second[::-1]
    hv = int.from_bytes(h, "big")
    target = target_from_bits(job.nbits)
    diff = DIFF1 / hv if hv else float("inf")
    return {
        "job_id": job.job_id,
        "inputs": {"en2": en2, "ntime": ntime, "nonce": nonce, "vbits": vbits,
                   "ntime_hex": f"{ntime:08x}", "nonce_hex": f"{nonce:08x}", "vbits_hex": f"{vbits:08x}"},
        "coinbase": {"cb1": job.cb1, "en1": job.en1, "en2": en2, "cb2": job.cb2, "txid": coinbase_txid},
        "merkle_steps": steps,
        "merkle_root": merkle_root.hex(),
        "version": f"{version:08x}",
        "header_parts": [{"name": n, "hex": p.hex()} for n, p in parts],
        "header": header.hex(),
        "sha1": first.hex(),
        "sha2": second.hex(),
        "hash": h.hex(),
        "zero_bits": leading_zero_bits(h),
        "diff": diff,
        "share_ok": bool(job.share_diff) and diff >= job.share_diff,
        "block": hv <= target,
        "network_bits": bits_for_target(target),
    }
