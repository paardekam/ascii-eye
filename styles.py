"""Rendert 1 PNG per stijl/ramp-combi, zodat je kunt kiezen."""
import os, sys, importlib
os.environ.setdefault("SDL_VIDEODRIVER", "dummy")
import numpy as np
from PIL import Image

COMBOS = [("crimson", "ascii"), ("crimson", "blocks"), ("crimson", "minimal"),
          ("matrix", "ascii"), ("ice", "blocks"), ("ember", "ascii"), ("bone", "runes")]

for style, glyphs in COMBOS:
    src = open("eye.py").read()
    src = src.replace('STYLE = "crimson"', f'STYLE = "{style}"', 1)
    src = src.replace('GLYPHS = "ascii"', f'GLYPHS = "{glyphs}"', 1)
    ns = {"__name__": "styled"}
    exec(compile(src, "eye_styled.py", "exec"), ns)
    E = type("M", (), ns)
    atlas, cw, ch = ns["build_atlas"]()
    W, H = ns["COLS"] * cw, ns["ROWS"] * ch
    eo = ns["Eye"]()
    for _ in range(30):
        lum, rgb = eo.frame(1.0, 0.35, 0.25, 0.0, False)
    idx = (lum * (len(ns["RAMP"]) - 1)).astype(np.int32)
    buf = atlas[idx].transpose(0, 2, 1, 3)[..., None] * (rgb[:, None, :, None, :] * 255.0)
    Image.fromarray(buf.reshape(H, W, 3).astype(np.uint8)).save(f"style_{style}_{glyphs}.png")
    print("style_%s_%s.png" % (style, glyphs))
