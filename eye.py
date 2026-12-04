"""
ASCII EYE - een 3D bol, gerenderd als tekst.

Geen plaatje, geen video: per tekencel wordt een helderheid uitgerekend en
daar wordt een letter bij gekozen. ~9000 letters per frame, 60x per seconde.

Run:  .venv/bin/python eye.py

  muis            kijkrichting (en hoe dichterbij, hoe scherper hij volgt)
  klik            schokgolf door de iris
  O               OVERDRIVE: pupil knijpt, beeld schudt, glitch
  G               glitch-burst
  SPATIE          knipperen
  M               tekstmodus aan/uit (het oog is opgebouwd uit een zin)
  H               telemetrie-overlay aan/uit
  ESC             sluiten

Laat je muis 1,5 seconde stilliggen en hij gaat zelf rondkijken (saccades).
"""
import math
import os
import time

import numpy as np

try:
    import pygame
except ImportError:          # webversie (container) draait zonder pygame
    pygame = None
from PIL import Image, ImageDraw, ImageFont

# ---- hier draai je aan ----------------------------------------------------
COLS, ROWS = 200, 46          # raster; liggend formaat zoals de bron
FONT_SIZE = 9                 # 9 -> cel 5x12 px -> venster 1000x552
STYLE = "crimson"             # crimson | matrix | ice | ember | bone
GLYPHS = "ascii"              # ascii | code | blocks | minimal | runes
TONES = 3                     # 3 = xerox-look (wit/rood/bloed), 0 = vloeiend
ZOOM = 1.90                   # >1 = verder ingezoomd op de bol
INVERT_Y = False              # True als het oog de verkeerde kant op kijkt
LIDS = True                   # oogleden + knipperen
HUD = True                    # telemetrie-overlay
SCANLINES = 0.22              # 0 = uit, 0.5 = zware CRT
MESSAGE = "I SEE YOU  "       # tekstmodus: waar het oog van gemaakt is
FPS = 60
FONT_PATH = os.environ.get("EYE_FONT", "/System/Library/Fonts/Menlo.ttc")
# ---------------------------------------------------------------------------

RAMPS = {
    "ascii":   " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$",
    "code":    " .,:;'\"`^-_~+=<>!?/\\|()[]{}*&^%$#@abcdefghijklmnopqrstuvwxyz0123456789",
    "blocks":  "  ...::----===+++***###%%%@@@\u2591\u2591\u2592\u2592\u2593\u2593\u2588",
    "minimal": " .:-=+*#%@",
    "runes":   " .\u00b7:\u2022\u00ac\u2510\u2502\u251c\u2524\u253c\u03bb\u0192\u00a7\u00df\u00e6\u00d8\u03a6\u03a9\u2593\u2588",
}
PALETTES = {              # (licht, midden, donker) - de drie xerox-tonen
    "crimson": ((0.97, 0.95, 0.92), (0.94, 0.09, 0.14), (0.52, 0.04, 0.06)),
    "matrix":  ((0.85, 1.00, 0.86), (0.10, 0.95, 0.35), (0.03, 0.30, 0.11)),
    "ice":     ((0.93, 0.98, 1.00), (0.20, 0.65, 1.00), (0.09, 0.20, 0.45)),
    "ember":   ((1.00, 0.95, 0.82), (1.00, 0.50, 0.05), (0.38, 0.09, 0.01)),
    "bone":    ((1.00, 0.99, 0.97), (0.55, 0.53, 0.51), (0.18, 0.17, 0.17)),
}
RAMP = RAMPS[GLYPHS]
# De atlas bevat de ramp PLUS alles wat de HUD en de tekstmodus nodig hebben.
# De ramp houdt index 0..len(RAMP)-1, dus de helderheid->letter-stap verandert niet.
EXTRA = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 .:+-|[]=%"
CHARS = RAMP + "".join(sorted(set(EXTRA + MESSAGE) - set(RAMP)))
BONE    = np.array(PALETTES[STYLE][0], np.float32)
CRIMSON = np.array(PALETTES[STYLE][1], np.float32)
BLOOD   = np.array(PALETTES[STYLE][2], np.float32)
DIM     = BLOOD * 0.8
CELL_AR = 0.42                # breedte/hoogte van een cel, gezet door build_atlas


# ------------------------------------------------------------- glyph-atlas
def build_atlas(font_path=FONT_PATH, size=FONT_SIZE):
    """Rasteriseer elk teken 1x naar een grijswaarden-masker (N, h, w).

    Dit is de hele truc achter 'tekst als beeld': een glyph is gewoon een
    klein bitmapje. Eenmalig renderen, daarna alleen nog numpy.
    """
    global CELL_AR
    font = ImageFont.truetype(font_path, size)
    asc, desc = font.getmetrics()
    ch = asc + desc
    cw = int(round(font.getlength("M")))
    CELL_AR = cw / ch
    atlas = np.zeros((len(CHARS), ch, cw), np.float32)
    for i, c in enumerate(CHARS):
        img = Image.new("L", (cw, ch), 0)
        ImageDraw.Draw(img).text((0, 0), c, font=font, fill=255)
        atlas[i] = np.asarray(img, np.float32) / 255.0
    return atlas, cw, ch


def blur(a):
    """Goedkope 3x3 box-blur met rolls - voor de bloom."""
    b = (a + np.roll(a, 1, 1) + np.roll(a, -1, 1)) / 3.0
    return (b + np.roll(b, 1, 0) + np.roll(b, -1, 0)) / 3.0


# ------------------------------------------------------------- het oog zelf
class Eye:
    def __init__(self):
        # Schermcoordinaat per cel. Cellen zijn hoger dan breed, dus de x-as
        # wordt met de celverhouding gecorrigeerd, anders krijg je een ei.
        ar = (COLS / ROWS) * CELL_AR
        x = np.linspace(-1.0, 1.0, COLS) * ar / ZOOM
        y = np.linspace(1.0, -1.0, ROWS) / ZOOM
        self.px, self.py = np.meshgrid(x, y)
        self.yaw = self.pitch = 0.0
        self.pupil = 1.0
        self.blink_t = -9.0
        self.wave_t = -9.0            # tijdstip van de laatste klik
        self.sacc = (0.0, 0.0)        # eigen kijkdoel als de muis stilligt
        self.sacc_t = 0.0
        self.last_m = (0.0, 0.0)
        self.move_t = 0.0
        self.idle = 0.0
        # Vast ruisveld: zorgt dat buren NIET dezelfde letter krijgen. Zonder
        # dit wordt een egaal vlak een muur van 1 teken, en dat is lelijk.
        rng = np.random.default_rng(7)
        self.rng = rng
        self.jit = rng.random((ROWS, COLS)).astype(np.float32)
        self.grain = rng.random((ROWS, COLS)).astype(np.float32)

    def click(self, t):
        self.wave_t = t

    def frame(self, t, mx, my, glitch=0.0, blink_now=False, threat=0.0):
        px, py = self.px, self.py

        # --- kijkdoel. Beweegt de muis niet, dan gaat hij zelf rondkijken:
        #     saccades (snelle sprongetjes) + een constante micro-tremor.
        #     Dat is wat een oog "levend" maakt in plaats van een animatie.
        if abs(mx - self.last_m[0]) + abs(my - self.last_m[1]) > 0.004:
            self.move_t, self.last_m = t, (mx, my)
        self.idle = t - self.move_t
        if self.idle > 1.5:
            if t - self.sacc_t > 0.6 + self.rng.random() * 0.9:
                self.sacc_t = t
                self.sacc = (self.rng.uniform(-1, 1), self.rng.uniform(-0.7, 0.7))
            mx, my = self.sacc
            follow = 0.30                      # saccade = snelle sprong
        else:
            # cursor hook: hoe dichter de muis bij het midden, hoe scherper
            # hij volgt. Geeft het gevoel dat hij je echt in de gaten houdt.
            follow = 0.10 + 0.12 * max(0.0, 1.0 - math.hypot(mx, my))

        sgn = 1.0 if INVERT_Y else -1.0
        tgt_yaw, tgt_pitch = mx * 0.80, sgn * my * 0.60
        self.yaw += (tgt_yaw - self.yaw) * follow
        self.pitch += (tgt_pitch - self.pitch) * follow
        self.yaw += math.sin(t * 31.0) * 0.0035 + math.sin(t * 17.3) * 0.0025
        self.pitch += math.cos(t * 27.0) * 0.0030
        speed = abs(tgt_yaw - self.yaw) + abs(tgt_pitch - self.pitch)

        tgt_pupil = (1.0 + 0.8 * min(speed * 3.0, 1.0) + 0.08 * math.sin(t * 1.7)
                     - 0.50 * threat)
        self.pupil += (tgt_pupil - self.pupil) * 0.15

        if blink_now:
            self.blink_t = t
        k = (t - self.blink_t) / 0.22
        lid = 1.0 if k > 1.0 else abs(k * 2 - 1) ** 0.6   # 1 open, 0 dicht

        # --- 1. straal -> bol (orthografisch, bol straal 1 in de oorsprong)
        r2 = px * px + py * py
        hit = r2 < 1.0
        nz = np.sqrt(np.clip(1.0 - r2, 0.0, 1.0))
        nx, ny = px, py                       # normaal van een eenheidsbol = punt zelf

        # --- 2. draai de normaal terug naar oog-ruimte (zo draait de textuur mee)
        cy, sy = math.cos(-self.yaw), math.sin(-self.yaw)
        x2 = cy * nx + sy * nz
        z1 = -sy * nx + cy * nz
        cp, sp = math.cos(-self.pitch), math.sin(-self.pitch)
        y2 = cp * ny - sp * z1
        z2 = sp * ny + cp * z1

        ang = np.arccos(np.clip(z2, -1, 1))   # hoek vanaf de pupil-as
        theta = np.arctan2(y2, x2)            # hoek rondom de as

        iris_r = 0.62
        pupil_r = 0.17 * self.pupil
        # een wijdere pupil duwt de irisvezels naar buiten, net als in het echt
        warp = 1.0 / max(0.55, self.pupil) - 1.0
        u = np.clip(ang / iris_r * (1.0 + warp * 0.45), 0, 2)

        # schokgolf na een klik: een ring die naar buiten loopt en de vezels
        # onderweg opzij duwt
        wv = t - self.wave_t
        ring = None
        if 0.0 <= wv < 1.3:
            decay = max(0.0, 1.0 - wv / 1.3)
            front = 0.12 + wv * 1.5
            ring = np.exp(-((ang - front) ** 2) / 0.0018) * decay
            u = np.clip(u + ring * 0.22, 0, 2)

        # --- 3. textuur
        # sclera: oogwit met bloedvaten (ruis in theta, alleen buiten de iris)
        veins = (np.sin(theta * 9 + np.sin(ang * 11 + 0.7) * 2.2) *
                 np.sin(theta * 23 + ang * 5) * np.sin(ang * 31))
        vein_m = np.clip(veins * (3.0 - 1.1 * threat) - 1.1, 0, 1) * \
            np.clip((ang - iris_r) * 2.4, 0, 1)
        sclera = 0.80 * (1.0 - 0.45 * vein_m)

        # iris: lange radiale vezels, scherp, met dikkere "spaken" ertussen
        fiber = 0.5 + 0.5 * np.sin(theta * 17 + np.sin(theta * 3) * 1.6 + u * 2)
        spokes = 0.5 + 0.5 * np.sin(theta * 6 - 0.8 + u * 1.2)
        fiber = fiber ** 1.5 * (0.45 + 0.55 * spokes ** 2)
        # Radiaal profiel van de iris als knikpuntenlijst: donkere band om de
        # pupil, felle collarette-krans, mat middenveld, lichte rand, donkere
        # limbus. Deze banden geven de grote vlakken die je in de bron ziet.
        band = np.interp(u, [0.00, 0.30, 0.40, 0.47, 0.56, 0.80, 0.89, 0.96, 1.00],
                            [0.00, 0.08, 0.26, 1.00, 0.50, 0.40, 0.92, 0.10, 0.06])
        iris = band * (0.55 + 0.75 * fiber)

        lum = np.where(ang < iris_r, iris, sclera)
        lum = np.where(ang < pupil_r + 0.03, lum * 0.15, lum)     # zachte pupilrand
        lum = np.where(ang < pupil_r, 0.0, lum)
        if ring is not None:
            lum = lum + ring * 0.85 * (ang > pupil_r)

        tex = lum.copy()      # textuur zonder belichting: bepaalt straks de TOON

        # --- 4. belichting: lambert + natte highlight
        lx, ly, lz = -0.42, 0.50, 0.76
        ndl = nx * lx + ny * ly + nz * lz
        lum *= 0.90 + 0.14 * np.clip(ndl, 0, 1)
        lum *= 0.86 + 0.14 * nz ** 0.50           # bol valt licht weg naar de rand
        hl = np.exp(-(((px * ZOOM + 0.26) ** 2 + (py * ZOOM - 0.22) ** 2)) / 0.0025)
        lum = lum + np.clip(ndl, 0, 1) ** 40 * 0.20 + hl * 1.1

        # --- 5. oogleden (bij deze zoom net buiten beeld als hij openstaat)
        open_m = hit
        if LIDS:
            cur = 0.75 * px * px
            lid_top = (0.12 + 0.95 * lid - 0.10 * threat) / ZOOM
            lid_bot = (-0.14 - 0.95 * lid + 0.10 * threat) / ZOOM
            open_m = hit & (py < lid_top - cur) & (py > lid_bot + cur)
            lash = ((py > lid_top - cur) & (py < lid_top - cur + 0.05) &
                    (np.sin(px * 90) > 0.2) & hit)
            lum = np.where(open_m, lum, 0.0)
            lum = np.where(lash, 0.45, lum)

        # --- 6. afwerking: bloom, vignette, contrast
        lum = lum + blur(blur(np.clip(lum - 0.55, 0, None))) * (0.9 + 0.8 * threat)
        lum *= 1.0 - 0.10 * np.clip((px * ZOOM) ** 2 * 0.5 + (py * ZOOM) ** 2 * 0.7, 0, 1)
        lum = np.clip(lum, 0, 1)
        lum = lum * lum * (3 - 2 * lum)           # smoothstep: meer contrast

        # --- 7. kleur: xerox-ramp. Geen vloeiend verloop maar harde tonen;
        #        dat is precies wat die 3-tone look zo grafisch maakt.
        if TONES == 3:
            # Drempels uit de beeldinhoud zelf (percentielen), zodat de
            # wit/rood/zwart-verhouding klopt wat je ook aan de rest draait.
            # Let op: de toon komt uit de TEXTUUR, niet uit de belichting.
            # Anders zet een subtiel lichtverloop de halve bol in een andere
            # kleur en krijg je een lelijke harde scheidingslijn.
            s = tex[::2, ::2]
            vis = s[s > 0.03]
            hi, lo = (np.percentile(vis, [56, 24]) if vis.size > 50 else (0.6, 0.3))
            bright = np.maximum(tex, hl * 2.0)
            rgb = np.where((bright > hi)[..., None], BONE,
                           np.where((bright > lo)[..., None], CRIMSON, BLOOD))
            rgb = rgb * (0.78 + 0.22 * lum)[..., None]
        else:
            mid = np.clip(lum * 2, 0, 1)[..., None]
            top = np.clip(lum * 2 - 1, 0, 1)[..., None]
            rgb = BLOOD + (CRIMSON - BLOOD) * mid + (BONE - CRIMSON) * top
            rgb = rgb * (0.30 + 0.70 * lum)[..., None]

        # --- 8. letterkeuze loskoppelen van helderheid
        # De toon zit in de KLEUR; de letter mag rommelig zijn. Dat geeft de
        # "scherm vol tekst"-look in plaats van een net grijsverloop.
        shim = 0.5 + 0.5 * np.sin(t * 1.3 + self.jit * 31.0)
        # let op: de jitter mag NIET in zwarte vlakken bijtellen, anders vult
        # de pupil zich met letters en is het gat weg.
        glyph = np.where(lum > 0.03, lum + (self.jit - 0.5) * 0.30 * shim, 0.0)
        # ook in de donkere delen blijft zwakke tekst staan: nooit kaal zwart
        # ...behalve in de pupil: die moet kaal zwart blijven, anders geen gat
        floor = (0.05 + 0.12 * self.grain) * (open_m & (ang > pupil_r + 0.02))
        glyph = np.clip(np.maximum(glyph, floor), 0, 1)

        # --- 9. glitch: scanlijnen horizontaal verschuiven + kanaalscheiding
        g = max(glitch, threat * 0.35)
        if g > 0:
            sh = (np.sin(np.arange(ROWS) * 12.9 + t * 40) * 22 * g).astype(int)
            idx = (np.arange(COLS)[None, :] + sh[:, None]) % COLS
            r = np.arange(ROWS)[:, None]
            glyph = glyph[r, idx]
            rgb = rgb[r, idx]
            rgb[..., 0] = np.roll(rgb[..., 0], 2, axis=1)
            rgb[..., 2] = np.roll(rgb[..., 2], -2, axis=1)

        return glyph, rgb


# ------------------------------------------------------- tekens en compositie
_MSG_BASE = None


def to_index(glyph, t=0.0, message=False):
    """Helderheid -> index in CHARS.

    Normaal via de ramp. In tekstmodus wordt de letter uit MESSAGE gehaald en
    draagt alleen de KLEUR nog de toon: het oog is dan letterlijk van tekst.
    """
    global _MSG_BASE
    if not message or not MESSAGE:
        return (glyph * (len(RAMP) - 1)).astype(np.int32)
    if _MSG_BASE is None:
        flat = np.arange(ROWS * COLS) % len(MESSAGE)
        _MSG_BASE = flat.reshape(ROWS, COLS)
    shift = int(t * 14) % len(MESSAGE)
    chars = [CHARS.index(c) for c in MESSAGE]
    lut = np.array(chars, np.int32)
    idx = lut[(_MSG_BASE + shift) % len(MESSAGE)]
    return np.where(glyph > 0.14, idx, 0)      # 0 = spatie: donker blijft leeg


def stamp(idx, rgb, row, col, text, color=None):
    """Zet letterlijke tekst in het raster (voor de HUD)."""
    if not 0 <= row < ROWS:
        return
    color = BONE if color is None else color
    for i, c in enumerate(text):
        j = col + i
        if 0 <= j < COLS and c in CHARS:
            idx[row, j] = CHARS.index(c)
            rgb[row, j] = color


def shake_grid(glyph, rgb, amp):
    """Beeldschudden. Doe dit VOOR de HUD, anders danst je overlay mee."""
    if amp <= 0:
        return glyph, rgb
    a = max(1, int(amp))
    dy, dx = np.random.randint(-a, a + 1), np.random.randint(-a, a + 1)
    return (np.roll(np.roll(glyph, dy, 0), dx, 1),
            np.roll(np.roll(rgb, dy, 0), dx, 1))


LEGEND = [
    "[BESTURING]",
    "  muis     kijkrichting",
    "  stilhouden  hij kijkt zelf rond",
    "  klik     schokgolf door de iris",
    "  O        OVERDRIVE",
    "  G        glitch-burst",
    "  M        tekstmodus",
    "  H        overlay aan/uit",
    "  SPATIE   knipperen",
    "  ESC      sluiten",
]


def draw_hud(idx, rgb, eye, fps=60.0, mx=0.0, my=0.0, threat=0.0, msg_mode=False):
    """Telemetrie links, legenda rechts. Stempelt letterlijke tekst in het raster."""
    hook = "LOCK" if eye.idle < 1.5 else "IDLE/SACCADE"
    stamp(idx, rgb, 1, 2, "[SHADER] %s 3-Tone Xerox Ramp | %4.1f FPS"
          % (STYLE.upper(), fps), BONE)
    stamp(idx, rgb, 2, 2, "[GRID]   %dx%d = %d glyphs | ramp %d"
          % (COLS, ROWS, COLS * ROWS, len(RAMP)), DIM)
    stamp(idx, rgb, ROWS - 3, 2,
          "[MOUSE]  x=%+.2f y=%+.2f | yaw=%+.2f pitch=%+.2f | pupil=%.2f"
          % (mx, my, eye.yaw, eye.pitch, eye.pupil), DIM)
    stamp(idx, rgb, ROWS - 2, 2, "[HOOK]   %s%s%s" % (
        hook, "  [OVERDRIVE]" if threat > 0.05 else "",
        "  [TEXT MODE]" if msg_mode else ""),
        CRIMSON if threat > 0.05 else BONE)

    col = COLS - 36
    for i, line in enumerate(LEGEND):
        hot = (line.startswith("  O") and threat > 0.05) or \
              (line.startswith("  M") and msg_mode)
        stamp(idx, rgb, 1 + i, col, line,
              CRIMSON if hot else (BONE if i == 0 else BONE * 0.62))


def compose(atlas, idx, rgb, cw, ch, buf=None):
    """(ROWS, COLS) letters + kleuren -> (H, W, 3) pixels. Nul loops."""
    if buf is None:
        buf = np.zeros((ROWS, ch, COLS, cw, 3), np.float32)
    np.multiply(atlas[idx].transpose(0, 2, 1, 3)[..., None],
                rgb[:, None, :, None, :] * 255.0, out=buf)
    img = buf.reshape(ROWS * ch, COLS * cw, 3)
    if SCANLINES:
        img[0::3] *= 1.0 - SCANLINES           # CRT-lijntjes binnen de cellen
    return img


# ------------------------------------------------------------- main
def main():
    global HUD
    if pygame is None:
        raise SystemExit("pygame ontbreekt: pip install pygame")
    pygame.init()
    atlas, cw, ch = build_atlas()
    W, H = COLS * cw, ROWS * ch
    screen = pygame.display.set_mode((W, H))
    pygame.display.set_caption("Eye - %s" % STYLE.title())
    clock = pygame.time.Clock()

    eye = Eye()
    t0 = time.time()
    glitch = threat = 0.0
    msg_mode = False
    next_blink = t0 + 3.0
    buf = np.zeros((ROWS, ch, COLS, cw, 3), np.float32)
    fps = 60.0

    run = True
    while run:
        t = time.time() - t0
        blink = False
        for e in pygame.event.get():
            if e.type == pygame.QUIT:
                run = False
            elif e.type == pygame.MOUSEBUTTONDOWN:
                eye.click(t)
            elif e.type == pygame.KEYDOWN:
                if e.key == pygame.K_ESCAPE:
                    run = False
                elif e.key == pygame.K_g:
                    glitch = 1.0
                elif e.key == pygame.K_o:
                    threat = 1.0
                elif e.key == pygame.K_m:
                    msg_mode = not msg_mode
                elif e.key == pygame.K_h:
                    HUD = not HUD
                elif e.key == pygame.K_SPACE:
                    blink = True
        if time.time() > next_blink:
            blink, next_blink = True, time.time() + 2.5 + np.random.rand() * 4

        mxp, myp = pygame.mouse.get_pos()
        mx, my = (mxp / W) * 2 - 1, 1 - (myp / H) * 2
        glyph, rgb = eye.frame(t, mx, my, glitch, blink, threat)
        glitch = 0.0 if glitch < 0.02 else glitch * 0.85
        threat *= 0.97

        if threat > 0.05:
            glyph, rgb = shake_grid(glyph, rgb, threat * 3)
        idx = to_index(glyph, t, msg_mode)
        if HUD:
            draw_hud(idx, rgb, eye, fps, mx, my, threat, msg_mode)

        img = compose(atlas, idx, rgb, cw, ch, buf)
        pygame.surfarray.blit_array(
            screen, img.transpose(1, 0, 2).astype(np.uint8))
        pygame.display.flip()
        clock.tick(FPS)
        fps = clock.get_fps()
    pygame.quit()


if __name__ == "__main__":
    main()
