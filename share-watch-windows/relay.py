"""Weiterleitung Miner -> dieser PC -> Pool. Jedes Byte geht unveraendert weiter; eine Kopie wird
in einem eigenen Thread ausgewertet. Fehler in der Auswertung koennen das Mining nicht stoeren."""
import queue
import re
import select
import socket
import threading
import time

from core import WINDOWS, sw

CONNECT_TIMEOUT = 10
MAX_LINE = 1 << 20


class PoolAddressError(ValueError):
    """code: empty | tls | v2 | port | format"""


def parse_pool(text):
    """'stratum+tcp://host:port', 'host:port' -> (host, port)."""
    s = (text or "").strip()
    if not s:
        raise PoolAddressError("empty")
    m = re.match(r"([a-z0-9+]+)://", s, re.I)
    if m:
        scheme = m.group(1).lower()
        if scheme.startswith("stratum2"):
            raise PoolAddressError("v2")
        if "ssl" in scheme or "tls" in scheme:
            raise PoolAddressError("tls")
        s = s[m.end():]
    s = s.split("/")[0]
    m = re.fullmatch(r"([A-Za-z0-9._-]+):(\d{1,5})", s)
    if not m:
        raise PoolAddressError("format" if ":" in s else "port")
    if not 0 < int(m.group(2)) < 65536:
        raise PoolAddressError("port")
    return m.group(1), int(m.group(2))


def local_ip(pool=None):
    """Die Adresse dieses PCs im Heimnetz (es wird nichts gesendet)."""
    for target in ([pool] if pool else []) + [("192.0.2.1", 9)]:
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
                s.connect(target)
                ip = s.getsockname()[0]
            if not ip.startswith("127."):
                return ip
        except OSError:
            pass
    return None


def tune(sock):
    sock.settimeout(None)
    sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    # Tote Verbindungen (Miner ausgesteckt) nach etwa 2 Minuten erkennen statt nach 2 Stunden
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)
    for name, value in (("TCP_KEEPIDLE", 60), ("TCP_KEEPINTVL", 15), ("TCP_KEEPCNT", 4)):
        try:
            sock.setsockopt(socket.IPPROTO_TCP, getattr(socket, name), value)
        except (AttributeError, OSError):
            pass


def shut(sock):
    try:
        sock.shutdown(socket.SHUT_RDWR)
    except OSError:
        pass


class Analyzer:
    """Setzt die Kopie der Daten zu Zeilen zusammen und gibt sie an sharewatch weiter."""

    def __init__(self):
        self.q = queue.Queue(maxsize=20000)
        self.buf = {}
        threading.Thread(target=self.run, daemon=True).start()

    def put(self, *item):
        try:
            self.q.put_nowait(item)
        except queue.Full:   # lieber Anzeige verlieren als das Mining aufhalten
            pass

    def run(self):
        while True:
            item = self.q.get()
            try:
                self.handle(*item)
            except Exception as e:
                print("Fehler bei der Auswertung:", repr(e), flush=True)

    def handle(self, key, from_pool, t, data):
        if data is None:     # Verbindung beendet
            self.buf.pop((key, True), None)
            self.buf.pop((key, False), None)
            with sw.lock:
                sw.conns.pop(key, None)
                sw.event(f"Miner {key[0]} getrennt", "miner_off", ip=key[0])
            return
        *lines, rest = (self.buf.get((key, from_pool), b"") + data).split(b"\n")
        self.buf[key, from_pool] = rest if len(rest) <= MAX_LINE else b""
        for line in lines:
            o = sw.parse_line(line)
            if o is None:
                continue
            try:
                self.message(o, key, from_pool, t)
            except Exception as e:
                print("Fehler bei Nachricht:", repr(e), flush=True)

    @staticmethod
    def message(o, key, from_pool, t):
        if from_pool and o.get("method") == "mining.set_extranonce":
            with sw.lock:
                c = sw.conn_for(key)
                c.enonce1 = sw.state["enonce1"] = str(o["params"][0]).lower()
            return
        sw.on_message(o, key, from_pool, t)
        if from_pool:
            # Hier ist die Anmeldung immer dabei, der extranonce1 also bekannt. Die Suche danach
            # (fuer den Einstieg mitten in eine Sitzung) wuerde bei Mini-Minern mit Shares unter
            # Schwierigkeit 1 nur unnoetig rechnen.
            with sw.lock:
                sw.conn_for(key).search_pause = float("inf")


class Relay:
    def __init__(self, pool, listen_port, bind="0.0.0.0", analyzer=None):
        self.pool = pool                       # (Host, Port)
        self.listen_port = listen_port
        self.bind = bind
        self.analyzer = analyzer or Analyzer()
        self.links = {}                        # key -> (Miner-Socket, Pool-Socket, Ende-Signal)
        self.pool_error = None
        self.lock = threading.Lock()
        self.stopped = False
        self.srv = None

    @property
    def pool_name(self):
        return "%s:%d" % self.pool

    def start(self):
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            if WINDOWS:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            else:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            s.bind((self.bind, self.listen_port))
            s.listen(64)
        except OSError:
            s.close()
            raise
        self.srv = s
        self.listen_port = s.getsockname()[1]
        with sw.lock:
            sw.KNOWN_POOLS[self.pool[1]] = self.pool_name
            sw.BASE_PORTS = {self.pool[1]}
            sw.STRATUM_PORTS = {self.pool[1]}
            text = f"{self.listen_port} -> {self.pool_name}"
            sw.event("Weiterleitung: " + text, "listening", ports=text)
        threading.Thread(target=self.accept, daemon=True).start()

    def stop(self):
        self.stopped = True
        if self.srv:
            shut(self.srv)
            self.srv.close()
        with self.lock:
            links = list(self.links.values())
        for miner, pool, done in links:
            done.set()
            shut(miner)
            shut(pool)

    def accept(self):
        while not self.stopped:
            try:
                miner, addr = self.srv.accept()
            except OSError:
                if self.stopped:
                    return
                time.sleep(0.2)
                continue
            threading.Thread(target=self.link, args=(miner, addr), daemon=True).start()

    def set_pool_error(self, err):
        if (err is None) == (self.pool_error is None):
            self.pool_error = err
            return
        self.pool_error = err
        with sw.lock:
            if err:
                why = "Adresse dieses PCs / address of this PC" if err == "loop" else err
                sw.event(f"Pool {self.pool_name} nicht erreichbar: {why}", "pool_down", pool=self.pool_name, error=why)
            else:
                sw.event(f"Pool {self.pool_name} wieder erreichbar", "pool_up", pool=self.pool_name)

    def link(self, miner, addr):
        """Eine Verbindung. Ist der Pool nicht erreichbar, wird der Miner sofort getrennt,
        damit er auf seinen Ersatz-Pool wechselt."""
        try:
            pool = socket.create_connection(self.pool, CONNECT_TIMEOUT)
        except OSError as e:
            miner.close()
            self.set_pool_error(e.strerror or str(e))
            return
        if pool.getpeername() == pool.getsockname() or (
                pool.getpeername()[1] == self.listen_port and pool.getpeername()[0] == pool.getsockname()[0]):
            # Als Pool ist dieser PC selbst eingetragen: sonst endlose Schleife
            miner.close()
            pool.close()
            self.set_pool_error("loop")
            return
        self.set_pool_error(None)
        key = (addr[0], addr[1], self.pool[1])
        done = threading.Event()
        try:
            tune(miner)
            tune(pool)
            with self.lock:
                if self.stopped:
                    return
                self.links[key] = (miner, pool, done)
            with sw.lock:
                sw.conns.pop(key, None)
                sw.event(f"Miner {key[0]} verbunden", "miner_on", ip=key[0])
            back = threading.Thread(target=self.pump, args=(pool, miner, key, True, done), daemon=True)
            back.start()
            self.pump(miner, pool, key, False, done)
            back.join()
            self.analyzer.put(key, None, 0, None)
        except OSError:
            pass
        finally:
            with self.lock:
                self.links.pop(key, None)
            miner.close()
            pool.close()

    def pump(self, src, dst, key, from_pool, done):
        """Eine Richtung weiterleiten, bis eine der beiden Seiten endet. Anders als unter Linux beendet
        shutdown() unter Windows kein wartendes recv() im anderen Thread, deshalb select und done."""
        try:
            while not done.is_set():
                if not select.select([src], [], [], 0.5)[0]:
                    continue
                data = src.recv(65536)
                if not data:
                    break
                t = time.time()
                dst.sendall(data)
                self.analyzer.put(key, from_pool, t, data)
        except (OSError, ValueError):   # ValueError: Socket schon geschlossen
            pass
        finally:
            done.set()
            shut(src)
            shut(dst)
