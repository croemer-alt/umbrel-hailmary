"""Laedt den gemeinsamen Share-Watch-Code (hailmary-sharewatch/app) unter Windows.
Dort wird nichts geaendert: Mitschnitt und Webserver-Start ersetzt dieses Paket."""
import os
import pathlib
import sqlite3
import sys
import threading
import types
from http.server import ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
WINDOWS = sys.platform == "win32"

# Muss alles VOR dem Import von sharewatch passieren
if not getattr(sys, "frozen", False):
    sys.path.insert(0, os.path.join(HERE, "..", "hailmary-sharewatch", "app"))
try:
    import fcntl  # noqa: F401
except ImportError:   # gibt es unter Windows nicht, gebraucht wird es nur fuer den Mitschnitt
    sys.modules["fcntl"] = types.ModuleType("fcntl")
if WINDOWS:
    # "Europe/Berlin" versteht die Windows-Laufzeit nicht. Leer = Zeitzone des Systems.
    os.environ["TZ"] = ""


def default_data_dir():
    base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
    return os.path.join(base, "ShareWatch")


os.environ["DATA_DIR"] = os.environ.get("SHAREWATCH_DATA") or default_data_dir()

import sharewatch as sw  # noqa: E402
import store  # noqa: E402

# Auf dem PC gibt es genau einen Pool, er wird im Fenster eingestellt. Die Port-Felder der
# Oberflaeche haetten keine Wirkung und werden ausgeblendet.
PAGE_EXTRA = """<style>
label[data-i=s_watched], #sbase, label[for=sports], #sports, #sports + .hint { display:none; }
</style>
<script>
Object.assign(T.en.ev, {pool_down:"Pool {pool} cannot be reached: {error}", pool_up:"Pool {pool} can be reached again",
  listening:"Forwarding: {ports}", miner_on:"Miner {ip} connected", miner_off:"Miner {ip} disconnected"});
Object.assign(T.de.ev, {pool_down:"Pool {pool} ist nicht erreichbar: {error}", pool_up:"Pool {pool} ist wieder erreichbar",
  listening:"Weiterleitung: {ports}", miner_on:"Miner {ip} verbunden", miner_off:"Miner {ip} getrennt"});
</script>
</body>"""


class Reader(store.Reader):
    """Wie store.Reader, aber mit einer Datei-URI, die auch Windows-Pfade und Sonderzeichen vertraegt."""

    def _connect(self):
        uri = pathlib.Path(self.path).absolute().as_uri() + "?mode=ro"
        return sqlite3.connect(uri, uri=True, timeout=2)


class Web(sw.Web):
    def allowed(self):
        # Nur Aufrufe an diesen PC selbst. Schuetzt vor fremden Internetseiten, deren Name
        # auf 127.0.0.1 zeigt (DNS-Rebinding).
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
        if host in ("127.0.0.1", "localhost"):
            return True
        self.send(403, b"forbidden", "text/plain")
        return False

    def do_GET(self):
        if not self.allowed():
            return
        if self.path in ("/", "/index.html"):
            with open(os.path.join(sw.APP_DIR, "index.html"), encoding="utf-8") as fh:
                page = fh.read().replace("</body>", PAGE_EXTRA)
            self.send(200, page.encode(), "text/html; charset=utf-8")
        elif self.path == "/healthz":
            self.send(200, b"share-watch-windows", "text/plain")
        else:
            super().do_GET()

    def do_POST(self):
        if self.allowed():
            super().do_POST()


class WebServer(ThreadingHTTPServer):
    # Unter Windows wuerde SO_REUSEADDR erlauben, dass zwei Programme denselben Port belegen
    allow_reuse_address = not WINDOWS
    daemon_threads = True


def start_engine():
    """Auswertung starten (Einstellungen, Datenbank, Speichern). Die Daten liefert relay.py."""
    sw.capture = lambda: None
    threading.Thread(target=sw.run_sniffer, daemon=True).start()


def start_web(port):
    """Oberflaeche nur fuer diesen PC (127.0.0.1), weil es hier keine Anmeldung gibt."""
    srv = WebServer(("127.0.0.1", port), Web)
    sw.reader = Reader(sw.DATA_DIR)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv
