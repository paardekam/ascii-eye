# t_bb2c5a7c — ascii-eye poll-modus (naast MJPEG-stream)
Repo: paardekam/ascii-eye, base main. Container bestaat al (Dockerfile, compose.yml, workflow): niet herbouwen, wel controleren dat de image nog bouwt/gezond is.
Probleem: embedded webviews (Hermes preview-pane) kunnen de eindeloze multipart-response niet aan.

## Beslissingen
- Alleen `web/server.py`, `web/session.py` (alleen als nodig), `web/index.html`, `README.md`, `tests/test_web.py`. NIET aanraken: eye.py (renderer/look) en de bestaande `/stream`-route (gedrag + code ongewijzigd).
- `GET /frame?sid=<id>` (sid verplicht, SID_RE-validatie, 422 bij ongeldig/ontbrekend): 200, `Content-Type: image/jpeg`, `Cache-Control: no-store`. Bestaat SESSIONS[sid], gebruik die Session (zelfde Eye); anders maak een nieuwe aan en registreer. Throttle 24 fps per sessie: Session krijgt `last_jpeg` + `last_render_t` (monotonic); komt een verzoek binnen < 1/24 s na de laatste render, dan het laatste JPEG teruggeven zonder te renderen. Anders `run_in_threadpool(session.render)`. Serialiseer renders per sessie (lock) zodat parallelle requests niet dubbel renderen.
- Poll-sessies: Session krijgt `poll=True` en `last_seen` (monotonic, bijgewerkt bij elk /frame). Een achtergrond-reaper (asyncio task via lifespan, of lazy bij elk request + periodieke task) verwijdert poll-sessies met `last_seen` ouder dan 10 s (tick elke ~2 s). Stream-sessies worden NIET door de reaper geraakt. Als een /stream dezelfde sid overneemt, is die sessie geen poll meer.
- `POST /input` en `/debug/session(s)` ongewijzigd; werken ook voor poll-sessies (zelfde SESSIONS-dict). Let op: input voor een niet-bestaande sid blijft 404.
- `GET /?mode=poll`: dezelfde index.html, maar geserveerd met poll-script: geen `<img src=/stream>`, geen string `/stream` in de HTML/JS van deze respons. Aanpak: in index.html de stream-url niet hardcoden in poll-pad; server vervangt of de pagina kiest op `new URLSearchParams(location.search).get('mode')`. Let op: de eis is dat de respons van `/?mode=poll` het woord `/stream` niet bevat, dus kies server-side templating (bv. twee marker-blokken in index.html, of aparte `web/index_poll.html` / placeholder `__FRAME_LOADER__` die server invult) en laat de default respons van `/` byte-voor-byte hetzelfde gedrag houden (verwijst naar /stream). Poll-loader: sid zoals in de stream-variant (zelfde sid-generatie), `img.onload` -> `setTimeout(next, ~40)` (of rAF), `img.onerror` -> retry na ~500 ms, `img.src = '/frame?sid='+sid+'&_='+counter/Date.now()` (cache-buster). Max één request tegelijk in flight. Invoer (muis ≤30x/s, klik, toetsen) identiek aan stream-variant, POST /input met sid.
- README: onder 'In de browser' één extra regel: "Lukt het niet in een embedded webview, gebruik dan http://127.0.0.1:1979/?mode=poll". Verder niets herschrijven.

## Acceptatiecriteria (testbaar)
1. /frame?sid=x: 200, image/jpeg, no-store, bytes beginnen ffd8, eindigen ffd9.
2. Twee /frame-requests, zelfde sid, 100 ms ertussen: verschillende bytes.
3. Twee sid's onafhankelijk: POST /input x=0.8 op sid A verandert yaw van A (debug/session), niet van B.
4. POST /input werkt voor een poll-sessie (yaw verandert na /frame-requests).
5. /?mode=poll: 200, body bevat geen `/stream`; body bevat `/frame`. `/` bevat nog wel `/stream`.
6. /stream: >=10 JPEG-frames in 2 s (bestaande test blijft groen).
7. 15 s zonder /frame: sid weg uit /debug/sessions (count daalt).
8. Throttle: 5 requests binnen ~10 ms verhogen `frames` (debug/session) met hooguit 1-2.
9. Container: `docker build` slaagt, healthcheck healthy, non-root; criteria 1,2,5,7 ook IN de container.

## Kaarten
backend-dev (alles, klein) -> reviewer -> tester (image-test, 15 s-reaper in container) -> deploy (RELEASE: deploy-config ~/factory/deploy/ascii-eye.md, ongewijzigd).
