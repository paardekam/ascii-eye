"""ASCII EYE in de browser: server-side render, MJPEG naar de client.

Start (vanuit de repo-root):
    uvicorn web.server:app --host 0.0.0.0 --port 8080

Endpoints
    GET  /                 de pagina (web/index.html), beeld via /stream
    GET  /?mode=poll       dezelfde pagina, beeld via losse /frame-verzoeken
    GET  /health           {"status": "ok"}
    GET  /stream?sid=      MJPEG (multipart/x-mixed-replace), 24 fps, eigen oog per sessie
    GET  /frame?sid=       één JPEG (poll-modus voor webviews zonder MJPEG), max 24 fps
    POST /input            {x, y, sid?, key?, click?}  muis/klik/toetsen voor een sessie
    GET  /debug/session    toestand van één sessie (alleen lezen)
    GET  /debug/sessions   aantal open sessies
"""
import asyncio
import contextlib
import logging
import math
import os
import re
import sys
import threading
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))          # zodat `import eye` werkt

from fastapi import FastAPI, Request                          # noqa: E402
from fastapi.concurrency import run_in_threadpool              # noqa: E402
from fastapi.responses import HTMLResponse, JSONResponse, Response, StreamingResponse  # noqa: E402
from pydantic import BaseModel, field_validator                # noqa: E402

import eye as E                                                # noqa: E402
from web.session import KEYS, Session                          # noqa: E402

log = logging.getLogger("ascii-eye")

FPS = 24
BOUNDARY = "frame"
SID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
# Poll-sessies zonder /frame worden na POLL_TIMEOUT s opgeruimd; de reaper kijkt
# elke REAPER_TICK s. Beide via env aan te passen (de tests zetten ze kort).
POLL_TIMEOUT = float(os.environ.get("EYE_POLL_TIMEOUT", "10"))
REAPER_TICK = float(os.environ.get("EYE_REAPER_TICK", "2"))

# Atlas 1x bij het laden van de module: zet ook E.CELL_AR, dus vóór elke Eye().
ATLAS, CW, CH = E.build_atlas()

INDEX_PATH = Path(__file__).resolve().parent / "index.html"
FALLBACK_HTML = (
    "<!doctype html><title>ASCII EYE</title>"
    "<body style=\"margin:0;background:#000\">"
    "<img src=\"/stream\" alt=\"\" style=\"width:100vw;height:100vh;object-fit:contain\">"
)
try:
    INDEX_HTML = INDEX_PATH.read_text(encoding="utf-8")
except OSError:
    log.warning("web/index.html ontbreekt, minimale pagina wordt gebruikt")
    INDEX_HTML = FALLBACK_HTML


def _without_block(html, name):
    """Haal het blok tussen `// <<name>>` en `// <</name>>` (incl. markers) weg."""
    pattern = r"[ \t]*// <<%s>>\n.*?// <</%s>>\n" % (name, name)
    return re.sub(pattern, "", html, flags=re.DOTALL)


# index.html bevat twee loaders; per modus wordt de andere eruit geknipt, zodat
# de poll-pagina nergens naar de stream verwijst (en `/` nergens naar /frame).
PAGE_STREAM = _without_block(INDEX_HTML, "poll-loader")
PAGE_POLL = _without_block(INDEX_HTML, "stream-loader")
if "/stream" in PAGE_POLL:                     # bv. fallback-pagina zonder markers
    PAGE_POLL = FALLBACK_HTML.replace("/stream", "/frame?sid=fallback")

# Eén proefframe bij het opstarten, zodat de eerste kijker niet op opwarmen wacht.
Session("warmup", ATLAS, CW, CH).render()

SESSIONS: dict = {}
SESSIONS_LOCK = threading.Lock()


# ------------------------------------------------------------ sessies
def _resolve_sid(*candidates):
    """Eerste niet-lege sid uit de kandidaten (in volgorde van voorrang)."""
    for sid in candidates:
        if sid:
            return sid
    return None


def _get_session(sid):
    with SESSIONS_LOCK:
        return SESSIONS.get(sid) if sid else None


def _drop_session(session):
    """Alleen verwijderen als de sid nog naar DEZE sessie wijst."""
    with SESSIONS_LOCK:
        if SESSIONS.get(session.sid) is session:
            del SESSIONS[session.sid]


def _unknown():
    return JSONResponse({"error": "unknown session"}, status_code=404)


def _bad_sid():
    return JSONResponse({"error": "invalid sid"}, status_code=422)


def _poll_session(sid):
    """Bestaande sessie voor deze sid (ook een stream-sessie), of een nieuwe
    poll-sessie. Werkt `last_seen` bij zodat de reaper hem laat staan."""
    with SESSIONS_LOCK:
        session = SESSIONS.get(sid)
        if session is None:
            session = Session(sid, ATLAS, CW, CH)
            session.poll = True
            SESSIONS[sid] = session
        session.last_seen = time.monotonic()
        return session


def reap_poll_sessions(now=None):
    """Verwijder poll-sessies die langer dan POLL_TIMEOUT s geen /frame kregen.
    Stream-sessies (poll=False) blijven staan. Geeft het aantal verwijderde terug."""
    now = time.monotonic() if now is None else now
    with SESSIONS_LOCK:
        stale = [sid for sid, s in SESSIONS.items()
                 if s.poll and now - s.last_seen > POLL_TIMEOUT]
        for sid in stale:
            del SESSIONS[sid]
    return len(stale)


async def _reaper():
    """Achtergrond-task: elke REAPER_TICK s de stille poll-sessies opruimen."""
    while True:
        await asyncio.sleep(REAPER_TICK)
        try:
            reap_poll_sessions()
        except Exception:                      # reaper mag nooit stoppen
            log.exception("reaper faalde")


@asynccontextmanager
async def lifespan(_app):
    task = asyncio.create_task(_reaper())
    try:
        yield
    finally:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task


# De reaper draait als asyncio-task zolang de app leeft (lifespan).
app = FastAPI(title="ASCII EYE", docs_url=None, redoc_url=None, openapi_url=None,
              lifespan=lifespan)


class SessionStream(StreamingResponse):
    """StreamingResponse die de sessie altijd opruimt: klaar, fout of disconnect."""

    def __init__(self, content, session, **kw):
        super().__init__(content, **kw)
        self.session = session

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            _drop_session(self.session)


async def _frames(session):
    period = 1.0 / FPS
    deadline = time.monotonic()
    try:
        while True:
            jpeg = await run_in_threadpool(session.render)
            yield (b"--" + BOUNDARY.encode() + b"\r\n"
                   b"Content-Type: image/jpeg\r\n"
                   b"Content-Length: " + str(len(jpeg)).encode() + b"\r\n\r\n"
                   + jpeg + b"\r\n")
            # Monotone deadline-klok: slapen tot het volgende tijdstip. Loopt het
            # renderen achter, dan geen inhaalslag maar gewoon vanaf nu verder.
            deadline += period
            now = time.monotonic()
            if deadline < now:
                deadline = now
            else:
                await asyncio.sleep(deadline - now)
    finally:
        _drop_session(session)


# ------------------------------------------------------------ routes
@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/", response_class=HTMLResponse)
def index(mode: Optional[str] = None):
    page = PAGE_POLL if mode == "poll" else PAGE_STREAM
    return HTMLResponse(page, headers={"Cache-Control": "no-store"})


@app.get("/frame")
async def frame(sid: Optional[str] = None):
    if not sid or not SID_RE.match(sid):
        return _bad_sid()
    session = _poll_session(sid)
    jpeg = await run_in_threadpool(session.poll_frame, 1.0 / FPS)
    return Response(jpeg, media_type="image/jpeg",
                    headers={"Cache-Control": "no-store"})


@app.get("/stream")
def stream(request: Request, sid: Optional[str] = None):
    new_cookie = False
    sid = _resolve_sid(sid, request.cookies.get("sid"))
    if sid is None:
        sid, new_cookie = uuid.uuid4().hex, True
    if not SID_RE.match(sid):
        return _bad_sid()

    session = Session(sid, ATLAS, CW, CH)
    with SESSIONS_LOCK:
        SESSIONS[sid] = session        # zelfde sid opnieuw = nieuwe sessie
    resp = SessionStream(
        _frames(session), session,
        media_type="multipart/x-mixed-replace; boundary=" + BOUNDARY,
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )
    if new_cookie:
        resp.set_cookie("sid", sid, samesite="lax", httponly=True)
    return resp


class InputBody(BaseModel):
    x: float
    y: float
    sid: Optional[str] = None
    key: Optional[str] = None
    click: bool = False

    @field_validator("x", "y")
    @classmethod
    def clamp(cls, v):
        if not math.isfinite(v):
            raise ValueError("must be a finite number")
        return max(-1.0, min(1.0, v))

    @field_validator("key")
    @classmethod
    def known_key(cls, v):
        if v is None:
            return v
        v = v.lower()
        if v == " ":
            v = "space"
        if v not in KEYS:
            raise ValueError("key must be one of " + ", ".join(KEYS))
        return v


@app.post("/input")
def post_input(body: InputBody, request: Request, sid: Optional[str] = None):
    session = _get_session(_resolve_sid(body.sid, sid, request.cookies.get("sid")))
    if session is None:
        return _unknown()
    session.set_mouse(body.x, body.y)
    if body.click:
        session.click()
    if body.key:
        session.key(body.key)
    return {"ok": True}


@app.get("/debug/session")
def debug_session(sid: str = ""):
    session = _get_session(sid)
    if session is None:
        return _unknown()
    return session.debug()


@app.get("/debug/sessions")
def debug_sessions():
    with SESSIONS_LOCK:
        return {"count": len(SESSIONS)}
