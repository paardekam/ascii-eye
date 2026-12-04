# Testrapport t_bb2c5a7c — poll-modus (ronde 1): PASS

Integratie: origin/main (al up to date) + origin/factory/poll-mode (12d2d77) gemerged zonder conflicten → 67c3bf7. `pytest -q`: 29 passed.

## Image-test (ascii-eye:itest, `docker run --rm -d -p 127.0.0.1:18080:8080 -e PORT=8080`)
Build OK, healthcheck `healthy`, `id -u` = 10001, `docker logs`: 0 regels error/traceback.

| AC | Resultaat (in de container) |
|----|----|
| 1 | /frame?sid=x1: 200, image/jpeg, cache-control no-store, bytes ffd8…ffd9 |
| 2 | opeenvolgende requests (100 ms) geven verschillende bytes |
| 3 | POST /input x=0.8 op sid A: yaw A 1.8e-5 → 0.125; B −0.005 (onveranderd) |
| 4 | idem: input werkt voor poll-sessie; input voor onbekende sid → 404 |
| 5 | /?mode=poll: 0× `/stream`, 2× `/frame`; `/`: 2× `/stream`. Ongeldige/ontbrekende sid → 422 |
| 6 | /stream: 49 JPEG-frames in 2 s |
| 7 | ~16 s zonder /frame: /debug/sessions count 4 → 0; sessie → 404 |
| 8 | 5 snelle requests: frames 1 → 1 (throttle) |
| 9 | build, healthy, non-root OK; 1,2,5,7 in container OK |

## Browser (echte browser, http://127.0.0.1:18080/?mode=poll, container)
- Beeld animeert: ~14.7 fps (HUD toont 14.8 FPS), screenshot bekeken.
- Netwerk: 192 /frame-requests, max duur 71 ms, gem. 26 ms, 0× /stream, geen langlopende request.
- Muis (mouseMoved via CDP): yaw 0.293 → 0.360.
- Opmerking: in een verborgen tab (visibilityState=hidden) throttlet de browser setTimeout tot ~1 fps; dat is browsergedrag, niet de app.

---
# Ronde 2 (kaart t_9408b312): integratie main + poll-mode (incl. JS-port) en image-test

Merge: origin/main + origin/factory/poll-mode op de integratiebranch, schoon, geen conflicten.
`git diff origin/main -- eye.py` = leeg (renderer ongewijzigd).

## Suite
- pytest: 29 passed.

## Image-test (ascii-eye:itest, poort 18080)
- `docker build -t ascii-eye:itest .` OK; healthcheck `healthy`; `id -u` = 10001 (non-root).
- AC1 `/frame?sid=aaaa1111`: 200, `content-type: image/jpeg`, `cache-control: no-store`, bytes ffd8..ffd9 (112 kB). Zonder sid en met ongeldige sid: 422.
- AC2 twee requests 100 ms uit elkaar: verschillende bytes.
- AC3/4 POST /input x=0.8 op sid A: yaw A 0.275, yaw B 0.004 (onafhankelijk); werkt voor poll-sessie. /input op onbekende sid: 404.
- AC5 `/?mode=poll`: geen `/stream`, wel `/frame`; `/` bevat nog `/stream`.
- AC6 `/stream`: 49 JPEG-frames in 2 s.
- AC7 reaper: `/debug/sessions` count 4 -> 0 na 17 s zonder /frame; /debug/session 404.
- AC8 throttle: 5 requests direct achter elkaar: frames 1 -> 2.
- AC9 build/healthy/non-root: zie boven. `docker logs`: geen errors/tracebacks.

## Echte browser (/?mode=poll)
- img `src=/frame?sid=..&_=N`, naturalWidth 1000, ~24 fps als tab zichtbaar (verborgen tab: ~1 fps door browser-throttling, verwacht).
- Geen resource met duur >1 s (geen langlopende verbinding), geen `/stream` in de DOM, geen window-errors opgevangen.

Verdict: PASS.
