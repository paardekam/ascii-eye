"""Tests voor de webversie (web/server.py).

Draaien:  pip install -r requirements-dev.txt  &&  pytest -q
Zonder Menlo (Linux/CI) zoekt de test zelf een monospace-font via EYE_FONT;
is er geen enkel bruikbaar font, dan wordt de hele module netjes overgeslagen.
"""
import io
import os
import threading
import time

import pytest

FONT_CANDIDATES = [
    os.environ.get("EYE_FONT", ""),
    "/System/Library/Fonts/Menlo.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    "/usr/share/fonts/dejavu/DejaVuSansMono.ttf",
    "/Library/Fonts/DejaVuSansMono.ttf",
]
_font = next((f for f in FONT_CANDIDATES if f and os.path.exists(f)), None)
if _font is None:
    pytest.skip("geen monospace-font gevonden (zet EYE_FONT)", allow_module_level=True)
os.environ["EYE_FONT"] = _font          # vóór de import van eye/server

from fastapi.testclient import TestClient   # noqa: E402
from PIL import Image                        # noqa: E402

from web import server                       # noqa: E402

BOUNDARY = b"--frame\r\n"


def client():
    return TestClient(server.app)


class Viewer:
    """Houdt een /stream open in een eigen thread en telt de frames."""

    def __init__(self, sid):
        self.sid = sid
        self.frames = 0
        self.first_jpeg = None
        self.started = time.monotonic()
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    def _run(self):
        buf = b""
        with client().stream("GET", "/stream?sid=" + self.sid) as resp:
            self.status = resp.status_code
            self.content_type = resp.headers.get("content-type")
            for chunk in resp.iter_bytes():
                buf += chunk
                while True:
                    start = buf.find(BOUNDARY)
                    nxt = buf.find(BOUNDARY, start + len(BOUNDARY))
                    if start < 0 or nxt < 0:
                        break
                    part = buf[start:nxt]
                    if self.first_jpeg is None:
                        self.first_jpeg = part.split(b"\r\n\r\n", 1)[1][:-2]
                    self.frames += 1
                    buf = buf[nxt:]
                if self._stop.is_set():
                    break

    def wait_frames(self, n, timeout=5.0):
        end = time.monotonic() + timeout
        while self.frames < n and time.monotonic() < end:
            time.sleep(0.02)
        return self.frames >= n

    def close(self):
        self._stop.set()
        self._thread.join(timeout=5)


@pytest.fixture
def viewers():
    opened = []

    def open_(sid):
        v = Viewer(sid)
        opened.append(v)
        assert v.wait_frames(1), "stream leverde geen frame"
        return v

    yield open_
    for v in opened:
        v.close()


def debug(c, sid):
    r = c.get("/debug/session", params={"sid": sid})
    assert r.status_code == 200, r.text
    return r.json()


def post(c, **body):
    return c.post("/input", json=body)


# ------------------------------------------------------------------ tests
def test_health():
    r = client().get("/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}


def test_index_links_stream():
    r = client().get("/")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/html")
    assert r.headers["cache-control"] == "no-store"
    assert "/stream" in r.text


def test_stream_delivers_jpeg_frames(viewers):
    v = viewers("frames1")
    assert v.content_type == "multipart/x-mixed-replace; boundary=frame"
    assert v.wait_frames(10, timeout=2.5), "minder dan 10 frames: %d" % v.frames
    jpeg = v.first_jpeg
    assert jpeg[:2] == b"\xff\xd8" and jpeg[-2:] == b"\xff\xd9"
    img = Image.open(io.BytesIO(jpeg))
    assert img.format == "JPEG"
    assert img.size == (server.E.COLS * server.CW, server.E.ROWS * server.CH)


def test_input_moves_eye_right(viewers):
    c = client()
    viewers("yaw1")
    assert post(c, sid="yaw1", x=0.8, y=0).json() == {"ok": True}
    time.sleep(1.0)
    assert debug(c, "yaw1")["yaw"] > 0.05


def test_input_clamps_and_uses_cookie(viewers):
    c = client()
    viewers("clamp1")
    c.cookies.set("sid", "clamp1")
    r = post(c, x=5, y=-9)              # buiten -1..1 -> geclampt, geen fout
    assert r.status_code == 200
    time.sleep(0.5)
    assert debug(c, "clamp1")["yaw"] > 0.05


def test_two_sessions_are_independent(viewers):
    c = client()
    viewers("indep_a")
    b = viewers("indep_b")
    assert post(c, sid="indep_a", x=0.8, y=0, click=True).status_code == 200
    assert post(c, sid="indep_a", x=0.8, y=0, key="O").status_code == 200
    assert post(c, sid="indep_a", x=0.8, y=0, key="m").status_code == 200
    assert post(c, sid="indep_a", x=0.8, y=0, key="h").status_code == 200
    time.sleep(0.6)
    da, db = debug(c, "indep_a"), debug(c, "indep_b")

    assert da["yaw"] > 0.05
    assert da["threat"] > 0.5 and da["wave_t"] >= 0
    assert da["msg_mode"] is True and da["hud"] is False
    # b is niet aangeraakt (binnen 1,5 s, daarna mag b zelf rondkijken)
    if time.monotonic() - b.started < 1.4:
        assert abs(db["yaw"]) < 0.05
    assert db["threat"] == 0.0 and db["wave_t"] < 0
    assert db["msg_mode"] is False and db["hud"] is True
    assert da["frames"] > 0 and db["frames"] > 0


def test_session_removed_after_disconnect():
    c = client()
    before = c.get("/debug/sessions").json()["count"]
    v = Viewer("gone1")
    assert v.wait_frames(2)
    assert c.get("/debug/sessions").json()["count"] == before + 1
    v.close()
    end = time.monotonic() + 3.0
    while time.monotonic() < end:
        if c.get("/debug/sessions").json()["count"] == before:
            break
        time.sleep(0.05)
    assert c.get("/debug/sessions").json()["count"] == before
    assert c.get("/debug/session", params={"sid": "gone1"}).status_code == 404


@pytest.mark.parametrize("body", [
    {"x": "abc", "y": 0},
    {"x": 0.1},
    {"y": 0.1},
    {"x": 0, "y": 0, "key": "z"},
    {"x": 0, "y": 0, "click": "maybe"},
])
def test_invalid_input_is_422(body):
    assert client().post("/input", json=body).status_code == 422


def test_unknown_sid_is_404():
    c = client()
    r = post(c, sid="does-not-exist", x=0, y=0)
    assert r.status_code == 404
    assert r.json() == {"error": "unknown session"}
    r = c.get("/debug/session", params={"sid": "does-not-exist"})
    assert r.status_code == 404
    assert r.json() == {"error": "unknown session"}


def test_invalid_sid_on_stream_is_422():
    assert client().get("/stream", params={"sid": "bad sid!"}).status_code == 422
