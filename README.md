# ASCII EYE

Een 3D-oog dat je muis volgt, in realtime gerenderd als tekst. Geen plaatje dat
naar ASCII is omgezet: per tekencel wordt een helderheid uitgerekend en daar
wordt een letter bij gekozen. 9200 letters per frame, 60 fps, alleen numpy.

https://github.com/paardekam/ascii-eye/raw/main/demo.mp4

```bash
git clone https://github.com/paardekam/ascii-eye
cd ascii-eye
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python eye.py
```

## In de browser

```bash
docker compose pull && docker compose up -d
```

Open http://127.0.0.1:1979. Het renderen gebeurt server-side (het beeld komt als
MJPEG-stream binnen); muis, klik en de toetsen O G M H en spatie werken zoals op de
desktop. Zelf lokaal bouwen in plaats van de image te pullen:

```bash
docker compose -f compose.yml -f compose.build.yml up -d --build
```

Lukt het niet in een embedded webview, gebruik dan http://127.0.0.1:1979/?mode=poll

## De 7 stappen (dit is letterlijk de volgorde in eye.py)

1. **Raster** — leg een grid van 168x74 cellen over het scherm. Elke cel krijgt een
   coordinaat `(x, y)` tussen -1 en 1. Let op: tekencellen zijn ~2x hoger dan breed,
   dus de x-as wordt gecorrigeerd, anders wordt je bol een ei.

2. **Bol raken** — je kijkt recht op een bol met straal 1. Voor elke cel:
   `z = sqrt(1 - x² - y²)`. Is dat negatief, dan raak je de bol niet.
   Bij een bol in de oorsprong is het oppervlaktepunt tegelijk de **normaal** `n = (x,y,z)`.
   Dat is waarom een oog de makkelijkste 3D-vorm is om te doen: geen raymarching nodig.

3. **Terugdraaien** — het oog kijkt ergens heen (yaw/pitch uit je muis). In plaats van
   de bol te draaien, draai je de normaal met de _inverse_ rotatie terug naar oog-ruimte.
   Dan weet je: welk stukje oogbol-textuur zit hier? Dat is `n_obj = Rx(-pitch)·Ry(-yaw)·n`.

4. **Textuur** — in oog-ruimte wijst de pupil langs +Z. Dus:
   `hoek = acos(n_obj.z)` = hoe ver van het midden van de pupil, en
   `theta = atan2(y, x)` = hoek rondom. Daarmee bouw je:
   - `hoek < pupil_r` -> zwart
   - `hoek < iris_r` -> iris: vezels = `sin(theta * 46 + ...)`, collarette-krans, donkere limbus-rand
   - anders -> sclera (oogwit) met bloedvaten: ruis in theta, alleen buiten de iris

5. **Belichten** — lambert: `helderheid *= dot(normaal, lichtrichting)`, plus een harde
   `dot(...)^36` specular en een vaste natte highlight-vlek. Dit geeft de bolling.
   Zonder deze stap ziet het eruit als een platte cirkel.

6. **Oogleden** — twee parabolen (`y > 0.14 - 0.75x²` etc). Alles erbuiten = 0.
   Knipperen = die parabolen in 0.22s naar elkaar toe animeren. Wimpers = een smal
   bandje langs de bovenlijn waar `sin(x*90) > 0.2`.

7. **Helderheid -> letter** — `index = helderheid * (len(RAMP)-1)`. RAMP is een
   reeks tekens op volgorde van "weinig inkt" naar "veel inkt": `" .:-=+*#%@"` maar dan
   met 70 tekens. Dat is het hele ASCII-trucje. Kleur komt er los overheen.

## Waarom het snel genoeg is voor 60 fps

Nul python-loops per frame. Alles is numpy op (74, 168)-arrays — dat zijn 12.432 getallen,
niks voor je CPU. Het tekenen gaat ook zonder loop:

```python
atlas = (70, cel_h, cel_w)          # elke letter 1x vooraf gerasterd als bitmap
masks = atlas[idx]                  # fancy indexing -> (74, 168, h, w) in een klap
frame = masks[...,None] * kleur     # vermenigvuldigen met de RGB per cel
```

Naief zou je 12.432 keer `blit()` doen per frame; dat haalt geen 60 fps. Dit wel.

## Wat er uit het voorbeeld is overgenomen

Na frame-voor-frame vergelijken met de TikTok zijn dit de dingen die het verschil maken:

| Bron                                          | Hier                                                               |
| --------------------------------------------- | ------------------------------------------------------------------ |
| Liggend venster, 168x74 cellen                | 200x46 cellen, zelfde verhouding                                   |
| Extreem ingezoomd: geen ooglid in beeld       | `ZOOM = 1.9`, leden staan net buiten beeld                         |
| "Gothic 3-Tone Xerox Ramp"                    | `TONES = 3`: alleen wit, rood, bloedrood - geen verloop            |
| Ook de donkere vlakken staan vol zwakke tekst | `floor`: minimale letterdichtheid buiten de pupil                  |
| Iris in duidelijke ringen/banden              | radiaal profiel via `np.interp` (donkere band, collarette, limbus) |
| Pupil wordt wijder bij beweging               | `pupil_scale`, en die duwt de irisvezels naar buiten (`warp`)      |

Twee dingen die je makkelijk fout doet en die het meteen lelijk maken:

1. **Toon uit de belichting halen.** Als je de 3 tonen op de belichte helderheid
   baseert, kleurt een subtiel lichtverloop de halve bol anders en krijg je een
   harde scheidingslijn door je oog. Daarom komt de toon uit de **textuur**
   (`tex`) en doet de belichting alleen de helderheid.
2. **Jitter in zwarte vlakken.** De letterjitter moet uit staan waar de
   helderheid 0 is, anders vult de pupil zich met tekens en is het gat weg.

De drempels tussen wit/rood/zwart zijn **percentielen** van het beeld zelf
(70/32), niet vaste getallen. Daardoor blijft de verhouding kloppen als je aan
de rest draait.

## Knoppen bovenin eye.py

```python
COLS, ROWS = 200, 46   # raster; venster = COLS*celbreedte x ROWS*celhoogte
FONT_SIZE  = 9         # kleiner getal = kleiner venster (9 -> 1000x552)
STYLE      = "crimson" # crimson | matrix | ice | ember | bone
GLYPHS     = "ascii"   # ascii | code | blocks | minimal | runes
TONES      = 3         # 3 = xerox-look, 0 = vloeiend verloop
ZOOM       = 1.90      # >1 = verder ingezoomd op het oog
INVERT_Y   = False     # True als hij de verkeerde kant op kijkt
LIDS       = True      # oogleden + knipperen
```

## Draaien

```bash
cd ~/Projects/ascii-eye
.venv/bin/python eye.py             # live
.venv/bin/python render_video.py    # rendert eye_demo.mp4 (16s show)
.venv/bin/python shot.py            # losse PNG's per effect, om te tunen
.venv/bin/python styles.py          # alle stijl/ramp-combi's naast elkaar
```

Toetsen en muis:

|                  |                                                                             |
| ---------------- | --------------------------------------------------------------------------- |
| muis             | kijkrichting; hoe dichter bij het midden, hoe scherper hij volgt            |
| muis stil (1,5s) | hij gaat zelf rondkijken: saccades + micro-tremor                           |
| klik             | schokgolf door de iris (ring die naar buiten loopt en de vezels opzij duwt) |
| `O`              | OVERDRIVE: pupil knijpt samen, beeld schudt, aders zwellen, glitch          |
| `G`              | glitch-burst                                                                |
| `M`              | tekstmodus: het oog is opgebouwd uit de zin in `MESSAGE`                    |
| `H`              | telemetrie-overlay aan/uit                                                  |
| spatie           | knipperen                                                                   |

### Hoe de extra's werken

- **Saccades** - een echt oog staat nooit stil. Ligt de muis 1,5s stil, dan
  springt hij elke 0,6-1,5s naar een willekeurig punt (met een hogere
  volgsnelheid, want een saccade is een sprong, geen beweging). Daar bovenop
  staat altijd een micro-tremor van een paar duizendste radiaal.
- **Schokgolf** - `ring = exp(-(hoek - front)^2 / s)` met `front` die uitloopt
  in de tijd. Die ring telt op bij de helderheid _en_ verschuift `u`, dus de
  irisvezels buigen mee. Eén regel, groot effect.
- **Tekstmodus** - omdat letterkeuze en toon al losgekoppeld waren, is dit
  gratis: pak de letter uit `MESSAGE` in plaats van uit de ramp, laat de kleur
  de toon doen, en zet donkere cellen op een spatie.
- **HUD** - de atlas bevat de ramp _plus_ een gewoon alfabet, dus je kunt met
  `stamp()` letterlijke tekst in het raster zetten. Schud het beeld altijd
  vóór het stampen, anders danst je overlay mee.

## Zelf verder knutselen

- `RAMP` veranderen = compleet andere "inkt". Probeer `"░▒▓█"` of katakana.
- `ZOOM` omhoog = extremer ingezoomd oog.
- Stap 2 vervangen door een **SDF + raymarch loop** en je kunt elke vorm renderen
  (torus, mandelbulb, tekst). De rest van de pipeline blijft exact hetzelfde.
- De glitch in `frame()` is gewoon per rij horizontaal rollen + de R/B kanalen
  los verschuiven. Goedkoop en effectief.

## Browser (statisch, publiek)

Publiek: **https://max.paardekam.nl/ascii-eye/**

Dit is een losse JavaScript-port van `eye.py` die volledig in je browser rendert:
geen server, geen Python, geen build-stap. `index.html` in de repo-root laadt
`web-static/noise.js`, `web-static/core.js` (de renderwiskunde uit `eye.py`) en
`web-static/app.js` (canvas, glyph-atlas, muis/touch en toetsen). Alle paden zijn
relatief, zodat de site ook onder het subpad `/ascii-eye/` werkt.

Lokaal testen vanuit de repo-root:

```bash
python3 -m http.server 8000
```

Open http://127.0.0.1:8000/. Of test het echte subpad (alleen `/ascii-eye/`
bestaat, alles daarbuiten geeft 404, dus een absoluut pad valt meteen op):

```bash
python3 tests/serve_subpath.py 8001
```

Open http://127.0.0.1:8001/ascii-eye/.

Besturing is gelijk aan de desktopversie: muis = kijkrichting, klik = schokgolf,
`O` `G` `M` `H` en spatie. Op telefoon/tablet volgt het oog je vinger en is een
tik een klik.

- Desktop (het origineel): `.venv/bin/python eye.py`
- Docker-preview http://127.0.0.1:1979 blijft de aparte serverversie (zie
  "In de browser" hierboven); die rendert met Python en streamt het beeld.
- Tests van de port: `node --test tests/js/`; referenties opnieuw maken:
  `.venv/bin/python tests/ref/dump_ref.py`.

Bekende verschillen met `eye.py`:

- **Font**: de browser rastert de tekens met zijn eigen monospace-font
  (`ui-monospace, Menlo, ...`) in plaats van PIL + Menlo. Anti-aliasing en de
  precieze letterbreedte kunnen dus licht afwijken; geometrie, kleuren,
  compositie en timing zijn gelijk.
- **Saccades**: de vaste ruisvelden (`jit`/`grain`) zijn identiek aan
  numpy's `default_rng(7)`, maar de willekeurige kijksprongen gebruiken een
  eigen JS-random. Zelfde verdeling en timing, andere volgorde. Het beeldschudden
  bij `O` gebruikt ook een eigen random (zelfde bereik).
- **FPS** in de HUD is de gemeten browser-framerate. Haalt een toestel geen
  30 fps, dan schakelt de pagina eenmalig naar een lagere canvasresolutie.
- **Mobiel**: geen toetsenbord, dus `O` `G` `M` `H` en spatie zijn op touch niet
  bereikbaar (bewust geen extra knoppen). `ESC` doet in de browser niets.
