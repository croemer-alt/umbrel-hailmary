# Bitcoin per Hand - Gateway mit Werkbank-Seite (Prototyp).
# Nur Python-Standardbibliothek, keine weiteren Pakete. Laeuft ohne root und ohne Rechte.
FROM python:3.13-alpine

LABEL org.opencontainers.image.title="Bitcoin per Hand" \
      org.opencontainers.image.description="Learn how Bitcoin mining works: build a real block header from a live template and compute one hash at a time" \
      org.opencontainers.image.source="https://github.com/croemer-alt/umbrel-hailmary" \
      org.opencontainers.image.licenses="MIT"

RUN adduser -D -H -u 1000 handhash

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    WEB_PORT=5091 \
    POOL_HOST=bassin_ckpool_1 \
    POOL_PORT=3333

WORKDIR /app
COPY gateway/*.py /app/
COPY gateway/static /app/static

USER 1000:1000
EXPOSE 5091

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import os,urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/healthz' % os.environ.get('WEB_PORT','5091'), timeout=4)" || exit 1

CMD ["python", "-u", "/app/gateway.py"]
