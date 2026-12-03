# Galerie-Screenshots neu erzeugen

Die Bilder in `assets/gallery/` (1440×900, englisch, dunkel) entstehen aus Demo-Daten auf Basis der echten Fixtures.

```sh
D=$(mktemp -d)
python3 tools/screenshots/seed.py "$D/state.json"      # 24 h Zeitreihe, 30 Tage Bestwerte
python3 tools/screenshots/demo.py "$D"                 # drei Miner mit LAN-IPs, schreibt die Datenbank
DATA_DIR="$D" WEB_PORT=5092 python3 hailmary-sharewatch/app/sharewatch.py web &
python3 tools/screenshots/demo.py "$D"                 # Snapshot direkt vor den Bildern auffrischen
node tools/screenshots/gallery.js                      # braucht Playwright mit Chromium
```
