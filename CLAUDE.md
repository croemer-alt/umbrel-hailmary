# Share Watch / Hail Mary Apps

Umbrel Community App Store von Christian (croemer-alt) mit der App **Share Watch**: liest Stratum-V1-Verkehr zwischen Minern und dem lokalen Solo-Pool (Bassin/ckpool) passiv mit und rechnet jeden Share nach.

- Den vollständigen Stand, die technischen Erkenntnisse und den Fahrplan für die offizielle Umbrel-Version liest du in **PLAN.md**, bevor du etwas änderst.
- Sprache mit dem Nutzer: Deutsch. Code-Kommentare: Deutsch oder Englisch. Store-Texte für den offiziellen Store: Englisch.
- Testdaten mit bekannten Ergebnissen: `tests/fixtures/` (siehe PLAN.md, Abschnitt 7).
- Jede Änderung an der Community-Version: `version` in `hailmary-sharewatch/umbrel-app.yml` erhöhen und `releaseNotes` anpassen.
- Die App darf nur lesen. Keine Änderungen an anderen Apps, kein Docker-Socket.

## Zweites Projekt: bitcoin-per-hand/
- Lern-App (PWA) + Gateway „Bitcoin per Hand“ (Arbeitstitel): Mining verstehen durch echte Hashes auf echten Vorlagen, kein Glücksspiel-Auftritt, Plan in `bitcoin-per-hand/PLAN.md`. In `bitcoin-per-hand/` kein `umbrel-app.yml` anlegen und die Share-Watch-Version nicht wegen Änderungen in diesem Ordner erhöhen.
- Die Umbrel-Test-App dazu liegt in `hailmary-werkbank/` (Manifest + Compose, Image `ghcr.io/croemer-alt/bitcoin-per-hand` aus `bitcoin-per-hand/Dockerfile`). Bei Änderungen dort `version` und `releaseNotes` erhöhen; vor jeder neuen Version im Store den Nutzer fragen.

## Drittes Projekt: hailmary-robostadt/
- Robo-Stadt (KI-Haustier-Roboter in einer gemeinsamen 3D-Stadt), Community-App mit eigenem Image `ghcr.io/croemer-alt/robostadt` (Dockerfile in `hailmary-robostadt/`, Workflow `.github/workflows/robostadt.yml`). Wichtig: Umbrel kopiert bei App-Updates nur `docker-compose.yml` und `umbrel-app.yml`, nie weitere Dateien; Code muss deshalb im Image stecken und `docker-compose.yml` auf den neuen Digest zeigen. Lesbarer Code in `hailmary-robostadt/quelltext/`, `build.sh` erzeugt `app/server.js`.
- Bei Änderungen dort `version` und `releaseNotes` in `hailmary-robostadt/umbrel-app.yml` erhöhen; Share-Watch-Version nicht anfassen.

## Share Watch für Windows: share-watch-windows/
- Windows-Programm (PyInstaller, Workflow `.github/workflows/windows.yml`), leitet Miner -> PC -> Pool weiter und nutzt den Code aus `hailmary-sharewatch/app` unverändert mit. Änderungen dort also auch hier testen (`python -m unittest discover -s share-watch-windows/tests`).
- Kein `umbrel-app.yml` in diesem Ordner. Eigene Version (`VERSION` in `sharewatch_win.py`), die Share-Watch-Version des Umbrel nicht wegen dieses Ordners erhöhen.
