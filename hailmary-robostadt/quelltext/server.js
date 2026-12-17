"use strict";
/* Small Souls (früher Robo-Stadt) Server: hält die gemeinsame Welt am Leben, speichert sie und liefert die 3D-Seite aus. */
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const config = require("./config");
const brain = require("./brain");
const sim = require("./sim");

const PORT = +(process.env.PORT || 3800);
const DATA_DIR = config.DATA_DIR;
const WORLD_FILE = path.join(DATA_DIR, "world.json");
const PUBLIC_DIR = path.join(__dirname, "public");
try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(path.join(DATA_DIR, ".schreibtest"), "ok"); fs.unlinkSync(path.join(DATA_DIR, ".schreibtest")); }
catch (e) { console.error("FEHLER: Der Datenordner " + DATA_DIR + " ist nicht beschreibbar (" + e.code + "). Die Welt kann nicht gespeichert werden. Siehe Anleitung, Abschnitt Probleme."); process.exit(1); }

/* ---------- Welt laden ---------- */
function loadWorld() {
  for (const f of [WORLD_FILE, WORLD_FILE + ".bak"]) {
    try { const w = JSON.parse(fs.readFileSync(f, "utf8")); if (w && w.robots) { sim.setWorld(w); console.log("Welt geladen aus", path.basename(f), "–", Object.keys(w.robots).length, "Roboter"); return; } } catch {}
  }
  sim.newWorld(); console.log("Neue Welt angelegt");
}
loadWorld();
sim.syncClock();   // holt verpasste Zeit nach (max. 24 Std. werden simuliert)

/* ---------- Speichern ---------- */
let saving = false;
function saveWorld() {
  if (saving) return; saving = true;
  try {
    const json = JSON.stringify(sim.getWorld());
    const tmp = WORLD_FILE + ".tmp";
    fs.writeFileSync(tmp, json);
    if (fs.existsSync(WORLD_FILE)) fs.copyFileSync(WORLD_FILE, WORLD_FILE + ".bak");
    fs.renameSync(tmp, WORLD_FILE);
    // tägliche Sicherung, die letzten 7 Tage bleiben
    const day = new Date().toISOString().slice(0, 10);
    const bdir = path.join(DATA_DIR, "backups"); fs.mkdirSync(bdir, { recursive: true });
    const bf = path.join(bdir, "world-" + day + ".json");
    if (!fs.existsSync(bf)) { fs.writeFileSync(bf, json); fs.readdirSync(bdir).filter(f => f.startsWith("world-")).sort().slice(0, -7).forEach(f => fs.unlinkSync(path.join(bdir, f))); }
  } catch (e) { console.error("Speichern fehlgeschlagen:", e.message); }
  saving = false;
}

/* ---------- Takt: jede Sekunde bewegen, jede Minute leben ---------- */
let last = Date.now();
setInterval(() => {
  const now = Date.now(); const dt = Math.min(5, (now - last) / 1000); last = now;
  try { sim.syncClock(); sim.worldSecond(dt); } catch (e) { console.error("Fehler im Takt:", e); }
}, 1000);
setInterval(saveWorld, 30000);
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { console.log("Beende – speichere Welt"); saveWorld(); process.exit(0); });

/* ---------- Hilfen ---------- */
const sha = s => crypto.createHash("sha256").update(String(s)).digest("hex");
/* Zugang (seit 1.20.0): Schlüssel kommt per Kopfzeile (aus dem Browser-Speicher) oder per Cookie.
   Ein Roboter kann mehrere gültige Schlüssel haben (keyHash + keyHashes), z. B. Handy und PC. */
const COOKIE = "robostadt_key";
function cookieKey(req) {
  const c = req.headers.cookie || ""; const m = c.match(/(?:^|;\s*)robostadt_key=([A-Za-z0-9_-]{20,})/);
  return m ? m[1] : null;
}
function botForKey(k) {
  if (!k || String(k).length < 20) return null;
  const h = sha(k); const W = sim.getWorld();
  for (const id in W.robots) { const b = W.robots[id]; if (b.keyHash === h || (b.keyHashes && b.keyHashes.includes(h))) return b; }
  return null;
}
// Liefert {bot, key, sent, via}: sent = ob überhaupt ein Schlüssel mitkam
function auth(req) {
  const hk = req.headers["x-robot-key"], ck = cookieKey(req);
  let b = botForKey(hk); if (b) return { bot: b, key: String(hk), sent: true, via: "header" };
  b = botForKey(ck); if (b) return { bot: b, key: ck, sent: true, via: "cookie" };
  return { bot: null, key: null, sent: !!(hk || ck), via: null };
}
function addKey(b, key) {
  const h = sha(key); if (b.keyHash === h) return;
  b.keyHashes = (b.keyHashes || []).filter(x => x !== h); b.keyHashes.push(h);
  if (b.keyHashes.length > 12) b.keyHashes = b.keyHashes.slice(-12);
}
const keyCookie = key => COOKIE + "=" + key + "; Path=/; Max-Age=34560000; HttpOnly; SameSite=Lax";
const clearCookie = () => COOKIE + "=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax";
// Wiederherstellungs-PIN: nur als gesalzener Hash gespeichert, Fehlversuche begrenzt
const pinHash = (pin, salt) => crypto.scryptSync(String(pin), salt, 32).toString("hex");
const pinFails = new Map();   // id -> {n, until}
function send(res, code, obj, cookie) {
  const body = JSON.stringify(obj);
  const h = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }; if (cookie) h["Set-Cookie"] = cookie;
  res.writeHead(code, h);
  res.end(body);
}
function readBody(req) {
  return new Promise((ok, fail) => {
    let n = 0; const chunks = [];
    req.on("data", c => { n += c.length; if (n > 65536) { fail(new Error("zu groß")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { ok(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch { ok({}); } });
    req.on("error", fail);
  });
}
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json" };
function serveStatic(req, res, p) {
  if (p === "/") p = "/index.html";
  const f = path.normalize(path.join(PUBLIC_DIR, p));
  if (!f.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (err, data) => {
    if (err) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("Nicht gefunden"); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream", "Cache-Control": p.startsWith("/vendor/") ? "public, max-age=604800" : "no-cache" });
    res.end(data);
  });
}
const isAdmin = req => config.checkAdmin(req.headers["x-admin-password"]);

/* ---------- Spielzeit: wie lange der Mensch seinem Roboter zuschaut (seit 1.16.0) ----------
   Die Seite fragt alle 1,5 s nach, solange sie sichtbar ist. Lücken bis 60 s zählen als „im Spiel“. */
const tagHeute = () => new Date().toLocaleDateString("sv-SE", { timeZone: process.env.TZ || "Europe/Berlin" });
function spielzeit(b) {
  const now = Date.now(), gap = now - (b.ownerSeen || 0);
  const z = b.spielzeit || (b.spielzeit = { gesamt: 0, tage: {}, seit: now });
  if (gap > 0 && gap <= 60000) {
    const s = gap / 1000, t = tagHeute();
    z.gesamt += s; z.tage[t] = (z.tage[t] || 0) + s;
    const keys = Object.keys(z.tage).sort(); if (keys.length > 14) for (const k of keys.slice(0, keys.length - 14)) delete z.tage[k];
  }
}
function spielzeitInfo(b) {
  const z = b.spielzeit || { gesamt: 0, tage: {} }, heute = tagHeute();
  let woche = 0; for (let i = 0; i < 7; i++) { const d = new Date(Date.now() - i * 86400000).toLocaleDateString("sv-SE", { timeZone: process.env.TZ || "Europe/Berlin" }); woche += z.tage[d] || 0; }
  return { heuteMin: Math.round((z.tage[heute] || 0) / 60), wocheMin: Math.round(woche / 60), gesamtMin: Math.round(z.gesamt / 60), erfasstSeit: z.seit || null, zuletzt: b.ownerSeen || null, online: Date.now() - (b.ownerSeen || 0) < 30000 };
}

/* ---------- API ---------- */
async function api(req, res, p) {
  const W = sim.getWorld();
  const A = auth(req), me = A.bot;

  if (req.method === "GET" && p === "/api/state") {
    if (me) { spielzeit(me); me.ownerSeen = Date.now(); }
    // keyStatus: "ok" | "unknown" (Schlüssel kam mit, passt aber zu keinem Roboter) | "none"
    // key wird mitgeschickt, wenn der Browser-Speicher ihn nicht hatte (Cookie half) – so füllt die Seite ihn wieder auf.
    const o = { world: sim.publicView(me ? me.id : null), me: me ? sim.privateView(me) : null, keyStatus: me ? "ok" : A.sent ? "unknown" : "none", setup: { admin: config.hasAdmin(), ai: !!config.get().apiKey }, free: Object.keys(W.robots).length < sim.HOMESLOTS.length };
    if (me && A.via === "cookie") o.key = A.key;
    return send(res, 200, o, me && cookieKey(req) !== A.key ? keyCookie(A.key) : null);
  }
  if (req.method === "GET" && p.startsWith("/api/works/")) {
    const b = W.robots[p.slice(11)]; if (!b) return send(res, 404, { error: "unbekannt" });
    return send(res, 200, me && me.id === b.id ? { works: b.works, skizzen: b.skizzen || [] } : { works: sim.publicWorks(b) });
  }
  if (req.method !== "POST") return send(res, 404, { error: "unbekannt" });
  let body; try { body = await readBody(req); } catch { return send(res, 413, { error: "zu groß" }); }

  if (p === "/api/create") {
    if (me) return send(res, 400, { error: "Du hast schon einen Roboter." });
    const key = crypto.randomBytes(24).toString("base64url");
    const b = sim.createRobot(body.cfg, body.name, sha(key), body.owner);
    if (!b) return send(res, 409, { error: "Die Stadt ist voll (alle " + sim.HOMESLOTS.length + " Häuser belegt)." });
    saveWorld();
    return send(res, 200, { key, id: b.id }, keyCookie(key));
  }
  // Prüft eine Liste gemerkter Schlüssel und nennt den ersten, der noch zu einem Roboter gehört
  if (p === "/api/check") {
    const keys = Array.isArray(body.keys) ? body.keys.slice(0, 12) : [];
    for (const k of keys) { const b = botForKey(k); if (b) return send(res, 200, { key: String(k), name: b.name }, keyCookie(String(k))); }
    return send(res, 200, { key: null });
  }
  // Zugang wiederherstellen mit Roboter + PIN (auf neuem Gerät, anderem Browser, gelöschtem Speicher)
  if (p === "/api/recover") {
    const b = W.robots[body.id]; if (!b) return send(res, 404, { error: "Diesen Roboter gibt es nicht." });
    if (!b.pin) return send(res, 400, { error: "Für " + b.name + " ist noch keine PIN festgelegt. Frag den Betreiber der Stadt nach einem neuen Link (Einstellungen → Neuer Link)." });
    const f = pinFails.get(b.id) || { n: 0, until: 0 };
    if (f.until > Date.now()) return send(res, 429, { error: "Zu viele falsche Versuche. Bitte in " + Math.ceil((f.until - Date.now()) / 60000) + " Minuten nochmal." });
    if (pinHash(body.pin, b.pin.salt) !== b.pin.hash) {
      f.n++; if (f.n >= 5) { f.n = 0; f.until = Date.now() + 15 * 60000; } pinFails.set(b.id, f);
      return send(res, 401, { error: "Die PIN stimmt nicht." });
    }
    pinFails.delete(b.id);
    const key = crypto.randomBytes(24).toString("base64url"); addKey(b, key); saveWorld();
    return send(res, 200, { key, name: b.name }, keyCookie(key));
  }
  if (p.startsWith("/api/admin/")) return adminApi(req, res, p, body);
  if (!me) return send(res, 401, { error: "Kein Roboter zu diesem Schlüssel." });
  if (p === "/api/action") { sim.action(me, body); return send(res, 200, { me: sim.privateView(me) }); }
  if (p === "/api/talk") { const r = await sim.talkTo(me, body.text); return send(res, 200, { reply: r, me: sim.privateView(me) }); }
  if (p === "/api/rebuild") { sim.rebuildRobot(me, body.cfg, body.name, body.owner); return send(res, 200, { me: sim.privateView(me) }); }
  if (p === "/api/pin") {
    const pin = String(body.pin || "").trim();
    if (pin.length < 4 || pin.length > 20) return send(res, 400, { error: "Die PIN braucht 4 bis 20 Zeichen." });
    const salt = crypto.randomBytes(12).toString("hex"); me.pin = { salt, hash: pinHash(pin, salt), seit: Date.now() }; saveWorld();
    return send(res, 200, { ok: true, me: sim.privateView(me) });
  }
  if (p === "/api/delete") { sim.deleteRobot(me.id); saveWorld(); return send(res, 200, { ok: true }, clearCookie()); }
  return send(res, 404, { error: "unbekannt" });
}

function adminApi(req, res, p, body) {
  const W = sim.getWorld();
  if (p === "/api/admin/setup") {
    if (config.hasAdmin()) return send(res, 400, { error: "Ist schon eingerichtet." });
    if (!body.password || String(body.password).length < 6) return send(res, 400, { error: "Passwort bitte mit mindestens 6 Zeichen." });
    config.setAdmin(body.password);
    return send(res, 200, { ok: true });
  }
  if (!isAdmin(req)) return send(res, 401, { error: "Falsches Passwort." });
  if (p === "/api/admin/info") {
    const robots = Object.values(W.robots).map(b => ({ id: b.id, name: b.name, owner: b.owner || "", pin: !!b.pin, spiel: spielzeitInfo(b), since: b.createdAt, day: b.day, todayUsd: +((W.budget && W.budget.perBot && W.budget.perBot[b.id]) || 0).toFixed(4) }));
    return send(res, 200, { budget: brain.summary(W), robots, keyFromEnv: config.get().keyFromEnv, keySet: !!config.get().apiKey });
  }
  if (p === "/api/admin/config") { config.update(body); return send(res, 200, { ok: true, budget: brain.summary(W) }); }
  if (p === "/api/admin/remove") { if (W.robots[body.id]) { sim.deleteRobot(body.id); saveWorld(); } return send(res, 200, { ok: true }); }
  // Neuer Schlüssel für einen Roboter, wenn der Besitzer sich ausgesperrt hat. Seit 1.20.0 bleiben die alten Schlüssel gültig (andere Geräte fliegen nicht raus).
  if (p === "/api/admin/newkey") {
    const b = W.robots[body.id]; if (!b) return send(res, 404, { error: "Roboter nicht gefunden." });
    const key = crypto.randomBytes(24).toString("base64url"); addKey(b, key); saveWorld();
    return send(res, 200, { ok: true, key, name: b.name });
  }
  if (p === "/api/admin/backup") { res.writeHead(200, { "Content-Type": "application/json", "Content-Disposition": "attachment; filename=smallsouls-welt.json" }); return res.end(JSON.stringify(W)); }
  return send(res, 404, { error: "unbekannt" });
}

http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p === "/health") { res.writeHead(200); return res.end("ok"); }
  if (p.startsWith("/api/")) return api(req, res, p).catch(e => { console.error(e); send(res, 500, { error: "Serverfehler" }); });
  if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405); return res.end(); }
  serveStatic(req, res, p);
}).listen(PORT, () => console.log("Small Souls läuft auf Port " + PORT));
