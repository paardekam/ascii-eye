"""Headless testrender: maakt frame-PNG's zonder venster."""
import os
os.environ.setdefault("SDL_VIDEODRIVER", "dummy")
import numpy as np
from PIL import Image
import eye as E

atlas, cw, ch = E.build_atlas()
eo = E.Eye()

# (naam, t, mousex, mousey, glitch, blink, threat, tekstmodus, klik)
SHOTS = [
    ("rust",      0.0,  0.00,  0.00, 0.0, False, 0.0, False, False),
    ("rechts",    1.0,  0.55,  0.25, 0.0, False, 0.0, False, False),
    ("links",     2.0, -0.60, -0.30, 0.0, False, 0.0, False, False),
    ("glitch",    3.0,  0.10,  0.10, 1.0, False, 0.0, False, False),
    ("overdrive", 4.0,  0.00,  0.00, 0.0, False, 1.0, False, False),
    ("tekst",     5.0,  0.30, -0.10, 0.0, False, 0.0, True,  False),
    ("schokgolf", 6.0,  0.00,  0.00, 0.0, False, 0.0, False, True),
]
for name, t, mx, my, g, b, th, msg, click in SHOTS:
    if click:
        eo.click(t - 0.35)
    for _ in range(25):
        lum, rgb = eo.frame(t, mx, my, g, b, th)
    idx = E.to_index(lum, t, msg)
    E.draw_hud(idx, rgb, eo, 60.0, mx, my, th, msg)
    img = E.compose(atlas, idx, rgb, cw, ch)
    Image.fromarray(img.astype(np.uint8)).save(f"shot_{name}.png")
    print(f"shot_{name}.png  mean={img.mean():.1f}")
print("venster", E.COLS * cw, "x", E.ROWS * ch, " cel", cw, ch)
