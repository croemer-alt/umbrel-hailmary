# Bitcoin per Hand – Plan für die Handy-App

Stand: 04.12.2026 · Arbeitstitel: **„Hail Mary – Bitcoin per Hand“** (Name noch offen, siehe Abschnitt 11)

Eine Handy-App, mit der Nutzer **per Hand echte Bitcoin-Hashes würfeln**: auf **echten, aktuellen Blockvorlagen** eines Solo-Pools. Findet jemand mit unvorstellbarem Glück einen Hash unter dem Netzwerkziel, wird **ein echter Block eingereicht**, und die Belohnung geht an die Adresse des Nutzers.

Vorarbeit und Erkenntnisse stammen aus **Share Watch** (https://github.com/croemer-alt/umbrel-hailmary): Stratum-Parser, Hash-Berechnung, Coinbase-Dekodierung und Test-Mitschnitte.

---

## 1. Idee in einem Satz
Jeder Tipp ist ein echtes Los in der echten Bitcoin-Ziehung, nur eben eines statt 260 Billionen pro Sekunde wie bei einem Antminer.

## 2. Abgrenzung zu bestehenden Projekten (Recherche 04.12.2026)
| Projekt | Was es macht | Unterschied zu uns |
|---|---|---|
| **Unaminer** (beta.unaminer.com, Web, Beta seit 10/2026) | 8 Steine wählen = Nonce eines Block-Headers, der Server hasht | Unklar, ob live und ob Blöcke eingereicht werden; eher Spiel mit eigenem Ziel; nur Web |
| **btclotteryminer.com** | echter Browser-Miner auf Solo-Pool-Jobs (CKPool) | rechnet automatisch; per Hand nur auf historischen Blöcken |
| **SoloPool.com** Browser-Miner | Browser als Lotterie-Miner | rechnet automatisch |
| **notzero** (GitHub) | eigener Node baut Vorlage, ein „Los“ pro Block | Selbsthosting, keine Handy-App |
| Lern-Simulatoren (Brownworth u. a.) | Nonce-Feld, SHA-256 im Browser | nicht mit dem echten Netz verbunden |

**Unser Alleinstellungsmerkmal:** Handy-App, Würfeln per Hand, Live-Jobs, echtes Einreichen und Spiel-Elemente (Bestenliste, Abzeichen, Teilen).

---

## 3. Spielprinzip
1. Der Nutzer gibt **seine BTC-Adresse** ein. Das ist das Ziel der Belohnung. Kein Konto und kein Passwort nötig.
2. Die App zeigt den **aktuellen Job**: Blockhöhe, Belohnung (Subsidy + Gebühren), Vorgänger-Block und „Auszahlung an deine Adresse ✓“.
3. Der Nutzer **dreht selbst** an den Stellen, die auch ein echter Miner verändert:
   - **Nonce** (32 Bit): würfeln, Glücksrad drehen, Wunschzahl oder Geburtsdatum eintippen
   - **Versionsbits** (16 Bit, Maske `1fffe000`): 16 Schalter
   - **extranonce2**: „neues Los ziehen“, ergibt eine neue Coinbase und eine neue Merkle-Root
   - **ntime**: ein paar Sekunden vor oder zurück (in den erlaubten Grenzen)
4. **„Hashen!“** ergibt **genau einen** doppelten SHA-256 mit Animation: führende Nullen, Schwierigkeit, Vergleich zum Netzwerkziel.
5. Erreicht ein Hash das Netzwerkziel, wird der **Block eingereicht**. Die App feiert, und der Nutzer sieht seinen Block auf mempool.space.
6. Neuer Block im Netz (`clean_jobs`): Die Vorlage wird sofort ersetzt, alte Würfe sind wertlos, Hinweis „Neue Runde!“.

### Ehrliche Chancen (müssen in der App sichtbar sein)
- Ein Wurf: etwa **1 zu 6 · 10²³** (bei Netzwerk-Schwierigkeit ≈ 145 T)
- Bei 1 Mio. Nutzern mit je 100 Würfen am Tag: im Schnitt ein Block in rund 17 Billionen Jahren
- Die App spielt das nicht herunter. Der Reiz liegt im echten Los und im Spiel, nicht in einer Gewinnerwartung.

---

## 4. Architektur

```
Handy-App (PWA, später Capacitor)
   │  WebSocket (wss://)
   ▼
Gateway (Python, asyncio)  ──  hasht serverseitig, Bestenliste, Rate-Limit
   │  Stratum V1 (eine Verbindung pro aktivem Nutzer, Worker = Nutzeradresse)
   ▼
ckpool (Solo-Modus, eigene Instanz, Gebühr per donaddress/donation)
   │  RPC + ZMQ
   ▼
Bitcoin Core (eigener Node, gepruned möglich)
```

### Warum der Hash auf dem Server berechnet wird
- **App-Store-Regeln:**
  - Apple 3.1.5(b)(ii): „Apps may not mine for cryptocurrencies unless the processing is performed off device.“
  - Google Play: „We don't allow apps that mine cryptocurrency on devices. We permit apps that remotely manage the mining of cryptocurrency.“
  - → Die App schickt nur die gewählten Werte, das **Gateway baut den Header und hasht**. Die App ist damit eine Fernsteuerung.
- Die App kann den Hash **zur Kontrolle selbst nachrechnen** (JS-SHA-256, ein Hash, vernachlässigbar). Das schafft Vertrauen und lässt sich abschaltbar machen.

### Gateway
- Pro aktivem Nutzer eine Stratum-Verbindung zu ckpool mit `username = <Nutzeradresse>`. ckpool baut dann die Coinbase mit der Nutzeradresse und der Pool-Gebühr.
  - Die Verbindung wird beim Öffnen der App aufgebaut und nach X Minuten Inaktivität geschlossen.
  - `mining.configure` (Versionsbits), `subscribe` (extranonce1), `authorize`; `notify` und `set_difficulty` weiterreichen.
- **Header und Hash** wie in Share Watch (siehe dort PLAN.md, Abschnitt 3).
- **Einreichen:** Erreicht ein Hash die Share-Schwierigkeit, geht er als `mining.submit` an ckpool. Ist er ≤ Netzwerkziel, reicht ckpool den Block selbst bei Bitcoin Core ein. Zusätzlich direkt prüfen und protokollieren.
  - ckpool `mindiff` niedrig, `startdiff` niedrig, `dropidle` 0. Würfe per Hand erreichen praktisch nie Diff 1, das ist egal: Entscheidend ist das Netzwerkziel.
- **Rate-Limit** pro Gerät/IP/Adresse, z. B. 5 Würfe pro Sekunde. Gegen Skripte, die das Gateway zum Gratis-Miner machen. Optional ein Tageslimit.
- **Speicherung:** Postgres oder SQLite für Würfe (nur Statistik), Bestwerte, Bestenliste, Abzeichen.

### Alternative später (Phase 2)
Das Gateway baut die Vorlagen selbst per `getblocktemplate` und reicht per `submitblock` ein, ohne ckpool. Das bedeutet weniger Verbindungen, ist aber mehr Arbeit (Coinbase, Witness-Commitment, Merkle). Erst angehen, wenn ckpool zum Engpass wird.

### Zwei Betriebsarten
1. **Zentral (Standard):** gehostetes Gateway, ckpool und Node, öffentlich für alle Nutzer.
2. **Zu Hause:** Das Gateway läuft als Teil von Share Watch auf dem Umbrel gegen den eigenen Bassin, nur im Heimnetz oder per Tailscale. Ohne Gebühr.

---

## 5. Bildschirme
1. **Willkommen:** kurze Erklärung, ehrliche Chancen, Adresse eingeben (mit Prüfsumme für Bech32/Base58 und Hinweis „Nur eine Adresse, deren Schlüssel du besitzt!“)
2. **Würfeltisch** (Hauptbildschirm)
   - Job-Karte: Höhe, Belohnung, Gebührenaufteilung („98 % an dich · 2 % Pool“), Alter des Jobs
   - Stellschrauben: Nonce (Würfel, Rad, Eingabe), Versionsbits (Schalter), extranonce2 („Neues Los“), ntime (Regler)
   - Großer Knopf **Hashen!** mit Haptik und Animation: Nullen laufen ein, Schwierigkeit
   - Anzeige „Dein Hash / Ziel“ als Balken in logarithmischer Skala
3. **Ergebnis-Verlauf:** letzte Würfe, Bestwert heute und Allzeit, Verteilung der Nullen
4. **Bestenliste:** weltweit, Woche und Allzeit, nach Schwierigkeit. Mit Spitznamen, Adressen werden nie öffentlich gezeigt.
5. **Abzeichen:** erste 4/5/6/7/8 Nullen, 100/1.000/10.000 Würfe, „Bei einem neuen Block dabei“ usw.
6. **Lernen:** Was ist Nonce, Merkle-Root, Coinbase, Schwierigkeit? Mit den interaktiven Erklärungen aus Share Watch.
7. **Netzwerk live:** letzter Block, Netzwerk-Schwierigkeit, Vergleich „Ein Antminer würfelt in dieser Sekunde 260 Billionen Mal“
8. **Teilen:** Bildkarte „Ich habe 7 Nullen per Hand gewürfelt!“ für Social Media
9. **Einstellungen:** Adresse, Sprache (DE/EN), Haptik, Push (neuer Rekord, neuer Block), Server (zentral / eigener Umbrel)

---

## 6. Geld verdienen
- **Start: kostenlos.**
- **Pool-Gebühr 2 %** über ckpool (`donaddress`/`donation`) als zweiter Ausgang in der Coinbase. Die Nutzer zahlen nie etwas, nur im Fall eines Blocks geht ein Anteil an den Betreiber. Das ist branchenüblich (solo.ckpool.org 2 %).
- **Freiwillige Spenden** (Lightning oder On-Chain).
- **Später, nach rechtlicher Prüfung:** bezahlte Extras **ohne Einfluss auf die Chance** (Würfel-Skins, Themes, Statistiken) oder ein Kaufpreis für die App.
- **Nie:** gekaufte Würfe, gekaufte Chancen, Lootboxen.
- **Option:** Echte Miner (Bitaxe & Co.) dürfen ebenfalls auf den Pool. Sie bringen echte Hashrate, und die Gebühr hat dann eine messbare Chance.

---

## 7. Recht und Stores
- **Glücksspiel (GlüStV):** Kritisch ist ein Entgelt für eine Gewinnchance. Deshalb kostenlos starten, ohne Kauf von Würfen. Die App als Lern- und Mining-Spiel positionieren und bewerben, nicht als „Gewinne 3 BTC“. **Vor jeder Bezahlfunktion eine anwaltliche Einschätzung einholen** (IT- und Glücksspielrecht).
- **Apple und Google:** Hashen serverseitig (siehe 4), keine Hintergrundarbeit, kein Akku-Verbrauch. In der Review-Notiz die Architektur erklären. Notfalls bleibt es bei der PWA.
- **Keine Verwahrung:** Die Belohnung geht direkt aus der Coinbase an die Nutzeradresse. Der Betreiber hält nie Kundengeld.
- **Datenschutz (DSGVO):** BTC-Adressen gelten als pseudonyme Daten → Datenschutzerklärung, Löschfunktion. Die Bestenliste zeigt nur Spitznamen. Impressum.
- **Steuern:** Gebühren-Einnahmen im Fall eines Blocks sind Betriebseinnahmen → mit dem Steuerberater klären.
- **Open Source** (MIT) für Gateway und App, damit jeder prüfen kann, dass die Belohnung wirklich an den Nutzer geht.

---

## 8. Technik
| Teil | Vorschlag |
|---|---|
| App | TypeScript, Vite, Svelte oder React als **PWA**; später **Capacitor** für iOS und Android aus derselben Codebasis |
| Gateway | Python 3.12+ asyncio, `websockets`; Stratum-Client und Hash-Code aus Share Watch übernehmen |
| Datenbank | Postgres (zentral) oder SQLite (zu Hause) |
| Pool | ckpool (Solo-Modus) |
| Node | Bitcoin Core, gepruned (~10–20 GB), ZMQ hashblock |
| Hosting | ein VPS in Deutschland (z. B. Hetzner), 4 vCPU / 8 GB / 100 GB, ca. 20–40 €/Monat; Docker Compose |
| Domain/TLS | eigene Domain, Caddy oder Traefik mit Let's Encrypt |
| Monitoring | Healthchecks, Uptime-Kuma, Alarm bei einem gefundenen Block |

### Testen
- **regtest:** Dort trifft etwa jeder zweite Hash das Ziel. Damit lässt sich der komplette Ablauf „Block gefunden → einreichen → feiern“ ohne Glück testen, inklusive Coinbase-Aufteilung 98/2.
- **signet/testnet4:** realistische Abläufe mit echten Blockzeiten.
- Unit-Tests mit den Mitschnitten aus Share Watch (`tests/fixtures/`).

---

## 9. Reihenfolge
1. **Prototyp (Web):** Gateway gegen den eigenen Bassin (Heimnetz) und eine einfache Seite mit Würfeltisch, Hash und Ergebnis
2. **regtest-Ende-zu-Ende:** Block finden, einreichen, Coinbase prüfen (Nutzer + Gebühr)
3. **Server aufsetzen:** VPS, Bitcoin Core (gepruned), ckpool mit Gebühr, Gateway, TLS
4. **App ausbauen:** alle Bildschirme aus Abschnitt 5, DE/EN, Haptik, PWA-Installation
5. **Spiel-Elemente:** Bestenliste, Abzeichen, Teilen, Push
6. **Beta:** Freunde und Bitcoin-Community (z. B. Bitcointalk, Nostr), Feedback
7. **Recht:** Impressum, Datenschutz, ggf. Anwaltsprüfung
8. **Capacitor:** iOS- und Android-Builds, Store-Einreichung mit Architektur-Begründung
9. **Optional:** Betriebsart „zu Hause“ in Share Watch, eigener Vorlagen-Bau (Phase 2), echte Miner auf dem Pool

---

## 10. Offene Entscheidungen
- [ ] Name der App
- [ ] Höhe der Pool-Gebühr (1 oder 2 %)
- [ ] Bezahlversion oder Extras ja/nein (nach Anwaltsprüfung)
- [ ] Echte Miner auf dem Pool zulassen?
- [ ] Rate-Limit und Tageslimit pro Nutzer
- [ ] Svelte oder React

## 11. Namensideen
- Hail Mary – Bitcoin per Hand
- Hand Hash
- Nonce Roller
- Satoshi's Dice (Achtung: alter Name eines Bitcoin-Glücksspiels, eher meiden)
- Proof of Thumb
