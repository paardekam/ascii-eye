"""Rendert een MP4: gescripte 'muis', klik, glitch, overdrive en tekstmodus."""
import os, subprocess
os.environ.setdefault("SDL_VIDEODRIVER", "dummy")
import math
import numpy as np
import eye as E

FPS, DUR = 30, 16
atlas, cw, ch = E.build_atlas()
W, H = E.COLS * cw, E.ROWS * ch
eo = E.Eye()
buf = np.zeros((E.ROWS, ch, E.COLS, cw, 3), np.float32)

p = subprocess.Popen(
    ["ffmpeg", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
     "-r", str(FPS), "-i", "-", "-c:v", "libx264",
     "-pix_fmt", "yuv420p", "-crf", "22", "eye_demo.mp4"],
    stdin=subprocess.PIPE, stderr=subprocess.DEVNULL)

glitch = threat = 0.0
for f in range(FPS * DUR):
    t = f / FPS
    # 0-4s volgt hij de muis, 4-6s ligt de muis stil (saccades), daarna weer
    if t < 4.0 or t > 6.0:
        mx = math.sin(t * 1.1) * 0.9 + math.sin(t * 2.7) * 0.15
        my = math.sin(t * 0.8 + 1.2) * 0.55
    blink = abs(t - 2.4) < 0.02 or abs(t - 9.3) < 0.02
    if abs(t - 7.0) < 0.02:
        eo.click(t)                    # schokgolf
    if abs(t - 9.8) < 0.02:
        glitch = 1.0
    if abs(t - 11.5) < 0.02:
        threat = 1.0
    msg = t > 13.2

    lum, rgb = eo.frame(t, mx, my, glitch, blink, threat)
    glitch = 0.0 if glitch < 0.02 else glitch * 0.88
    threat *= 0.985

    if threat > 0.05:
        lum, rgb = E.shake_grid(lum, rgb, threat * 3)
    idx = E.to_index(lum, t, msg)
    E.draw_hud(idx, rgb, eo, 60.0, mx, my, threat, msg)
    img = E.compose(atlas, idx, rgb, cw, ch, buf)
    p.stdin.write(img.astype(np.uint8).tobytes())
p.stdin.close()
p.wait()
print("klaar: eye_demo.mp4")
