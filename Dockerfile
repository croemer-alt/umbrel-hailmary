# Share Watch – ein Image fuer die App (spaeter auch fuer sniffer und web, siehe PLAN.md Abschnitt 4)
# Nur Python-Standardbibliothek, keine weiteren Pakete.
FROM python:3.13-alpine

LABEL org.opencontainers.image.title="Share Watch" \
      org.opencontainers.image.description="Passively re-computes every Stratum V1 share between local miners and a local solo pool" \
      org.opencontainers.image.source="https://github.com/croemer-alt/umbrel-hailmary"

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    STRATUM_PORT=3456 \
    WEB_PORT=5090 \
    DATA_DIR=/data

WORKDIR /app
COPY hailmary-sharewatch/app/sharewatch.py hailmary-sharewatch/app/index.html /app/

VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import os,urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/api/state' % os.environ.get('WEB_PORT','5090'), timeout=4)" || exit 1

# Laeuft vorerst wie v1.0.x als root mit NET_RAW. Trennung in sniffer/web und
# Betrieb ohne root folgen in Schritt 2 des Plans.
CMD ["python", "-u", "/app/sharewatch.py"]
