# ascii-eye — JS-port vs Python-referentie

Kaart t_2b060e40 (root t_a2ec3926). Dit bestand legt vast hoe goed `web-static/core.js` de renderer van `eye.py` nabootst. De cijfers hieronder zijn de echte uitvoer van `node --test tests/js/` (Node v26.6.0, macOS arm64), tegen referenties die met numpy 2.5.5 + Pillow en het Menlo-font zijn gemaakt.

## Hoe het gemeten is

- `tests/ref/dump_ref.py` importeert `eye.py` (die wordt niet gewijzigd) en speelt per scène de `main()`-loop na: vaste dt = 1/60 s, frame n heeft t = n/60, muis en toetsen komen uit een script (`tests/ref/scenes.json`). Alleen binnen dat script worden `eye.rng` (saccades) en `np.random.randint` (shake) vervangen door vaste reeksen. Het laatste frame gaat naar `tests/ref/<scene>.json.gz`: glyph-index na HUD (uint8), glyph vóór HUD (uint16, ×65535), rgb na HUD (uint8, ×255), tooncategorie per cel, HUD-masker en de oogtoestand (yaw/pitch/pupil/idle/…) in float64.
- `CELL_AR` komt uit `eye.build_atlas()` met `/System/Library/Fonts/Menlo.ttc`: cel 5×12, `CELL_AR = 0.4166666666666667` = 5/12. De JS-test faalt als de referentie iets anders geeft. `EYE_FONT` is niet nodig geweest.
- `tests/js/compare.test.js` speelt in JS dezelfde scènes na met `core.js` en vergelijkt. De drempels komen uit de spec en zijn niet verlaagd.
- Tooncategorie per cel: 0 = zwart (glyph-index 0, spatie), anders op het groene kanaal: >0.3 bone, >0.06 crimson, anders blood/dim. Dezelfde functie zit in Python (`tone_class`) en JS (`toneClass`).
- HUD-cellen: de cellen die `draw_hud` stempelt (bepaald met een sentinel-raster, in Python én JS; de maskers moeten gelijk zijn). Daar moeten index én kleur 100% gelijk zijn.

## Gemeten afwijkingen per scène

| scène | Δ yaw | Δ pitch | Δ pupil | glyph-index gelijk % (cellen anders) | gem. \|Δ glyph\| | toon gelijk % | IoU zwarte cellen | HUD gelijk % (cellen) | max \|Δ rgb\| | max Δ in kwantisatiestappen glyph / rgb |
|---|---|---|---|---|---|---|---|---|---|---|
| center | 0 | 0 | 0 | 100.000 (0) | 2.12e-6 | 100.000 | 1.00000 | 100.0 (386) | 1.96e-3 | 0 / 0 |
| left | 0 | 0 | 0 | 100.000 (0) | 1.85e-6 | 100.000 | 1.00000 | 100.0 (386) | 1.96e-3 | 0 / 0 |
| right | 0 | 0 | 0 | 100.000 (0) | 1.74e-6 | 100.000 | 1.00000 | 100.0 (386) | 1.96e-3 | 0 / 0 |
| overdrive | 0 | 0 | 0 | 100.000 (0) | 1.82e-6 | 100.000 | 1.00000 | 100.0 (399) | 1.96e-3 | 0 / 0 |
| glitch_text | 0 | 0 | 0 | 100.000 (0) | 2.09e-6 | 100.000 | 1.00000 | 100.0 (399) | 1.96e-3 | 0 / 0 |
| idle_saccade | 0 | 0 | 0 | 100.000 (0) | 1.80e-6 | 100.000 | 1.00000 | 100.0 (394) | 1.96e-3 | 0 / 0 |
| click | 0 | 0 | 0 | 100.000 (0) | 2.02e-6 | 100.000 | 1.00000 | 100.0 (386) | 1.96e-3 | 0 / 0 |
| hud_off | 0 | 0 | 0 | 100.000 (0) | 1.90e-6 | 100.000 | 1.00000 | 100.0 (0, HUD uit) | 1.96e-3 | 0 / 0 |
| blink (extra) | 0 | 0 | 0 | 100.000 (0) | 3.78e-7 | 100.000 | 1.00000 | 100.0 (386) | 1.96e-3 | 0 / 0 |

Eisen uit de spec: Δ yaw/pitch/pupil < 1e-6, glyph-index ≥ 97%, gem. |Δ glyph| < 0.01, toon ≥ 99%, HUD 100%, IoU ≥ 0.98. Alle scènes halen ze.

Hoe je de tabel leest:
- Δ yaw/pitch/pupil is precies 0: de toestand loopt in JS bit-gelijk met Python.
- Gem. |Δ glyph| en max |Δ rgb| zijn alleen de afrondingsfout van de referentie zelf (glyph is opgeslagen als ×65535, rgb als ×255; een halve stap is 7.6e-6 en 1.96e-3). De laatste kolom zegt het directer: na afronden op dezelfde stappen is er nergens ook maar één stap verschil.
- `compose()` is apart getoetst (`core.test.js`): met de Menlo-atlas uit de referentie (`tests/ref/atlas.json.gz`) en dezelfde idx/rgb geeft de JS-compose pixel-exact dezelfde 1000×552-RGB-buffer als `eye.compose(...).astype(uint8)` (sha256 gelijk). Schaal S=2 geeft per basispixel een 2×2-blok.

Gevoeligheidscheck (handmatig, niet in de suite): met `CELL_AR = 0.42` (de waarde die eye.py heeft zonder atlas) zakt `center` naar 73.9% gelijke glyph-index en IoU 0.977, en met een andere saccade-reeks zakt `idle_saccade` naar 41.6%, Δ yaw 0.51. De vergelijking vangt afwijkingen dus echt.

## Scène-afspraken die van de spec afwijken (met reden)

- `overdrive`: O op frame 0 **en** op frame 57. Met alleen frame 0 is threat na 60 frames 0.16, dan is het shake-bereik a = max(1, int(threat·3)) = 1 en past de vaste offset dx = −2 niet. Met de tweede O is a = 2 in het gedumpte frame, zodat dy = 1, dx = −2 echt gebruikt wordt. In eerdere frames wordt de offset op [−a, a] geklemd (in Python en JS gelijk).
- `glitch_text`: G op frame 0 en nog een keer op frame 56. Een glitch van frame 0 is na ~25 frames uitgedoofd (glitch·0.85 per frame, < 0.02 → 0), en dan zou het gedumpte frame geen rijverschuiving meer tonen.
- `click`: 31 frames (klik op t = 0.1 s = frame 6, uitlezen op t = 0.5 s = frame 30), korter dan de 60–120 frames uit de spec omdat de spec ook "uitlezen t = 0.5" vraagt.
- Extra scène `blink`: knipper op frame 40, uitlezen 6 frames later (lid half dicht).
- Alle scènes gebruiken de vaste saccade-reeks `rng_seq`, ook als ze niet lang genoeg stilliggen om te saccaderen. Zo kan geen enkele scène per ongeluk van de numpy-stroom afhangen.

## Bekende verschillen tussen browser en Python

- **Font**: de browser rastert zijn eigen monospace-glyphs (app.js-atlas), Python gebruikt PIL + Menlo. Anti-aliasing en de exacte celvorm kunnen dus iets anders uitvallen. Geometrie, palet, compositie en timing zijn wel gelijk. `core.js` rekent met `CELL_AR = 5/12`, de Menlo-waarde.
- **Saccade-RNG**: Python gebruikt de numpy-stroom van `default_rng(7)` (na jit/grain). `core.js` gebruikt standaard mulberry32 (`makeRng`, willekeurige seed, of `{seed}`). Verdeling en timing zijn hetzelfde, de volgorde van saccades niet. Met een `rng` in de constructor (zoals in de tests) is het weer 1:1.
- **jit/grain** zijn wél identiek: `web-static/noise.js` is met `tools/gen_noise.py` uit numpy gegenereerd (sha256 `0e73aee0…398fe6`, getest).
- **Shake**: Python neemt `np.random.randint(-a, a+1)`. `shakeGrid(glyph, rgb, dy, dx)` krijgt de offset mee; app.js kiest die willekeurig in [−a, a].
- **HUD-fps**: in de browser de gemeten rAF-fps, in de referentie vast 60.0.
- **float32-plekken**: numpy rekent `shim`, `floor`, jit/grain en de paletkleuren in float32. `core.js` doet dat ook (`Math.fround` op precies die plekken). De float32-`sin` van numpy en `Math.fround(Math.sin(x))` kunnen theoretisch 1 ulp verschillen. In geen enkele scène gaf dat ook maar één andere glyph-index.
- **Typen**: `frame()` geeft `Float64Array` terug (glyph `ROWS*COLS`, rgb `ROWS*COLS*3`, row-major) en niet `Float32Array` zoals in de spec-schets. Afronden naar float32 vóór `toIndex` zou indexen op grenzen kunnen laten omklappen, en de kaart eist float64. Voor app.js maakt het niets uit: dezelfde indexering, dezelfde lengte.
- **Python-opmaak**: HUD-getallen (`%+.2f`, `%4.1f`) ronden half-even af op de exacte binaire waarde, net als Python. `toFixed` doet dat bij exacte helften niet; dat is opgevangen in `fmtFixed` (getest met 0.125 → `+0.12`, −0.0 → `-0.00`).
- **compose**: geeft RGBA (alpha 255) voor ImageData. Pixelwaarden worden afgekapt zoals `astype(uint8)`, niet afgerond. Scanlines vallen op basispixelrij `floor(y/S) % 3 == 0`.

## Reproduceren

```
uv run --with numpy --with pillow python tools/gen_noise.py     # web-static/noise.js
uv run --with numpy --with pillow python tests/ref/dump_ref.py  # tests/ref/*.json.gz (deterministisch, mtime 0)
node --test tests/js/                                           # 28 tests; print de metrics-tabel
ASCII_EYE_METRICS_OUT=metrics.json node --test tests/js/        # metrics ook als JSON
```

(`.venv/bin/python` werkt ook als er een venv met numpy + pillow is.) `node --test tests/js/` laadt in Node ≥ 22 `tests/js/index.js`, die alle `*.test.js` inlaadt. Oudere Node-versies zoeken de `*.test.js` zelf op.
