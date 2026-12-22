"use strict";
/* Gehirn: Claude über die Anthropic-API, mit Monatsgrenze und Tagesbudget pro Roboter.
   Ist das Budget aufgebraucht (oder kein Schlüssel hinterlegt), lebt der Roboter nach seinen Regeln weiter. */
const Anthropic = require("@anthropic-ai/sdk");
const config = require("./config");

const TZ = process.env.TZ || "Europe/Berlin";
const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const today = () => DAY.format(new Date());               // "2026-12-13"
const thisMonth = () => today().slice(0, 7);              // "2026-12"
function daysLeftInMonth() {
  const [y, m, d] = today().split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return last - d + 1;                                     // inkl. heute
}

let client = null, clientKey = "";
let pauseUntil = 0;           // nach Fehlern kurz nicht fragen
let lastError = "";
let lastErrorAt = 0;

function getClient() {
  const key = config.get().apiKey;
  if (!key) return null;
  if (!client || clientKey !== key) { client = new Anthropic({ apiKey: key, maxRetries: 1, timeout: 45000 }); clientKey = key; }
  return client;
}

function ledger(W) {
  const b = W.budget || (W.budget = {});
  if (b.month !== thisMonth()) { b.month = thisMonth(); b.spent = 0; b.calls = 0; b.date = ""; }
  if (b.date !== today()) { b.date = today(); b.spentBeforeToday = b.spent || 0; b.perBot = {}; b.notified = {}; }
  b.spent = b.spent || 0; b.calls = b.calls || 0; b.perBot = b.perBot || {}; b.notified = b.notified || {};
  if (!b.perModel || b.perModelMonth !== b.month) { b.perModel = {}; b.perKind = {}; b.perModelMonth = b.month; }
  if (!b.rechner || b.rechner.month !== b.month) b.rechner = { month: b.month, ok: 0, fehl: 0, gruende: {}, letzte: [] };
  return b;
}

/* Tagesbudget pro Roboter: Was vom Monat noch übrig ist, gleichmäßig auf die restlichen Tage
   und auf alle Roboter verteilt. So reicht das Geld sicher bis zum Monatsende. */
function dailyAllowance(W) {
  const b = ledger(W);
  const monthly = config.get().monthlyUsd;
  const remaining = Math.max(0, monthly - (b.spentBeforeToday || 0));
  const bots = Math.max(1, Object.keys(W.robots || {}).length);
  return remaining / daysLeftInMonth() / bots;
}

function can(bot, W) {
  if (!config.get().apiKey || Date.now() < pauseUntil) return false;
  const b = ledger(W);
  if (b.spent >= config.get().monthlyUsd) return false;
  const used = b.perBot[bot.id] || 0;
  if (used < dailyAllowance(W)) return true;
  if (!b.notified[bot.id]) { b.notified[bot.id] = true; bot.diary && bot.diary.unshift({ t: "Tag " + bot.day, text: "Mein Denk-Budget für heute ist aufgebraucht. Bis morgen entscheide ich nach meinen Gefühlen und Regeln." }); }
  return false;
}

/* Für das Nachdenken im Schlaf gibt es eine kleine Reserve über dem Tagesbudget: Wer tagsüber viel geredet hat,
   soll trotzdem nachts seinen Tag sortieren können (Steckbrief, Vorsatz, Vermutungen über die Großen). */
/* Reserven über dem Tagesbudget (seit 1.36.0 auch für Gespräche mit dem eigenen Menschen): Das Nachdenken nachts
   und das Reden mit dem eigenen Menschen sollen nicht ausfallen, nur weil tagsüber viel entschieden wurde. */
const NACHT_RESERVE = 0.10, MENSCH_RESERVE = 0.08;
function canReserve(bot, W, reserve) {
  if (can(bot, W)) return true;
  if (!config.get().apiKey || Date.now() < pauseUntil) return false;
  const b = ledger(W);
  if (b.spent >= config.get().monthlyUsd) return false;
  return (b.perBot[bot.id] || 0) < dailyAllowance(W) + reserve;
}
const canNacht = (bot, W) => canReserve(bot, W, NACHT_RESERVE);
const canMensch = (bot, W) => canReserve(bot, W, MENSCH_RESERVE);

function status(bot, W) {
  const cfg = config.get();
  const b = ledger(W);
  const allowance = dailyAllowance(W);
  return {
    configured: !!cfg.apiKey,
    on: can(bot, W),
    todayUsd: +(b.perBot[bot.id] || 0).toFixed(4),
    allowanceUsd: +allowance.toFixed(4),
  };
}

function summary(W) {
  const cfg = config.get();
  const b = ledger(W);
  return {
    configured: !!cfg.apiKey, model: cfg.model, modelGross: cfg.modelGross, monthlyUsd: cfg.monthlyUsd,
    month: b.month, spentUsd: +b.spent.toFixed(4), calls: b.calls,
    allowancePerRobotUsd: +dailyAllowance(W).toFixed(4), daysLeft: daysLeftInMonth(),
    paused: Date.now() < pauseUntil, lastError, lastErrorAt,
    webSearch: !!cfg.webSearch, searchesPerDay: cfg.searchesPerDay, searches: b.searches || 0, searchPaused: Date.now() < searchPauseUntil,
    perModel: Object.fromEntries(Object.entries(b.perModel).map(([k, v]) => [k, { ...v, usd: +v.usd.toFixed(4) }])),
    perKind: Object.fromEntries(Object.entries(b.perKind).map(([k, v]) => [k, { ...v, usd: +v.usd.toFixed(4) }])),
    rechner: { ok: b.rechner.ok, fehl: b.rechner.fehl, gruende: b.rechner.gruende, letzte: b.rechner.letzte.slice(0, 5) },
  };
}

function parseJson(text) {
  const m = String(text || "").match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

const MAXTOK = { entscheiden: 2000, gespraech: 2000, werk: 6000, lesen: 2000, nacht: 4000, charakter: 4000, rede: 2000, idee: 2000 };

function merkeFehler(e, nurSuche) {
  if (nurSuche && e instanceof Anthropic.BadRequestError) {
    // z. B. Websuche im Anthropic-Konto nicht freigeschaltet: nur die Suche pausieren, nicht das ganze Gehirn
    lastError = "Websuche nicht möglich: " + String(e.message || "").slice(0, 100); searchPauseUntil = Date.now() + 6 * 3600000;
  }
  else if (e instanceof Anthropic.AuthenticationError) { lastError = "API-Schlüssel ungültig"; pauseUntil = Date.now() + 10 * 60000; }
  else if (e instanceof Anthropic.PermissionDeniedError) { lastError = "Kein Zugriff mit diesem Schlüssel"; pauseUntil = Date.now() + 10 * 60000; }
  else if (e instanceof Anthropic.RateLimitError) { lastError = "Zu viele Anfragen, kurze Pause"; pauseUntil = Date.now() + 60000; }
  else if (e instanceof Anthropic.APIStatusError) {
    const msg = String(e.message || "");
    if (/credit|balance|billing/i.test(msg)) { lastError = "API-Guthaben aufgebraucht"; pauseUntil = Date.now() + 60 * 60000; }
    else { lastError = "API-Fehler " + e.status; pauseUntil = Date.now() + 2 * 60000; }
  }
  else if (e instanceof Anthropic.APIConnectionError) { lastError = "Keine Verbindung zur API"; pauseUntil = Date.now() + 2 * 60000; }
  else { lastError = String(e.message || e).slice(0, 120); }
  lastErrorAt = Date.now();
}

/* Preise je Modell in $ pro 1 Mio. Tokens (offizielle Anthropic-Preise, Stand Dez. 2026):
   Eingabe, Ausgabe, Cache schreiben 5 Min., Cache schreiben 1 Std., Cache lesen. */
const PREISE = {
  "claude-haiku-5-5": { in: 0.10, out: 0.50, cw5: 0.125, cw1h: 0.20, cr: 0.01 },
  "claude-sonnet-5-5": { in: 2, out: 10, cw5: 2.5, cw1h: 4, cr: 0.10 },
};
function preis(model) {
  const cfg = config.get();
  if (PREISE[model]) { const p = { ...PREISE[model] }; if (model === cfg.model && process.env.PRICE_IN_PER_MTOK) p.in = cfg.priceIn; if (model === cfg.model && process.env.PRICE_OUT_PER_MTOK) p.out = cfg.priceOut; return p; }
  return { in: cfg.priceIn, out: cfg.priceOut, cw5: cfg.priceIn * 1.25, cw1h: cfg.priceIn * 2, cr: cfg.priceIn * 0.1 };
}
function buchen(bot, W, res, kind, model) {
  const cfg = config.get();
  const u = res.usage || {};
  const suchen = (u.server_tool_use && u.server_tool_use.web_search_requests) || 0;
  const p = preis(model || cfg.model), cc = u.cache_creation || {};
  const cw1h = cc.ephemeral_1h_input_tokens || 0, cw5 = cc.ephemeral_5m_input_tokens != null ? cc.ephemeral_5m_input_tokens : Math.max(0, (u.cache_creation_input_tokens || 0) - cw1h);
  const cr = u.cache_read_input_tokens || 0;
  const cost = ((u.input_tokens || 0) * p.in + (u.output_tokens || 0) * p.out + cw5 * p.cw5 + cw1h * p.cw1h + cr * p.cr) / 1e6 + suchen * cfg.priceSearch;
  const b = ledger(W);
  b.spent += cost; b.calls++; b.perBot[bot.id] = (b.perBot[bot.id] || 0) + cost;
  if (suchen) b.searches = (b.searches || 0) + suchen;
  // Verbrauch getrennt nach Modell und Art (seit 1.31.0), für die Admin-Seite
  const m = b.perModel[model || cfg.model] || (b.perModel[model || cfg.model] = { calls: 0, usd: 0, ein: 0, aus: 0, cacheLesen: 0, cacheSchreiben: 0 });
  m.calls++; m.usd += cost; m.ein += u.input_tokens || 0; m.aus += u.output_tokens || 0; m.cacheLesen += cr; m.cacheSchreiben += cw5 + cw1h;
  const k = b.perKind[kind || "?"] || (b.perKind[kind || "?"] = { calls: 0, usd: 0, model: model || cfg.model });
  k.calls++; k.usd += cost; k.model = model || cfg.model;
  return suchen;
}

/* Große Aufgaben denkt Sonnet, alles andere Haiku (seit 1.31.0). */
const GROSS = new Set(["werk", "charakter", "rede", "idee"]);   // Nachdenken nachts seit 1.36.0 wieder Haiku (Kosten)
const modellFuer = kind => GROSS.has(kind) ? config.get().modelGross : config.get().model;

/* Prompt-Caching (seit 1.31.0): Die Anfrage kommt in Teilen. Teil 1 (Rolle, Stadt, Regeln) ist für alle
   Roboter gleich, Teil 2 der Charakter des Roboters; beide bekommen eine Cache-Marke. Danach kommt
   alles Wechselnde. Haiku: Cache 5 Minuten (es fragt ständig jemand), Sonnet: 1 Stunde (selten gefragt). */
function anfrage(prompt, kind, model) {
  const cfg = config.get(), teile = typeof prompt === "string" ? { rest: prompt } : prompt;
  const cc = model === cfg.modelGross && model !== cfg.model ? { type: "ephemeral", ttl: "1h" } : { type: "ephemeral" };
  const system = [teile.fest, teile.charakter].filter(t => t && t.trim()).map(t => ({ type: "text", text: t, cache_control: cc }));
  const req = { model, max_tokens: MAXTOK[kind] || 2000, output_config: { effort: "low" }, messages: [{ role: "user", content: teile.rest || "" }] };
  if (system.length) req.system = system;
  // Haiku antwortet seit 1.36.0 ohne stilles Vorab-Denken: das waren ~1.200 Ausgabe-Tokens je Anfrage, ein gutes
  // Drittel der Haiku-Kosten. Haiku 5.5 erlaubt das bei Aufwand „low“ bis „high“.
  if (/^claude-haiku/.test(model)) req.thinking = { type: "disabled" };
  return req;
}
async function ask(bot, prompt, kind, W) {
  const c = getClient();
  if (!c) throw new Error("kein Schlüssel");
  const cfg = config.get();
  let model = modellFuer(kind), res;
  try { res = await c.messages.create(anfrage(prompt, kind, model)); }
  catch (e) {
    // Sonnet nicht erreichbar oder nicht freigeschaltet: dieselbe Frage einmal an Haiku
    if (model !== cfg.model && !(e instanceof Anthropic.AuthenticationError)) {
      model = cfg.model;
      try { res = await c.messages.create(anfrage(prompt, kind, model)); } catch (e2) { merkeFehler(e2); throw e2; }
    } else { merkeFehler(e); throw e; }
  }
  buchen(bot, W, res, kind, model);
  if (res.stop_reason === "refusal" && model !== cfg.model) {
    // Sicherheitsfilter hat bei Sonnet abgelehnt: einmal Haiku fragen statt gar nicht zu denken
    model = cfg.model;
    try { res = await c.messages.create(anfrage(prompt, kind, model)); } catch (e) { merkeFehler(e); throw e; }
    buchen(bot, W, res, kind, model);
  }
  if (res.stop_reason === "refusal") return null;
  const text = (res.content || []).filter(x => x.type === "text").map(x => x.text).join("\n");
  return parseJson(text);
}

/* Recherche am Rechner der Bibliothek: Claude mit der eingebauten Websuche.
   Kostet je Suche etwa 1 Cent extra, darum selten (siehe canSearch). */
let searchPauseUntil = 0;
function canSearch(bot, W) {
  const cfg = config.get();
  if (!cfg.webSearch || Date.now() < searchPauseUntil || !can(bot, W)) return false;
  const b = ledger(W);
  // Eine Recherche kostet grob 2–4 Cent; nur, wenn das Tagesbudget dafür sicher reicht
  return dailyAllowance(W) - (b.perBot[bot.id] || 0) >= 0.04;
}
async function research(bot, prompt, W, opts) {
  opts = opts || {};
  const pflicht = opts.pflicht || ["frage", "gelernt"];
  const c = getClient();
  if (!c) throw new Error("kein Schlüssel");
  const cfg = config.get();
  const messages = [{ role: "user", content: prompt }];
  const quellen = [], gesehen = new Set();
  let res = null, suchen = 0, fehler = "";
  for (let runde = 0; runde < 3; runde++) {
    try {
      res = await c.messages.create({
        model: cfg.model,
        max_tokens: 4000,
        output_config: { effort: "low" },
        tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 3 }],
        messages,
      });
    } catch (e) { merkeFehler(e, true); return rechnerZaehlen(W, bot, false, e instanceof Anthropic.APIConnectionError ? "verbindung" : e instanceof Anthropic.BadRequestError ? "gesperrt" : "fehler", lastError); }
    suchen += buchen(bot, W, res, opts.kind || "recherche", config.get().model);
    for (const blk of res.content || []) {
      if (blk.type !== "web_search_tool_result") continue;
      if (Array.isArray(blk.content)) {
        for (const r of blk.content) if (r.type === "web_search_result" && r.url && !gesehen.has(r.url)) { gesehen.add(r.url); quellen.push({ titel: String(r.title || r.url).slice(0, 120), url: String(r.url).slice(0, 300) }); }
      } else if (blk.content && blk.content.error_code) fehler = blk.content.error_code;
    }
    if (res.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: res.content });
  }
  if (fehler && !quellen.length) { lastError = "Websuche: " + fehler; lastErrorAt = Date.now(); }
  if (!res || res.stop_reason === "refusal") return rechnerZaehlen(W, bot, false, "nichts", "Antwort abgelehnt");
  // Die Antwort steht im Text nach dem letzten Suchergebnis
  const blks = res.content || [];
  let last = -1; blks.forEach((x, i) => { if (x.type !== "text") last = i; });
  let text = blks.slice(last + 1).filter(x => x.type === "text").map(x => x.text).join("");
  let j = parseJson(text);
  if (!j) j = parseJson(blks.filter(x => x.type === "text").map(x => x.text).join("\n"));
  if (!j || pflicht.some(k => !j[k])) return rechnerZaehlen(W, bot, false, fehler && !quellen.length ? "verbindung" : "nichts", fehler ? "Websuche: " + fehler : "keine brauchbare Antwort");
  rechnerZaehlen(W, bot, true);
  return { j, quellen: quellen.slice(0, 4), suchen };
}
/* Zähler für die Admin-Seite: Erfolge und Fehlschläge am Bibliotheksrechner, mit Grund. Gibt bei Fehlschlag {j:null, grund} zurück. */
function rechnerZaehlen(W, bot, ok, grund, text) {
  const r = ledger(W).rechner;
  if (ok) { r.ok++; return null; }
  r.fehl++; r.gruende[grund] = (r.gruende[grund] || 0) + 1;
  r.letzte.unshift({ zeit: Date.now(), name: bot && bot.name || "", grund, text: String(text || "").slice(0, 120) }); r.letzte = r.letzte.slice(0, 10);
  return { j: null, grund };
}
const sucheGesperrt = () => Date.now() < searchPauseUntil;

module.exports = { can, canNacht, canMensch, ask, status, summary, canSearch, research, sucheGesperrt };
