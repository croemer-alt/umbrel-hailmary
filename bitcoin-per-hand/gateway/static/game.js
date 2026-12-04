// Bitcoin per Hand: Spiel-Elemente der Werkbank. Spannung ohne Gluecksspiel: nichts kostet etwas,
// nichts verspricht einen Gewinn. Runden folgen dem echten Netz, Stufen dem Lernfortschritt.
// Braucht bph.js und die globalen Variablen der Werkbank (job, data, hist, vbits).
"use strict";
const game = (() => {
  const css = document.createElement("style");
  css.textContent = `
.gamebar{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:0 0 14px}
.gb{background:var(--code);border-radius:10px;padding:8px 10px;font-size:.85rem;line-height:1.3;min-width:0}
.gb b{display:block;font-size:1rem}
.gb small{color:var(--mute)}
.gb .pbar{height:6px;background:var(--line);border-radius:3px;margin-top:5px;overflow:hidden}
.gb .pbar div{height:100%;background:var(--accent);transition:width .6s}
#gb-daily{grid-column:1/-1}
.gb.done{background:color-mix(in srgb,var(--ok) 18%,var(--code))}
.reveal{margin:12px 0 0;background:#12110d;color:#eeeae0;border-radius:12px;padding:14px;text-align:center}
.rv-hash{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:1rem;letter-spacing:.02em;word-break:break-all;min-height:2.6em;line-height:1.3}
.rv-hash .z{color:#4ccb7e;font-weight:800;text-shadow:0 0 8px #4ccb7e88}
.rv-hash .new{animation:rvin .15s}
@keyframes rvin{from{opacity:0;transform:translateY(-4px)}}
.rv-row{margin-top:8px;font-size:1.05rem}
.rv-bits{font-size:2.2rem;font-weight:800;color:#4ccb7e;display:inline-block;min-width:1.6em}
.rv-msg{display:block;min-height:1.5em;font-weight:700;margin-top:2px}
.rv-msg.rec{color:#ffd34d;font-size:1.2rem}
.rv-meter{position:relative;height:10px;background:#2e2b24;border-radius:5px;margin-top:10px}
.rv-meter .f{position:absolute;left:0;top:0;bottom:0;background:#4ccb7e;border-radius:5px;transition:width .2s}
.rv-meter .m{position:absolute;top:-4px;bottom:-4px;width:3px;background:#ffd34d;border-radius:2px}
.rv-meter .m.r{background:#ff6fa8}
.rv-legend{font-size:.75rem;color:#a39d90;margin-top:4px}
.rv-legend i{display:inline-block;width:8px;height:8px;border-radius:2px;margin:0 4px 0 10px}`;
  document.head.appendChild(css);

  // ---------- Bausteine einhaengen ----------
  const card = $("fieldcard");
  card.querySelector("h2").insertAdjacentHTML("afterend", '<div class="gamebar"><div class="gb" id="gb-level"></div><div class="gb" id="gb-round"></div><div class="gb" id="gb-daily"></div></div>');
  $("limit").insertAdjacentHTML("beforebegin", '<div id="reveal" class="reveal hidden"><div class="rv-hash"></div><div class="rv-row"><span class="rv-bits">0</span> Null-Bits<span class="rv-msg"></span></div>' +
    '<div class="rv-meter"><div class="f"></div><div class="m" title="Dein Rekord"></div><div class="m r" title="Dein Bester in dieser Runde"></div></div>' +
    '<div class="rv-legend"><i style="background:#ffd34d"></i>dein Rekord<i style="background:#ff6fa8"></i>Bester dieser Runde</div></div>');

  // ---------- Stufe ----------
  let lastLevel = level().n;
  function renderLevel() {
    const L = level();
    $("gb-level").innerHTML = "<small>Stufe " + L.n + "</small><b>" + esc(L.name) + "</b>" +
      (L.next ? '<small>noch ' + (L.next - L.pts) + (L.next - L.pts === 1 ? " Punkt" : " Punkte") + " bis „" + esc(L.nextName) + '“</small><div class="pbar"><div style="width:' + ((L.pts - L.from) / (L.next - L.from) * 100) + '%"></div></div>' : "<small>höchste Stufe</small>");
    if (L.n > lastLevel) { toast("⭐ Stufe " + L.n + ": <b>" + esc(L.name) + "</b>"); fanfare(); }
    lastLevel = L.n;
  }

  // ---------- Runden: ein neuer Block im Netz beendet die Runde ----------
  let round = store.get("bph-round", null), roundOffset = 0;
  async function startRound(height) {
    round = {height, since: Date.now() / 1000, best: null, count: 0, exact: false};
    try {   // mit eigenem Node: echte Zeit des letzten Blocks
      const n = await (await fetch("api/network")).json();
      if (n.available && n.blocks && n.blocks[0].height === height - 1) {
        roundOffset = n.server_time - Date.now() / 1000;
        round.since = n.blocks[0].time - roundOffset; round.exact = true;
      }
    } catch (e) {}
    store.set("bph-round", round); renderRound();
  }
  function onJob(j, old) {
    if (!round || round.height !== j.height) {
      if (old && round && round.count) {
        const dur = Date.now() / 1000 - round.since;
        showBanner("<b>Runde vorbei: Block " + fmt(round.height) + " ist gefunden</b>, nach " + mmss(dur) + ". Ein anderer Miner war schneller, wie fast immer. " +
          "Du hast in dieser Runde " + fmt(round.count) + " Hashes gerechnet, dein bester hatte " + round.best + " Null-Bits. Neue Runde: Block " + fmt(j.height) + ", alle fangen wieder bei null an.", 25000);
        tone(392, 200, .06, "triangle"); setTimeout(() => tone(523, 260, .06, "triangle"), 180); buzz([60, 80, 60]);
      }
      startRound(j.height);
    }
  }
  const mmss = s => s >= 3600 ? Math.floor(s / 3600) + " h " + Math.floor(s % 3600 / 60) + " min" : Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0") + " min";
  function renderRound() {
    if (!round) return;
    const s = Math.max(0, Date.now() / 1000 - round.since);
    $("gb-round").innerHTML = "<small>Runde Block " + fmt(round.height) + "</small><b>⏱ " + mmss(s) + "</b><small>" +
      (round.exact ? "seit dem letzten Block" : "seit du dabei bist") + (round.best != null ? " · dein Bester: " + round.best + " Bits" : "") + "</small>";
  }
  setInterval(renderRound, 1000);

  // ---------- Tagesaufgabe und Serie ----------
  const CH = [
    {id: "bits5", t: "Finde einen Hash mit mindestens 5 Null-Bits", s: "etwa jeder 32. Hash", goal: 1, ok: r => r.zero_bits >= 5},
    {id: "count20", t: "Berechne 20 Hashes", s: "Übung macht den Miner", goal: 20, ok: () => true},
    {id: "three3", t: "Schaffe dreimal mindestens 3 Null-Bits", s: "etwa jeder 8. Hash", goal: 3, ok: r => r.zero_bits >= 3},
    {id: "bits6", t: "Finde einen Hash mit mindestens 6 Null-Bits", s: "etwa jeder 64. Hash", goal: 1, ok: r => r.zero_bits >= 6},
    {id: "vbits", t: "Berechne 5 Hashes mit umgelegten Versionsbits", s: "Version Rolling wie ein echtes Gerät", goal: 5, need: "version", ok: r => parseInt(r.inputs.vbits_hex, 16) !== 0},
    {id: "en2", t: "Berechne 5 Hashes mit veränderter extranonce2", s: "jedes Mal eine neue Merkle-Root", goal: 5, need: "coinbase", ok: r => /[^0]/.test(r.inputs.en2)},
    {id: "time", t: "Berechne 5 Hashes mit vorgestellter Zeit", s: "auch die Zeit ist ein Stellrad", goal: 5, need: "time", ok: r => r.inputs.ntime !== job.ntime},
    {id: "zero0", t: "Finde einen Hash, der mit einer 0 anfängt (4 Null-Bits)", s: "etwa jeder 16. Hash", goal: 1, ok: r => r.zero_bits >= 4},
  ];
  function daily() {
    let d = store.get("bph-daily", null);
    if (!d || d.date !== today()) {
      const pool = CH.filter(c => !c.need || progress.unlocked(c.need));
      const seed = today().split("-").reduce((a, x) => a * 31 + Number(x), 7);
      d = {date: today(), id: pool[seed % pool.length].id, prog: 0, done: false};
      store.set("bph-daily", d);
    }
    return d;
  }
  function streak() {
    const s = store.get("bph-streak", {last: null, n: 0}), y = new Date(Date.now() - 864e5).toLocaleDateString("sv-SE");
    return s.last === today() || s.last === y ? s.n : 0;
  }
  function renderDaily() {
    const d = daily(), c = CH.find(x => x.id === d.id), st = streak();
    $("gb-daily").className = "gb" + (d.done ? " done" : "");
    $("gb-daily").innerHTML = "<small>Tagesaufgabe" + (st ? " · 🔥 " + st + (st === 1 ? " Tag" : " Tage in Folge") : "") + "</small><b>" + (d.done ? "✓ " : "") + esc(c.t) + "</b><small>" + esc(c.s) +
      (c.goal > 1 ? " · " + Math.min(d.prog, c.goal) + "/" + c.goal : "") + '</small><div class="pbar"><div style="width:' + Math.min(100, d.prog / c.goal * 100) + '%"></div></div>';
  }
  function dailyHash(r) {
    const d = daily(), c = CH.find(x => x.id === d.id);
    if (d.done || !c.ok(r)) return;
    d.prog++;
    if (d.prog >= c.goal) {
      d.done = true;
      const s = store.get("bph-streak", {last: null, n: 0}), y = new Date(Date.now() - 864e5).toLocaleDateString("sv-SE");
      s.n = s.last === y ? s.n + 1 : s.last === today() ? s.n : 1; s.last = today(); store.set("bph-streak", s);
      store.set("bph-daily-done", store.get("bph-daily-done", 0) + 1);
      setTimeout(() => { toast("✅ Tagesaufgabe geschafft! 🔥 " + s.n + (s.n === 1 ? " Tag" : " Tage in Folge")); fanfare(); }, 1600);
    }
    store.set("bph-daily", d);
  }

  // ---------- Spannende Enthuellung des Hashs ----------
  let revealTimer = null;
  function reveal(r, prevBest) {
    clearTimeout(revealTimer);
    const box = $("reveal"), hashEl = box.querySelector(".rv-hash"), bitsEl = box.querySelector(".rv-bits"), msg = box.querySelector(".rv-msg");
    box.classList.remove("hidden"); msg.textContent = ""; msg.className = "rv-msg"; bitsEl.textContent = "0";
    const h = r.hash, lead = h.match(/^0*/)[0].length, maxBits = Math.max(16, (prevBest || 0) + 4, r.zero_bits + 2);
    const f = box.querySelector(".rv-meter .f"), [mRec, mRound] = box.querySelectorAll(".rv-meter .m");
    f.style.width = "0";
    mRec.style.display = prevBest >= 0 ? "" : "none"; mRec.style.left = (prevBest / maxBits * 100) + "%";
    const rb = round && round.best != null ? round.best : null;
    mRound.style.display = rb != null ? "" : "none"; if (rb != null) mRound.style.left = (rb / maxBits * 100) + "%";
    let i = 0, shown = "";
    const step = () => {
      if (i < lead) {                         // jede fuehrende Null einzeln, mit steigendem Ton
        shown += '<span class="z new">0</span>'; i++;
        const bits = i * 4;
        bitsEl.textContent = bits; f.style.width = Math.min(100, bits / maxBits * 100) + "%";
        tone(440 * 2 ** (i / 6), 90, .05, "square"); buzz(12);
        hashEl.innerHTML = shown + '<span style="opacity:.25">' + h.slice(i).replace(/./g, "·") + "</span>";
        revealTimer = setTimeout(step, 260 + i * 40);
        return;
      }
      // Rest auf einmal, dann das Ergebnis
      hashEl.innerHTML = shown + '<span class="new">' + h.slice(lead) + "</span>";
      bitsEl.textContent = r.zero_bits; f.style.width = Math.min(100, r.zero_bits / maxBits * 100) + "%";
      let t, cls = "rv-msg";
      if (r.block) { t = "🎉 Das Netzwerkziel ist erreicht!"; cls += " rec"; confetti(300); fanfare(); }
      else if (prevBest < 0) { t = "Dein erster Hash. Jetzt hast du einen Rekord zu schlagen."; tone(660, 120); }
      else if (r.zero_bits > prevBest) { t = "🏆 Neuer Rekord! Vorher " + prevBest + (prevBest === 1 ? " Null-Bit." : " Null-Bits."); cls += " rec"; confetti(); fanfare(); buzz([40, 60, 140]); }
      else if (r.zero_bits === prevBest && prevBest >= 3) { t = "Rekord eingestellt! Noch ein Bit mehr …"; tone(700, 150, .06, "triangle"); }
      else if (r.zero_bits >= prevBest - 2 && prevBest >= 4) { t = "Knapp! Nur " + (prevBest - r.zero_bits) + " Bit" + (prevBest - r.zero_bits > 1 ? "s" : "") + " unter deinem Rekord."; tone(330, 160, .05, "sawtooth"); }
      else if (rb != null && r.zero_bits > rb) { t = "Bester Hash dieser Runde!"; tone(620, 140, .06, "triangle"); }
      else t = ["Weiter geht's.", "Kein Treffer, wie fast immer.", "Nächster Versuch, nächste Nonce.", "Der Hash ist unvorhersehbar. Genau das ist der Witz."][hist.count % 4];
      msg.className = cls; msg.textContent = t;
    };
    hashEl.innerHTML = '<span style="opacity:.25">' + h.replace(/./g, "·") + "</span>";
    revealTimer = setTimeout(step, 250);
  }

  function onHash(r, prevBest) {
    reveal(r, prevBest);
    if (round) {
      round.count++; if (round.best == null || r.zero_bits > round.best) round.best = r.zero_bits;
      store.set("bph-round", round); renderRound();
    }
    dailyHash(r); renderDaily(); setTimeout(renderLevel, 1800);
  }

  renderLevel(); renderDaily(); renderRound();
  return {onJob, onHash, renderLevel, renderDaily};
})();
