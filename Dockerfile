# Share Watch – ein Image fuer beide Dienste (siehe PLAN.md Abschnitt 4):
#   sniffer: python-sniffer /app/sharewatch.py sniffer   (host-Netz, nur CAP_NET_RAW, kein Port)
#   web:     python /app/sharewatch.py web               (hinter dem Umbrel app_proxy, keine Rechte)
# Nur Python-Standardbibliothek, keine weiteren Pakete.
FROM python:3.13-alpine

LABEL org.opencontainers.image.title="Share Watch" \
      org.opencontainers.image.description="Passively re-computes every Stratum V1 share between local miners and a local solo pool" \
      org.opencontainers.image.source="https://github.com/croemer-alt/umbrel-hailmary"

# Eigene Kopie des Interpreters mit CAP_NET_RAW als Datei-Capability. So kann der
# sniffer ohne root mitlesen, und der normale "python" (fuer web) bleibt ohne Rechte.
# Die Capability wird direkt als xattr gesetzt (VFS_CAP_REVISION_2, effective, CAP_NET_RAW = Bit 13),
# damit kein Zusatzpaket (libcap) noetig ist.
RUN cp "$(readlink -f /usr/local/bin/python3)" /usr/local/bin/python-sniffer \
 && python -c "import os,struct; os.setxattr('/usr/local/bin/python-sniffer', 'security.capability', struct.pack('<IIIII', 0x02000001, 1 << 13, 0, 0, 0))" \
 && adduser -D -H -u 1000 sharewatch \
 && mkdir -p /data && chown 1000:1000 /data

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    STRATUM_PORTS=3456,2018,23334 \
    WEB_PORT=5090 \
    DATA_DIR=/data \
    HISTORY_DAYS=30

WORKDIR /app
COPY hailmary-sharewatch/app/sharewatch.py hailmary-sharewatch/app/store.py hailmary-sharewatch/app/address.py hailmary-sharewatch/app/index.html /app/

USER 1000:1000
VOLUME ["/data"]

# Healthcheck fuer web. Der sniffer setzt im Compose-File "sharewatch.py health-sniffer".
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import os,urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/healthz' % os.environ.get('WEB_PORT','5090'), timeout=4)" || exit 1

CMD ["python", "-u", "/app/sharewatch.py", "web"]
