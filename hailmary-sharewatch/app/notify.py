"""Benachrichtigungen per ntfy oder Telegram (nur Standardbibliothek).
Wird vom sniffer bei Ereignissen und von web fuer die Testnachricht benutzt."""
import json
import threading
import time
import urllib.parse
import urllib.request

TIMEOUT = 10
_last = {}          # Art -> Zeitpunkt der letzten Nachricht (gegen Nachrichtenfluten)
_lock = threading.Lock()


def valid_url(url):
    try:
        u = urllib.parse.urlparse(url)
    except ValueError:
        return False
    return u.scheme in ("http", "https") and bool(u.netloc) and len(url) <= 300


def enabled(cfg):
    return bool(cfg.get("ntfy_url") or (cfg.get("telegram_token") and cfg.get("telegram_chat")))


def _post(url, data, headers):
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        return r.status


def send_now(cfg, title, text, priority=3, tags=""):
    """Sofort senden. Gibt eine Liste von Fehlertexten zurueck (leer = alles gesendet)."""
    errors = []
    if cfg.get("ntfy_url"):
        try:
            headers = {"Title": title.encode("utf-8").decode("latin-1", "replace"),
                       "Priority": str(priority), "Content-Type": "text/plain; charset=utf-8"}
            if tags:
                headers["Tags"] = tags
            _post(cfg["ntfy_url"], text.encode("utf-8"), headers)
        except Exception as e:
            errors.append(f"ntfy: {e}")
    if cfg.get("telegram_token") and cfg.get("telegram_chat"):
        try:
            url = f"https://api.telegram.org/bot{cfg['telegram_token']}/sendMessage"
            body = json.dumps({"chat_id": cfg["telegram_chat"], "text": f"{title}\n{text}",
                               "disable_web_page_preview": True}).encode()
            _post(url, body, {"Content-Type": "application/json"})
        except Exception as e:
            # Den Token nie in Fehlermeldungen oder Logs zeigen
            errors.append("telegram: " + str(e).replace(cfg["telegram_token"], "***"))
    return errors


def send(cfg, kind, title, text, priority=3, tags="", min_gap=60):
    """Im Hintergrund senden, hoechstens eine Nachricht je Art pro min_gap Sekunden."""
    if not enabled(cfg):
        return False
    now = time.time()
    with _lock:
        if now - _last.get(kind, 0) < min_gap:
            return False
        _last[kind] = now

    def run():
        for err in send_now(cfg, title, text, priority, tags):
            print("Benachrichtigung fehlgeschlagen:", err, flush=True)

    threading.Thread(target=run, daemon=True).start()
    return True
