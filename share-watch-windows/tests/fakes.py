"""Nachgebauter Pool und Miner, spielen die echten Mitschnitte aus tests/fixtures ab."""
import json
import os
import socket
import threading
import time

FIX = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "tests", "fixtures")
CASE = ("capture_bassin_v2_job_2d.txt", "3e5a116b")


def line(o):
    return json.dumps(o).encode() + b"\n"


def fixture(name=CASE[0]):
    """(notify, [submit, ...]) als Nachrichten."""
    notify, submits = None, []
    with open(os.path.join(FIX, name), "rb") as fh:
        for raw in fh:
            i = raw.find(b"{")
            try:
                o = json.loads(raw[i:]) if i >= 0 else {}
            except ValueError:
                continue
            if o.get("method") == "mining.notify":
                notify = o
            elif o.get("method") == "mining.submit":
                submits.append(o)
    return notify, submits


class FakePool:
    def __init__(self, enonce1=CASE[1], notify=None):
        self.enonce1, self.notify = enonce1, notify or fixture()[0]
        self.got, self.sent = b"", b""
        self.srv = socket.create_server(("127.0.0.1", 0))
        self.port = self.srv.getsockname()[1]
        threading.Thread(target=self.run, daemon=True).start()

    def run(self):
        while True:
            try:
                c, _ = self.srv.accept()
            except OSError:
                return
            threading.Thread(target=self.serve, args=(c,), daemon=True).start()

    def serve(self, c):
        def send(*msgs):
            data = b"".join(line(m) for m in msgs)
            self.sent += data
            # absichtlich mitten in der Zeile geteilt
            c.sendall(data[:37])
            time.sleep(0.02)
            c.sendall(data[37:])
        for raw in c.makefile("rb"):
            self.got += raw
            o = json.loads(raw)
            if o["method"] == "mining.subscribe":
                send({"id": o["id"], "result": [[["mining.notify", "x"]], self.enonce1, 8], "error": None})
            elif o["method"] == "mining.authorize":
                send({"id": o["id"], "result": True, "error": None},
                     {"id": None, "method": "mining.set_difficulty", "params": [234000]}, self.notify)
            else:
                send({"id": o["id"], "result": True, "error": None})

    def close(self):
        self.srv.close()


class FakeMiner:
    def __init__(self, port):
        self.sock = socket.create_connection(("127.0.0.1", port), 5)
        self.sock.settimeout(5)
        self.sent, self.got = b"", b""

    def send(self, o, lines=1):
        data = line(o)
        self.sent += data
        self.sock.sendall(data)
        want = self.got.count(b"\n") + lines
        while self.got.count(b"\n") < want:
            d = self.sock.recv(65536)
            if not d:
                raise ConnectionError("getrennt")
            self.got += d

    def mine(self):
        _, submits = fixture()
        self.send({"id": 1, "method": "mining.subscribe", "params": ["test"]})
        self.send({"id": 2, "method": "mining.authorize", "params": [submits[0]["params"][0], "x"]}, 3)
        for i, s in enumerate(submits):
            self.send({**s, "id": 10 + i})
