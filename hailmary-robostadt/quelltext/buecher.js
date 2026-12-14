"use strict";
/* Bücherregal: Katalog + Zugriff auf die Leseabschnitte (app/buecher/<id>.json, erzeugt von buecher/vorbereiten.js).
   Die Texte werden erst beim Lesen geladen und nur wenige Bücher gleichzeitig im Speicher gehalten. */
const fs = require("fs");
const path = require("path");
const KATALOG = require("./buecher/katalog").map(({ datei, ab, abNr, bis, vers, ...b }) => b);

const ORDNER = [process.env.BOOKS_DIR, path.join(__dirname, "buecher"), path.join(__dirname, "..", "app", "buecher")]
  .filter(Boolean).find(d => { try { return fs.statSync(path.join(d, "faust.json")).isFile(); } catch { return false; } });

const cache = new Map();
function passagen(id) {
  if (cache.has(id)) { const p = cache.get(id); cache.delete(id); cache.set(id, p); return p; }
  let p = [];
  try { p = JSON.parse(fs.readFileSync(path.join(ORDNER, id + ".json"), "utf8")).passagen || []; } catch { p = []; }
  cache.set(id, p);
  while (cache.size > 4) cache.delete(cache.keys().next().value);
  return p;
}
const buch = id => KATALOG.find(b => b.id === id) || null;
const laenge = id => passagen(id).length;
const abschnitt = (id, i) => passagen(id)[i] || "";
const verfuegbar = () => !!ORDNER && KATALOG.some(b => laenge(b.id) > 0);

/* Für den Vergleich, ob ein Zitat wirklich im Text steht: Leerraum, Anführungszeichen und Striche vereinheitlichen. */
const norm = s => String(s || "").replace(/[»«„“”"‚‘’'`]/g, "").replace(/[–—-]+/g, "-").replace(/\s+/g, " ").trim().toLowerCase();
function stehtDrin(zitat, text) { const z = norm(zitat); return z.length >= 12 && norm(text).includes(z); }

/* Sätze aus einem Abschnitt, die sich als Zitat eignen (für das Lesen ohne KI). */
function saetze(text) {
  const flach = String(text).replace(/\s*\n\s*/g, " ");
  return (flach.match(/[^.!?]+[.!?]+[«“"]?/g) || []).map(s => s.trim()).filter(s => s.length >= 35 && s.length <= 170 && !/[()\[\]]/.test(s) && !/^[A-ZÄÖÜ\s.]+$/.test(s) && !/^\S+( \S+)?:/.test(s));
}

module.exports = { KATALOG, buch, laenge, abschnitt, verfuegbar, stehtDrin, saetze };
