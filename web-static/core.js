// ASCII EYE - pure renderer-wiskunde, 1:1 geport uit eye.py.
//
// Geen DOM, geen canvas: dit bestand draait zowel in de browser
// (window.AsciiEyeCore) als in Node (module.exports), zodat de tests het
// direct tegen de Python-referentie kunnen leggen.
//
// Regels van de port (zie docs/factory/ascii-eye-js-compare.md):
//  - alles in float64 (gewone JS-getallen), behalve waar numpy float32 rekent:
//    jit/grain/shim/floor en de palet-kleuren -> Math.fround op exact die plekken
//  - np.roll = wrap-around, Python-modulo is altijd positief (pmod)
//  - astype(int) = truncatie richting 0 (Math.trunc)
//  - np.percentile = lineaire interpolatie (numpy-methode "linear", incl. _lerp)
//  - np.interp = numpy's C-implementatie (zelfde randgevallen)
// Arrays zijn row-major: cel (r, c) staat op index r*COLS + c; rgb heeft 3
// kanalen per cel (index 3*(r*COLS + c) + k).
(function (root, factory) {
  var noise = null;
  if (typeof module === "object" && module.exports) {
    try { noise = require("./noise.js"); } catch (e) { noise = null; }
    module.exports = factory(function () { return noise; });
  } else {
    // in de browser pas bij new Eye() opzoeken: laadvolgorde van de scripts maakt dan niet uit
    root.AsciiEyeCore = factory(function () { return root.AsciiEyeNoise || null; });
  }
})(typeof self !== "undefined" ? self : this, function (getNoise) {
  "use strict";

  var f32 = Math.fround;

  // ---- config (eye.py "hier draai je aan") ---------------------------------
  var CFG = {
    COLS: 200, ROWS: 46,
    ZOOM: 1.90,
    CELL_AR: 5 / 12,          // cw/ch van de Menlo-9-atlas (5x12) in eye.build_atlas
    SCANLINES: 0.22,
    MESSAGE: "I SEE YOU  ",
    TONES: 3,
    STYLE: "crimson",
    INVERT_Y: false,
    LIDS: true,
    CELL_W: 5, CELL_H: 12
  };
  var COLS = CFG.COLS, ROWS = CFG.ROWS, N = COLS * ROWS;

  var RAMP = " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$";
  var EXTRA = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 .:+-|[]=%";
  // CHARS = RAMP + "".join(sorted(set(EXTRA + MESSAGE) - set(RAMP)))
  var CHARS = (function () {
    var seen = {}, extra = [];
    var src = EXTRA + CFG.MESSAGE;
    for (var i = 0; i < src.length; i++) {
      var c = src[i];
      if (RAMP.indexOf(c) < 0 && !seen[c]) { seen[c] = 1; extra.push(c); }
    }
    extra.sort();   // codepoint-volgorde, net als Python sorted() op str (alles ASCII)
    return RAMP + extra.join("");
  })();

  // palet als float32, net als np.array(..., np.float32) in eye.py
  function f32rgb(a) { return [f32(a[0]), f32(a[1]), f32(a[2])]; }
  var BONE = f32rgb([0.97, 0.95, 0.92]);
  var CRIMSON = f32rgb([0.94, 0.09, 0.14]);
  var BLOOD = f32rgb([0.52, 0.04, 0.06]);
  // float32-array * python-float blijft float32 (scalar eerst naar float32)
  function f32scale(c, s) { var k = f32(s); return [f32(c[0] * k), f32(c[1] * k), f32(c[2] * k)]; }
  var DIM = f32scale(BLOOD, 0.8);
  var BONE_DIM = f32scale(BONE, 0.62);   // BONE * 0.62 in de legenda
  var PALETTE = { bone: BONE, crimson: CRIMSON, blood: BLOOD, dim: DIM };

  // ---- kleine numpy-equivalenten -------------------------------------------
  function pmod(a, n) { var r = a % n; return r < 0 ? r + n : r; }   // Python %
  function clip(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  // np.linspace(start, stop, num): arange * step + start, laatste = stop
  function linspace(start, stop, num) {
    var out = new Float64Array(num);
    var step = (stop - start) / (num - 1);
    for (var i = 0; i < num; i++) out[i] = i * step + start;
    out[num - 1] = stop;
    return out;
  }

  // np.interp met numpy's binary search + randgevallen
  var IXP = [0.00, 0.30, 0.40, 0.47, 0.56, 0.80, 0.89, 0.96, 1.00];
  var IFP = [0.00, 0.08, 0.26, 1.00, 0.50, 0.40, 0.92, 0.10, 0.06];
  var ISLOPE = (function () {
    var s = [];
    for (var i = 0; i < IXP.length - 1; i++) s.push((IFP[i + 1] - IFP[i]) / (IXP[i + 1] - IXP[i]));
    return s;
  })();
  function interpBand(x) {
    var n = IXP.length;
    if (x < IXP[0]) return IFP[0];
    if (x > IXP[n - 1]) return IFP[n - 1];
    var j = 0;
    while (j < n - 1 && IXP[j + 1] <= x) j++;     // xp[j] <= x < xp[j+1]
    if (j === n - 1) return IFP[j];
    if (IXP[j] === x) return IFP[j];
    return ISLOPE[j] * (x - IXP[j]) + IFP[j];
  }

  // np.percentile(sorted_vis, q), methode "linear" (numpy 2.x)
  function percentileSorted(a, q) {
    var n = a.length;
    var quant = q / 100;
    var vi = (n - 1) * quant;
    var prev = Math.floor(vi), next = prev + 1;
    if (vi >= n - 1) { prev = n - 1; next = n - 1; }
    if (vi < 0) { prev = 0; next = 0; }
    var gamma = vi - prev;
    var lo = a[prev], hi = a[next];
    var d = hi - lo;
    if (gamma >= 0.5) return hi - d * (1 - gamma);
    return lo + d * gamma;
  }

  // np.roll(a, 1, 1) etc. op een (ROWS, COLS) veld, wrap-around
  function blur(a) {
    var b = new Float64Array(N), out = new Float64Array(N);
    var r, c, i;
    for (r = 0; r < ROWS; r++) {
      var o = r * COLS;
      for (c = 0; c < COLS; c++) {
        // (a + roll(a,1,1) + roll(a,-1,1)) / 3
        b[o + c] = (a[o + c] + a[o + pmod(c - 1, COLS)] + a[o + pmod(c + 1, COLS)]) / 3.0;
      }
    }
    for (r = 0; r < ROWS; r++) {
      var up = pmod(r - 1, ROWS) * COLS, dn = pmod(r + 1, ROWS) * COLS, me = r * COLS;
      for (c = 0; c < COLS; c++) {
        i = me + c;
        out[i] = (b[i] + b[up + c] + b[dn + c]) / 3.0;
      }
    }
    return out;
  }

  // ---- standaard-RNG (browser). Python gebruikt de numpy-stroom; zie verschillen.
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function makeRng(seed) {
    var next = mulberry32(seed === undefined ? (Math.random() * 4294967296) >>> 0 : seed);
    return {
      random: next,
      uniform: function (lo, hi) { return lo + (hi - lo) * next(); }
    };
  }

  function loadNoise() {
    var n = getNoise();
    if (!n || !n.jit || !n.grain) {
      throw new Error("AsciiEyeCore: noise.js (AsciiEyeNoise) niet geladen");
    }
    if (n.jit.length !== N || n.grain.length !== N) throw new Error("AsciiEyeCore: noise heeft verkeerde vorm");
    return n;
  }

  // ---- het oog --------------------------------------------------------------
  function Eye(opts) {
    opts = opts || {};
    var ar = (COLS / ROWS) * CFG.CELL_AR;
    var lx = linspace(-1.0, 1.0, COLS), ly = linspace(1.0, -1.0, ROWS);
    this.px = new Float64Array(N);
    this.py = new Float64Array(N);
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        this.px[r * COLS + c] = lx[c] * ar / CFG.ZOOM;
        this.py[r * COLS + c] = ly[r] / CFG.ZOOM;
      }
    }
    this.yaw = 0.0; this.pitch = 0.0;
    this.pupil = 1.0;
    this.blink_t = -9.0;
    this.wave_t = -9.0;
    this.sacc = [0.0, 0.0];
    this.sacc_t = 0.0;
    this.last_m = [0.0, 0.0];
    this.move_t = 0.0;
    this.idle = 0.0;
    this.rng = opts.rng || makeRng(opts.seed);
    var noise = opts.noise || loadNoise();
    this.jit = noise.jit;       // Float32Array, exact uit numpy default_rng(7)
    this.grain = noise.grain;
  }

  Eye.prototype.click = function (t) { this.wave_t = t; };

  Eye.prototype.frame = function (t, mx, my, glitch, blinkNow, threat) {
    glitch = glitch || 0.0; threat = threat || 0.0;
    var px = this.px, py = this.py, ZOOM = CFG.ZOOM;
    var i, r, c;

    // --- kijkdoel: saccades + tremor
    if (Math.abs(mx - this.last_m[0]) + Math.abs(my - this.last_m[1]) > 0.004) {
      this.move_t = t; this.last_m = [mx, my];
    }
    this.idle = t - this.move_t;
    var follow;
    if (this.idle > 1.5) {
      if (t - this.sacc_t > 0.6 + this.rng.random() * 0.9) {
        this.sacc_t = t;
        var sx = this.rng.uniform(-1, 1);
        var sy = this.rng.uniform(-0.7, 0.7);
        this.sacc = [sx, sy];
      }
      mx = this.sacc[0]; my = this.sacc[1];
      follow = 0.30;
    } else {
      follow = 0.10 + 0.12 * Math.max(0.0, 1.0 - Math.hypot(mx, my));
    }

    var sgn = CFG.INVERT_Y ? 1.0 : -1.0;
    var tgtYaw = mx * 0.80, tgtPitch = sgn * my * 0.60;
    this.yaw += (tgtYaw - this.yaw) * follow;
    this.pitch += (tgtPitch - this.pitch) * follow;
    this.yaw += Math.sin(t * 31.0) * 0.0035 + Math.sin(t * 17.3) * 0.0025;
    this.pitch += Math.cos(t * 27.0) * 0.0030;
    var speed = Math.abs(tgtYaw - this.yaw) + Math.abs(tgtPitch - this.pitch);

    var tgtPupil = (1.0 + 0.8 * Math.min(speed * 3.0, 1.0) + 0.08 * Math.sin(t * 1.7)
                    - 0.50 * threat);
    this.pupil += (tgtPupil - this.pupil) * 0.15;

    if (blinkNow) this.blink_t = t;
    var k = (t - this.blink_t) / 0.22;
    var lid = k > 1.0 ? 1.0 : Math.pow(Math.abs(k * 2 - 1), 0.6);

    var cy = Math.cos(-this.yaw), sy_ = Math.sin(-this.yaw);
    var cp = Math.cos(-this.pitch), sp = Math.sin(-this.pitch);

    var iris_r = 0.62;
    var pupil_r = 0.17 * this.pupil;
    var warp = 1.0 / Math.max(0.55, this.pupil) - 1.0;
    var uScale = 1.0 + warp * 0.45;

    var wv = t - this.wave_t;
    var hasRing = (0.0 <= wv && wv < 1.3);
    var decay = 0, front = 0;
    if (hasRing) {
      decay = Math.max(0.0, 1.0 - wv / 1.3);
      front = 0.12 + wv * 1.5;
    }

    var lumA = new Float64Array(N), tex = new Float64Array(N), hlA = new Float64Array(N);
    var angA = new Float64Array(N), openA = new Uint8Array(N);
    var LX = -0.42, LY = 0.50, LZ = 0.76;
    var lidTop = (0.12 + 0.95 * lid - 0.10 * threat) / ZOOM;
    var lidBot = (-0.14 - 0.95 * lid + 0.10 * threat) / ZOOM;

    for (i = 0; i < N; i++) {
      var x = px[i], y = py[i];
      // 1. straal -> bol
      var r2 = x * x + y * y;
      var hit = r2 < 1.0;
      var nz = Math.sqrt(clip(1.0 - r2, 0.0, 1.0));
      var nx = x, ny = y;
      // 2. terugdraaien naar oog-ruimte
      var x2 = cy * nx + sy_ * nz;
      var z1 = -sy_ * nx + cy * nz;
      var y2 = cp * ny - sp * z1;
      var z2 = sp * ny + cp * z1;
      var ang = Math.acos(clip(z2, -1, 1));
      var theta = Math.atan2(y2, x2);
      angA[i] = ang;

      var u = clip(ang / iris_r * uScale, 0, 2);
      var ring = 0;
      if (hasRing) {
        var d = ang - front;
        ring = Math.exp(-(d * d) / 0.0018) * decay;
        u = clip(u + ring * 0.22, 0, 2);
      }

      // 3. textuur
      var veins = (Math.sin(theta * 9 + Math.sin(ang * 11 + 0.7) * 2.2) *
                   Math.sin(theta * 23 + ang * 5)) * Math.sin(ang * 31);
      var vein_m = clip(veins * (3.0 - 1.1 * threat) - 1.1, 0, 1) *
                   clip((ang - iris_r) * 2.4, 0, 1);
      var sclera = 0.80 * (1.0 - 0.45 * vein_m);

      var fiber = 0.5 + 0.5 * Math.sin(theta * 17 + Math.sin(theta * 3) * 1.6 + u * 2);
      var spokes = 0.5 + 0.5 * Math.sin(theta * 6 - 0.8 + u * 1.2);
      fiber = Math.pow(fiber, 1.5) * (0.45 + 0.55 * (spokes * spokes));
      var band = interpBand(u);
      var iris = band * (0.55 + 0.75 * fiber);

      var lum = ang < iris_r ? iris : sclera;
      if (ang < pupil_r + 0.03) lum = lum * 0.15;
      if (ang < pupil_r) lum = 0.0;
      if (hasRing) lum = lum + ring * 0.85 * (ang > pupil_r ? 1 : 0);

      tex[i] = lum;

      // 4. belichting
      var ndl = nx * LX + ny * LY + nz * LZ;
      var ndlc = clip(ndl, 0, 1);
      lum *= 0.90 + 0.14 * ndlc;
      lum *= 0.86 + 0.14 * Math.sqrt(nz);         // nz ** 0.50 (numpy: sqrt)
      var hx = x * ZOOM + 0.26, hy = y * ZOOM - 0.22;
      var hl = Math.exp(-((hx * hx + hy * hy)) / 0.0025);
      hlA[i] = hl;
      lum = lum + Math.pow(ndlc, 40) * 0.20 + hl * 1.1;

      // 5. oogleden
      var open = hit;
      if (CFG.LIDS) {
        var cur = 0.75 * x * x;
        open = hit && (y < lidTop - cur) && (y > lidBot + cur);
        var lash = (y > lidTop - cur) && (y < lidTop - cur + 0.05) &&
                   (Math.sin(x * 90) > 0.2) && hit;
        if (!open) lum = 0.0;
        if (lash) lum = 0.45;
      }
      openA[i] = open ? 1 : 0;
      lumA[i] = lum;
    }

    // 6. bloom (wrap-around blur), vignette, contrast
    var bright = new Float64Array(N);
    for (i = 0; i < N; i++) { var v = lumA[i] - 0.55; bright[i] = v < 0 ? 0 : v; }
    var bl = blur(blur(bright));
    var bloomK = 0.9 + 0.8 * threat;
    for (i = 0; i < N; i++) {
      var l = lumA[i] + bl[i] * bloomK;
      var vx = px[i] * ZOOM, vy = py[i] * ZOOM;
      l *= 1.0 - 0.10 * clip(vx * vx * 0.5 + vy * vy * 0.7, 0, 1);
      l = clip(l, 0, 1);
      lumA[i] = l * l * (3 - 2 * l);
    }

    // 7. kleur: 3-tone xerox, drempels uit percentielen van tex[::2, ::2]
    var rgb = new Float64Array(N * 3);
    var vis = [];
    for (r = 0; r < ROWS; r += 2) {
      for (c = 0; c < COLS; c += 2) {
        var sv = tex[r * COLS + c];
        if (sv > 0.03) vis.push(sv);
      }
    }
    var hi, lo;
    if (vis.length > 50) {
      var sorted = Float64Array.from(vis).sort();
      hi = percentileSorted(sorted, 56);
      lo = percentileSorted(sorted, 24);
    } else { hi = 0.6; lo = 0.3; }
    this.thresholds = [hi, lo];
    for (i = 0; i < N; i++) {
      var b = Math.max(tex[i], hlA[i] * 2.0);
      var col = b > hi ? BONE : (b > lo ? CRIMSON : BLOOD);
      var f = 0.78 + 0.22 * lumA[i];
      rgb[3 * i] = col[0] * f; rgb[3 * i + 1] = col[1] * f; rgb[3 * i + 2] = col[2] * f;
    }

    // 8. letterkeuze (shim/floor rekenen in float32, zoals numpy met jit/grain)
    var glyph = new Float64Array(N);
    var jit = this.jit, grain = this.grain;
    var t13 = f32(t * 1.3), k03 = f32(0.30), k012 = f32(0.12), k005 = f32(0.05);
    for (i = 0; i < N; i++) {
      var shim = f32(0.5 + f32(0.5 * f32(Math.sin(f32(t13 + f32(jit[i] * 31.0))))));
      var lm = lumA[i];
      var g0 = lm > 0.03 ? lm + f32(f32(f32(jit[i] - 0.5) * k03) * shim) : 0.0;
      var floorOn = openA[i] && (angA[i] > pupil_r + 0.02);
      var fl = floorOn ? f32(k005 + f32(k012 * grain[i])) : 0.0;
      glyph[i] = clip(Math.max(g0, fl), 0, 1);
    }

    // 9. glitch: rijverschuiving + kanaalscheiding (wrap)
    var g = Math.max(glitch, threat * 0.35);
    if (g > 0) {
      var g2 = new Float64Array(N), rgb2 = new Float64Array(N * 3);
      for (r = 0; r < ROWS; r++) {
        var sh = Math.trunc(Math.sin(r * 12.9 + t * 40) * 22 * g);
        for (c = 0; c < COLS; c++) {
          var src = r * COLS + pmod(c + sh, COLS), dst = r * COLS + c;
          g2[dst] = glyph[src];
          rgb2[3 * dst] = rgb[3 * src]; rgb2[3 * dst + 1] = rgb[3 * src + 1]; rgb2[3 * dst + 2] = rgb[3 * src + 2];
        }
      }
      // rood np.roll(+2, axis=1), blauw np.roll(-2, axis=1)
      var out = new Float64Array(N * 3);
      for (r = 0; r < ROWS; r++) {
        for (c = 0; c < COLS; c++) {
          var o = r * COLS;
          out[3 * (o + c)] = rgb2[3 * (o + pmod(c - 2, COLS))];
          out[3 * (o + c) + 1] = rgb2[3 * (o + c) + 1];
          out[3 * (o + c) + 2] = rgb2[3 * (o + pmod(c + 2, COLS)) + 2];
        }
      }
      glyph = g2; rgb = out;
    }
    return { glyph: glyph, rgb: rgb };
  };

  // ---- tekens en compositie -------------------------------------------------
  var MSG_LUT = (function () {
    var m = CFG.MESSAGE, lut = new Int32Array(m.length);
    for (var i = 0; i < m.length; i++) lut[i] = CHARS.indexOf(m[i]);
    return lut;
  })();

  function toIndex(glyph, t, message) {
    var idx = new Int32Array(N), i;
    var L = CFG.MESSAGE.length;
    if (!message || !L) {
      var m = RAMP.length - 1;
      for (i = 0; i < N; i++) idx[i] = Math.trunc(glyph[i] * m);
      return idx;
    }
    var shift = pmod(Math.trunc((t || 0) * 14), L);
    for (i = 0; i < N; i++) {
      // _MSG_BASE = arange(ROWS*COLS) % len(MESSAGE)
      idx[i] = glyph[i] > 0.14 ? MSG_LUT[(pmod(i, L) + shift) % L] : 0;
    }
    return idx;
  }

  function stamp(idx, rgb, row, col, text, color) {
    if (!(0 <= row && row < ROWS)) return;
    color = color || BONE;
    for (var i = 0; i < text.length; i++) {
      var j = col + i;
      var ci = CHARS.indexOf(text[i]);
      if (0 <= j && j < COLS && ci >= 0) {
        var p = row * COLS + j;
        idx[p] = ci;
        rgb[3 * p] = color[0]; rgb[3 * p + 1] = color[1]; rgb[3 * p + 2] = color[2];
      }
    }
  }

  // np.roll(np.roll(a, dy, 0), dx, 1) op glyph en rgb (in place). Python kiest
  // dy/dx met np.random.randint(-a, a+1); hier worden ze meegegeven.
  function shakeGrid(glyph, rgb, dy, dx) {
    if (!dy && !dx) return { glyph: glyph, rgb: rgb };
    var g0 = Float64Array.from(glyph), c0 = Float64Array.from(rgb);
    for (var r = 0; r < ROWS; r++) {
      var sr = pmod(r - dy, ROWS);
      for (var c = 0; c < COLS; c++) {
        var s = sr * COLS + pmod(c - dx, COLS), d = r * COLS + c;
        glyph[d] = g0[s];
        rgb[3 * d] = c0[3 * s]; rgb[3 * d + 1] = c0[3 * s + 1]; rgb[3 * d + 2] = c0[3 * s + 2];
      }
    }
    return { glyph: glyph, rgb: rgb };
  }

  // Python-%-opmaak "%+.Nf" / "%W.Nf": afronden half-even op de exacte
  // binaire waarde (JS toFixed rondt exacte helften naar boven af).
  function fmtFixed(x, digits, plus, width) {
    var neg = x < 0 || Object.is(x, -0);
    var ax = Math.abs(x);
    var s = ax.toFixed(digits);
    var scale = Math.pow(10, digits);
    var y = ax * scale;
    if (Number.isInteger(y * 2) && !Number.isInteger(y)) {   // exacte helft
      var down = Math.floor(y);
      var n = (down % 2 === 0) ? down : down + 1;            // half-even
      s = (n / scale).toFixed(digits);
    }
    s = (neg ? "-" : (plus ? "+" : "")) + s;
    while (width && s.length < width) s = " " + s;
    return s;
  }

  var LEGEND = [
    "[BESTURING]",
    "  muis     kijkrichting",
    "  stilhouden  hij kijkt zelf rond",
    "  klik     schokgolf door de iris",
    "  O        OVERDRIVE",
    "  G        glitch-burst",
    "  M        tekstmodus",
    "  H        overlay aan/uit",
    "  SPATIE   knipperen",
    "  ESC      sluiten"
  ];

  function hudLines(eye, fps, mx, my, threat, msgMode) {
    var hook = eye.idle < 1.5 ? "LOCK" : "IDLE/SACCADE";
    var over = threat > 0.05;
    return [
      [1, 2, "[SHADER] " + CFG.STYLE.toUpperCase() + " 3-Tone Xerox Ramp | " + fmtFixed(fps, 1, false, 4) + " FPS", BONE],
      [2, 2, "[GRID]   " + COLS + "x" + ROWS + " = " + (COLS * ROWS) + " glyphs | ramp " + RAMP.length, DIM],
      [ROWS - 3, 2, "[MOUSE]  x=" + fmtFixed(mx, 2, true) + " y=" + fmtFixed(my, 2, true) +
        " | yaw=" + fmtFixed(eye.yaw, 2, true) + " pitch=" + fmtFixed(eye.pitch, 2, true) +
        " | pupil=" + fmtFixed(eye.pupil, 2, false), DIM],
      [ROWS - 2, 2, "[HOOK]   " + hook + (over ? "  [OVERDRIVE]" : "") + (msgMode ? "  [TEXT MODE]" : ""),
        over ? CRIMSON : BONE]
    ];
  }

  function drawHud(idx, rgb, eye, fps, mx, my, threat, msgMode) {
    fps = fps === undefined ? 60.0 : fps;
    mx = mx || 0.0; my = my || 0.0; threat = threat || 0.0;
    var lines = hudLines(eye, fps, mx, my, threat, msgMode);
    for (var i = 0; i < lines.length; i++) stamp(idx, rgb, lines[i][0], lines[i][1], lines[i][2], lines[i][3]);
    var col = COLS - 36;
    for (var j = 0; j < LEGEND.length; j++) {
      var line = LEGEND[j];
      var hot = (line.indexOf("  O") === 0 && threat > 0.05) || (line.indexOf("  M") === 0 && msgMode);
      stamp(idx, rgb, 1 + j, col, line, hot ? CRIMSON : (j === 0 ? BONE : BONE_DIM));
    }
  }

  // (ROWS, COLS) letters + kleuren -> RGBA-pixels (ImageData-indeling).
  // atlas = {masks, cw, ch, S}: masks[i] is een Float32Array(ch*cw) met dekking
  // 0..1 van teken CHARS[i] (of 1 Float32Array van N*ch*cw). cw/ch zijn de
  // celmaten in pixels op schaal S (S=1 -> 5x12). out: Uint8ClampedArray van
  // (ROWS*ch) x (COLS*cw) x 4. Scanlines: basis-pixelrij floor(y/S) % 3 == 0.
  function compose(atlas, idx, rgb, out) {
    var cw = atlas.cw, ch = atlas.ch, S = atlas.S || 1;
    var W = COLS * cw, H = ROWS * ch;
    if (!out) out = new Uint8ClampedArray(W * H * 4);
    var flat = !Array.isArray(atlas.masks) && atlas.masks.length > ch * cw;
    // img[0::3] *= 1.0 - SCANLINES op een float32-buffer: scalar wordt float32
    var scan = f32(1.0 - CFG.SCANLINES);
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var cell = r * COLS + c, gi = idx[cell];
        var mask = flat ? atlas.masks.subarray(gi * ch * cw, (gi + 1) * ch * cw) : atlas.masks[gi];
        // eye.compose: masker(float32) * (rgb * 255.0)(float64) -> float32-buffer
        var R = rgb[3 * cell] * 255.0, G = rgb[3 * cell + 1] * 255.0, B = rgb[3 * cell + 2] * 255.0;
        for (var y = 0; y < ch; y++) {
          var py = r * ch + y;
          var sc = (CFG.SCANLINES && Math.floor(py / S) % 3 === 0) ? scan : 1.0;
          var o = (py * W + c * cw) * 4;
          for (var x = 0; x < cw; x++) {
            var m = mask[y * cw + x];
            var p = o + x * 4;
            // astype(uint8) = afkappen (geen afronding)
            out[p] = Math.floor(f32(f32(m * R) * sc));
            out[p + 1] = Math.floor(f32(f32(m * G) * sc));
            out[p + 2] = Math.floor(f32(f32(m * B) * sc));
            out[p + 3] = 255;
          }
        }
      }
    }
    return out;
  }

  return {
    CFG: CFG,
    RAMP: RAMP,
    CHARS: CHARS,
    PALETTE: PALETTE,
    LEGEND: LEGEND,
    Eye: Eye,
    makeRng: makeRng,
    toIndex: toIndex,
    stamp: stamp,
    shakeGrid: shakeGrid,
    drawHud: drawHud,
    compose: compose,
    _internal: { linspace: linspace, interpBand: interpBand, percentileSorted: percentileSorted,
                 blur: blur, pmod: pmod, fmtFixed: fmtFixed, hudLines: hudLines }
  };
});
