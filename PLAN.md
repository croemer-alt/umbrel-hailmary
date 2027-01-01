# Share Watch – Plan für die offizielle Umbrel-Version

Stand: 03.12.2026 · aktuelle Version im Community-Store: **1.0.3**
Repo: https://github.com/croemer-alt/umbrel-hailmary

Dieses Dokument fasst alles zusammen, was bisher gebaut und herausgefunden wurde, und beschreibt den Weg zur Aufnahme in den offiziellen Umbrel App Store (`getumbrel/umbrel-apps`).

---

## 1. Was Share Watch ist

Share Watch liest den **Stratum-V1-Verkehr** zwischen Minern und einem Solo-Pool auf dem Umbrel mit (nur lesend) und rechnet **jeden Share nach**:
- kompletter Block-Hash, führende Nullen, Schwierigkeit
- Bestwerte (Sitzung und Allzeit), Verteilung der führenden Nullen
- Blockvorlage: Höhe, Belohnung, Coinbase-Text (Signatur)
- Ereignisse: neue Netzwerkblöcke, Änderungen der Share-Schwierigkeit, Neuverbindungen
- Meldung, falls ein Share das Netzwerkziel erreicht (= gefundener Block)

Die App greift nicht ins Mining ein.

---

## 2. Aktueller Stand (v1.0.3)

### Repo-Aufbau
```
umbrel-app-store.yml              id: hailmary, name: Hail Mary Apps
hailmary-sharewatch/
  umbrel-app.yml                  Manifest, Port 5090
  docker-compose.yml              python:3.13-alpine, network_mode: host, cap_add NET_RAW
  icon.svg
  app/sharewatch.py               Mitschnitt, Stratum-Parser, Hash-Berechnung, Web-Server (nur Standardbibliothek)
                                  Modi: sniffer | web | health-sniffer | all
  app/store.py                    SQLite (WAL) zwischen sniffer und web: snapshot, shares (mit status/error/ip), events
  app/notify.py                   Benachrichtigungen (ntfy, Telegram), Testnachricht ueber web
  app/address.py                  Adresse (Base58, Bech32/Bech32m) -> Output-Script fuer die Auszahlungspruefung
  app/index.html                  Oberfläche (pollt /api/state alle 2 s)
tests/fixtures/                   echte Mitschnitte mit bekannten Ergebnissen (siehe Abschnitt 7)
tests/test_sharewatch.py          Unit-Tests (nur Standardbibliothek): python -m unittest discover -s tests
Dockerfile                        Image der App (python:3.13-alpine, Healthcheck auf /api/state)
.github/workflows/build.yml       Tests, dann Multi-Arch-Image (amd64/arm64) nach ghcr.io/croemer-alt/share-watch
```

### Technik
- **Mitschnitt:** `AF_PACKET`/`SOCK_DGRAM` mit `ETH_P_ALL`. Filter auf TCP-Port (Standard 3456). Einfache TCP-Reassemblierung pro Flow (Sequenznummern, Lücken → neu aufsetzen). Die Zeilen sind JSON, getrennt durch `\n`.
- **Doppelte Pakete:** Der Verkehr erscheint auf mehreren Interfaces (eth0, Docker-Bridge, veth). Deshalb werden Submits über `(job_id, en2, ntime, nonce, vbits)` dedupliziert, Notify über die Job-ID.
- **Speicherung:** `/data/state.json` (Allzeit-Bestwert, Gesamtzahl, Null-Verteilung, gefundene Blöcke, letzte Share-Schwierigkeit), alle 30 s.

### Bekannte Schwächen der aktuellen Version
1. **Umbrel aktualisiert den App-Ordner bei Updates nicht.** Das Programm liegt in `${APP_DATA_DIR}/app` und wird beim App-Update nicht neu kopiert, nur das Manifest. Version 1.0.2 musste von Hand per `curl` nachgezogen werden. → **Ein eigenes Docker-Image ist Pflicht.**
2. **Mit Host-Netzwerk gibt es keine Umbrel-Anmeldung.** Die Oberfläche auf Port 5090 ist im LAN ohne Login erreichbar.
3. Es gibt nur einen Pool-Port, und mehrere Miner werden nicht getrennt ausgewertet.
4. Die Oberfläche ist nur auf Deutsch.

---

## 3. Technische Erkenntnisse (wichtig für die Weiterentwicklung)

### Hash nachrechnen (Stratum V1)
```
coinbase    = coinb1 + extranonce1 + extranonce2 + coinb2
merkle_root = dsha256(coinbase); für jeden Zweig: merkle_root = dsha256(merkle_root + zweig)
prevhash    = Stratum-prevhash, jedes 4-Byte-Wort byteweise umgedreht
version     = (job.version & ~mask) | (submit.version_bits & mask)     mask = 0x1fffe000
header      = LE32(version) + prevhash + merkle_root + LE(ntime) + LE(nbits) + LE(nonce)
hash        = reverse(dsha256(header))
diff        = (0xffff * 2^208) / int(hash)
block?      = int(hash) <= target(nbits)
```
- `ntime`, `nbits`, `nonce` und `version` kommen als Big-Endian-Hex und werden für den Header umgedreht.
- Die Länge des extranonce1 ergibt sich aus dem letzten Push-Opcode von `coinb1` (z. B. `0x0c` = 12 Byte) minus der Länge von extranonce2 (aus dem Submit).

### extranonce1 bei laufender Verbindung finden (ckpool / Bassin)
- Der extranonce1 steht in der Antwort auf `mining.subscribe` (`"result":[[…], "<enonce1>", 8]`). Wer die Anmeldung verpasst, kennt ihn nicht.
- **ckpool vergibt ihn so:** Ein Zähler startet mit der **Startzeit des Pools (Unix-Sekunden)** und zählt pro Verbindung hoch. Der extranonce1 ist dieser Zähler als **Little-Endian-uint32**.
- Die **ersten 8 Hex-Zeichen der Job-ID** sind ebenfalls die Startzeit des Pools (`6b115a3d0000002d` → Start `0x6b115a3d`).
- Gefundene Werte:
  - Bassin v1: Start `0x6af73ee1`, Sitzung `0x6af73f1d` (+60), später `0x6af73f1f`
  - Bassin v2.1.21: Start `0x6b115a3d`, Sitzung `0x6b115a3e` (+1)
- **Suche:** Kandidaten ab Startzeit −0x1000 bis +0x40000, dann rund um den letzten bekannten Wert. Ein Treffer liegt vor, wenn der Hash mit 8 Hex-Nullen beginnt, also Diff ≥ 1. Dauer in Python etwa 18 µs pro Kandidat, ein Treffer meist in < 0,1 s.
- Die Suche läuft im Hintergrund-Thread. Shares, die währenddessen ankommen, werden gepuffert und danach nachgerechnet.
- **Andere Pools** (Public Pool, DATUM) vergeben den extranonce1 anders. Dort muss die App eine Neuverbindung des Miners abwarten oder einen klaren Hinweis zeigen.

### Bassin (Stand v2.1.21, ckpool v1.2.0-5)
- Hat jetzt eine **eigene Einstellungsseite**: Mining / Stratum V2 / Bitcoin Node / Advanced / Logs. Sie schreibt `/config/ckpool.conf` direkt. Die alte `ckpool.conf.template` wird nicht mehr verwendet.
- Die Coinbase-Signatur (`btcsig`, max. 38 Byte) wird in der Oberfläche gesetzt und übersteht damit Updates.
- `startdiff` Standard 42. Danach regelt vardiff auf etwa 1 Share alle 3–4 s hoch (beim S19 XP Hydro mit 260 TH/s etwa 234K).
- ZMQ-Blockbenachrichtigung: `tcp://10.21.21.8:28334` (Bitcoin-Node-App im internen Umbrel-Netz).
- Neue Jobs etwa alle 30 s (`update_interval`).
- `nonce1length` 4, `nonce2length` 8. Ab Bassin 2.2 (CKPool 1.9) in den Einstellungen 2–8 einstellbar.
  CKPool zählt intern eine 64-Bit-Zahl (Start = Pool-Startzeit) und nimmt davon die ersten `nonce1length` Bytes
  in Little Endian. Bei 8 Bytes ist der extranonce1 also der bekannte 4-Byte-Wert plus `00000000`.
  Die Suche unterstützt seit v1.6.1 alle Längen von 2 bis 8.

### Umbrel-Packaging
- Community-Store: `umbrel-app-store.yml` mit `id` und `name`. App-Ordner und App-ID müssen mit der Store-ID als Präfix beginnen.
- Apps mit `network_mode: host` haben **keinen app_proxy**. Das Manifest-Feld `port` zeigt dann direkt auf den Host-Port. Vorbild ist Home Assistant.
- `${APP_DATA_DIR}` enthält die App-Dateien, wird bei Updates aber nicht vollständig erneuert (siehe Schwäche 1).

---

## 4. Zielarchitektur für die offizielle Version

### Zwei Container
| Dienst | Netzwerk | Rechte | Aufgabe |
|---|---|---|---|
| `sniffer` | `network_mode: host` | nur `cap_add: NET_RAW`, kein offener Port, nicht root | Verkehr mitlesen, Shares berechnen, Zustand schreiben |
| `web` | normales App-Netz hinter `app_proxy` | keine | Oberfläche und API, geschützt durch die Umbrel-Anmeldung |

- Austausch über ein gemeinsames Volume, z. B. SQLite (WAL-Modus) oder eine Unix-Domain-Socket in `${APP_DATA_DIR}/data`.
- **Ein eigenes Image** für beide Dienste (unterschiedlicher `command`), gebaut über GitHub Actions für `linux/amd64` und `linux/arm64`, veröffentlicht auf `ghcr.io/croemer-alt/share-watch`, im Compose-File mit `@sha256:`-Digest.
- Weiterhin **nur Python-Standardbibliothek**, das hält das Image klein und angriffsarm.
- Ein Healthcheck pro Dienst.

### Begründung für das Umbrel-Review (in die Beschreibung)
> Share Watch needs host networking and CAP_NET_RAW in a small capture-only container (no open ports) to passively read the plaintext Stratum V1 traffic between local miners and the local pool. It never modifies traffic or other apps. The web UI runs separately behind the Umbrel app proxy.

---

## 5. Funktionen und Einstellungen

### Pflicht für v2.0
- [x] **Mehrere Miner:** getrennt nach Miner-IP und Worker. Pro Gerät: Shares, geschätzte Hashrate (Σ Share-Diff × 2³² / Zeit), Bestwert, letzter Share, Stale/Rejected.
- [x] **Pool-Ports automatisch:** 3456 (Bassin), 2018 (Public Pool), 23334 (DATUM) plus eigene Ports in den Einstellungen. Den Pool anhand der Coinbase oder des Ports erkennen.
- [x] **Prüfung der Auszahlungsadresse:** Geht die Belohnung in der Blockvorlage an die Adresse im Worker-Namen (Base58/Bech32 dekodieren und mit dem Output-Script vergleichen)? Wenn nicht, eine deutliche Warnung.
- [x] **Bestwerte:** pro Tag, pro Miner und Allzeit. Verteilung der führenden Nullen.
- [x] **Antworten auswerten:** `result:false` → Rejected/Stale mit Fehlertext.
- [x] **Robuste extranonce1-Erkennung:** aus der Anmeldung, die ckpool-Suche und sonst ein klarer Hinweis in der Oberfläche.
- [x] **Englisch und Deutsch** (Englisch ist Standard für den Store).
- [ ] **Datenhaltung:** SQLite, Historie konfigurierbar (Standard 30 Tage), Aufräumen alter Einträge.

### Einstellungen (Seite in der App, gespeichert in `/data/settings.json`)
| Einstellung | Standard |
|---|---|
| Pool-Ports | automatisch (3456, 2018, 23334) + eigene |
| Miner-Filter | alle |
| Adressen in der Oberfläche kürzen | an |
| Historie behalten | 30 Tage |
| Sprache | automatisch (Browser), sonst Englisch |
| Benachrichtigung (ntfy-URL oder Telegram-Bot) | aus; Auslöser „Block gefunden“ und „Bestwert ab X Nullen“ |

### Optional
- [x] Diagramm: Share-Schwierigkeit, geschätzte Hashrate, Bestwert pro Tag
- [ ] CSV-Export
- [x] Hell/Dunkel-Modus, mobiles Layout
- [x] Muster-Check: die eigenen Shares gegen reinen Zufall pruefen (Lernteil, v1.8.0)

### Bewusst nicht enthalten
- **Änderungen an Bassin oder anderen Apps** (z. B. die Signatur setzen). Das bräuchte Docker-Socket-Zugriff und würde die Aufnahme in den offiziellen Store gefährden. Bassin kann die Signatur inzwischen selbst.

### Grenzen (in die Beschreibung)
- Stratum V2 und verschlüsseltes Stratum (TLS) lassen sich nicht mitlesen.
- Es geht nur um Miner im lokalen Netz, die mit einem Pool auf dem Umbrel verbunden sind.

---

## 6. Anforderungen für den offiziellen Store (`getumbrel/umbrel-apps`)
- Eigenes Code-Repository (z. B. `croemer-alt/share-watch`) mit README, **Lizenz (MIT)** und Changelog
- Multi-Arch-Image mit festem Digest
- App-ID ohne Präfix: `share-watch`
- `umbrel-app.yml`: Englische Beschreibung, `category: bitcoin`, `developer`, `website`, `repo`, `support`, `releaseNotes`, `submitter`, `submission`
- **Icon 256×256 SVG** und **3 Galerie-Screenshots 1440×900**: liegen in `assets/` (Icon ohne Text und ohne runde Ecken, Screenshots englisch/dunkel mit Demo-Daten aus den Fixtures)
- Testen auf amd64 (dein Fujitsu-Server) und, wenn möglich, arm64 (Raspberry Pi)
- Pull Request mit Beschreibung, Begründung der Rechte und Screenshots

---

## 7. Tests

Echte Mitschnitte liegen in `tests/fixtures/`. Erwartete Ergebnisse:

| Datei | extranonce1 | Hashes (Anfang) und Diff |
|---|---|---|
| `capture_bassin_v1_job_dd78.txt` | `1d3ff76a` (Start `6af73ee1` + 60) | `0000000000001e5b94bb…` → 552.642 · `00000000000032c5ded0…` → 330.431 |
| `capture_bassin_v2_job_2d.txt` | `3e5a116b` (Start `6b115a3d` + 1) | `0000000000002e4e874e…` → 362.301 · `00000000000039e96067…` → 289.699 |
| `synthetic_nonce1length8.txt` | `3e5a116b00000000` (nachgebaut: Job aus v2 mit 8-Byte-extranonce1, Nonce per SHA-NI gesucht) | Diff ≥ 1 |

Daraus Unit-Tests bauen:
- Parser (inklusive Müll vor dem JSON, wie in der tcpdump-Ausgabe)
- Hash-Berechnung mit bekanntem extranonce1
- Suche ohne extranonce1, mit falschem Startwert und mit Wert unter der Startzeit
- Coinbase-Dekodierung: Höhe 978.609 bzw. 978.616, Belohnung, Text `ckpool /mined by Bassin on Umbrel/`, Output-Script P2WPKH = Auszahlungsadresse aus dem Mitschnitt (in den Tests als `ADDR`)
- TCP-Reassemblierung mit geteilten Paketen, Duplikaten und Wiederholungen

Live-Test auf dem Umbrel: den Miner neu starten (Anmeldung wird mitgelesen), Bassin neu starten (Suche) und die App neu starten (Einstieg mitten in einer Sitzung).

---

## 8. Reihenfolge

1. **Grundlage:** eigenes Code-Repo, Tests aus den Fixtures, Dockerfile, GitHub Actions (amd64/arm64 → ghcr.io)
   - erledigt (v1.0.4): Tests, Dockerfile, Workflow, Mitschnitt in `parse_packet`/`Reassembler` aufgeteilt
   - erledigt (v1.0.5): `docker-compose.yml` nutzt `ghcr.io/croemer-alt/share-watch` mit `@sha256:`-Digest (Paket ist öffentlich). Schwäche 1 ist damit behoben.
   - entschieden (2026-12-03): kein eigenes Code-Repo, `umbrel-hailmary` bleibt Code-Repo (README, MIT-Lizenz, Changelog ergänzt)
2. **Aufbau:** sniffer und web trennen, SQLite, app_proxy, nicht als root
   - umgesetzt (v1.1.0): zwei Dienste aus einem Image, `init` gibt `/data` einmalig an Benutzer 1000.
     Der sniffer nutzt `python-sniffer`, eine Kopie des Interpreters mit CAP_NET_RAW als Datei-Capability
     (per xattr gesetzt, ohne libcap). Der normale `python` hat keine Rechte. web liest die Datenbank nur (`mode=ro`).
     Damit sind Schwäche 1 und 2 behoben. Der Port 5090 gehört jetzt dem app_proxy.
3. **Funktionen:** mehrere Miner, Auto-Ports, Prüfung der Auszahlungsadresse, Rejected/Stale, Einstellungsseite
   - umgesetzt (v1.2.0): Zustand pro Verbindung (Miner-IP, Miner-Port, Pool-Port) mit eigenem extranonce1,
     eigenen Jobs und eigener Share-Schwierigkeit (Solo-Pools bauen pro Miner eine eigene Coinbase).
     Zahlen pro Worker, Hashrate = Σ zugewiesene Diff × 2³² / Zeit (10 min). Antworten des Pools ueber die
     Stratum-id. Die extranonce1-Suche startet bei einem bekannten Wert einer anderen Verbindung.
   - umgesetzt (v1.3.0): Einstellungsseite. web schreibt `/data/settings.json` (nur POST mit JSON und Header
     `X-Share-Watch: 1`, Schutz gegen fremde Seiten), der sniffer prueft alle 5 s und uebernimmt ohne Neustart.
     Benachrichtigungen und Sprache folgen in Schritt 4.
4. **Feinschliff:** Englisch und Deutsch, Diagramme, Benachrichtigungen, Icon und Screenshots
   - umgesetzt (v1.4.0): Texte in `index.html` (Objekt `T`, en/de), Ereignisse tragen `key` + `args` und werden
     in der Oberflaeche uebersetzt (`msg` bleibt deutsch fuers Log). Zeitreihe `buckets` (10 min, 24 h) im
     Zustand, Diagramme als SVG ohne Bibliothek mit Tooltip und Tabellenansicht. Farben je Modus geprueft.
   - umgesetzt (v1.5.0): Benachrichtigungen. Der sniffer sendet (host-Netz), web nur die Testnachricht.
     Telegram-Token wird nie an die Oberflaeche, in den Snapshot oder in Fehlermeldungen gegeben (Maske ***1234).
     Bremse pro Art (z. B. Bestwert hoechstens alle 5 min), Block immer sofort.
   - umgesetzt (v1.6.0): Hall of Fame (Tabelle `fame` in der SQLite-Datenbank, wird nie aufgeraeumt, Schwelle
     `fame_zeros` Standard 16, beim ersten Start Uebernahme vorhandener Shares und des Allzeit-Bestwerts) und
     Antwortzeit des Pools (Submit bis Antwort ueber die Stratum-id, Empfangszeit per SIOCGSTAMP, Mittel/Max der
     letzten 10 min pro Miner, Buckets um Felder 5-7 erweitert). Netzwerk-Schwierigkeit kommt weiter aus `nbits`
     der Vorlage, keine RPC-Verbindung zum Node noetig.
   - umgesetzt (v1.7.0): Einzelwerte in der Hall of Fame (Spalte `fame.details`, JSON mit Blockkopf, Coinbase-Teilen,
     Extranonces, Zweigen). `/api/fame/<hash>` liefert einen Eintrag, die Oberflaeche rechnet den Hash mit eigenem
     SHA-256 nach (`crypto.subtle` fehlt ohne https). Behalten fuer Bloecke und die besten 1000 Eintraege.
   - umgesetzt (v1.8.0): Muster-Check (`app/patterns.py`, `/api/patterns`, aufklappbarer Abschnitt in der
     Oberflaeche). Vier Auswertungen ueber die letzten 50.000 Shares aus der Historie: Hex-Ziffern (nur die
     letzten 48 Stellen, der vordere Teil haengt an der Share-Schwierigkeit), fuehrende Nullen Stufe fuer Stufe
     gegen 1/16, Abstaende gegen die Exponentialverteilung (10 gleich wahrscheinliche Klassen) und ein
     Gedaechtnis-Test (letzte Hex-Stelle als Muenzwurf, Folgepaare). Chi-Quadrat und p-Werte ohne numpy/scipy
     (unvollstaendige Gammafunktion in `patterns.py`), Ergebnis als Ampel. Der Text sagt ausdruecklich, dass
     sich daraus kein Vorteil beim Blockfinden ergibt. Ergebnis wird 60 s zwischengespeichert.
   - behoben (v1.8.1): Hashrate leer nach App-Neustart. Der Pool sendet `mining.set_difficulty` nur bei Aenderungen;
     kommt die App mitten in die Verbindung, ist die zugewiesene Schwierigkeit unbekannt. Sie wird dann pro Verbindung
     aus den Shares geschaetzt (`Conn.est_diff`: kleinster von n Shares x (n-1)/n, ab 10 Shares).
   - umgesetzt (v1.9.0): Zeitpunkte der Vorlagenwechsel (Tabelle `notifies`, pro Verbindung) und Spalte
     `shares.age` (Sekunden seit der mining.notify des Jobs, auch in den Hall-of-Fame-Einzelwerten).
     Daraus zwei weitere Auswertungen: Verteilung der Shares ueber die Laufzeit einer Vorlage (Klassen nach
     gleicher Arbeitszeit geschnitten, denn Vorlagen gelten unterschiedlich lang) und Ziffern in den besten
     Shares (letzte Stelle, alle 48 freien Stellen einzeln, Nonce ueber den Zahlenraum). Der vordere Teil
     eines Top-Shares wird bewusst nicht geprueft (die Auswahl geschieht ueber ihn), die erste Stelle hinter
     den Nullen dagegen ueber alle Shares oberhalb der untersten Stufe. Ampel mit Bonferroni-Korrektur.
   - umgesetzt (v1.10.0): Zutaten der Shares (Spalten `shares.en2`, `ntime`, `vbits`). Auswertung als
     Vergleich beste Shares gegen alle Shares (`compare_to_all`, Faecher nach gleicher Haeufigkeit aus
     allen Shares): das macht auch hochgezaehlte Felder pruefbar. Dazu `bit_test` (jedes Bit einzeln,
     Chi-Quadrat ueber die z-Werte, auffaelligstes Bit mit Sidak-Korrektur) und `pair_test` (Gitter aus
     je zwei Feldern, Faecher aus allen Shares, leere Referenzfaecher fallen weg). ntime wird als Abstand
     zur Empfangszeit ausgewertet (ntime rolling). Drei Felder gleichzeitig gehen nicht, dafuer sind die
     guten Shares zu wenige; die Liste der Kombinationen ist fest, damit kein Data Dredging entsteht.
5. **Test:** einige Wochen im Community-Store `hailmary` als Version 2.x
6. **Pull Request** an `getumbrel/umbrel-apps`
   - vorbereitet: Paket in `official/share-watch/` (ohne init, `data/.gitkeep`, `gallery: []`, `releaseNotes: ""`, kein `icon`, Umbrel hostet Bilder selbst), PR-Text in `official/PR.md`.
     Lokal mit gebautem Image und Fixture-Replay geprüft. Offen: arm64-Test, Port 5090 auf Eindeutigkeit prüfen, Spendenlink.

---

## 9. Umgebung (für Tests)
- Umbrel: Fujitsu RX1330 M2, umbrelOS, LAN `192.168.0.7`, SSH-Benutzer `umbrel`
- Bitcoin Core v32.1 (Umbrel-App, intern `10.21.21.8`, RPC 8332, ZMQ hashblock 28334)
- Bassin v2.1.21: Stratum `192.168.0.7:3456`, Oberfläche `:5008`
- Miner: Antminer S19 XP Hydro, `192.168.0.20`, Stock-Firmware (2024-09-23), etwa 260 TH/s, Worker `<Auszahlungsadresse>.192`
- Share Watch v1.0.3: `umbrel.local:5090`, Container `hailmary-sharewatch_web_1`
- Manueller Mitschnitt zum Debuggen:
  ```
  sudo docker run --rm --net=host nicolaka/netshoot tcpdump -i any -A -l -s0 'tcp port 3456' 2>/dev/null | grep --line-buffered -o '{.*}'
  ```
