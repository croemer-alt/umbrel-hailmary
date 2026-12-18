"use strict";
/* Einstellungen: liegen in DATA_DIR/config.json und werden über die Einstellungsseite gepflegt.
   Umgebungsvariablen (z.B. in docker-compose.yml) haben Vorrang. */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const FILE = path.join(DATA_DIR, "config.json");
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { cfg = {}; }

function get() {
  return {
    apiKey: process.env.ANTHROPIC_API_KEY || cfg.apiKey || "",
    monthlyUsd: +(process.env.MONTHLY_BUDGET_USD || cfg.monthlyUsd || 40),
    model: process.env.CLAUDE_MODEL || cfg.model || "claude-haiku-5-5",
    // Für große Aufgaben (nachts nachdenken, Werke, Charakter, Wahlreden, Gebäudeideen), seit 1.31.0
    modelGross: process.env.CLAUDE_MODEL_GROSS || cfg.modelGross || "claude-sonnet-5-5",
    // Preise in US-Dollar pro 1 Mio. Tokens (Claude Haiku 5.5, Stand Nov. 2026)
    priceIn: +(process.env.PRICE_IN_PER_MTOK || cfg.priceIn || 0.10),
    priceOut: +(process.env.PRICE_OUT_PER_MTOK || cfg.priceOut || 0.50),
    // Websuche am Rechner der Bibliothek: etwa 10 $ pro 1000 Suchen, also 1 Cent je Suche
    priceSearch: +(process.env.PRICE_PER_SEARCH || cfg.priceSearch || 0.01),
    webSearch: process.env.WEB_SEARCH ? process.env.WEB_SEARCH !== "0" : cfg.webSearch !== false,
    searchesPerDay: Math.max(0, Math.min(5, +(process.env.SEARCHES_PER_DAY ?? cfg.searchesPerDay ?? 1))),
    keyFromEnv: !!process.env.ANTHROPIC_API_KEY,
  };
}
function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}
const hash = (pw, salt) => crypto.scryptSync(String(pw), salt, 32).toString("hex");
function hasAdmin() { return !!cfg.adminHash; }
function setAdmin(pw) { const salt = crypto.randomBytes(12).toString("hex"); cfg.adminSalt = salt; cfg.adminHash = hash(pw, salt); save(); }
function checkAdmin(pw) {
  if (!cfg.adminHash || !pw) return false;
  const a = Buffer.from(hash(pw, cfg.adminSalt), "hex"), b = Buffer.from(cfg.adminHash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function update(o) {
  if (typeof o.apiKey === "string") cfg.apiKey = o.apiKey.trim();
  if (o.monthlyUsd !== undefined && isFinite(+o.monthlyUsd) && +o.monthlyUsd >= 0) cfg.monthlyUsd = +o.monthlyUsd;
  if (typeof o.webSearch === "boolean") cfg.webSearch = o.webSearch;
  if (o.searchesPerDay !== undefined && isFinite(+o.searchesPerDay)) cfg.searchesPerDay = Math.max(0, Math.min(5, Math.round(+o.searchesPerDay)));
  if (typeof o.model === "string" && /^claude-[a-z0-9.-]{3,40}$/.test(o.model.trim())) cfg.model = o.model.trim();
  if (typeof o.modelGross === "string" && /^claude-[a-z0-9.-]{3,40}$/.test(o.modelGross.trim())) cfg.modelGross = o.modelGross.trim();
  save();
}
module.exports = { get, update, hasAdmin, setAdmin, checkAdmin, DATA_DIR };
