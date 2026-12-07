// Bitcoin per Hand: gemeinsame Helfer fuer Werkbank (index.html) und Lernpfad (lernen.html).
// SHA-256 im Browser (nur zum Nachrechnen und fuer die Erklaerfilme), Header-Bau wie gateway/header.py,
// Abzeichen im localStorage. Keine Bibliotheken.
"use strict";
const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};
// ---------- Sprache: Deutsch oder Englisch (Geraetesprache, umstellbar unter "Du") ----------
const LANG = (() => { try { const v = JSON.parse(localStorage.getItem("bph-lang")); if (v === "de" || v === "en") return v; } catch (e) {}
  return /^de\b/i.test(navigator.language || "") ? "de" : "en"; })();
const EN = LANG === "en";
const L = (de, en) => EN ? en : de;
const LOC = EN ? "en-US" : "de-DE";
// Statischer Text: data-en="..." ersetzt den Inhalt, data-en-placeholder / data-en-title die Attribute
function applyLang(root) {
  document.documentElement.lang = LANG;
  if (!EN) return;
  const r = root || document;
  r.querySelectorAll("[data-en]").forEach(e => { e.innerHTML = e.dataset.en; });
  r.querySelectorAll("[data-en-placeholder]").forEach(e => { e.placeholder = e.dataset.enPlaceholder; });
  r.querySelectorAll("[data-en-title]").forEach(e => { e.title = e.dataset.enTitle; });
  const t = document.querySelector("title"); if (t && t.dataset.en) t.textContent = t.dataset.en;
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt = (n, d = 0) => Number(n).toLocaleString(LOC, {maximumFractionDigits: d});
function fmtDiff(d) {
  if (!isFinite(d)) return "∞";
  const u = [["T", 1e12], ["G", 1e9], ["M", 1e6], ["k", 1e3]];
  for (const [s, v] of u) if (d >= v) return fmt(d / v, 2) + " " + s;
  return d >= 1 ? fmt(d, 2) : EN ? d.toExponential(2) : d.toExponential(2).replace(".", ",");
}
// 6.2e23 -> "6,2 · 10²³"
function fmtPow(x) {
  const e = Math.floor(Math.log10(x)), m = x / 10 ** e;
  const sup = String(e).split("").map(c => "⁰¹²³⁴⁵⁶⁷⁸⁹"[c]).join("");
  return fmt(m, 1) + " · 10" + sup;
}

// ---------- SHA-256 ----------
const K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
function sha256(bytes) {
  const l = bytes.length, n = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(n);
  m.set(bytes); m[l] = 0x80;
  const dv = new DataView(m.buffer); dv.setUint32(n - 4, l * 8); dv.setUint32(n - 8, Math.floor(l / 0x20000000));
  const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
  const W = new Uint32Array(64), r = (x, k) => (x >>> k) | (x << (32 - k));
  for (let o = 0; o < n; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = r(W[i-15], 7) ^ r(W[i-15], 18) ^ (W[i-15] >>> 3), s1 = r(W[i-2], 17) ^ r(W[i-2], 19) ^ (W[i-2] >>> 10);
      W[i] = (W[i-16] + s0 + W[i-7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
      const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32), ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i]);
  return out;
}
const dsha = b => sha256(sha256(b));
const fromHex = h => new Uint8Array((h || "").match(/../g)?.map(x => parseInt(x, 16)) || []);
const toHex = b => Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
const concat = (...a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const le32 = v => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0, true); return b; };
const zeroBits = hashHex => { let n = 0; for (const c of hashHex) { const v = parseInt(c, 16); if (v === 0) { n += 4; continue; } return n + Math.clz32(v) - 28; } return n; };

const MASK = 0x1fffe000;
const PARTS = [["version", 4, "c-ver", "Version"], ["prevhash", 32, "c-prev", L("Vorgänger", "Previous block")], ["merkle_root", 32, "c-mrk", "Merkle-Root"],
               ["ntime", 4, "c-time", L("Zeit", "Time")], ["nbits", 4, "c-bits", L("Ziel (nbits)", "Target (nbits)")], ["nonce", 4, "c-nonce", "Nonce"]];

// Header so bauen wie gateway/header.py (job = Antwort von api/job -> job)
function buildHeader(job, o = {}) {
  const en2 = o.en2 || "0".repeat(job.en2_size * 2);
  const coinbase = fromHex(job.cb1 + job.en1 + en2 + job.cb2);
  let m = dsha(coinbase);
  const txid = toHex(m.slice().reverse()), steps = [];
  for (const br of job.branches) { const left = m; m = dsha(concat(m, fromHex(br))); steps.push({left: toHex(left), right: br, result: toHex(m)}); }
  const version = ((parseInt(job.version, 16) & ~MASK) | ((o.vbits || 0) & MASK)) >>> 0;
  const ntime = o.ntime != null ? o.ntime : job.ntime, nonce = o.nonce || 0;
  const parts = [le32(version), fromHex(job.prevhash).reverse(), m, le32(ntime), fromHex(job.nbits).reverse(), le32(nonce)];
  const header = concat(...parts);
  const first = sha256(header), second = sha256(first), hash = toHex(second.slice().reverse());
  return {en2, coinbase: toHex(coinbase), txid, steps, root: toHex(m), version, ntime, nonce,
          parts: parts.map((p, i) => ({name: PARTS[i][0], hex: toHex(p)})), header: toHex(header), hash, zb: zeroBits(hash)};
}
function targetFromBits(bits) {
  const b = parseInt(bits, 16), e = b >>> 24, m = BigInt(b & 0xffffff);
  return (e >= 3 ? m << BigInt(8 * (e - 3)) : m >> BigInt(8 * (3 - e))).toString(16).padStart(64, "0");
}

// ---------- Abzeichen ----------
const BADGES = [
  // Lernpfad
  {id: "l-header", icon: "🧱", name: L("Header-Kenner", "Header expert"), how: L("Lektion „Der Block-Header“ abgeschlossen", "Finished the lesson “The block header”")},
  {id: "l-nonce", icon: "🎲", name: L("Nonce-Dreher", "Nonce spinner"), how: L("Lektion „Nonce und Hash“ abgeschlossen", "Finished the lesson “Nonce and hash”")},
  {id: "l-version", icon: "🎚️", name: L("Version Rolling verstanden", "Version rolling understood"), how: L("Lektion „Versionsbits“ abgeschlossen", "Finished the lesson “Version bits”")},
  {id: "l-coinbase", icon: "🪙", name: L("Coinbase-Bauer", "Coinbase builder"), how: L("Lektion „Coinbase und extranonce“ abgeschlossen", "Finished the lesson “Coinbase and extranonce”")},
  {id: "l-merkle", icon: "🌳", name: L("Merkle-Root selbst nachgerechnet", "Computed a Merkle root yourself"), how: L("Lektion „Merkle-Baum“ abgeschlossen", "Finished the lesson “Merkle tree”")},
  {id: "l-time", icon: "⏱️", name: L("Zeitwächter", "Timekeeper"), how: L("Lektion „Die Zeit im Header“ abgeschlossen", "Finished the lesson “Time in the header”")},
  {id: "l-target", icon: "🎯", name: L("Ziel-Versteher", "Target master"), how: L("Lektion „Schwierigkeit und Ziel“ abgeschlossen", "Finished the lesson “Difficulty and target”")},
  {id: "l-submit", icon: "📦", name: L("Block-Einreicher", "Block submitter"), how: L("Lektion „Einen Block einreichen“ abgeschlossen", "Finished the lesson “Submitting a block”")},
  {id: "l-all", icon: "🎓", name: L("Mining verstanden", "Mining understood"), how: L("Alle Lektionen abgeschlossen", "Finished all lessons")},
  // Werkbank
  {id: "w-first", icon: "👆", name: L("Erster Hash", "First hash"), how: L("Den ersten Hash in der Werkbank berechnet", "Computed your first hash on the workbench")},
  {id: "w-verified", icon: "🔍", name: L("Nachgeprüft", "Verified"), how: L("Dein Gerät hat einen Hash selbst nachgerechnet", "Your device recomputed a hash itself")},
  {id: "w-version", icon: "🔀", name: L("Bit umgelegt", "Bit flipped"), how: L("Mit umgelegtem Versionsbit gehasht", "Hashed with a flipped version bit")},
  {id: "w-en2", icon: "🔁", name: L("Neue Coinbase", "New coinbase"), how: L("Mit veränderter extranonce2 gehasht", "Hashed with a changed extranonce2")},
  {id: "w-template", icon: "🆕", name: L("Vorlagenwechsel erlebt", "Saw a new template"), how: L("Einen neuen Block im Netz miterlebt", "Witnessed a new block on the network")},
  {id: "z4", icon: "4️⃣", name: L("4 Null-Bits", "4 zero bits"), how: L("Ein Hash mit mindestens 4 Null-Bits (etwa jeder 16.)", "A hash with at least 4 zero bits (about 1 in 16)")},
  {id: "z6", icon: "6️⃣", name: L("6 Null-Bits", "6 zero bits"), how: L("Ein Hash mit mindestens 6 Null-Bits (etwa jeder 64.)", "A hash with at least 6 zero bits (about 1 in 64)")},
  {id: "z8", icon: "8️⃣", name: L("8 Null-Bits", "8 zero bits"), how: L("Ein Hash mit mindestens 8 Null-Bits (etwa jeder 256.)", "A hash with at least 8 zero bits (about 1 in 256)")},
  {id: "z10", icon: "🔟", name: L("10 Null-Bits", "10 zero bits"), how: L("Ein Hash mit mindestens 10 Null-Bits (etwa jeder 1.024.)", "A hash with at least 10 zero bits (about 1 in 1,024)")},
  {id: "z12", icon: "💎", name: L("12 Null-Bits", "12 zero bits"), how: L("Ein Hash mit mindestens 12 Null-Bits (etwa jeder 4.096.)", "A hash with at least 12 zero bits (about 1 in 4,096)")},
  {id: "h100", icon: "💯", name: L("100 Hashes", "100 hashes"), how: L("100 Hashes berechnet", "Computed 100 hashes")},
  {id: "h1000", icon: "🏋️", name: L("1.000 Hashes", "1,000 hashes"), how: L("1.000 Hashes berechnet", "Computed 1,000 hashes")},
];
const badges = {
  all() { return store.get("bph-badges", {}); },
  has(id) { return !!this.all()[id]; },
  award(id) {
    const b = this.all();
    if (b[id]) return false;
    b[id] = Date.now(); store.set("bph-badges", b);
    const d = BADGES.find(x => x.id === id);
    if (d) toast(d.icon + L(" Abzeichen: <b>", " Badge: <b>") + esc(d.name) + "</b>");
    return true;
  },
  // nach jedem Hash in der Werkbank
  afterHash(r, count, extra) {
    this.award("w-first");
    if (extra.verified) this.award("w-verified");
    if (extra.vbits) this.award("w-version");
    if (extra.en2changed) this.award("w-en2");
    for (const z of [4, 6, 8, 10, 12]) if (r.zero_bits >= z) this.award("z" + z);
    if (count >= 100) this.award("h100");
    if (count >= 1000) this.award("h1000");
  }
};

let toastBox;
function toast(html) {
  if (!toastBox) {
    toastBox = document.createElement("div");
    toastBox.style.cssText = "position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:50;display:flex;flex-direction:column;gap:6px;align-items:center;pointer-events:none";
    document.body.appendChild(toastBox);
  }
  const t = document.createElement("div");
  t.innerHTML = html;
  t.style.cssText = "background:#1d1b18;color:#fff;padding:10px 16px;border-radius:999px;box-shadow:0 4px 16px #0004;font-size:.95rem;transition:opacity .4s";
  toastBox.appendChild(t);
  setTimeout(() => { t.style.opacity = "0"; setTimeout(() => t.remove(), 500); }, 4000);
}

// ---------- Verzahnung Werkbank <-> Lernpfad ----------
// Welche Lektion welches Feld der Werkbank freischaltet.
const UNLOCKS = {version: {field: "f-ver", name: L("Versionsbits", "Version bits")}, coinbase: {field: "f-en2", name: "extranonce2"}, time: {field: "f-time", name: L("Zeit (ntime)", "Time (ntime)")}};
const LESSON_NAMES = EN ? {header: "The block header", nonce: "Nonce and hash", version: "Version bits", coinbase: "Coinbase and extranonce",
                           merkle: "Merkle tree", time: "Time in the header", target: "Difficulty and target", submit: "Submitting a block"}
  : {header: "Der Block-Header", nonce: "Nonce und Hash", version: "Versionsbits", coinbase: "Coinbase und extranonce",
     merkle: "Merkle-Baum", time: "Die Zeit im Header", target: "Schwierigkeit und Ziel", submit: "Einen Block einreichen"};
const LESSON_NO = {header: 1, nonce: 2, version: 3, coinbase: 4, merkle: 5, time: 6, target: 7, submit: 8};
const progress = {
  seen() { return store.get("bph-seen", {}); },
  // Film bis zum Ende gesehen oder Aufgabe geloest
  lessonSeen(id) { return !!this.seen()[id] || badges.has("l-" + id); },
  markSeen(id) {
    const s = this.seen(); if (s[id]) return false;
    s[id] = Date.now(); store.set("bph-seen", s);
    if (UNLOCKS[id] && !this.expert()) toast(L("🔓 Freigeschaltet: <b>", "🔓 Unlocked: <b>") + esc(UNLOCKS[id].name) + L("</b> in der Werkbank", "</b> on the workbench"));
    return true;
  },
  expert() { return store.get("bph-expert", false); },
  setExpert(v) { store.set("bph-expert", !!v); },
  unlocked(lesson) { return this.expert() || this.lessonSeen(lesson); },
  hintsOff() { return store.get("bph-hints-off", false); },
  setHintsOff(v) { store.set("bph-hints-off", !!v); },
  hintDone(id) { return !!store.get("bph-hints", {})[id]; },
  setHintDone(id) { const h = store.get("bph-hints", {}); h[id] = Date.now(); store.set("bph-hints", h); }
};

// ---------- Einstellungen ----------
const settings = {
  nick() { return store.get("bph-nick", ""); },
  vibrate() { return store.get("bph-vibrate", true); },
  verify() { return store.get("bph-verify", true); },
  sound() { return store.get("bph-sound-fx", true); },
};
function buzz(pattern) { if (settings.vibrate() && navigator.vibrate) try { navigator.vibrate(pattern); } catch (e) {} }

// ---------- Verlauf ----------
function loadHist() {
  const h = store.get("bph-hist", {count: 0, best: null, rows: []});
  if (!h.dist) { h.dist = {}; for (const r of h.rows) h.dist[r.zb] = (h.dist[r.zb] || 0) + 1; h.distCount = h.rows.length; }
  return h;
}

// ---------- Navigation oben auf allen Seiten ----------
function navBar(active) {
  const st = document.createElement("style");
  st.textContent = ".nav{display:flex;gap:4px;margin:0 0 12px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:4px}" +
    ".nav a{flex:1;text-align:center;text-decoration:none;color:var(--mute);padding:7px 2px;border-radius:8px;font-size:.85rem;line-height:1.2}" +
    ".nav a span{display:block;font-size:1.15rem}.nav a.on{background:var(--accent);color:#fff;font-weight:700}";
  document.head.appendChild(st);
  const items = [["./", "🛠️", L("Werkbank", "Workbench"), "werkbank"], ["lernen.html", "🎬", L("Lernen", "Learn"), "lernen"], ["netz.html", "🌐", L("Netzwerk", "Network"), "netz"], ["du.html", "👤", L("Du", "You"), "du"]];
  const n = document.createElement("nav"); n.className = "nav";
  n.innerHTML = items.map(([h, i, t, k]) => '<a href="' + h + '"' + (k === active ? ' class="on"' : "") + "><span>" + i + "</span>" + t + "</a>").join("");
  document.querySelector("main").prepend(n);
}

// ---------- Toene (WebAudio, ohne Dateien) ----------
let _ac = null;
function tone(freq, ms = 60, vol = .06, type = "sine") {
  if (!settings.sound()) return;
  try {
    _ac = _ac || new (window.AudioContext || window.webkitAudioContext)();
    const o = _ac.createOscillator(), g = _ac.createGain(), t = _ac.currentTime;
    o.type = type; o.frequency.value = freq; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + ms / 1000);
    o.connect(g).connect(_ac.destination); o.start(t); o.stop(t + ms / 1000 + .02);
  } catch (e) {}
}
function fanfare() { [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 180, .07, "triangle"), i * 110)); }

// ---------- Konfetti ----------
function confetti(n = 120) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const c = document.createElement("canvas"), W = c.width = innerWidth, H = c.height = innerHeight, g = c.getContext("2d");
  c.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:60";
  document.body.appendChild(c);
  const cols = ["#e8850c", "#4ccb7e", "#4cc3e6", "#ff6fa8", "#b39dff", "#ffd34d"];
  const ps = Array.from({length: n}, () => ({x: W / 2 + (Math.random() - .5) * 80, y: H * .45, vx: (Math.random() - .5) * 14, vy: -Math.random() * 14 - 4,
    r: Math.random() * 6 + 4, c: cols[Math.floor(Math.random() * cols.length)], a: Math.random() * 6, va: (Math.random() - .5) * .4}));
  let t0 = performance.now();
  (function f(t) {
    g.clearRect(0, 0, W, H);
    for (const p of ps) { p.vy += .35; p.x += p.vx; p.y += p.vy; p.a += p.va; g.save(); g.translate(p.x, p.y); g.rotate(p.a); g.fillStyle = p.c; g.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); g.restore(); }
    if (t - t0 < 2600) requestAnimationFrame(f); else c.remove();
  })(t0);
}

// ---------- Stufen: steigen mit dem Lernen, nicht mit Glueck ----------
const LEVELS = EN ? [[0, "Curious"], [3, "Hash apprentice"], [8, "Header builder"], [14, "Merkle gardener"], [21, "Nonce pro"], [28, "Mining expert"], [36, "Master of the workbench"]]
  : [[0, "Neugierig"], [3, "Hash-Lehrling"], [8, "Header-Bauer"], [14, "Merkle-Gärtner"], [21, "Nonce-Profi"], [28, "Mining-Versteher"], [36, "Meister der Werkbank"]];
function level() {
  const b = badges.all(), lessons = Object.keys(b).filter(k => k.startsWith("l-") && k !== "l-all").length;
  const daily = store.get("bph-daily-done", 0);
  const pts = lessons * 3 + Object.keys(b).length + Math.min(daily, 14);
  let i = 0; while (i + 1 < LEVELS.length && pts >= LEVELS[i + 1][0]) i++;
  const next = LEVELS[i + 1];
  return {n: i + 1, name: LEVELS[i][1], pts, next: next ? next[0] : null, nextName: next ? next[1] : null, from: LEVELS[i][0]};
}
const today = () => new Date().toLocaleDateString("sv-SE");   // JJJJ-MM-TT, lokale Zeit

applyLang();
