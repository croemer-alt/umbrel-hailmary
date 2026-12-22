"""Share Watch fuer Windows: kleines Fenster zum Einrichten, Auswertung im Browser."""
import ctypes
import json
import os
import sys
import time
import tkinter as tk
import urllib.request
import webbrowser
from tkinter import messagebox, ttk

import core
from core import WINDOWS, sw
from relay import Analyzer, PoolAddressError, Relay, local_ip, parse_pool

VERSION = "1.0.0"
CONFIG = os.path.join(sw.DATA_DIR, "windows.json")
WEB_PORTS = range(5090, 5100)
RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"

TEXT = {
    "en": {
        "s1": "1. Where does your miner send its work today?", "pool": "Pool address",
        "pool_hint": "Copy it from your miner's settings, for example umbrel.local:3456",
        "port": "Port on this PC", "start": "Save and start",
        "s2": "2. Enter this address as pool 1 in your miner",
        "s2_hint": "Leave worker and password as they are. Enter your previous pool as pool 2,\n"
                   "so mining continues when this PC is off.",
        "copy": "Copy", "copied": "Copied", "s3": "3. Watch", "open": "Open Share Watch",
        "autostart": "Start with Windows (after signing in)",
        "awake": "While a miner is connected, this PC does not go to sleep.",
        "st_setup": "Enter your pool to begin.", "st_wait": "Ready. Waiting for your miner to connect.",
        "st_conn": "Connected: {n} miner connection(s). Waiting for the first share.",
        "st_live": "Running. {n} miner connection(s), {s} shares since start.",
        "st_down": "The pool cannot be reached: {e}", "st_loop": "The pool address points to this PC itself. "
        "Please enter the address of the real pool.",
        "e_empty": "Please enter the pool address.", "e_port": "The port is missing or wrong. Example: umbrel.local:3456",
        "e_format": "This does not look like a pool address. Example: umbrel.local:3456",
        "e_tls": "Encrypted pool connections (ssl/tls) are not supported. Please use the pool's normal address.",
        "e_v2": "Stratum V2 is not supported. Please use the pool's Stratum V1 address.",
        "e_listen": "The port on this PC must be a number between 1 and 65535.",
        "e_busy": "Port {p} on this PC cannot be used. Please choose another one, for example 3334.\n\n{e}",
        "e_web": "Share Watch could not be started because ports 5090 to 5099 are all in use.",
        "e_auto": "The setting could not be saved: {e}",
        "quit": "Close Share Watch?\n\nYour miner will lose its connection and switch to pool 2, if one is set.\n"
                "To keep it running, minimize the window instead.",
        "noip": "no network",
    },
    "de": {
        "s1": "1. Wohin schickt dein Miner seine Arbeit bisher?", "pool": "Adresse des Pools",
        "pool_hint": "Steht in den Einstellungen deines Miners, zum Beispiel umbrel.local:3456",
        "port": "Port auf diesem PC", "start": "Speichern und starten",
        "s2": "2. Diese Adresse im Miner als Pool 1 eintragen",
        "s2_hint": "Worker und Passwort bleiben, wie sie sind. Den bisherigen Pool als Pool 2 eintragen,\n"
                   "damit der Miner weiterläuft, wenn dieser PC aus ist.",
        "copy": "Kopieren", "copied": "Kopiert", "s3": "3. Zuschauen", "open": "Share Watch öffnen",
        "autostart": "Mit Windows starten (nach der Anmeldung)",
        "awake": "Solange ein Miner verbunden ist, geht dieser PC nicht in den Energiesparmodus.",
        "st_setup": "Trage zuerst deinen Pool ein.", "st_wait": "Bereit. Warte darauf, dass sich dein Miner verbindet.",
        "st_conn": "Verbunden: {n} Miner-Verbindung(en). Warte auf den ersten Share.",
        "st_live": "Läuft. {n} Miner-Verbindung(en), {s} Shares seit dem Start.",
        "st_down": "Der Pool ist nicht erreichbar: {e}", "st_loop": "Als Pool ist dieser PC selbst eingetragen. "
        "Bitte die Adresse des echten Pools eintragen.",
        "e_empty": "Bitte die Adresse des Pools eintragen.", "e_port": "Der Port fehlt oder ist falsch. Beispiel: umbrel.local:3456",
        "e_format": "Das sieht nicht wie eine Pool-Adresse aus. Beispiel: umbrel.local:3456",
        "e_tls": "Verschlüsselte Pool-Verbindungen (ssl/tls) gehen nicht. Bitte die normale Adresse des Pools nehmen.",
        "e_v2": "Stratum V2 geht nicht. Bitte die Stratum-V1-Adresse des Pools nehmen.",
        "e_listen": "Der Port auf diesem PC muss eine Zahl zwischen 1 und 65535 sein.",
        "e_busy": "Port {p} auf diesem PC lässt sich nicht benutzen. Bitte einen anderen nehmen, zum Beispiel 3334.\n\n{e}",
        "e_web": "Share Watch konnte nicht starten, weil die Ports 5090 bis 5099 alle belegt sind.",
        "e_auto": "Die Einstellung konnte nicht gespeichert werden: {e}",
        "quit": "Share Watch beenden?\n\nDein Miner verliert dann die Verbindung und wechselt zu Pool 2, falls eingetragen.\n"
                "Soll es weiterlaufen, das Fenster stattdessen nur minimieren.",
        "noip": "kein Netzwerk",
    },
}


def system_language():
    if WINDOWS:
        return "de" if ctypes.windll.kernel32.GetUserDefaultUILanguage() & 0x3ff == 7 else "en"
    return "de" if (os.environ.get("LANG") or "").startswith("de") else "en"


def load_config():
    cfg = {"pool": "", "listen_port": 3333}
    try:
        with open(CONFIG, encoding="utf-8") as fh:
            cfg.update({k: v for k, v in json.load(fh).items() if k in cfg})
    except (OSError, ValueError, AttributeError):
        pass
    return cfg


def save_config(cfg):
    os.makedirs(sw.DATA_DIR, exist_ok=True)
    with open(CONFIG + ".tmp", "w", encoding="utf-8") as fh:
        json.dump(cfg, fh, indent=2)
    os.replace(CONFIG + ".tmp", CONFIG)


# ---------- Windows: Autostart und Energiesparmodus ----------
def autostart_command():
    if getattr(sys, "frozen", False):
        return f'"{sys.executable}" --minimized'
    return f'"{sys.executable}" "{os.path.abspath(__file__)}" --minimized'


def get_autostart():
    if not WINDOWS:
        return False
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as k:
            return winreg.QueryValueEx(k, "ShareWatch")[0] == autostart_command()
    except OSError:
        return False


def set_autostart(on):
    import winreg
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as k:
        if on:
            winreg.SetValueEx(k, "ShareWatch", 0, winreg.REG_SZ, autostart_command())
        else:
            try:
                winreg.DeleteValue(k, "ShareWatch")
            except FileNotFoundError:
                pass


def keep_awake(on):
    if WINDOWS:  # ES_CONTINUOUS, dazu ES_SYSTEM_REQUIRED (Bildschirm darf ausgehen)
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | (1 if on else 0))


# ---------- Start der Oberflaeche ----------
def running_instance():
    """Port einer schon laufenden Share-Watch-Instanz oder None."""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for port in WEB_PORTS:
        try:
            with opener.open(f"http://127.0.0.1:{port}/healthz", timeout=1) as r:
                if r.read(50) == b"share-watch-windows":
                    return port
        except (OSError, ValueError):
            pass
    return None


def start_web():
    for port in WEB_PORTS:
        try:
            core.start_web(port)
            return port
        except OSError:
            continue
    return None


class App:
    def __init__(self, root, web_port):
        self.root, self.web_port = root, web_port
        self.t = TEXT[system_language()]
        self.cfg = load_config()
        self.relay = None
        self.analyzer = Analyzer()
        self.awake = False
        self.build()
        root.protocol("WM_DELETE_WINDOW", self.quit)
        if self.cfg["pool"]:
            self.start(quiet=True)
        self.tick()

    def build(self):
        t, root = self.t, self.root
        root.title(f"Share Watch {VERSION}")
        root.resizable(False, False)
        icon = os.path.join(getattr(sys, "_MEIPASS", core.HERE), "icon.ico")
        if WINDOWS and os.path.exists(icon):
            root.iconbitmap(default=icon)
        style = ttk.Style()
        style.configure("H.TLabel", font=("Segoe UI", 11, "bold"))
        style.configure("Dim.TLabel", foreground="#5d6672")
        f = ttk.Frame(root, padding=20)
        f.grid()
        self.status = ttk.Label(f, font=("Segoe UI", 10), wraplength=470, justify="left")
        self.status.grid(row=0, column=0, columnspan=3, sticky="w", pady=(0, 14))

        ttk.Label(f, text=t["s1"], style="H.TLabel").grid(row=1, column=0, columnspan=3, sticky="w")
        ttk.Label(f, text=t["pool"]).grid(row=2, column=0, sticky="w", pady=(8, 0), padx=(0, 12))
        self.pool = tk.StringVar(value=self.cfg["pool"])
        entry = ttk.Entry(f, textvariable=self.pool, width=42)
        entry.grid(row=2, column=1, columnspan=2, sticky="we", pady=(8, 0))
        entry.bind("<Return>", lambda e: self.start())
        ttk.Label(f, text=t["pool_hint"], style="Dim.TLabel").grid(row=3, column=1, columnspan=2, sticky="w")
        ttk.Label(f, text=t["port"]).grid(row=4, column=0, sticky="w", pady=(8, 0), padx=(0, 12))
        self.port = tk.StringVar(value=str(self.cfg["listen_port"]))
        ttk.Entry(f, textvariable=self.port, width=8).grid(row=4, column=1, sticky="w", pady=(8, 0))
        ttk.Button(f, text=t["start"], command=self.start).grid(row=4, column=2, sticky="e", pady=(8, 0))

        ttk.Label(f, text=t["s2"], style="H.TLabel").grid(row=5, column=0, columnspan=3, sticky="w", pady=(20, 0))
        self.addr = tk.StringVar(value="–")
        ttk.Entry(f, textvariable=self.addr, state="readonly", width=36, font=("Consolas", 12)).grid(
            row=6, column=0, columnspan=2, sticky="we", pady=(8, 0), padx=(0, 8))
        self.copy_btn = ttk.Button(f, text=t["copy"], command=self.copy)
        self.copy_btn.grid(row=6, column=2, sticky="e", pady=(8, 0))
        ttk.Label(f, text=t["s2_hint"], style="Dim.TLabel").grid(row=7, column=0, columnspan=3, sticky="w", pady=(4, 0))

        ttk.Label(f, text=t["s3"], style="H.TLabel").grid(row=8, column=0, columnspan=3, sticky="w", pady=(20, 0))
        ttk.Button(f, text=t["open"], command=self.open).grid(row=9, column=0, columnspan=3, sticky="we", pady=(8, 0), ipady=4)
        self.auto = tk.BooleanVar(value=get_autostart())
        ttk.Checkbutton(f, text=t["autostart"], variable=self.auto, command=self.toggle_auto).grid(
            row=10, column=0, columnspan=3, sticky="w", pady=(14, 0))
        ttk.Label(f, text=t["awake"], style="Dim.TLabel").grid(row=11, column=0, columnspan=3, sticky="w", pady=(4, 0))

    def start(self, quiet=False):
        """quiet: Start aus gespeicherten Einstellungen, Fehler nur bei Problemen mit dem Port zeigen."""
        t = self.t
        try:
            pool = parse_pool(self.pool.get())
        except PoolAddressError as e:
            messagebox.showwarning("Share Watch", t["e_" + str(e)])
            return
        port = self.port.get().strip()
        if not port.isdigit() or not 0 < int(port) < 65536:
            messagebox.showwarning("Share Watch", t["e_listen"])
            return
        port = int(port)
        if self.relay:
            if (self.relay.pool, self.relay.listen_port) == (pool, port):
                return   # nichts geaendert, Miner nicht unnoetig trennen
            self.relay.stop()
            self.relay = None
        relay = Relay(pool, port, analyzer=self.analyzer)
        try:
            relay.start()
        except OSError as e:
            messagebox.showerror("Share Watch", t["e_busy"].format(p=port, e=e))
            return
        self.relay = relay
        self.cfg = {"pool": "%s:%d" % pool, "listen_port": port}
        if not quiet:
            try:
                save_config(self.cfg)
            except OSError as e:
                messagebox.showerror("Share Watch", t["e_auto"].format(e=e))

    def copy(self):
        self.root.clipboard_clear()
        self.root.clipboard_append(self.addr.get())
        self.copy_btn.configure(text=self.t["copied"])
        self.root.after(1500, lambda: self.copy_btn.configure(text=self.t["copy"]))

    def open(self):
        webbrowser.open(f"http://127.0.0.1:{self.web_port}/")

    def toggle_auto(self):
        try:
            set_autostart(self.auto.get())
        except OSError as e:
            messagebox.showerror("Share Watch", self.t["e_auto"].format(e=e))
            self.auto.set(get_autostart())

    def tick(self):
        t, r = self.t, self.relay
        n = len(r.links) if r else 0
        color = "#5d6672"
        if not r:
            text = t["st_setup"]
        elif r.pool_error:
            text = t["st_loop"] if r.pool_error == "loop" else t["st_down"].format(e=r.pool_error)
            color = "#b42318"
        elif not n:
            text = t["st_wait"]
        else:
            shares = sw.state["shares"]
            text = t["st_live" if shares else "st_conn"].format(n=n, s=shares)
            color = "#1a7f37"
        self.status.configure(text=text, foreground=color)
        self.addr.set(f"stratum+tcp://{local_ip() or t['noip']}:{r.listen_port}" if r else "–")
        if bool(n) != self.awake:
            self.awake = bool(n)
            keep_awake(self.awake)
        self.root.after(1000, self.tick)

    def quit(self):
        if self.relay and self.relay.links and not messagebox.askokcancel("Share Watch", self.t["quit"]):
            return
        if self.relay:
            self.relay.stop()
        time.sleep(1.2)     # die Auswertung schreibt jede Sekunde in die Datenbank
        with sw.lock:
            sw.save_state()
        self.root.destroy()


def open_log():
    """Ohne Konsole gibt es kein stdout. Meldungen in eine Datei schreiben, bei 1 MB neu beginnen."""
    path = os.path.join(sw.DATA_DIR, "sharewatch.log")
    os.makedirs(sw.DATA_DIR, exist_ok=True)
    big = os.path.exists(path) and os.path.getsize(path) > 1_000_000
    sys.stdout = sys.stderr = open(path, "w" if big else "a", encoding="utf-8", buffering=1)


def main():
    if WINDOWS:
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(1)
        except (AttributeError, OSError):
            pass
    port = running_instance()
    if port:   # schon gestartet: nur die Oberflaeche zeigen
        webbrowser.open(f"http://127.0.0.1:{port}/")
        return
    if sys.stdout is None:
        open_log()
    root = tk.Tk()
    if "--minimized" in sys.argv:
        root.iconify()
    core.start_engine()
    port = start_web()
    if port is None:
        messagebox.showerror("Share Watch", TEXT[system_language()]["e_web"])
        return
    App(root, port)
    root.mainloop()


if __name__ == "__main__":
    main()
