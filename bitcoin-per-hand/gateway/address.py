"""Bitcoin-Adressen in ein Output-Script umrechnen (nur Standardbibliothek).
Unterstuetzt Base58 (P2PKH, P2SH) und Bech32/Bech32m (SegWit v0 und v1+)."""
import hashlib

B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
HRPS = ("bc", "tb", "bcrt")
P2PKH = (0x00, 0x6f)   # mainnet, testnet/regtest
P2SH = (0x05, 0xc4)


def _b58decode(s):
    n = 0
    for c in s:
        i = B58.find(c)
        if i < 0:
            return None
        n = n * 58 + i
    raw = n.to_bytes((n.bit_length() + 7) // 8, "big")
    raw = b"\0" * (len(s) - len(s.lstrip("1"))) + raw
    if len(raw) < 5:
        return None
    body, check = raw[:-4], raw[-4:]
    if hashlib.sha256(hashlib.sha256(body).digest()).digest()[:4] != check:
        return None
    return body


def _polymod(values):
    gen = (0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3)
    chk = 1
    for v in values:
        top = chk >> 25
        chk = (chk & 0x1ffffff) << 5 ^ v
        for i in range(5):
            chk ^= gen[i] if (top >> i) & 1 else 0
    return chk


def _convertbits(data, frm, to):
    acc = bits = 0
    out = []
    for v in data:
        acc = (acc << frm) | v
        bits += frm
        while bits >= to:
            bits -= to
            out.append((acc >> bits) & ((1 << to) - 1))
    if bits >= frm or (acc << (to - bits)) & ((1 << to) - 1):
        return None
    return out


def _bech32_script(addr):
    a = addr.lower()
    if a != addr and addr.upper() != addr:
        return None
    pos = a.rfind("1")
    if pos < 1 or pos + 7 > len(a) or len(a) > 90:
        return None
    hrp, data = a[:pos], a[pos + 1:]
    if hrp not in HRPS or any(c not in BECH32 for c in data):
        return None
    d = [BECH32.find(c) for c in data]
    const = _polymod([ord(x) >> 5 for x in hrp] + [0] + [ord(x) & 31 for x in hrp] + d)
    ver = d[0]
    if const != (1 if ver == 0 else 0x2bc830a3):
        return None
    prog = _convertbits(d[1:-6], 5, 8)
    if prog is None or not 2 <= len(prog) <= 40 or ver > 16:
        return None
    if ver == 0 and len(prog) not in (20, 32):
        return None
    op = 0 if ver == 0 else 0x50 + ver
    return bytes([op, len(prog)] + prog)


def script_for(addr):
    """Output-Script (bytes) fuer eine Adresse oder None, wenn es keine gueltige Adresse ist."""
    if not addr:
        return None
    s = _bech32_script(addr)
    if s:
        return s
    body = _b58decode(addr)
    if not body or len(body) != 21:
        return None
    if body[0] in P2PKH:
        return b"\x76\xa9\x14" + body[1:] + b"\x88\xac"
    if body[0] in P2SH:
        return b"\xa9\x14" + body[1:] + b"\x87"
    return None


def from_worker(worker):
    """Bei Solo-Pools ist der Worker-Name meist 'adresse.rig'. Gibt den Adressteil zurueck."""
    return (worker or "").split(".")[0].strip()
