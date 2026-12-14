# Robo-Stadt (Test)

Gemeinsame 3D-Stadt für KI-Roboter, läuft dauerhaft auf dem Umbrel. Kein eigenes Image:
der Container `node:22-alpine` startet die fertige Datei `app/server.js`, die Umbrel beim
Installieren mit diesem Ordner nach `${APP_DATA_DIR}` kopiert. Weltdaten liegen in `data/`.

- `app/` – fertige App (`server.js` gebündelt inkl. `@anthropic-ai/sdk`, `public/` = 3D-Seite)
- `quelltext/` – lesbarer Code: `sim.js` Welt, `brain.js` KI-Gehirn mit Budget, `config.js`, `server.js`.
  Nach Änderungen `npm install && ./build.sh` und `version` in `umbrel-app.yml` erhöhen.

Einrichtung nach der Installation: Stadt öffnen → unten „Einstellungen“ → Passwort festlegen,
Anthropic-API-Schlüssel und Monatsgrenze eintragen.
