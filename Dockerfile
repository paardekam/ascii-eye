# ASCII EYE - webversie (server-side render, MJPEG naar de browser).
# Geen pygame/SDL in deze image: alleen numpy + Pillow + FastAPI/uvicorn.

# ---- builder: venv met de dependencies --------------------------------------
FROM python:3.12.15-slim-bookworm AS builder

ENV PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

RUN python -m venv /opt/venv
COPY web/requirements.txt /tmp/requirements.txt
RUN /opt/venv/bin/pip install -r /tmp/requirements.txt

# ---- runtime ------------------------------------------------------------------
FROM python:3.12.15-slim-bookworm AS runtime

# Menlo bestaat niet op Linux; DejaVu Sans Mono is de basis van Menlo.
RUN apt-get update \
    && apt-get install -y --no-install-recommends fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 10001 --create-home --shell /usr/sbin/nologin app

ENV PATH=/opt/venv/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8080 \
    EYE_FONT=/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf

WORKDIR /app
COPY --from=builder /opt/venv /opt/venv
COPY eye.py ./
COPY web/ ./web/

USER 10001
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/health' % os.environ.get('PORT', '8080'), timeout=2)" || exit 1

CMD ["sh", "-c", "exec uvicorn web.server:app --host 0.0.0.0 --port ${PORT:-8080}"]
