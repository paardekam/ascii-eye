"""ASCII EYE in de browser: server-side render, MJPEG naar de client.

Start (vanuit de repo-root):
    uvicorn web.server:app --host 0.0.0.0 --port 8080

Endpoints
    GET  /                 de pagina (web/index.html)
    GET  /health           {"status": "ok"}
    GET  /stream?sid=      MJPEG (multipart/x-mixed-replace), 24 fps, eigen oog per sessie
    POST /input            {x, y, sid?, key?, click?}  muis/klik/toetsen voor een sessie
    GET  /debug/session    toestand van één sessie (alleen lezen)
    GET  /debug/sessions   aantal open sessies
"""
import asyncio
import logging
import math
import re
import sys
import threading
import time
import uuid
from pathlib import Path
from typing import Optional

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))          # zodat `import eye` werkt

from fastapi import FastAPI, Request                          # noqa: E402
from fastapi.concurrency import run_in_threadpool              # noqa: E402
from fastapi.responses import HTMLResponse, JSONResponse, StreamingResponse  # noqa: E402
from pydantic import BaseModel, field_validator                # noqa: E402

import eye as E                                                # noqa: E402
from web.session import KEYS, Session                          # noqa: E402

log = logging.getLogger("ascii-eye")

FPS = 24
BOUNDARY = "frame"
SID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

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

# Eén proefframe bij het opstarten, zodat de eerste kijker niet op opwarmen wacht.
Session("warmup", ATLAS, CW, CH).render()

SESSIONS: dict = {}
SESSIONS_LOCK = threading.Lock()

app = FastAPI(title="ASCII EYE", docs_url=None, redoc_url=None, openapi_url=None)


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
def index():
    return HTMLResponse(INDEX_HTML, headers={"Cache-Control": "no-store"})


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
