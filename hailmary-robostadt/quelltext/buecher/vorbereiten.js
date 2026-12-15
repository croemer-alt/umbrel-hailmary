"use strict";
/* Bereitet die gemeinfreien Klassiker (Project-Gutenberg-Textdateien) für das Bücherregal vor.
   Aufruf:  node vorbereiten.js <ordner-mit-den-rohtexten>
   Erwartet je Buch die Datei <rohordner>/<datei> (siehe katalog.js, Feld "datei").
   Schreibt ../../app/buecher/<id>.json: { id, passagen: ["…", …] }.
   Kopf, Fußzeilen, Lizenztext und Satzhinweise von Gutenberg werden entfernt,
   übrig bleibt nur der gemeinfreie Text selbst. */
const fs = require("fs");
const path = require("path");
const KATALOG = require("./katalog");

const ROH = process.argv[2];
if (!ROH) { console.error("Aufruf: node vorbereiten.js <rohordner>"); process.exit(1); }
const ZIEL = path.join(__dirname, "..", "..", "app", "buecher");
fs.mkdirSync(ZIEL, { recursive: true });

const ENDE = /^(\*\*\* ?END OF|End of (the )?Project Gutenberg|Ende dieses Projekt|\s*\[ Im folgenden werden|Anmerkungen zur Transkription\s*$|\s*\| Anmerkungen zur Transkription|\s*(Gedruckt in der|Druck von) )/;

// Fachbücher: „Druck von …“ ist dort meist Physik, kein Impressum.
const ENDE_FACH = /^(\*\*\* ?END OF|End of (the )?Project Gutenberg|Ende dieses Projekt)/;

const MARKE = /(^|[\s(»„"'–-])[_=~]([^_=~]{1,400}?)[_=~](?=$|[\s.,;:!?)«“"'–-])/gmu;

const MARKE2 = /(^|[\s(»„"'–-])[$^#*+]([^$^#*+]{1,200}?)[$^#*+](?=$|[\s.,;:!?)«“"'–-])/gmu;

function lesen(datei) {
  const buf = fs.readFileSync(path.join(ROH, datei));
  let t = buf.toString("utf8");
  if (t.includes("�")) t = buf.toString("latin1");   // alte Gutenberg-Dateien sind ISO-8859-1
  return t.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
}

function nteStelle(zeilen, text, n, ab) {
  let c = 0;
  for (let i = ab; i < zeilen.length; i++) if (zeilen[i].trim() === text && ++c === (n || 1)) return i;
  c = 0;
  for (let i = ab; i < zeilen.length; i++) if (zeilen[i].trim().startsWith(text) && ++c >= (n || 1)) return i;
  return -1;
}

function aufbereiten(b) {
  const zeilen = lesen(b.datei).split("\n");
  let s = zeilen.findIndex(z => /^\*\*\* ?START OF|\*END\*THE SMALL PRINT/.test(z));
  s = s < 0 ? 0 : s + 1;
  const a = nteStelle(zeilen, b.ab, b.abNr, s);
  if (a < 0) throw new Error(b.id + ": Anfang „" + b.ab + "“ nicht gefunden");
  let e = zeilen.length;
  for (let i = a + 1; i < zeilen.length; i++) {
    if ((b.fach ? ENDE_FACH : ENDE).test(zeilen[i]) || (b.bis && zeilen[i].trim().startsWith(b.bis))) { e = i; break; }
  }
  const text = zeilen.slice(a, e)
    .filter(z => !/^\s*\[(Illustration|Abbildung)[^\]]*\]?\s*$/i.test(z))
    .join("\n")
    .replace(/\[Illustration[^\]]*\]/gi, "")
    .replace(MARKE, "$1$2")                       // _gesperrt_, =fett=, ~Antiqua~
    .replace(b.fach ? MARKE2 : /(?!)/g, "$1$2")    // Fachbücher: $fett$, ^gesperrt^, #fett#, *Antiqua*
    .replace(b.fach && !b.sprache ? /[$^#~]/g : /(?!)/g, "")   // übrige Markierungen in deutschen Fachbüchern
    .replace(/(?<=[\p{L}.!?])[_=~]|[_=~](?=\p{L})/gu, "")   // übrige Satzzeichen-Markierungen
    .replace(/(\p{L})\s?--\s?/gu, "$1 – ")
    .replace(/[ \t]+$/gm, "");
  // Absätze
  const absaetze = text.split(/\n\s*\n/).map(p => {
    if (b.vers) return p.split("\n").map(z => z.replace(/^\s{0,6}/, "").replace(/\s+$/, "")).join("\n").trim();
    return p.split("\n").map(z => z.trim()).join(" ").replace(/\s{2,}/g, " ").trim();
  }).filter(p => p && !/^[\s*.·]+$/.test(p));
  // zu Leseabschnitten von etwa 700–1300 Zeichen bündeln
  const passagen = []; let cur = "";
  const ZIEL_LEN = 900, MAX = 1400;
  for (let p of absaetze) {
    while (p.length > MAX) {   // sehr lange Absätze an Satzgrenzen teilen
      let cut = p.lastIndexOf(". ", MAX); if (cut < 400) cut = p.lastIndexOf(" ", MAX);
      const teil = p.slice(0, cut + 1).trim(); p = p.slice(cut + 1).trim();
      if (cur && cur.length > 300) { passagen.push(cur); cur = ""; }
      passagen.push(cur ? cur + "\n\n" + teil : teil); cur = "";
    }
    if (cur && cur.length + p.length > MAX) { passagen.push(cur); cur = ""; }
    cur = cur ? cur + "\n\n" + p : p;
    if (cur.length >= ZIEL_LEN) { passagen.push(cur); cur = ""; }
  }
  if (cur) { if (passagen.length && cur.length < 250) passagen[passagen.length - 1] += "\n\n" + cur; else passagen.push(cur); }
  return passagen;
}

let gesamt = 0;
const NUR = process.argv.slice(3);   // optional: nur diese Bücher neu erzeugen
for (const b of KATALOG) {
  if (NUR.length && !NUR.includes(b.id)) continue;
  const passagen = aufbereiten(b);
  const out = JSON.stringify({ id: b.id, passagen });
  fs.writeFileSync(path.join(ZIEL, b.id + ".json"), out);
  gesamt += out.length;
  console.log(b.id.padEnd(14), String(passagen.length).padStart(4), "Abschnitte,", Math.round(out.length / 1024), "KB");
}
console.log("Zusammen", Math.round(gesamt / 1024), "KB");
