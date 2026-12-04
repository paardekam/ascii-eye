"""Eén kijker = één sessie met een eigen oog.

De render-stap hieronder is de loop-body van `eye.main()`, alleen zonder
pygame: in plaats van een venster komt er een JPEG uit. De renderwiskunde
zelf (Eye.frame, to_index, shake_grid, draw_hud, compose) wordt ongewijzigd
uit eye.py gebruikt.
"""
import io
import threading
import time

import numpy as np
from PIL import Image

import eye as E

JPEG_QUALITY = 75
KEYS = ("o", "g", "m", "h", "space")


class Session:
    def __init__(self, sid, atlas, cw, ch):
        self.sid = sid
        self.atlas, self.cw, self.ch = atlas, cw, ch   # gedeeld, alleen-lezen
        self.eye = E.Eye()                             # na build_atlas (CELL_AR)!
        self.buf = np.zeros((E.ROWS, ch, E.COLS, cw, 3), np.float32)
        self.lock = threading.Lock()
        self.t0 = time.monotonic()
        self.next_blink = self.t0 + 3.0
        self.glitch = 0.0
        self.threat = 0.0
        self.msg_mode = False
        self.hud = True
        self.blink_req = False
        self.mx = self.my = 0.0
        self.fps = 24.0
        self.frames = 0
        self._last = None
        # Renders per sessie serialiseren (stream en /frame kunnen tegelijk komen).
        self.render_lock = threading.RLock()
        self.last_jpeg = None          # laatst gerenderde JPEG (voor de throttle)
        self.last_render_t = 0.0       # monotonic, einde van de laatste render
        # Poll-modus (/frame): de reaper ruimt deze sessies op na stilte.
        self.poll = False
        self.last_seen = self.t0       # monotonic, bijgewerkt bij elk /frame

    def now(self):
        """Tijd sinds de start van deze sessie (zoals `t` in main())."""
        return time.monotonic() - self.t0

    # ------------------------------------------------------------ input
    def set_mouse(self, x, y):
        with self.lock:
            self.mx, self.my = x, y

    def click(self):
        with self.lock:
            self.eye.click(self.now())

    def key(self, key):
        with self.lock:
            if key == "o":
                self.threat = 1.0
            elif key == "g":
                self.glitch = 1.0
            elif key == "m":
                self.msg_mode = not self.msg_mode
            elif key == "h":
                self.hud = not self.hud
            elif key == "space":
                self.blink_req = True

    # ------------------------------------------------------------ render
    def poll_frame(self, min_interval):
        """JPEG voor /frame: komt het verzoek binnen `min_interval` seconden na de
        laatste render, dan het laatste frame opnieuw (geen nieuwe render)."""
        with self.render_lock:
            if (self.last_jpeg is not None
                    and time.monotonic() - self.last_render_t < min_interval):
                return self.last_jpeg
            return self.render()

    def render(self):
        """Eén frame renderen en als JPEG-bytes teruggeven (draait in een thread)."""
        with self.render_lock:
            return self._render()

    def _render(self):
        now = time.monotonic()
        t = now - self.t0
        with self.lock:
            blink, self.blink_req = self.blink_req, False
            if now > self.next_blink:
                blink, self.next_blink = True, now + 2.5 + np.random.rand() * 4
            glitch, threat = self.glitch, self.threat
            msg_mode, hud = self.msg_mode, self.hud
            mx, my = self.mx, self.my

        glyph, rgb = self.eye.frame(t, mx, my, glitch, blink, threat)

        with self.lock:
            # Decay zoals in main(); een toets die net binnenkwam niet overschrijven.
            if self.glitch == glitch:
                self.glitch = 0.0 if glitch < 0.02 else glitch * 0.85
            if self.threat == threat:
                self.threat = threat * 0.97

        if threat > 0.05:
            glyph, rgb = E.shake_grid(glyph, rgb, threat * 3)
        idx = E.to_index(glyph, t, msg_mode)
        if hud:
            E.draw_hud(idx, rgb, self.eye, self.fps, mx, my, threat, msg_mode)
        img = E.compose(self.atlas, idx, rgb, self.cw, self.ch, self.buf)

        out = io.BytesIO()
        Image.fromarray(img.astype(np.uint8)).save(out, "JPEG", quality=JPEG_QUALITY)

        # gemeten fps van deze sessie (voor de HUD), licht gedempt
        if self._last is not None:
            dt = now - self._last
            if dt > 0:
                self.fps = self.fps * 0.9 + (1.0 / dt) * 0.1
        self._last = now
        self.frames += 1
        jpeg = out.getvalue()
        # Eindtijd: verzoeken die op deze render wachtten krijgen dit frame terug.
        self.last_jpeg, self.last_render_t = jpeg, time.monotonic()
        return jpeg

    def debug(self):
        with self.lock:
            return {
                "yaw": float(self.eye.yaw),
                "pitch": float(self.eye.pitch),
                "pupil": float(self.eye.pupil),
                "wave_t": float(self.eye.wave_t),
                "glitch": float(self.glitch),
                "threat": float(self.threat),
                "msg_mode": bool(self.msg_mode),
                "hud": bool(self.hud),
                "frames": int(self.frames),
            }
