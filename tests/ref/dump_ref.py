"""Python-referentie voor de JS-port (test-only).

Importeert eye.py en draait per scene uit tests/ref/scenes.json de main()-loop
van eye.py na, maar deterministisch: vaste dt = 1/fps, gescripte muis/toetsen,
geen pygame. Het laatste frame van elke scene gaat als compacte gzip-JSON naar
tests/ref/<scene>.json.gz. Daarnaast tests/ref/atlas.json.gz (de Menlo-atlas
uit eye.build_atlas) zodat de JS-test compose() pixel-exact kan vergelijken.

eye.py wordt NIET gewijzigd. Alleen binnen dit proces:
  - eye.rng wordt vervangen door een stub met een vaste reeks (saccades)
  - np.random.randint geeft de vaste shake-offset uit scenes.json terug

Run:  uv run --with numpy --with pillow python tests/ref/dump_ref.py
      (of .venv/bin/python tests/ref/dump_ref.py)
Vereist /System/Library/Fonts/Menlo.ttc, of EYE_FONT naar een gelijkwaardige
monospace (5x12-cel bij size 9), anders klopt CELL_AR niet met de JS-port.
"""
import base64
import gzip
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, ROOT)

import numpy as np  # noqa: E402

import eye  # noqa: E402


class StubRng:
    """Vervangt eye.rng: random() en uniform() uit een vaste, cyclische reeks."""

    def __init__(self, seq):
        self.seq = list(seq)
        self.i = 0

    def _next(self):
        v = self.seq[self.i % len(self.seq)]
        self.i += 1
        return v

    def random(self):
        return self._next()

    def uniform(self, a, b):
        return a + (b - a) * self._next()


def b64(arr, dtype):
    a = np.ascontiguousarray(arr, dtype=dtype)
    return base64.b64encode(a.tobytes()).decode("ascii")


def tone_class(idx, rgb):
    """0 = zwart (spatie), 1 = bone, 2 = crimson, 3 = blood (incl. DIM).

    Ingedeeld op het groene kanaal: dat schuift niet mee met de glitch-
    kanaalscheiding (alleen rood en blauw rollen) en de paletwaarden liggen
    ver uit elkaar (bone >= 0.58, crimson 0.07..0.09, blood <= 0.04).
    """
    g = rgb[..., 1]
    cls = np.where(g > 0.3, 1, np.where(g > 0.06, 2, 3)).astype(np.uint8)
    return np.where(idx == 0, 0, cls).astype(np.uint8)


def hud_mask(eye_obj, fps, mx, my, threat, msg_mode):
    """Welke cellen stempelt draw_hud? (sentinel -1 in een lege kopie)"""
    idx = np.full((eye.ROWS, eye.COLS), -1, np.int32)
    rgb = np.zeros((eye.ROWS, eye.COLS, 3))
    eye.draw_hud(idx, rgb, eye_obj, fps, mx, my, threat, msg_mode)
    return (idx >= 0).astype(np.uint8)


def run_scene(name, sc, cfg):
    fps_sim = cfg["fps"]
    shake_seq = list(cfg["shake"])
    calls = {"n": 0}
    real_randint = np.random.randint

    def fake_randint(lo, hi=None, *a, **k):
        # vaste offset uit scenes.json, binnen het bereik [lo, hi) dat
        # shake_grid op dat moment vraagt (a = max(1, int(threat * 3)))
        v = shake_seq[calls["n"] % len(shake_seq)]
        calls["n"] += 1
        return min(max(v, lo), hi - 1)

    e = eye.Eye()
    stub = StubRng(cfg["rng_seq"])
    e.rng = stub  # type: ignore[assignment]
    glyph = rgb = idx = None
    glitch = threat = 0.0
    msg_mode = False
    hud = bool(sc.get("hud", True))
    mx, my = sc["mouse"]
    path = {int(p[0]): (p[1], p[2]) for p in sc.get("mouse_path", [])}
    events = {}
    for fr, key in sc.get("events", []):
        events.setdefault(int(fr), []).append(key)
    assert (sc["frames"] - 1) / fps_sim < 3.0, "auto-knipperen valt binnen de scene"

    np.random.randint = fake_randint
    try:
        for n in range(sc["frames"]):
            t = n / fps_sim
            if n in path:
                mx, my = path[n]
            blink = False
            for key in events.get(n, []):
                if key == "CLICK":
                    e.click(t)
                elif key == "G":
                    glitch = 1.0
                elif key == "O":
                    threat = 1.0
                elif key == "M":
                    msg_mode = not msg_mode
                elif key == "H":
                    hud = not hud
                elif key == "SPACE":
                    blink = True
                else:
                    raise ValueError(key)
            glyph, rgb = e.frame(t, mx, my, glitch, blink, threat)
            glitch = 0.0 if glitch < 0.02 else glitch * 0.85
            threat *= 0.97
            if threat > 0.05:
                glyph, rgb = eye.shake_grid(glyph, rgb, threat * 3)
            idx = eye.to_index(glyph, t, msg_mode)
            if hud:
                eye.draw_hud(idx, rgb, e, cfg["hud_fps"], mx, my, threat, msg_mode)
    finally:
        np.random.randint = real_randint

    mask = hud_mask(e, cfg["hud_fps"], mx, my, threat, msg_mode) if hud else \
        np.zeros((eye.ROWS, eye.COLS), np.uint8)
    rgb = np.asarray(rgb, np.float64)
    return {
        "scene": name,
        "frames": sc["frames"],
        "t": (sc["frames"] - 1) / fps_sim,
        "rows": eye.ROWS, "cols": eye.COLS,
        "cell_ar": eye.CELL_AR,
        "ramp": eye.RAMP, "chars": eye.CHARS,
        "state": {
            "yaw": e.yaw, "pitch": e.pitch, "pupil": e.pupil, "idle": e.idle,
            "wave_t": e.wave_t, "blink_t": e.blink_t, "move_t": e.move_t,
            "sacc": list(e.sacc), "sacc_t": e.sacc_t,
            "glitch": glitch, "threat": threat, "msg_mode": msg_mode, "hud": hud,
            "rng_calls": stub.i, "shake_calls": calls["n"],
        },
        # laatste frame; glyph = na shake, voor HUD; idx en rgb = na HUD
        "idx_u8": b64(idx, np.uint8),
        "glyph_u16": b64(np.round(np.clip(glyph, 0, 1) * 65535), "<u2"),
        "rgb_u8": b64(np.round(np.clip(rgb, 0, 1) * 255), np.uint8),
        "tone_u8": b64(tone_class(idx, rgb), np.uint8),
        "hud_mask_u8": b64(mask, np.uint8),
    }


def main():
    font = eye.FONT_PATH
    if not os.path.exists(font):
        sys.exit("font %s ontbreekt; zet EYE_FONT op een monospace met 5x12-cel" % font)
    atlas, cw, ch = eye.build_atlas()          # zet eye.CELL_AR, net als main()
    print("font %s -> cel %dx%d, CELL_AR %.6f" % (font, cw, ch, eye.CELL_AR))
    with open(os.path.join(HERE, "scenes.json"), encoding="utf-8") as f:
        cfg = json.load(f)

    noise = eye.Eye()
    jit = np.ascontiguousarray(noise.jit, "<f4").tobytes()
    grain = np.ascontiguousarray(noise.grain, "<f4").tobytes()
    noise_sha = hashlib.sha256(jit + grain).hexdigest()

    atlas_u8 = np.round(atlas * 255).astype(np.uint8)
    assert np.array_equal(atlas_u8.astype(np.float32) / 255.0, atlas)
    write(os.path.join(HERE, "atlas.json.gz"), {
        "font": os.path.basename(font), "cw": cw, "ch": ch, "n": len(eye.CHARS),
        "chars": eye.CHARS, "masks_u8": b64(atlas_u8, np.uint8),
    })

    for name, sc in cfg["scenes"].items():
        d = run_scene(name, sc, cfg)
        d["noise_sha256"] = noise_sha
        if name == "center":
            # compose-referentie: eye.compose op exact de gedumpte idx + rgb_u8/255,
            # als sha256 van de uint8-pixels (H, W, 3); de JS-test doet hetzelfde
            idx = np.frombuffer(base64.b64decode(d["idx_u8"]), np.uint8)
            rgb = np.frombuffer(base64.b64decode(d["rgb_u8"]), np.uint8)
            idx = idx.reshape(eye.ROWS, eye.COLS).astype(np.intp)
            rgb = rgb.reshape(eye.ROWS, eye.COLS, 3).astype(np.float64) / 255.0
            img = eye.compose(atlas, idx, rgb, cw, ch).astype(np.uint8)
            d["compose_sha256"] = hashlib.sha256(np.ascontiguousarray(img).tobytes()).hexdigest()
        write(os.path.join(HERE, "%s.json.gz" % name), d)


def write(path, obj):
    raw = json.dumps(obj, separators=(",", ":"), sort_keys=True).encode("utf-8")
    with gzip.GzipFile(path, "wb", mtime=0) as f:
        f.write(raw)
    size = os.path.getsize(path)
    print("wrote %-28s %6.1f KB" % (os.path.relpath(path, ROOT), size / 1024))
    assert size < 60 * 1024, "%s is groter dan 60 KB" % path


if __name__ == "__main__":
    main()
