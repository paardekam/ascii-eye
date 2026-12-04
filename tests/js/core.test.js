// Unit-tests voor core.js: losse eigenschappen van de port.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const H = require("./helpers.js");

const { Core, COLS, ROWS, N } = H;
const cfg = H.loadScenes();

function freshEye() { return new Core.Eye({ rng: H.stubRng(cfg.rng_seq) }); }

// n frames op 60 Hz met vaste muis; geeft het laatste frame terug
function settle(eye, frames, mx, my, extra = {}) {
  let out;
  for (let n = 0; n < frames; n++) {
    const t = n / 60;
    out = eye.frame(t, mx, my, extra.glitch || 0, !!(extra.blinkAt === n), extra.threat || 0);
  }
  return out;
}

function decodeRow(idx, row, col, len) {
  let s = "";
  for (let j = col; j < col + len; j++) s += Core.CHARS[idx[row * COLS + j]];
  return s;
}

test("RAMP en CHARS exact gelijk aan de Python-dump", () => {
  const ref = H.loadRef("center");
  assert.equal(Core.RAMP, ref.ramp);
  assert.equal(Core.CHARS, ref.chars);
  assert.equal(H.loadAtlas().chars, ref.chars);
  assert.equal(Core.RAMP.length, 70);
  assert.ok(Core.RAMP.includes("\\") && Core.RAMP.includes('"'));
});

test("noise.js = jit/grain uit numpy default_rng(7) (sha256 uit de referentie)", () => {
  const ref = H.loadRef("center");
  const buf = Buffer.alloc(N * 8);
  for (let i = 0; i < N; i++) buf.writeFloatLE(H.Noise.jit[i], i * 4);
  for (let i = 0; i < N; i++) buf.writeFloatLE(H.Noise.grain[i], (N + i) * 4);
  const sha = crypto.createHash("sha256").update(buf).digest("hex");
  assert.equal(sha, ref.noise_sha256);
  assert.equal(H.Noise.SHA256, ref.noise_sha256);
  assert.equal(H.Noise.jit.length, ROWS * COLS);
});

test("palet = float32 van eye.py", () => {
  assert.deepEqual(Core.PALETTE.bone, [0.97, 0.95, 0.92].map(Math.fround));
  assert.deepEqual(Core.PALETTE.crimson, [0.94, 0.09, 0.14].map(Math.fround));
  assert.deepEqual(Core.PALETTE.blood, [0.52, 0.04, 0.06].map(Math.fround));
  assert.deepEqual(Core.PALETTE.dim, Core.PALETTE.blood.map((v) => Math.fround(v * Math.fround(0.8))));
});

test("muis links => yaw < 0, rechts => yaw > 0 (en referentie zegt hetzelfde)", () => {
  const l = freshEye(), r = freshEye();
  settle(l, 60, -0.8, 0);
  settle(r, 60, 0.8, 0);
  assert.ok(l.yaw < -0.3, "yaw links " + l.yaw);
  assert.ok(r.yaw > 0.3, "yaw rechts " + r.yaw);
  assert.ok(H.loadRef("left").state.yaw < 0);
  assert.ok(H.loadRef("right").state.yaw > 0);
  // omhoog kijken (my > 0) => pitch < 0 (INVERT_Y = False)
  const u = freshEye();
  settle(u, 60, 0, 0.8);
  assert.ok(u.pitch < -0.2, "pitch omhoog " + u.pitch);
});

test("klikring: wave_t wordt gezet, ring zichtbaar binnen 1.3 s, daarna weg", () => {
  const a = freshEye(), b = freshEye();
  let fa, fb, diffDuring = 0, diffAfter = 0;
  for (let n = 0; n <= 100; n++) {
    const t = n / 60;
    if (n === 6) a.click(t);
    fa = a.frame(t, 0.1, -0.1);
    fb = b.frame(t, 0.1, -0.1);
    if (n === 30) for (let i = 0; i < N; i++) if (fa.glyph[i] !== fb.glyph[i]) diffDuring++;
  }
  assert.equal(a.wave_t, 6 / 60);
  assert.equal(b.wave_t, -9.0);
  assert.ok(diffDuring > 200, "ring verandert te weinig cellen: " + diffDuring);
  // t = 100/60 => wv = 1.57 s > 1.3 s: geen ring meer, beelden identiek
  for (let i = 0; i < N; i++) if (fa.glyph[i] !== fb.glyph[i]) diffAfter++;
  assert.equal(diffAfter, 0);
  assert.equal(a.yaw, b.yaw);   // klik raakt de kijkrichting niet
});

test("knipperen: lid dicht halverwege (k = 0.5), daarna weer open", () => {
  const e = freshEye();
  const lit = (g) => g.reduce((s, v) => s + (v > 0 ? 1 : 0), 0);
  const open = lit(settle(e, 40, 0, 0).glyph);
  // blink op t0, uitlezen op t0 + 0.11 s => k = 0.5 => lid = 0 (dicht)
  const t0 = 40 / 60;
  e.frame(t0, 0, 0, 0, true);
  const closed = e.frame(t0 + 0.11, 0, 0).glyph;
  assert.equal(e.blink_t, t0);
  assert.ok(lit(closed) < open * 0.4, "dicht " + lit(closed) + " vs open " + open);
  // boven- en onderrand liggen buiten de spleet: kaal zwart (geen floor-letters)
  for (let c = 0; c < COLS; c++) {
    assert.equal(closed[c], 0, "rij 0 kolom " + c);
    assert.equal(closed[(ROWS - 1) * COLS + c], 0, "laatste rij kolom " + c);
  }
  const again = e.frame(t0 + 0.30, 0, 0).glyph;      // k > 1 => open
  assert.ok(lit(again) > open * 0.9);
});

test("glitch: rij r verschuift sh = trunc(sin(r*12.9 + t*40)*22*g), rood +2 / blauw -2", () => {
  const a = freshEye(), b = freshEye();
  settle(a, 20, 0.2, 0.1); settle(b, 20, 0.2, 0.1);
  const t = 20 / 60;
  const g = a.frame(t, 0.2, 0.1, 1.0);
  const p = b.frame(t, 0.2, 0.1, 0.0);
  let shifted = 0;
  for (let r = 0; r < ROWS; r++) {
    const sh = Math.trunc(Math.sin(r * 12.9 + t * 40) * 22 * 1.0);
    if (sh !== 0) shifted++;
    for (let c = 0; c < COLS; c++) {
      const src = r * COLS + (((c + sh) % COLS) + COLS) % COLS;
      const i = r * COLS + c;
      assert.equal(g.glyph[i], p.glyph[src]);
      assert.equal(g.rgb[3 * i + 1], p.rgb[3 * src + 1]);
      const srcR = r * COLS + (((c - 2 + sh) % COLS) + COLS) % COLS;
      const srcB = r * COLS + (((c + 2 + sh) % COLS) + COLS) % COLS;
      assert.equal(g.rgb[3 * i], p.rgb[3 * srcR]);
      assert.equal(g.rgb[3 * i + 2], p.rgb[3 * srcB + 2]);
    }
  }
  assert.ok(shifted > 30, "te weinig verschoven rijen: " + shifted);
});

test("tekstmodus: letters uit MESSAGE, schuift met int(t*14), donker = spatie", () => {
  const e = freshEye();
  const { glyph } = settle(e, 30, 0, 0);
  const M = Core.CFG.MESSAGE, L = M.length;
  for (const t of [0.0, 0.5, 1.234]) {
    const idx = Core.toIndex(glyph, t, true);
    const shift = Math.trunc(t * 14) % L;
    for (let i = 0; i < N; i++) {
      if (glyph[i] > 0.14) assert.equal(Core.CHARS[idx[i]], M[(i % L + shift) % L]);
      else assert.equal(idx[i], 0);
    }
  }
  const ramp = Core.toIndex(glyph, 0, false);
  for (let i = 0; i < N; i++) assert.equal(ramp[i], Math.trunc(glyph[i] * (Core.RAMP.length - 1)));
});

test("HUD: tekstcellen bevatten de letterlijke regels + legenda", () => {
  const e = freshEye();
  const { glyph, rgb } = settle(e, 30, 0.5, -0.25);
  const idx = Core.toIndex(glyph, 0.5, false);
  Core.drawHud(idx, rgb, e, 60.0, 0.5, -0.25, 1.0, true);
  const shader = "[SHADER] CRIMSON 3-Tone Xerox Ramp | 60.0 FPS";
  assert.equal(decodeRow(idx, 1, 2, shader.length), shader);
  const grid = "[GRID]   200x46 = 9200 glyphs | ramp 70";
  assert.equal(decodeRow(idx, 2, 2, grid.length), grid);
  const fmt = Core._internal.fmtFixed;
  const mouse = "[MOUSE]  x=+0.50 y=-0.25 | yaw=" + fmt(e.yaw, 2, true) + " pitch=" + fmt(e.pitch, 2, true) +
    " | pupil=" + fmt(e.pupil, 2, false);
  assert.equal(decodeRow(idx, ROWS - 3, 2, mouse.length), mouse);
  assert.equal(decodeRow(idx, ROWS - 2, 2, 39), "[HOOK]   LOCK  [OVERDRIVE]  [TEXT MODE]");
  for (let i = 0; i < Core.LEGEND.length; i++) {
    assert.equal(decodeRow(idx, 1 + i, COLS - 36, Core.LEGEND[i].length), Core.LEGEND[i]);
  }
  // kleuren: HOOK-regel crimson bij overdrive, regel O en M in de legenda crimson
  const at = (r, c) => Array.from(rgb.slice(3 * (r * COLS + c), 3 * (r * COLS + c) + 3));
  assert.deepEqual(at(ROWS - 2, 2), Core.PALETTE.crimson);
  assert.deepEqual(at(1 + 4, COLS - 36 + 2), Core.PALETTE.crimson);   // "  O  OVERDRIVE"
  assert.deepEqual(at(1, 2), Core.PALETTE.bone);
  assert.deepEqual(at(2, 2), Core.PALETTE.dim);
});

test("Python-%-opmaak: half-even op exacte helften, teken en breedte", () => {
  const f = Core._internal.fmtFixed;
  assert.equal(f(0.125, 2, true), "+0.12");     // Python '%+.2f' % 0.125
  assert.equal(f(0.375, 2, true), "+0.38");
  assert.equal(f(-0.125, 2, true), "-0.12");
  assert.equal(f(-0.001, 2, true), "-0.00");
  assert.equal(f(-0.0, 2, true), "-0.00");
  assert.equal(f(0.0, 2, true), "+0.00");
  assert.equal(f(5, 1, false, 4), " 5.0");
  assert.equal(f(0.25, 1, false, 4), " 0.2");
  assert.equal(f(59.95, 1, false, 4), "60.0");
  assert.equal(f(1.005, 2, false), "1.00");     // 1.005 is binair iets kleiner
});

test("pupil en oogleden blijven kaal zwart", () => {
  const e = freshEye();
  const { glyph } = settle(e, 30, 0, 0);
  // oog kijkt recht vooruit: pupil rond het midden van het raster
  for (let r = 21; r <= 24; r++) {
    for (let c = 97; c <= 102; c++) assert.equal(glyph[r * COLS + c], 0, "pupil cel " + r + "," + c);
  }
  const idx = Core.toIndex(glyph, 0.5, false);
  for (let r = 21; r <= 24; r++) for (let c = 97; c <= 102; c++) assert.equal(idx[r * COLS + c], 0);
  // in tekstmodus blijft de pupil ook leeg
  const msg = Core.toIndex(glyph, 0.5, true);
  for (let r = 21; r <= 24; r++) for (let c = 97; c <= 102; c++) assert.equal(msg[r * COLS + c], 0);
  // buiten de pupil binnen het open oog: nooit kaal zwart (floor >= 0.05).
  // In de middelste rij vormen de zwarte cellen dus precies 1 aaneengesloten
  // stuk rond het midden: het pupilgat.
  const row = Array.from({ length: COLS }, (_, c) => glyph[23 * COLS + c]);
  let lo = 100, hi = 100;
  while (lo > 0 && row[lo - 1] === 0) lo--;
  while (hi < COLS - 1 && row[hi + 1] === 0) hi++;
  // (de uiterste kolommen vallen buiten de ooglidcurve en zijn wel zwart)
  for (let c = 20; c < 180; c++) {
    if (c < lo || c > hi) assert.ok(row[c] >= 0.05, "kaal zwart buiten de pupil op kolom " + c);
  }
  assert.equal(row[0], 0, "ooglid-cutoff links");
  assert.equal(glyph[0], 0, "ooglid-cutoff linksboven");
  assert.equal(glyph[N - 1], 0, "ooglid-cutoff rechtsonder");
  assert.ok(hi - lo + 1 >= 6 && hi - lo + 1 < 80, "pupilbreedte " + (hi - lo + 1));
});

test("toIndex geeft alleen ASCII-glyphs (alle scenes, ramp- en tekstmodus)", () => {
  for (const ch of Core.CHARS) {
    const code = ch.charCodeAt(0);
    assert.ok(code >= 32 && code <= 126, "niet-ASCII teken in CHARS: " + code);
  }
  for (const name of Object.keys(cfg.scenes)) {
    const js = H.runScene(cfg.scenes[name], cfg);
    for (const mode of [false, true]) {
      const idx = Core.toIndex(js.glyph, 0.7, mode);
      for (let i = 0; i < N; i++) {
        assert.ok(idx[i] >= 0 && idx[i] < Core.CHARS.length, name + " idx " + idx[i]);
        if (!mode) assert.ok(idx[i] < Core.RAMP.length);
      }
    }
    for (let i = 0; i < N; i++) assert.ok(js.idx[i] >= 0 && js.idx[i] < Core.CHARS.length);
  }
});

test("shakeGrid = np.roll(np.roll(a, dy, 0), dx, 1) met wrap-around", () => {
  const glyph = Float64Array.from({ length: N }, (_, i) => i);
  const rgb = Float64Array.from({ length: N * 3 }, (_, i) => i);
  Core.shakeGrid(glyph, rgb, 1, -2);
  // nieuw[r][c] = oud[(r-1) % ROWS][(c+2) % COLS]
  for (const [r, c] of [[0, 0], [0, COLS - 1], [ROWS - 1, 5], [10, 198]]) {
    const src = ((r - 1 + ROWS) % ROWS) * COLS + (c + 2) % COLS;
    assert.equal(glyph[r * COLS + c], src);
    assert.equal(rgb[3 * (r * COLS + c) + 2], 3 * src + 2);
  }
});

test("compose: pixel-exact gelijk aan eye.compose (Menlo-atlas uit de referentie)", () => {
  const ref = H.loadRef("center");
  const atlas = H.loadAtlas();
  assert.equal(atlas.cw, 5); assert.equal(atlas.ch, 12);
  const rgb = Float64Array.from(ref.rgb8, (v) => v / 255.0);
  const out = Core.compose(atlas, ref.idx, rgb);
  assert.equal(out.length, COLS * 5 * ROWS * 12 * 4);
  const rgb3 = Buffer.alloc((out.length / 4) * 3);
  for (let p = 0, q = 0; p < out.length; p += 4, q += 3) {
    rgb3[q] = out[p]; rgb3[q + 1] = out[p + 1]; rgb3[q + 2] = out[p + 2];
    assert.equal(out[p + 3], 255);
  }
  assert.equal(crypto.createHash("sha256").update(rgb3).digest("hex"), ref.compose_sha256);
  // schaal S = 2: zelfde beeld, elke basispixel 2x2 (scanlines op basisrijen)
  const m2 = new Float32Array(atlas.masks.length * 4);
  const cw = 5, ch = 12;
  for (let g = 0; g < atlas.masks.length / (cw * ch); g++) {
    for (let y = 0; y < ch * 2; y++) for (let x = 0; x < cw * 2; x++) {
      m2[g * cw * ch * 4 + y * cw * 2 + x] = atlas.masks[g * cw * ch + (y >> 1) * cw + (x >> 1)];
    }
  }
  const out2 = Core.compose({ masks: m2, cw: 10, ch: 24, S: 2 }, ref.idx, rgb);
  const W1 = COLS * 5, W2 = COLS * 10;
  for (const [x, y] of [[0, 0], [503, 271], [999, 551], [250, 3], [250, 4]]) {
    for (let k = 0; k < 4; k++) {
      assert.equal(out2[((2 * y + 1) * W2 + 2 * x + 1) * 4 + k], out[(y * W1 + x) * 4 + k]);
    }
  }
});

test("browser: UMD zet window.AsciiEyeCore/AsciiEyeNoise, laadvolgorde maakt niet uit", () => {
  const vm = require("node:vm");
  const fs = require("node:fs");
  const path = require("node:path");
  const src = (f) => fs.readFileSync(path.join(H.ROOT, "web-static", f), "utf8");
  const win = { atob: (s) => Buffer.from(s, "base64").toString("latin1") };
  win.self = win;
  const ctx = vm.createContext(win);   // geen module, geen require, geen Buffer
  vm.runInContext(src("core.js"), ctx, { filename: "core.js" });
  vm.runInContext(src("noise.js"), ctx, { filename: "noise.js" });
  assert.ok(win.AsciiEyeCore && win.AsciiEyeNoise);
  const eye = new win.AsciiEyeCore.Eye({ rng: H.stubRng(cfg.rng_seq) });
  assert.equal(eye.jit[0], H.Noise.jit[0]);
  assert.equal(eye.grain[N - 1], H.Noise.grain[N - 1]);
  const ref = freshEye();
  const a = eye.frame(0.25, 0.3, 0.1), b = ref.frame(0.25, 0.3, 0.1);
  assert.deepEqual(Array.from(a.glyph), Array.from(b.glyph));
});

test("Eye zonder rng-optie gebruikt de eigen PRNG en blijft binnen bereik", () => {
  const e = new Core.Eye({ seed: 123 });
  for (let n = 0; n < 200; n++) e.frame(n / 60, 0, 0);
  assert.ok(e.idle > 1.5);
  assert.ok(Math.abs(e.sacc[0]) <= 1 && Math.abs(e.sacc[1]) <= 0.7);
  const r = Core.makeRng(1);
  for (let i = 0; i < 1000; i++) { const v = r.random(); assert.ok(v >= 0 && v < 1); }
});
