/*
 * ASCII Eye - browserversie (statisch).
 *
 * Dit bestand is de "main()" uit eye.py, vertaald naar de browser:
 *   - glyph-atlas: elk teken 1x gerasterd op een offscreen canvas
 *   - rAF-loop: frame -> shake -> toIndex -> HUD -> compose (zelfde volgorde)
 *   - invoer: muis/touch (Pointer Events), tap = klik, toetsen O G M H spatie
 *
 * Alle renderwiskunde zit in core.js (window.AsciiEyeCore). Hier staat alleen
 * wat met de pagina te maken heeft: canvas, pixels, tijd en invoer.
 */
(function () {
  "use strict";

  var Core = window.AsciiEyeCore;
  var canvas = document.getElementById("eye");
  if (!Core || !canvas) {
    throw new Error("ASCII Eye: core.js of #eye canvas ontbreekt");
  }

  var CFG = Core.CFG;
  var COLS = CFG.COLS;
  var ROWS = CFG.ROWS;
  var BASE_CW = 5;          // logische cel, zoals Menlo 9 in eye.py (5x12)
  var BASE_CH = 12;
  var FONT_SIZE = 9;
  var FONT_STACK = 'ui-monospace, Menlo, "SF Mono", Consolas, "DejaVu Sans Mono", monospace';
  var SCANLINES = CFG.SCANLINES;
  var SLOW_FPS = 30;        // onder deze fps gaat schaal S van 2 naar 1

  var ctx = canvas.getContext("2d", { alpha: false });

  // ------------------------------------------------------------ glyph-atlas
  // Zelfde idee als build_atlas() in eye.py: wit teken op zwart, het
  // grijswaarde-masker (0..1) per teken bewaren. Alleen ASCII-tekens.
  function buildAtlas(S) {
    var cw = BASE_CW * S;
    var ch = BASE_CH * S;
    var size = FONT_SIZE * S;
    var c = document.createElement("canvas");
    c.width = cw;
    c.height = ch;
    var g = c.getContext("2d", { willReadFrequently: true });
    g.font = size + "px " + FONT_STACK;
    g.textBaseline = "alphabetic";
    g.textAlign = "left";

    // PIL tekent met de bovenkant van de ascender op y=0; de basislijn ligt
    // dus op de ascent van het font. Valt de meting weg: ~0.75 van de cel.
    var m = g.measureText("M");
    var asc = m.fontBoundingBoxAscent;
    var desc = m.fontBoundingBoxDescent;
    var baseline = (asc > 0 && desc >= 0)
      ? Math.round(ch * asc / (asc + desc))
      : Math.round(ch * 0.75);
    baseline = Math.max(1, Math.min(ch - 1, baseline));

    var chars = Core.CHARS;
    var masks = [];
    var empty = [];
    for (var i = 0; i < chars.length; i++) {
      var code = chars.charCodeAt(i);
      var mask = new Float32Array(cw * ch);
      if (code > 32 && code < 127) {           // alleen zichtbare ASCII
        g.fillStyle = "#000";
        g.fillRect(0, 0, cw, ch);
        g.fillStyle = "#fff";
        g.fillText(chars[i], 0, baseline);
        var px = g.getImageData(0, 0, cw, ch).data;
        for (var p = 0; p < cw * ch; p++) mask[p] = px[p * 4] / 255;
      }
      var any = false;
      for (var q = 0; q < mask.length && !any; q++) any = mask[q] > 0;
      masks.push(mask);
      empty.push(!any);
    }

    // Scanlijnen alvast in de maskers bakken: basis-pixelrij y (= floor(py/S))
    // met y % 3 == 0 wordt x(1-SCANLINES), net als img[0::3] in eye.py.
    // Omdat 12 deelbaar is door 3 hangt dat alleen af van de rij in de cel.
    var scanned = masks.map(function (src) {
      var out = new Float32Array(src.length);
      for (var y = 0; y < ch; y++) {
        var f = (Math.floor(y / S) % 3 === 0) ? 1 - SCANLINES : 1;
        for (var x = 0; x < cw; x++) out[y * cw + x] = src[y * cw + x] * f;
      }
      return out;
    });

    return { masks: masks, scanned: scanned, empty: empty, cw: cw, ch: ch };
  }

  // ------------------------------------------------------------ compositie
  // (ROWS*COLS) letters + kleuren -> pixels in een ImageData. Zelfde som als
  // compose() in eye.py: masker x kleur x 255, afgekapt naar een byte.
  var S = 1;
  var atlas = null;
  var image = null;
  var pix32 = null;
  var W = 0;
  var H = 0;
  var OPAQUE = 0xff000000;   // little-endian: 0xAABBGGRR

  function setScale(newS) {
    S = newS;
    atlas = buildAtlas(S);
    W = COLS * atlas.cw;
    H = ROWS * atlas.ch;
    canvas.width = W;
    canvas.height = H;
    image = ctx.createImageData(W, H);
    pix32 = new Uint32Array(image.data.buffer);
  }

  function compose(idx, rgb) {
    var cw = atlas.cw;
    var ch = atlas.ch;
    var scanned = atlas.scanned;
    var empty = atlas.empty;
    var n = scanned.length;
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var k = r * COLS + c;
        var i = idx[k];
        var off = r * ch * W + c * cw;
        var y;
        if (i < 0 || i >= n || empty[i]) {
          for (y = 0; y < ch; y++) pix32.fill(OPAQUE, off + y * W, off + y * W + cw);
          continue;
        }
        var cr = Math.min(255, Math.max(0, rgb[k * 3] * 255));
        var cg = Math.min(255, Math.max(0, rgb[k * 3 + 1] * 255));
        var cb = Math.min(255, Math.max(0, rgb[k * 3 + 2] * 255));
        var mask = scanned[i];
        var j = 0;
        for (y = 0; y < ch; y++) {
          var o = off + y * W;
          for (var x = 0; x < cw; x++, j++) {
            var mv = mask[j];
            pix32[o + x] = mv === 0 ? OPAQUE
              : (OPAQUE | (((cb * mv) | 0) << 16) | (((cg * mv) | 0) << 8) | ((cr * mv) | 0)) >>> 0;
          }
        }
      }
    }
    ctx.putImageData(image, 0, 0);
  }

  // ------------------------------------------------------------ canvas-maat
  // Canvas past in de viewport met behoud van 1000:552, gecentreerd (CSS
  // centreert, hier alleen de exacte maat in CSS-pixels).
  function fit() {
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var w = Math.min(vw, vh * 1000 / 552);
    canvas.style.width = Math.floor(w) + "px";
    canvas.style.height = Math.floor(w * 552 / 1000) + "px";
  }

  // ------------------------------------------------------------ toestand
  var eye = new Core.Eye();
  var t0 = performance.now();
  var t = 0;
  var glitch = 0;
  var threat = 0;
  var msgMode = false;
  var hud = true;
  var nextBlink = 3.0;          // eerste auto-blink op t0 + 3 s (eye.py)
  var mx = 0;
  var my = 0;
  var wantClick = false;
  var wantBlink = false;
  var frames = 0;
  var fps = 60;
  var dts = [];                 // laatste 10 frametijden (zoals clock.get_fps)
  var lastNow = 0;
  var rafId = 0;
  var running = false;
  var fixedMode = false;
  var hiddenAt = 0;
  var perf = { start: 0, frames: 0, done: false };  // meting voor schaal S

  function randInt(a, b) {      // geheel getal in [a, b], zoals np.random.randint(a, b+1)
    return a + Math.floor(Math.random() * (b - a + 1));
  }

  // Een frame, 1:1 de lus-body van main() in eye.py.
  function step(tNow, mxNow, myNow) {
    t = tNow;
    var blink = false;
    if (wantClick) { eye.click(t); wantClick = false; }
    if (wantBlink) { blink = true; wantBlink = false; }
    if (!fixedMode && t > nextBlink) {
      blink = true;
      nextBlink = t + 2.5 + Math.random() * 4;
    }

    var res = eye.frame(t, mxNow, myNow, glitch, blink, threat);
    var glyph = res.glyph;
    var rgb = res.rgb;
    glitch = glitch < 0.02 ? 0 : glitch * 0.85;
    threat *= 0.97;

    if (threat > 0.05) {          // shake VOOR de HUD, anders danst de overlay mee
      var a = Math.max(1, Math.trunc(threat * 3));
      var shaken = Core.shakeGrid(glyph, rgb, randInt(-a, a), randInt(-a, a));
      if (shaken && shaken.glyph) { glyph = shaken.glyph; rgb = shaken.rgb; }
    }
    var idx = Core.toIndex(glyph, t, msgMode);
    if (hud) Core.drawHud(idx, rgb, eye, fps, mxNow, myNow, threat, msgMode);
    compose(idx, rgb);
    frames++;
  }

  function measure(now) {
    if (lastNow) {
      dts.push(now - lastNow);
      if (dts.length > 10) dts.shift();
      var sum = 0;
      for (var i = 0; i < dts.length; i++) sum += dts[i];
      if (sum > 0) fps = 1000 * dts.length / sum;
    }
    lastNow = now;

    // Adaptieve schaal: 1 s inlopen, dan 2 s meten. Haalt S=2 geen 30 fps,
    // dan eenmalig terug naar S=1 (minder pixels per frame).
    if (perf.done || S === 1) return;
    if (!perf.start) { perf.start = now + 1000; perf.frames = 0; return; }
    if (now < perf.start) return;
    perf.frames++;
    if (now - perf.start >= 2000) {
      perf.done = true;
      var measured = perf.frames * 1000 / (now - perf.start);
      if (measured < SLOW_FPS) setScale(1);
    }
  }

  function tick() {
    rafId = 0;
    if (!running) return;
    var now = performance.now();
    measure(now);
    step((now - t0) / 1000, mx, my);
    rafId = requestAnimationFrame(tick);
  }

  function start() {
    if (running || fixedMode) return;
    running = true;
    lastNow = 0;
    dts = [];
    perf.start = 0;               // na een pauze opnieuw inlopen
    rafId = requestAnimationFrame(tick);
  }

  function stop() {
    running = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }

  // ------------------------------------------------------------ invoer
  function setPointer(e) {
    var r = canvas.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    var x = ((e.clientX - r.left) / r.width) * 2 - 1;
    var y = 1 - ((e.clientY - r.top) / r.height) * 2;
    mx = Math.max(-1, Math.min(1, x));
    my = Math.max(-1, Math.min(1, y));
  }

  var tap = null;               // touch: kort en nauwelijks bewogen = klik
  var TAP_MS = 350;
  var TAP_PX = 12;

  window.addEventListener("pointermove", setPointer, { passive: true });

  canvas.addEventListener("pointerdown", function (e) {
    setPointer(e);
    if (e.pointerType === "mouse") {
      wantClick = true;           // pygame MOUSEBUTTONDOWN = klik
      return;
    }
    e.preventDefault();
    tap = { id: e.pointerId, x: e.clientX, y: e.clientY, at: performance.now() };
    if (canvas.setPointerCapture) {
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* niet erg */ }
    }
  });

  canvas.addEventListener("pointerup", function (e) {
    if (!tap || tap.id !== e.pointerId) return;
    var moved = Math.hypot(e.clientX - tap.x, e.clientY - tap.y);
    if (performance.now() - tap.at < TAP_MS && moved < TAP_PX) wantClick = true;
    tap = null;
  });

  canvas.addEventListener("pointercancel", function () { tap = null; });

  // Geen page-scroll, pull-to-refresh of pinch-zoom tijdens touch.
  document.addEventListener("touchmove", function (e) { e.preventDefault(); }, { passive: false });
  document.addEventListener("gesturestart", function (e) { e.preventDefault(); });
  canvas.addEventListener("contextmenu", function (e) { e.preventDefault(); });

  var NO_SCROLL = { " ": 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1 };

  window.addEventListener("keydown", function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;   // browser-sneltoetsen laten
    var key = e.key;
    if (NO_SCROLL[key] || e.code === "Space") e.preventDefault();
    if (e.repeat) return;                             // pygame: geen key-repeat
    switch (e.code === "Space" ? " " : key.toLowerCase()) {
      case "g": glitch = 1.0; break;
      case "o": threat = 1.0; break;
      case "m": msgMode = !msgMode; break;
      case "h": hud = !hud; break;
      case " ": wantBlink = true; break;
      default: break;
    }
  });

  // ------------------------------------------------------------ pagina
  window.addEventListener("resize", fit);
  window.addEventListener("orientationchange", function () {
    fit();
    setTimeout(fit, 250);         // iOS meldt de nieuwe maat soms later
  });
  if (window.visualViewport) window.visualViewport.addEventListener("resize", fit);

  // Tab niet zichtbaar: loop pauzeren. Terug: tijd loopt door vanaf waar hij
  // was (anders springen idle/saccade/blink een hele pauze vooruit).
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) {
      if (running) { hiddenAt = performance.now(); stop(); }
    } else if (hiddenAt) {
      t0 += performance.now() - hiddenAt;
      hiddenAt = 0;
      start();
    }
  });

  // ------------------------------------------------------------ test-hook
  // Alleen-lezen toestand voor tests. fixed({t, mx, my}) zet de live-loop stil
  // en rendert precies 1 deterministische stap; fixed() zonder argument
  // hervat de live-loop. Let op: een t die lager is dan een eerdere blink
  // geeft (net als in eye.py) wijd open leden; gebruik oplopende t of een
  // verse pagina.
  window.__asciiEye = Object.freeze({
    state: function () {
      return {
        yaw: eye.yaw, pitch: eye.pitch, pupil: eye.pupil, idle: eye.idle,
        glitch: glitch, threat: threat, msgMode: msgMode, hud: hud,
        frames: frames, waveT: eye.wave_t, t: t, blinkT: eye.blink_t,
        mx: mx, my: my, fps: fps, scale: S, running: running
      };
    },
    fixed: function (opts) {
      if (!opts) {
        if (fixedMode) {
          fixedMode = false;
          t0 = performance.now() - t * 1000;
          start();
        }
        return this.state();
      }
      fixedMode = true;
      stop();
      step(+opts.t || 0,
        opts.mx === undefined ? mx : +opts.mx,
        opts.my === undefined ? my : +opts.my);
      return this.state();
    }
  });

  // ------------------------------------------------------------ start
  var dpr = window.devicePixelRatio || 1;
  var desktop = window.matchMedia && window.matchMedia("(pointer: fine)").matches;
  setScale(dpr >= 2 || desktop ? 2 : 1);
  fit();
  if (!document.hidden) start();
  else hiddenAt = performance.now();
})();
