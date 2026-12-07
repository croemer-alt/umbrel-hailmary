# Bitcoin per Hand – Plan für die Lern-App

Stand: 04.12.2026 (überarbeitet) · Arbeitstitel: **„Bitcoin per Hand“** (Name noch offen, siehe Abschnitt 11)

Eine Handy-App, mit der man **verstehen lernt, wie Bitcoin-Mining wirklich funktioniert**, indem man **selbst echte Hashes berechnet**: auf **echten, aktuellen Blockvorlagen** eines Solo-Pools. Man sieht jedes Teil eines Block-Headers, verändert es selbst und beobachtet, was mit dem Hash passiert.

Weil die Vorlagen echt sind, ist jeder Hash ein gültiger Versuch im echten Netz. Erreicht einer das Netzwerkziel, wird der Block eingereicht und die Belohnung geht an die Adresse des Nutzers. Das ist eine ehrliche Eigenschaft der App, **nicht ihr Versprechen**.

Vorarbeit und Erkenntnisse stammen aus **Share Watch** (https://github.com/croemer-alt/umbrel-hailmary): Stratum-Parser, Hash-Berechnung, Coinbase-Dekodierung und Test-Mitschnitte.

---

## 1. Idee in einem Satz
Bitcoin-Mining zum Anfassen: Du baust einen echten Block-Header aus einer echten Vorlage zusammen, berechnest den Hash und verstehst Schritt für Schritt, was ein Miner milliardenfach pro Sekunde tut.

## 2. Abgrenzung zu bestehenden Projekten (Recherche 04.12.2026)
| Projekt | Was es macht | Unterschied zu uns |
|---|---|---|
| **Unaminer** (beta.unaminer.com, Web, Beta seit 10/2026) | Steine wählen = Nonce eines Block-Headers, der Server hasht | eher Spiel mit eigenem Ziel; unklar, ob live; nur Web |
| **btclotteryminer.com** | Browser-Miner auf Solo-Pool-Jobs (CKPool) | rechnet automatisch, erklärt nichts |
| **SoloPool.com** Browser-Miner | Browser als Miner | rechnet automatisch |
| **notzero** (GitHub) | eigener Node baut Vorlage | Selbsthosting, keine Handy-App |
| Lern-Simulatoren (Brownworth u. a.) | Nonce-Feld, SHA-256 im Browser | nicht mit dem echten Netz verbunden |

**Unser Alleinstellungsmerkmal:** Lernen am echten Objekt. Die Lern-Simulatoren erklären gut, rechnen aber mit Spielzeug-Daten. Die Browser-Miner rechnen echt, erklären aber nichts. Wir verbinden beides: echte Live-Vorlagen, jedes Feld sichtbar und erklärt, jeder Hash selbst ausgelöst.

---

## 3. So funktioniert die App
1. Der Nutzer gibt **eine eigene BTC-Adresse** ein. Sie kommt in die Coinbase der Vorlage, damit der Header wirklich „seiner“ ist. Kein Konto und kein Passwort nötig.
2. Die App zeigt die **aktuelle Vorlage** und erklärt jedes Teil: Blockhöhe, Vorgänger-Block, Coinbase mit der eigenen Adresse, Merkle-Root, Zeit, Ziel.
3. Der Nutzer **verändert selbst** die Felder, die auch ein echter Miner verändert, und sieht jeweils, was sich ändert:
   - **Nonce** (32 Bit): Zahl eintippen oder schrittweise hochzählen
   - **Versionsbits** (16 Bit, Maske `1fffe000`): 16 Schalter, mit Erklärung zu Version Rolling
   - **extranonce2**: neue Coinbase, daraus eine neue Merkle-Root (der Merkle-Baum wird sichtbar neu berechnet)
   - **ntime**: ein paar Sekunden vor oder zurück (in den erlaubten Grenzen)
4. **„Hash berechnen“** ergibt **genau einen** doppelten SHA-256. Die App zeigt die 80 Bytes des Headers, beide SHA-256-Runden, das Ergebnis, die führenden Null-Bits, die Schwierigkeit und den Vergleich zum Netzwerkziel.
5. Neuer Block im Netz (`clean_jobs`): Die Vorlage wird sofort ersetzt, mit Erklärung, warum die alte nicht mehr gilt.
6. Sollte ein Hash je das Netzwerkziel erreichen, wird der Block eingereicht und auf mempool.space verlinkt. Dafür gibt es keinen Countdown und keine Gewinn-Anzeige.

### Ehrliche Einordnung (sichtbar im Bereich „Lernen“, nicht als Werbung)
- Ein Hash trifft das Netzwerkziel mit etwa **1 zu 6 · 10²³** (bei Netzwerk-Schwierigkeit ≈ 145 T).
- Ein moderner Miner rechnet rund 260 Billionen Hashes pro Sekunde. Das ist eine Lektion über Arbeitsnachweis, kein Wettbewerb.
- Die App wirbt nie mit einer Gewinnchance.

---

## 4. Architektur

```
Handy-App (PWA, später Capacitor)
   │  WebSocket (wss://)
   ▼
Gateway (Python, asyncio)  ──  baut Header, hasht serverseitig, Rate-Limit
   │  Vorlagen: zuerst Stratum V1 an ckpool, später eigener Vorlagen-Bau
   ▼
ckpool (Solo-Modus)  oder  getblocktemplate/submitblock direkt
   │  RPC + ZMQ
   ▼
Bitcoin Core (eigener Node, gepruned möglich)
```

### Warum der Hash auf dem Server berechnet wird
- **App-Store-Regeln:**
  - Apple 3.1.5(b)(ii): „Apps may not mine for cryptocurrencies unless the processing is performed off device.“
  - Google Play: „We don't allow apps that mine cryptocurrency on devices. We permit apps that remotely manage the mining of cryptocurrency.“
  - → Die App schickt nur die gewählten Werte, das **Gateway baut den Header und hasht**.
- Die App kann den Hash **zur Kontrolle selbst nachrechnen** (JS-SHA-256, ein Hash). Das ist zugleich Lernstoff: „Rechne nach, ob der Server ehrlich ist.“ Abschaltbar.

### Vorlagen: zwei Wege
- **Prototyp: Stratum an ckpool.** Pro aktivem Nutzer eine Verbindung mit `username = <Nutzeradresse>`; ckpool baut die Coinbase. `mining.configure`, `subscribe`, `authorize`; `notify` und `set_difficulty` auswerten. Verbindung beim Öffnen auf, nach X Minuten Inaktivität zu. `mindiff`/`startdiff` niedrig, `dropidle` 0.
- **Problem:** Eine Stratum-Verbindung pro Nutzer skaliert schlecht (Tausende offene Verbindungen, ckpool-Grenzen). Deshalb den **eigenen Vorlagen-Bau früh einplanen** (Schritt 3 in Abschnitt 9, nicht erst „Phase 2“):
  - Gateway holt **eine** Vorlage per `getblocktemplate` und baut pro Nutzer nur die Coinbase (Adresse, extranonce) und die Merkle-Root neu. Das ist billig.
  - Einreichen per `submitblock` direkt an Bitcoin Core. Witness-Commitment und Merkle-Zweige sind Mehrarbeit, aber gut testbar (regtest).
  - Nebeneffekt: Der Code dafür ist selbst Lernstoff (Coinbase-Aufbau, Merkle-Baum).
- **Header und Hash** wie in Share Watch (siehe dort PLAN.md, Abschnitt 3).
- **Rate- und Tageslimit** pro Gerät, IP und Adresse (Vorschlag: 1 Hash pro Sekunde, 500 pro Tag). Verhindert, dass Skripte das Gateway als Gratis-Hasher nutzen oder die Bestenliste kapern (siehe 5b).
- **Speicherung:** SQLite (Prototyp, zu Hause) oder Postgres (zentral) für Lernfortschritt und Statistik.

### Zwei Betriebsarten
1. **Zentral (Standard):** gehostetes Gateway und Node, öffentlich für alle.
2. **Zu Hause:** Das Gateway läuft als Teil von Share Watch auf dem Umbrel gegen den eigenen Bassin, nur im Heimnetz oder per Tailscale.

---

## 5. Bildschirme
1. **Willkommen:** worum es geht (Mining verstehen), Adresse eingeben (Prüfsumme für Bech32/Base58, Hinweis „Nur eine Adresse, deren Schlüssel du besitzt!“)
2. **Werkbank** (Hauptbildschirm)
   - Vorlagen-Karte: Höhe, Vorgänger, Alter der Vorlage, Coinbase mit deiner Adresse
   - Felder: Nonce, Versionsbits, extranonce2, ntime, jeweils mit „Was ist das?“
   - Knopf **Hash berechnen** mit Ablauf-Ansicht: Header-Bytes → SHA-256 → SHA-256 → Ergebnis
   - Anzeige „Dein Hash / Ziel“ als Balken in logarithmischer Skala, Null-Bits gezählt
3. **Lernpfad:** kurze Lektionen in fester Reihenfolge, jede mit einer Aufgabe an der echten Vorlage (siehe Abschnitt 5a)
4. **Verlauf:** letzte Hashes, bester Wert (in Null-Bits), Verteilung der Null-Bits im Vergleich zur Theorie (jedes Bit halbiert die Häufigkeit)
5. **Bestenliste:** Woche und Allzeit, nach Null-Bits und nach Lernfortschritt, nur Spitznamen (siehe 5b)
6. **Netzwerk live:** letzter Block, Netzwerk-Schwierigkeit, Hashrate, wie die Schwierigkeit angepasst wird
7. **Teilen:** Bildkarte „Ich habe verstanden, wie ein Block-Header gebaut wird“ oder „Mein bester Hash: 14 Null-Bits“
8. **Einstellungen:** Spitzname, Adresse, Sprache (DE/EN), Haptik, Nachrechnen im Gerät an/aus, Server (zentral / eigener Umbrel)

### 5a. Fortschritt statt Glücks-Abzeichen
Ziele müssen erreichbar sein. Hex-Nullen sind dafür zu grob (4 Hex-Nullen ≈ 1 zu 65.000 Versuchen, 7 Hex-Nullen ≈ 1 zu 268 Mio.).
- **Lern-Abzeichen (Hauptsache):** Lektion abgeschlossen, „Merkle-Root selbst nachgerechnet“, „Header-Bytes richtig zugeordnet“, „Hash im Gerät nachgeprüft“, „Einen Vorlagenwechsel erlebt“, „Version Rolling verstanden“.
- **Null-Bits in kleinen Schritten (Nebensache):** Jedes Bit halbiert die Chance, das lässt sich gut zeigen. Stufen z. B. 4, 6, 8, 10, 12 Bits (1 zu 16 bis 1 zu 4.096 Versuche). Darüber nur Anzeige des persönlichen Bestwerts, ohne Abzeichen.
- **Übung:** 100 / 1.000 Hashes berechnet.

### 5b. Öffentliche Bestenliste mit festem Tageslimit
Problem: Auch ohne App kann jeder das Gateway direkt ansprechen (das Protokoll ist offen, der Code MIT). Ein Skript könnte so in Sekunden mehr Hashes rechnen als ein Mensch in einem Jahr und die Bestenliste anführen.

Lösung: **ein festes Tageslimit pro Person**, das ein fleißiger Mensch gerade erreicht, aber nicht überschreitet (Vorschlag: 500 Hashes pro Tag, dazu höchstens 1 Hash pro Sekunde).
- Das Limit gilt **gleichzeitig pro Gerät, pro IP-Adresse und pro BTC-Adresse**. Wer viele BTC-Adressen anlegt, landet trotzdem am Limit seiner IP; wer viele IPs nutzt, braucht viele Geräte-Kennungen und Adressen.
- Weil jeder höchstens gleich viele Versuche hat, misst die Bestenliste Ausdauer und ein wenig Glück, aber **kein Rechenzentrum**.
- Einträge nur mit **Spitznamen**, BTC-Adressen werden nie gezeigt.
- Wertung: bester Hash (in Null-Bits) der Woche und Allzeit, daneben Lernfortschritt (Lektionen, Abzeichen), damit die Liste nicht nur Glück belohnt.
- Auffällige Muster (viele Adressen aus einem Netz, gleichmäßige Taktung wie ein Skript) markieren und notfalls aus der Wertung nehmen.

---

## 6. Finanzierung
- **Kostenlos.** Kein Kauf, keine Werbung zum Start.
- **Freiwillige Spenden** (Lightning und On-Chain) sind die eigentliche Finanzierung.
- **Gebühr in der Coinbase: 2 %** (Entscheidung des Nutzers am 04.12.2026). Findet ein Hash einen Block, gehen 98 % der Belohnung an den Nutzer und 2 % an die Spendenadresse von Share Watch (`bc1q8rt0nj5kxl83zdjvc5tjujpm3yt5pj0ymh9662`). Offen sichtbar in der Werkbank und in der Coinbase. Realistisch kommt dabei fast nie etwas zusammen, Spenden bleiben die eigentliche Finanzierung.
- **Später, nach rechtlicher Prüfung:** bezahlte Extras ohne jeden Einfluss auf Ergebnisse (Themes, zusätzliche Lektionen) oder ein Kaufpreis für die App.
- **Nie:** gekaufte Hashes, gekaufte Chancen, Lootboxen.

---

## 7. Recht und Stores
- **Glücksspiel:** Die App ist ein Lernwerkzeug und wird so beschrieben und beworben. Kein Entgelt, keine Gewinnversprechen. Vor jeder Bezahlfunktion eine anwaltliche Einschätzung einholen.
- **Apple und Google:** Auch mit Lern-Ausrichtung kann ein Prüfer es als Mining- oder Glücksspiel-App lesen. Darum: Hashen serverseitig, keine Hintergrundarbeit, in der Review-Notiz Architektur und Lernzweck erklären, Store-Texte ohne „gewinnen“. **Die PWA bleibt der Weg, falls ein Store ablehnt.**
- **Keine Verwahrung:** Im seltenen Fall eines Blocks geht die Belohnung direkt aus der Coinbase an die Nutzeradresse.
- **Datenschutz (DSGVO):** BTC-Adressen sind pseudonyme Daten → Datenschutzerklärung, Löschfunktion, Impressum.
- **Open Source** (MIT) für Gateway und App, damit jeder prüfen kann, was gerechnet wird.

---

## 8. Technik
| Teil | Vorschlag |
|---|---|
| App | TypeScript, Vite, Svelte oder React als **PWA**; später **Capacitor** für iOS und Android |
| Gateway | Python 3.12+ asyncio, `websockets`; Hash- und Stratum-Code aus Share Watch |
| Vorlagen | Prototyp über ckpool, dann eigener Bau per `getblocktemplate`/`submitblock` |
| Datenbank | SQLite (Prototyp, zu Hause) oder Postgres (zentral) |
| Node | Bitcoin Core, gepruned (~10–20 GB), ZMQ hashblock |
| Hosting | ein VPS in Deutschland (z. B. Hetzner), ca. 20–40 €/Monat; Docker Compose |
| Domain/TLS | eigene Domain, Caddy oder Traefik mit Let's Encrypt |
| Monitoring | Healthchecks, Uptime-Kuma |

### Testen
- **regtest:** Dort erreicht etwa jeder zweite Hash das Ziel. Damit lässt sich der ganze Ablauf bis zum eingereichten Block prüfen, inklusive Coinbase mit Nutzeradresse.
- **signet/testnet4:** realistische Abläufe mit echten Blockzeiten.
- Unit-Tests mit den Mitschnitten aus Share Watch (`tests/fixtures/`).

---

## 9. Reihenfolge
1. **Prototyp (Web):** Gateway gegen den eigenen Bassin (Heimnetz) und eine einfache Werkbank-Seite: Felder, Hash berechnen, Ablauf-Ansicht, Ergebnis
   - umgesetzt (04.12.2026, v0.1.0): `gateway/` (asyncio, nur Standardbibliothek), Werkbank-Seite mit Nachrechnen im Browser, Tests aus den Share-Watch-Mitschnitten plus Mini-Pool. Läuft auf dem Umbrel als eigene Test-App `hailmary-werkbank` (Entscheidung des Nutzers, Share Watch bleibt unverändert), verbindet sich dort mit `bassin_ckpool_1:3333`. Image `ghcr.io/croemer-alt/bitcoin-per-hand`.
2. **regtest-Ende-zu-Ende:** Hash trifft Ziel, Block einreichen, Coinbase prüfen
   - umgesetzt (04.12.2026, v0.2.0): CI-Job `regtest` mit Bitcoin Core und dem ckpool-Image von Bassin. Ein über die Werkbank eingegebener Hash wird als Block 102 angenommen, die Coinbase zahlt 50 BTC (regtest) an die Nutzeradresse, danach kommt die Vorlage für 103.
   - **Erkenntnis:** ckpool rechnet mit mindestens Schwierigkeit 1, auch wenn das Netzwerkziel leichter ist („Network diff set to 1.0“). Ein Block über ckpool braucht also auch auf regtest etwa 4 Mrd. Versuche. Der Test sucht die Nonce deshalb mit `tests/nonce_search.c` (SHA-NI) und gibt sie dann über die Werkbank ein. „Fast jeder Hand-Hash ist ein Block“ geht erst mit dem eigenen Vorlagen-Bau (Schritt 3), der direkt an Bitcoin Core einreicht.
3. **Eigener Vorlagen-Bau:** `getblocktemplate`, Coinbase und Merkle pro Nutzer, `submitblock`; ckpool-Verbindungen pro Nutzer ablösen
   - umgesetzt (04.12.2026, v0.3.0): `gateway/template.py`. Eine Vorlage vom Node für alle, pro Nutzer eigene Coinbase (Höhe nach BIP 34, extranonce, Tag `/Bitcoin per Hand/`, 98 % Nutzer, 2 % Gebühr, Witness-Commitment), Merkle-Zweige wie bei Stratum, neuer Block per Abfrage alle 2 s, sonst neue Vorlage alle 30 s. Treffer → ganzer Block mit Witness-Reserve-Wert → `submitblock`. Adressen prüft der Node (`validateaddress`, richtiges Netz). Betriebsart `MODE=node` (Standard in der Umbrel-App, braucht nur noch die Bitcoin-App), `MODE=pool` bleibt für Bassin. CI-Job `regtest-node`: Block mit echter SegWit-Transaktion, Aufteilung 98/2 geprüft.
4. **Lernpfad:** erste Lektionen mit Aufgaben an der echten Vorlage
   - umgesetzt (04.12.2026, v0.4.0): Seite `lernen.html` mit 8 Lektionen (Block-Header, Nonce und Hash, Versionsbits, Coinbase und extranonce, Merkle-Baum, Zeit, Schwierigkeit und Ziel, Block einreichen). Jede Lektion hat einen **Erklärfilm** (etwa 1 Minute): animierte Szenen im Browser mit Untertiteln, auf Wunsch vorgelesen von der Stimme des Geräts (Web Speech), gerechnet mit den echten Werten der aktuellen Vorlage (ohne Adresse: Mitschnitt Block 978.609). Danach eine Aufgabe (Fragen mit Live-Werten, beim Merkle-Baum selbst Ebene für Ebene hochrechnen). 21 Abzeichen: 9 für Lektionen, 12 für die Werkbank (erster Hash, nachgeprüft, Versionsbit, extranonce2, Vorlagenwechsel, 4/6/8/10/12 Null-Bits, 100/1.000 Hashes). Fortschritt nur im Gerät (localStorage).
   - Gemeinsamer Browser-Code in `static/bph.js`; ein Test prüft, dass er denselben Header und Hash baut wie `header.py`.
   - **Hinweis für die Store-Versionen:** Die Filme rechnen einzelne Beispiel-Hashes im Gerät (Anschauung, nichts wird eingereicht). Falls ein Store-Prüfer das beanstandet, liefert das Gateway die Beispielwerte fertig mit.
   - **Verzahnung (v0.5.0, Wunsch des Nutzers):** Die Werkbank führt durch den Lernpfad. Am Anfang ist nur die Nonce frei; Versionsbits, extranonce2 und Zeit werden erst freigeschaltet, wenn die passende Lektion gesehen ist (Film bis zum Ende oder Aufgabe gelöst). Nach bestimmten Hashes (1, 2, 4, 6, 9, 12, 15) und nach einem Vorlagenwechsel erscheint ein Tipp mit Link zur passenden Lektion („Was ist eigentlich eine Nonce?“). Tipps: „Später“ (kommt nach 3 Hashes wieder), ✕ (dieser nie wieder), „Keine Tipps mehr“. Für Erfahrene: „Alles freischalten“. Jeder Schritt im Ablauf und jedes „Was ist das?“ verlinkt den passenden Film. Die Sperre gilt nur in der Oberfläche, das Gateway nimmt weiter alle Werte an.
   - Später möglich: dieselben Filme als echte MP4-Videos (z. B. Remotion) für YouTube und Teilen, englische Fassung.
   - **Weitere Bildschirme (v0.5.0, noch nicht veröffentlicht, Wunsch des Nutzers: mehrere Schritte gesammelt veröffentlichen):** Navigation oben (Werkbank, Lernen, Netzwerk, Du). `netz.html` „Netzwerk live“ über `api/network` vom eigenen Node (letzte Blöcke, Schwierigkeit, Hashrate, Stand und Schätzung der nächsten Anpassung, Vergleich Hand / Gerät / Netz). `du.html`: Statistik, Verteilung der Null-Bits gegen die Theorie, Bildkarte zum Teilen (Canvas, Web Share), Abzeichen, Einstellungen (Spitzname, Vibration, Nachrechnen, Tipps, alles freischalten, zurücksetzen). Bestenliste fehlt noch.
   - **Englische Fassung (v0.5.0):** Alle Seiten, alle 8 Filme mit Vorlesestimme (en-US), Aufgaben, Abzeichen, Tipps und Fehlermeldungen des Gateways (`error_en`, `reason_en`) zweisprachig. Sprache nach Browser (Deutsch bei `de*`, sonst Englisch), umschaltbar unter „Du“ (`bph-lang`). Umsetzung ohne Bibliothek: `L(de, en)` in JS, `data-en`-Attribute im Markup.
   - **Mehr Spiel und Spannung (v0.5.0, Wunsch des Nutzers: „Hashen ist recht trocken“, aber kein Glücksspiel):** `static/game.js`. Der Hash wird Zeichen für Zeichen aufgedeckt, führende Nullen einzeln mit steigendem Ton und Vibration, Null-Bit-Zähler und Balken mit Marken für Rekord und Rundenbesten. Neuer Rekord mit Konfetti, „Knapp!“ bei 1 bis 2 Bits darunter. **Runden** folgen dem echten Netz: Jeder neue Block beendet die Runde mit Zusammenfassung (Dauer, deine Hashes, dein Bester); mit eigenem Node läuft die Uhr ab dem echten letzten Block. **Tagesaufgabe** (aus 8, je Tag fest, nur mit freigeschalteten Feldern) und **Serie** (Tage in Folge). **Stufen** (7) aus Punkten für Lektionen (×3), Abzeichen und Tagesaufgaben, nie aus Glück. Töne abschaltbar unter „Du“. Nichts kostet etwas, nichts verspricht einen Gewinn.
5. **Server aufsetzen:** VPS, Bitcoin Core (gepruned), Gateway, TLS
6. **App ausbauen:** alle Bildschirme aus Abschnitt 5, DE/EN, PWA-Installation, Bestenliste mit Tageslimit
7. **Beta:** Freunde und Bitcoin-Community, Feedback vor allem zu den Erklärungen
8. **Recht:** Impressum, Datenschutz
9. **Capacitor:** iOS- und Android-Builds, Store-Einreichung mit Begründung (Lernzweck, serverseitig); sonst PWA
10. **Optional:** Betriebsart „zu Hause“ in Share Watch

---

## 10. Offene Entscheidungen
- [ ] Name der App
- [ ] Svelte oder React
- [ ] Genaue Höhe des Tageslimits (Vorschlag 500 Hashes pro Tag, 1 pro Sekunde)
- [x] Welche Lektionen zuerst: alle 8 Grundlagen-Lektionen in v0.4.0 (siehe Schritt 4)
- [ ] Bezahlte Extras ja/nein (nach Anwaltsprüfung)

## 11. Namensideen
Der Name sollte nach Lernen und Werkstatt klingen, nicht nach Glück oder Würfeln.
- Bitcoin per Hand
- Hand Hash
- Proof of Thumb
- Hash Lab
- Header Werkstatt
