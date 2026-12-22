# Share Watch für Windows

Dieselbe Auswertung wie die Umbrel-App [Share Watch](../README.md), aber als Programm für einen Windows-PC. Ein Umbrel ist nicht nötig, der Pool kann überall stehen.

## So funktioniert es
Ein PC sieht den Verkehr zwischen Miner und Pool normalerweise nicht. Deshalb verbindet sich der Miner mit dem PC, und der PC leitet jedes Byte unverändert an den Pool weiter:

```
Miner  →  PC mit Share Watch (Port 3333)  →  Pool
```

Eine Kopie wird nebenbei ausgewertet. Fehler in der Auswertung können die Weiterleitung nicht stören. Ist der Pool nicht erreichbar, wird der Miner sofort getrennt, damit er auf seinen Ersatz-Pool wechselt.

## Einrichten
1. `ShareWatch.exe` starten. Weil das Programm nicht signiert ist, zeigt Windows beim ersten Mal „Der Computer wurde durch Windows geschützt“: „Weitere Informationen“, dann „Trotzdem ausführen“.
2. Fragt die Windows-Firewall, den Zugriff für **private Netzwerke** zulassen, sonst erreicht der Miner den PC nicht.
3. Die bisherige Pool-Adresse eintragen und „Speichern und starten“ klicken.
4. Die angezeigte Adresse im Miner als Pool 1 eintragen, den bisherigen Pool als Pool 2. Worker und Passwort bleiben gleich.

Damit sich die Adresse des PCs nicht ändert, ihm im Router eine feste IP-Adresse geben.

## Grenzen
- Der PC muss laufen. Ist er aus, arbeitet der Miner über Pool 2 weiter, diese Shares fehlen dann in der Anzeige.
- Nur Stratum V1 ohne Verschlüsselung.
- Gedacht für Solo-Pools. Bei Pools mit gemeinsamer Auszahlung meldet die Auszahlungsprüfung „falsch“, weil die Belohnung dort an den Pool geht.
- Shares unter Schwierigkeit 1 (sehr kleine Miner) werden weitergeleitet, aber nicht angezeigt.
- Die Oberfläche (`http://127.0.0.1:5090`) ist nur auf dem PC selbst erreichbar, weil es keine Anmeldung gibt.

Daten und Protokoll liegen in `%LOCALAPPDATA%\ShareWatch`.

## Entwicklung
- `core.py` lädt den gemeinsamen Code aus `hailmary-sharewatch/app`, `relay.py` leitet weiter, `sharewatch_win.py` ist das Fenster.
- Tests: `python -m unittest discover -s share-watch-windows/tests`
- Das Programm baut `.github/workflows/windows.yml` mit PyInstaller und prüft es auf Windows mit `tests/smoke_exe.py`.
