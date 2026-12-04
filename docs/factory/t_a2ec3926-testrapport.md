# Testrapport t_a2ec3926 — ascii-eye JS-port (ronde 1)

Integratie-branch `factory/t_a2ec3926-integration`: origin/main + origin/factory/js-core + origin/factory/js-app, schoon gemerged. Node v26.6.0, Chromium (CDP, headless-achtig window 756x413), macOS. **Verdict: PASS.**

## Python / onaangeraakt
- `git diff origin/main -- eye.py web Dockerfile compose.yml .github` = leeg.
- `pytest` (`uv run --with-requirements requirements-dev.txt python -m pytest -q`): **29 passed**.
- Image-test nieuwe port: overgeslagen (container: none).

## 1. node --test + referenties
- `node --test tests/js/`: **28 pass, 0 fail**.
- Afwijkingen per scène (uit compare.test.js / docs/factory/ascii-eye-js-compare.md; drempels: Δyaw/pitch/pupil <1e-6, glyph-index >=97%, gem. |Δglyph| <0.01, toon >=99%, HUD 100%, IoU >=0.98):
  center/left/right/overdrive/glitch_text/idle_saccade/click/hud_off (+blink): Δ yaw/pitch/pupil = 0; glyph-index 100.000%; gem. |Δ glyph| 1.7e-6..2.1e-6; toon 100%; IoU 1.0; HUD 100%. Alle ruim binnen de drempels.
- Herdraaien `tests/ref/dump_ref.py` + `tools/gen_noise.py`: `git status --porcelain` leeg => refs en noise.js byte-identiek (deterministisch).

## 2. Interacties (`http://127.0.0.1:8001/ascii-eye/`, `__asciiEye.state()`)
| Check | Uitkomst |
|---|---|
| Muis links | yaw -0.726 (mx -0.90) OK |
| Muis rechts | yaw +0.710 (mx +0.90) OK |
| Stilhouden | idle 1.52 -> 5.08, yaw verandert zonder muis (0.33, -0.63, -0.76, -0.61, ... ) = saccades OK |
| Klik | waveT = nu (leeftijd 0.10 s); ring-effect zichtbaar als verandering in iris t.o.v. before_click (shots) OK |
| O | threat 1.0 -> 0.16 na 1 s (decay) OK |
| G | glitch 1.0 -> 0 na 1.5 s OK |
| M | msgMode true; screenshot toont herhaalde "I SEE YOU"-tekens OK; weer false bij 2e M |
| H | hud false, legenda weg (screenshot), frames 1251->1287 in 0.6 s, 252837 niet-zwarte px; H terug: hud true, frames lopen door OK |
| Spatie | blinkT reset (leeftijd 0.05 -> 0.55 oplopend), scrollY 0 OK |
Screenshots: `docs/factory/shots/` (click_ring, before_click, overdrive, glitch, msgmode, hud_off, mobile_*, compare_*), allemaal <200 KB.

## 3. Asset-URL's
- Performance entries: style.css, app.js, core.js, noise.js allemaal 200; navigatie 200. Content-types: html `text/html`, js `text/javascript`, css `text/css`.
- `/ascii-eye/` direct laden/refresh 200; `/ascii-eye` => 301 naar `/ascii-eye/`.
- `/` => 404, `/web-static/app.js` => 404, `/ascii-eye/nope` => 404 (alleen subpad bereikbaar).
- grep op index.html, app.js, style.css, core.js, noise.js: geen absolute `/web-static`- of andere root-absolute verwijzingen; alleen `web-static/...` relatief, `rel=icon href="data:,"`.

## 4. Mobiel (375x667 en 667x375, dpr 2, touch-emulatie)
- Portrait: canvas 375x207 gecentreerd, scrollWidth 375 / scrollHeight 667 (geen overflow). Landscape: canvas 667x368 past, geen overflow.
- Tap => waveT = klik (beide oriëntaties). Slepen => mx -0.73 / yaw -0.58 (portrait), mx -0.85 / yaw -0.67 (landscape), géén klik.
- Vertikale swipe: scrollY 0, scrollX 0, visualViewport.scale 1. fps ~59.7.
- Console (error/warn/log/info + window errors + unhandledrejection, geïnstalleerd vóór load): leeg op desktop én mobiel; alle 4 resources 200.

## 5. Performance
- rAF desktop 60.05 fps (HUD-fps 60.7), schaal S=2.
- Adaptieve schaal: CPU-throttle 20x => fps 5-12, schaal schakelt automatisch 2 -> 1 binnen ~3 s OK.
- Heap na GC over 30 s: 1.43 / 1.51 / 1.52 / 1.52 / 1.52 / 1.52 / 1.52 MB (stabiel, geen lek; ~1900 frames).
- Pagina pauzeert bij verborgen tab (waargenomen: tab begon `running:false` tot hij voorgrond kreeg).

## 6. Look-vergelijking (`shots/compare_python_top_browser_bottom.jpg`: boven Python `shot.py` "rust", onder browser)
Zelfde: crimson 3-tone palet (wit/rood/donkerrood/zwart), alleen ASCII-tekens, zwarte pupil-gat, HUD-regels en legenda "BESTURING" rechts, geometrie/compositie. Verschillen: (a) browser-frame stond in IDLE/SACCADE (yaw -0.58) en Python-frame op yaw 0 => andere oogstand, geen renderverschil (de scène-vergelijking met identieke state is in punt 1); (b) browser-glyphs lichter/scherper (S=2, eigen monospace, anti-aliasing) i.p.v. PIL/Menlo; (c) HUD-fps 60.3 vs 60.0; (d) onderste HUD-regel "IDLE/SACCADE" vs "LOCK" door staat. Allemaal in lijn met "Bekende verschillen" uit de spec.

## Noot
Eerste opmerking: kliks-ring is subtiel op screenshots; bewijs is waveT + de byte-gelijke click-scène in de compare-test. Geen fix-kaarten nodig.
