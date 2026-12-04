# Share Watch / Hail Mary Apps

Umbrel Community App Store von Christian (croemer-alt) mit der App **Share Watch**: liest Stratum-V1-Verkehr zwischen Minern und dem lokalen Solo-Pool (Bassin/ckpool) passiv mit und rechnet jeden Share nach.

- Den vollständigen Stand, die technischen Erkenntnisse und den Fahrplan für die offizielle Umbrel-Version liest du in **PLAN.md**, bevor du etwas änderst.
- Sprache mit dem Nutzer: Deutsch. Code-Kommentare: Deutsch oder Englisch. Store-Texte für den offiziellen Store: Englisch.
- Testdaten mit bekannten Ergebnissen: `tests/fixtures/` (siehe PLAN.md, Abschnitt 7).
- Jede Änderung an der Community-Version: `version` in `hailmary-sharewatch/umbrel-app.yml` erhöhen und `releaseNotes` anpassen.
- Die App darf nur lesen. Keine Änderungen an anderen Apps, kein Docker-Socket.

## Zweites Projekt: bitcoin-per-hand/
- Lern-App (PWA) + Gateway „Bitcoin per Hand“ (Arbeitstitel): Mining verstehen durch echte Hashes auf echten Vorlagen, kein Glücksspiel-Auftritt, Plan in `bitcoin-per-hand/PLAN.md`. Keine Umbrel-App: dort kein `umbrel-app.yml` anlegen und die Share-Watch-Version nicht wegen Änderungen in diesem Ordner erhöhen.
