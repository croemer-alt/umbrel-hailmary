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
    configured: !!cfg.apiKey, model: cfg.model, monthlyUsd: cfg.monthlyUsd,
    month: b.month, spentUsd: +b.spent.toFixed(4), calls: b.calls,
    allowancePerRobotUsd: +dailyAllowance(W).toFixed(4), daysLeft: daysLeftInMonth(),
    paused: Date.now() < pauseUntil, lastError, lastErrorAt,
  };
}

function parseJson(text) {
  const m = String(text || "").match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

const MAXTOK = { entscheiden: 2000, gespraech: 2000, werk: 6000 };

async function ask(bot, prompt, kind, W) {
  const c = getClient();
  if (!c) throw new Error("kein Schlüssel");
  const cfg = config.get();
  let res;
  try {
    res = await c.messages.create({
      model: cfg.model,
      max_tokens: MAXTOK[kind] || 2000,
      output_config: { effort: "low" },
      messages: [{ role: "user", content: prompt }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) { lastError = "API-Schlüssel ungültig"; pauseUntil = Date.now() + 10 * 60000; }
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
    throw e;
  }
  const u = res.usage || {};
  const cost = ((u.input_tokens || 0) * cfg.priceIn + (u.output_tokens || 0) * cfg.priceOut) / 1e6;
  const b = ledger(W);
  b.spent += cost; b.calls++; b.perBot[bot.id] = (b.perBot[bot.id] || 0) + cost;
  if (res.stop_reason === "refusal") return null;
  const text = (res.content || []).filter(x => x.type === "text").map(x => x.text).join("\n");
  return parseJson(text);
}

module.exports = { can, ask, status, summary };
