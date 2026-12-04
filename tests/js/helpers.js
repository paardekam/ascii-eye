// Gedeelde helpers voor de JS-tests (geen testbestand zelf).
// Laadt de Python-referenties uit tests/ref en draait dezelfde scenes met core.js.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const ROOT = path.resolve(__dirname, "..", "..");
const REF = path.join(ROOT, "tests", "ref");
const Core = require(path.join(ROOT, "web-static", "core.js"));
const Noise = require(path.join(ROOT, "web-static", "noise.js"));

const { COLS, ROWS } = Core.CFG;
const N = COLS * ROWS;

function loadScenes() {
  return JSON.parse(fs.readFileSync(path.join(REF, "scenes.json"), "utf8"));
}

function bytes(b64) {
  const buf = Buffer.from(b64, "base64");
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice();
}

function u16le(b64) {
  const b = bytes(b64);
  const v = new DataView(b.buffer);
  const out = new Uint16Array(b.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = v.getUint16(i * 2, true);
  return out;
}

function readGz(file) {
  return JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(REF, file))).toString("utf8"));
}

function loadRef(name) {
  const d = readGz(name + ".json.gz");
  d.idx = bytes(d.idx_u8);
  d.glyph = Float64Array.from(u16le(d.glyph_u16), (v) => v / 65535);
  d.rgb8 = bytes(d.rgb_u8);
  d.tone = bytes(d.tone_u8);
  d.hudMask = bytes(d.hud_mask_u8);
  return d;
}

function loadAtlas() {
  const a = readGz("atlas.json.gz");
  const u8 = bytes(a.masks_u8);
  const masks = new Float32Array(u8.length);
  for (let i = 0; i < u8.length; i++) masks[i] = u8[i] / 255.0;   // float32 / 255.0, als PIL -> numpy
  return { masks, cw: a.cw, ch: a.ch, S: 1, chars: a.chars, font: a.font };
}

// Zelfde stub als StubRng in dump_ref.py
function stubRng(seq) {
  const s = { i: 0 };
  const next = () => seq[s.i++ % seq.length];
  s.random = next;
  s.uniform = (a, b) => a + (b - a) * next();
  return s;
}

// Draait de main()-loop van eye.py na, exact zoals dump_ref.run_scene.
function runScene(sc, cfg, opts = {}) {
  const eye = new Core.Eye({ rng: stubRng(cfg.rng_seq) });
  let glitch = 0.0, threat = 0.0, msgMode = false, hud = sc.hud !== false;
  let [mx, my] = sc.mouse;
  const pathMap = new Map((sc.mouse_path || []).map((p) => [p[0], [p[1], p[2]]]));
  const events = new Map();
  for (const [fr, key] of sc.events || []) {
    if (!events.has(fr)) events.set(fr, []);
    events.get(fr).push(key);
  }
  let shakeCalls = 0;
  const shakeSeq = cfg.shake;
  let glyph, rgb, idx, lastShake = null;
  for (let n = 0; n < sc.frames; n++) {
    const t = n / cfg.fps;
    if (pathMap.has(n)) [mx, my] = pathMap.get(n);
    let blink = false;
    for (const key of events.get(n) || []) {
      if (key === "CLICK") eye.click(t);
      else if (key === "G") glitch = 1.0;
      else if (key === "O") threat = 1.0;
      else if (key === "M") msgMode = !msgMode;
      else if (key === "H") hud = !hud;
      else if (key === "SPACE") blink = true;
      else throw new Error("onbekend event " + key);
    }
    ({ glyph, rgb } = eye.frame(t, mx, my, glitch, blink, threat));
    glitch = glitch < 0.02 ? 0.0 : glitch * 0.85;
    threat *= 0.97;
    if (threat > 0.05) {
      const a = Math.max(1, Math.trunc(threat * 3));
      const pick = () => Math.min(Math.max(shakeSeq[shakeCalls++ % shakeSeq.length], -a), a);
      const dy = pick(), dx = pick();
      lastShake = [dy, dx];
      Core.shakeGrid(glyph, rgb, dy, dx);
    }
    idx = Core.toIndex(glyph, t, msgMode);
    if (hud) Core.drawHud(idx, rgb, eye, cfg.hud_fps, mx, my, threat, msgMode);
  }
  let hudMask = new Uint8Array(N);
  if (hud) {
    const probe = new Int32Array(N).fill(-1);
    Core.drawHud(probe, new Float64Array(N * 3), eye, cfg.hud_fps, mx, my, threat, msgMode);
    hudMask = Uint8Array.from(probe, (v) => (v >= 0 ? 1 : 0));
  }
  return { eye, glyph, rgb, idx, hudMask, glitch, threat, msgMode, hud, lastShake, shakeCalls,
           rngCalls: eye.rng.i };
}

// Zelfde indeling als tone_class() in dump_ref.py
function toneClass(idx, rgb) {
  const out = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (idx[i] === 0) { out[i] = 0; continue; }
    const g = rgb[3 * i + 1];
    out[i] = g > 0.3 ? 1 : (g > 0.06 ? 2 : 3);
  }
  return out;
}

function compare(ref, js) {
  const st = ref.state;
  let same = 0, sumG = 0, sameTone = 0, inter = 0, uni = 0, hudCells = 0, hudSame = 0, maxRgb = 0;
  const tone = toneClass(js.idx, js.rgb);
  for (let i = 0; i < N; i++) {
    if (ref.idx[i] === js.idx[i]) same++;
    sumG += Math.abs(ref.glyph[i] - js.glyph[i]);
    if (ref.tone[i] === tone[i]) sameTone++;
    const a = ref.idx[i] === 0, b = js.idx[i] === 0;
    if (a && b) inter++;
    if (a || b) uni++;
    if (ref.hudMask[i]) {
      hudCells++;
      let ok = ref.idx[i] === js.idx[i];
      for (let k = 0; k < 3; k++) ok = ok && ref.rgb8[3 * i + k] === Math.round(js.rgb[3 * i + k] * 255);
      if (ok) hudSame++;
    }
    for (let k = 0; k < 3; k++) {
      maxRgb = Math.max(maxRgb, Math.abs(ref.rgb8[3 * i + k] / 255 - js.rgb[3 * i + k]));
    }
  }
  let hudMaskSame = true;
  for (let i = 0; i < N; i++) if (ref.hudMask[i] !== js.hudMask[i]) { hudMaskSame = false; break; }
  // afwijking in kwantisatiestappen van de referentie (glyph *65535, rgb *255)
  let glyphQMax = 0, rgbQMax = 0;
  for (let i = 0; i < N; i++) {
    glyphQMax = Math.max(glyphQMax, Math.abs(Math.round(ref.glyph[i] * 65535) - Math.round(js.glyph[i] * 65535)));
    for (let k = 0; k < 3; k++) {
      rgbQMax = Math.max(rgbQMax, Math.abs(ref.rgb8[3 * i + k] - Math.round(js.rgb[3 * i + k] * 255)));
    }
  }
  return {
    dYaw: Math.abs(st.yaw - js.eye.yaw),
    dPitch: Math.abs(st.pitch - js.eye.pitch),
    dPupil: Math.abs(st.pupil - js.eye.pupil),
    dIdle: Math.abs(st.idle - js.eye.idle),
    idxSamePct: (100 * same) / N,
    idxDiffCells: N - same,
    glyphMeanAbs: sumG / N,
    toneSamePct: (100 * sameTone) / N,
    blackIoU: uni ? inter / uni : 1,
    hudCells, hudSamePct: hudCells ? (100 * hudSame) / hudCells : 100, hudMaskSame,
    rgbMaxAbs: maxRgb, glyphQMax, rgbQMax
  };
}

module.exports = { Core, Noise, ROOT, REF, COLS, ROWS, N, loadScenes, loadRef, loadAtlas,
                   stubRng, runScene, toneClass, compare, bytes };
