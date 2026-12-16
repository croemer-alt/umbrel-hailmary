"use strict";
/* Robo-Stadt Server: hält die gemeinsame Welt am Leben, speichert sie und liefert die 3D-Seite aus. */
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
function botByKey(req) {
  const k = req.headers["x-robot-key"]; if (!k || String(k).length < 20) return null;
  const h = sha(k); const W = sim.getWorld();
  for (const id in W.robots) if (W.robots[id].keyHash === h) return W.robots[id];
  return null;
}
function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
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
  const me = botByKey(req);

  if (req.method === "GET" && p === "/api/state") {
    if (me) { spielzeit(me); me.ownerSeen = Date.now(); }
    return send(res, 200, { world: sim.publicView(me ? me.id : null), me: me ? sim.privateView(me) : null, setup: { admin: config.hasAdmin(), ai: !!config.get().apiKey }, free: Object.keys(W.robots).length < sim.HOMESLOTS.length });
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
    return send(res, 200, { key, id: b.id });
  }
  if (p.startsWith("/api/admin/")) return adminApi(req, res, p, body);
  if (!me) return send(res, 401, { error: "Kein Roboter zu diesem Schlüssel." });
  if (p === "/api/action") { sim.action(me, body); return send(res, 200, { me: sim.privateView(me) }); }
  if (p === "/api/talk") { const r = await sim.talkTo(me, body.text); return send(res, 200, { reply: r, me: sim.privateView(me) }); }
  if (p === "/api/rebuild") { sim.rebuildRobot(me, body.cfg, body.name, body.owner); return send(res, 200, { me: sim.privateView(me) }); }
  if (p === "/api/delete") { sim.deleteRobot(me.id); saveWorld(); return send(res, 200, { ok: true }); }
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
    const robots = Object.values(W.robots).map(b => ({ id: b.id, name: b.name, owner: b.owner || "", spiel: spielzeitInfo(b), since: b.createdAt, day: b.day, todayUsd: +((W.budget && W.budget.perBot && W.budget.perBot[b.id]) || 0).toFixed(4) }));
    return send(res, 200, { budget: brain.summary(W), robots, keyFromEnv: config.get().keyFromEnv, keySet: !!config.get().apiKey });
  }
  if (p === "/api/admin/config") { config.update(body); return send(res, 200, { ok: true, budget: brain.summary(W) }); }
  if (p === "/api/admin/remove") { if (W.robots[body.id]) { sim.deleteRobot(body.id); saveWorld(); } return send(res, 200, { ok: true }); }
  // Neuer Schlüssel für einen Roboter, wenn der Besitzer sich ausgesperrt hat. Der alte Schlüssel gilt danach nicht mehr.
  if (p === "/api/admin/newkey") {
    const b = W.robots[body.id]; if (!b) return send(res, 404, { error: "Roboter nicht gefunden." });
    const key = crypto.randomBytes(24).toString("base64url"); b.keyHash = sha(key); saveWorld();
    return send(res, 200, { ok: true, key, name: b.name });
  }
  if (p === "/api/admin/backup") { res.writeHead(200, { "Content-Type": "application/json", "Content-Disposition": "attachment; filename=robostadt-welt.json" }); return res.end(JSON.stringify(W)); }
  return send(res, 404, { error: "unbekannt" });
}

http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p === "/health") { res.writeHead(200); return res.end("ok"); }
  if (p.startsWith("/api/")) return api(req, res, p).catch(e => { console.error(e); send(res, 500, { error: "Serverfehler" }); });
  if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405); return res.end(); }
  serveStatic(req, res, p);
}).listen(PORT, () => console.log("Robo-Stadt läuft auf Port " + PORT));
