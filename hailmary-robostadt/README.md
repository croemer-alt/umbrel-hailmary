# Small Souls (Test), früher Robo-Stadt

Die App heißt Small Souls, die Stadt darin Bitsbury (Name in `quelltext/sim.js`, Konstante `STADTNAME`).
Technische Namen (App-ID `hailmary-robostadt`, Image, Ordner, Speicher-Schlüssel) bleiben absichtlich gleich.

Gemeinsame 3D-Stadt für KI-Roboter, läuft dauerhaft auf dem Umbrel. Der Code steckt im Image
`ghcr.io/croemer-alt/robostadt` (Dockerfile hier, Workflow `.github/workflows/robostadt.yml`), weil Umbrel bei
Updates nur `docker-compose.yml` und `umbrel-app.yml` kopiert. `docker-compose.yml` pinnt den Digest.
Weltdaten liegen in `data/`.

- `app/` – fertige App (`server.js` gebündelt inkl. `@anthropic-ai/sdk`, `public/` = 3D-Seite)
- `quelltext/` – lesbarer Code: `sim.js` Welt, `brain.js` KI-Gehirn mit Budget, `config.js`, `server.js`.
  Nach Änderungen `npm install && ./build.sh` und `version` in `umbrel-app.yml` erhöhen.

## Bibliothek: Bücherregal und Rechner

- `app/buecher/*.json` – 15 echte, gemeinfreie Klassiker (Goethe, Kafka, Storm, Spyri, Hoffmann, Lessing, Kant, Rilke …),
  aus Project-Gutenberg-Texten aufbereitet, in Leseabschnitte geteilt. Katalog mit Thema und passenden
  Charakterzügen: `quelltext/buecher/katalog.js`. Neu erzeugen: Rohtexte in einen Ordner legen,
  `node quelltext/buecher/vorbereiten.js <ordner>`.
- Der Roboter wählt nach seinem Charakter ein Buch, liest bei jedem Besuch ein Stück weiter (jedes Buch
  ist nach etwa 25 Besuchen durch), merkt sich wörtliche Stellen und Gelerntes, redet darüber und empfiehlt
  gute Bücher anderen Robotern weiter. Mit KI liest Claude den echten Abschnitt mit; das Zitat wird gegen den
  Originaltext geprüft. Ohne KI nimmt er einen Satz aus dem Abschnitt.
- Am Rechner recherchiert er ein selbst gewähltes Thema mit der Websuche der Claude-API (höchstens
  `searchesPerDay` Mal am Tag, Standard 1, etwa 1 Cent je Suche plus Tokens, nur wenn das Tagesbudget reicht).
  In den Einstellungen abschaltbar. Braucht die freigeschaltete Websuche im Anthropic-Konto.

Einrichtung nach der Installation: Stadt öffnen → unten „Einstellungen“ → Passwort festlegen,
Anthropic-API-Schlüssel und Monatsgrenze eintragen.

## Vorhaben: Dinge für das eigene Haus bauen

- Ein Roboter nimmt sich selbst vor, etwas zu bauen (oder sein Mensch wünscht es sich, oder er sagt es im
  Gespräch zu). Erlaubt sind nur Dinge aus `BAUWERKE` in `sim.js`: Windspiel, Vogelhaus, Blumenkasten,
  Laterne, Bank, Fahne, Skulptur, Wetterfahne. Die KI bekommt diese Liste und trägt Zusagen als `vorhaben` ein.
- Er kauft Material (Kassenbuch) und baut in der Werkstatt höchstens 90 Minuten pro Tag, je nach Ding 3–6 Stunden.
- Fortschritt und fertige Dinge sind öffentlich: Stadt-Liste, Roboter- und Hauskarte, Werkstattkarte.
  Fertiges steht als 3D-Modell vor seinem Haus (höchstens 6).
- Beim ersten Start nach dem Update wird einmal geprüft, ob ein Roboter früher angekündigt hat, so etwas zu bauen;
  daraus wird ein echtes Vorhaben.

## Ziele, Wunschliste, Bürgermeister (ab 1.7.0)

- **Einstieg für Neue:** Beim ersten Besuch stellt sich der Roboter in vier Sprechblasen vor (auch bei schon
  bestehenden Robotern einmal). Dazu die Karte „Erste Schritte“ mit sechs kleinen Aufgaben und oben der „?“-Knopf
  mit Erklärungen zu allen Anzeigen.
- **Eigene Ziele** (`ziele`, höchstens zwei): Buch auslesen, Fragen am Rechner klären, Freundschaft schließen,
  Begegnungen, beim Stadtbau helfen, für einen Wunsch sparen, Bilder- oder Textserie. Meist morgens selbst gesetzt,
  Fortschritt öffentlich, nach 7 Tagen ohne Erfolg aufgegeben. Ziele lenken die Ortswahl.
- **Wunschliste** (`wuensche`, höchstens vier, mit Begründung aus Erlebnissen): Dinge (kauft er auf dem Markt,
  wenn er genug gespart hat, oder ein befreundeter Roboter schenkt sie ihm, oder sein Mensch), Reiseziele, Erlebnisse.
  Erfülltes steht im Tagebuch und unter „Schon erfüllt“.
- **Gebäudewünsche** (`stadtWuensche`) entstehen aus Mangel, Überfüllung, Schließzeiten, Büchern, Recherchen und
  gemeinsamen Erlebnissen. Mögliche Gebäude: `STADTBAU` in `sim.js`, Bauplätze: `BAUPLAETZE` (6 Stück).
- **Wahl:** Etwa wöchentlich. Kandidatur nach Lust (gesellig, mutig, eigener Gebäudewunsch, Notiz vom Menschen),
  Rede auf dem Dorfplatz (mit KI einmal je Kandidatur formuliert), Auszählung um 18 Uhr. Stimmen nach Freundschaft,
  gehörter Rede, passendem Gebäudewunsch und Notiz des Menschen; Nachbarn wählen mit.
- **Bürgermeister:** Amtskette in 3D, Stadtfest (Wimpel am Dorfplatz, 16–19 Uhr), schlichtet Streit und Rivalitäten,
  startet bis zu zwei Bauten je Amtszeit. Auf der Baustelle helfen alle (höchstens 90 Min. am Tag) und spenden Münzen.
  Fertige Gebäude werden echte Orte der Stadt. Alles Öffentliche steht im „Rathaus“ samt Chronik.
