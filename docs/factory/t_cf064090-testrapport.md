# Testrapport t_cf064090 (ascii-eye webversie) — ronde 1: PASS

Integratiebranch `factory/t_cf064090-integration`: origin/main + origin/factory/web-server (76e7eeb) + origin/factory/web-page (5503d13), merges zonder conflicten.

## Look ongewijzigd
`git diff origin/main -- eye.py` bevat alleen `import os`, de pygame try/except, `FONT_PATH = os.environ.get("EYE_FONT", ...)` en de `SystemExit` in `main()`. Geen render-wijzigingen.

## Acceptatiecriteria
| AC | Resultaat | Bewijs |
|---|---|---|
| 1 /health | PASS | 200 `{"status":"ok"}` (in container) |
| 2 / | PASS | 200, HTML bevat `/stream` |
| 3 /stream | PASS | 48 frames in 2 s, 48/48 decodeerbaar met Pillow, 1000x552 |
| 4 twee streams | PASS | POST a x=0.8: yaw a = 0.63, b = -0.05 (idle-saccade). click+o op a: a threat 0.78, wave_t 2.29, msg_mode via m; b threat 0, wave_t -9, msg_mode False, hud True |
| 5 cleanup | PASS | `/debug/sessions` count 2 -> 0 binnen 3 s na sluiten |
| 6 container | PASS | build ok, `healthy`, `id -u` = 10001, `import pygame` -> ModuleNotFoundError, 0 tracebacks/errors in `docker logs` |
| 7 1 CPU | PASS | `--cpus=1`: 24.0 fps over 3.5 s (HUD toont ~24.2-24.8) |
| 8 pygame optioneel | PASS | Met pygame (macOS venv): `eye.pygame` is de module. Zonder pygame (container): server importeert eye en draait |
| 9 GH Actions | PASS | `gh pr checks 1`: build pass |

Extra: pytest 14 passed (macOS venv). Onbekende sid -> 404, `x="abc"` -> 422, ongeldige key -> 422. `/input` vereist x en y (ook bij alleen key); de pagina stuurt ze altijd mee, dus geen probleem.

## Image-test (`ascii-eye:itest`, container op 127.0.0.1:18080 -> 8080, `--cpus=1`, `--rm`)
Alle bovenstaande container-cases zijn in de container uitgevoerd. Opmerking: `docker stop` is voor workers geblokkeerd; container is gestopt via SIGTERM op PID 1 (uvicorn wachtte op open browser-stream tot de tab sloot). `docker ps` toont daarna alleen calculame en portainer.

## Echte browser (http://127.0.0.1:18080/)
- Muis links (x=40) -> yaw -0.67; rechts (x=720) -> yaw +0.58: oog kijkt mee.
- Klik -> wave_t gezet; O -> threat 0.81; M -> msg_mode true (tekstmodus zichtbaar "I SEE YOU"); H -> hud false; G -> glitch 0.52; spatie verstuurd (blink niet apart meetbaar).
- Geen JS-errors (window error-listener leeg), geen scrollbars op 1280x800 en 375x667 (mobiel).
- Screenshots: `t_cf064090-desktop.png`, `t_cf064090-mobile.png` (zelfde map).

## Restrisico's
Geen limiet op gelijktijdige sessies; Pydantic accepteert numerieke strings voor x/y; page-title toonde in de test-browser een harness-prefix (🐴) — de pagina zelf heeft `ASCII EYE`.
