// Vergelijking JS (core.js) vs Python-referentie (eye.py) per scene.
// Drempels uit de spec t_a2ec3926 ("Vergelijkingstests"); niet verlagen.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const H = require("./helpers.js");

const cfg = H.loadScenes();
const REQUIRED = ["center", "left", "right", "overdrive", "glitch_text", "idle_saccade", "click", "hud_off"];
const results = {};

test("scenes.json bevat alle verplichte scenes met referentie", () => {
  for (const name of REQUIRED) {
    assert.ok(cfg.scenes[name], "scene ontbreekt: " + name);
    assert.ok(fs.existsSync(H.REF + "/" + name + ".json.gz"), "referentie ontbreekt: " + name);
  }
});

test("CELL_AR uit de referentie-atlas = CFG.CELL_AR (5/12)", () => {
  const ref = H.loadRef("center");
  assert.equal(ref.cell_ar, 5 / 12, "Python build_atlas gaf een andere celverhouding (font?)");
  assert.equal(H.Core.CFG.CELL_AR, ref.cell_ar);
});

for (const name of Object.keys(cfg.scenes)) {
  test("scene " + name + ": JS == Python binnen de drempels", () => {
    const ref = H.loadRef(name);
    const js = H.runScene(cfg.scenes[name], cfg);
    const m = H.compare(ref, js);
    results[name] = m;
    const ctx = name + " " + JSON.stringify(m);
    assert.ok(m.dYaw < 1e-6, "yaw " + ctx);
    assert.ok(m.dPitch < 1e-6, "pitch " + ctx);
    assert.ok(m.dPupil < 1e-6, "pupil " + ctx);
    assert.ok(m.idxSamePct >= 97, "glyph-index " + ctx);
    assert.ok(m.glyphMeanAbs < 0.01, "glyph " + ctx);
    assert.ok(m.toneSamePct >= 99, "toon " + ctx);
    assert.ok(m.blackIoU >= 0.98, "zwarte cellen IoU " + ctx);
    assert.ok(m.hudMaskSame, "HUD-masker " + ctx);
    assert.equal(m.hudSamePct, 100, "HUD-tekstcellen " + ctx);
    // toestand die de loop vastlegt moet ook kloppen
    assert.equal(js.rngCalls, ref.state.rng_calls, "rng-aanroepen " + name);
    assert.equal(js.shakeCalls, ref.state.shake_calls, "shake-aanroepen " + name);
    assert.equal(js.msgMode, ref.state.msg_mode);
    assert.equal(js.hud, ref.state.hud);
    assert.equal(js.eye.wave_t, ref.state.wave_t);
    assert.equal(js.eye.blink_t, ref.state.blink_t);
  });
}

test("metrics-tabel", () => {
  const rows = Object.entries(results).map(([n, m]) =>
    "| " + [n, m.dYaw.toExponential(2), m.dPitch.toExponential(2), m.dPupil.toExponential(2),
      m.idxSamePct.toFixed(3) + " (" + m.idxDiffCells + ")", m.glyphMeanAbs.toExponential(2),
      m.toneSamePct.toFixed(3), m.blackIoU.toFixed(5), m.hudSamePct.toFixed(1) + " (" + m.hudCells + ")",
      m.rgbMaxAbs.toExponential(2), m.glyphQMax + " / " + m.rgbQMax].join(" | ") + " |");
  console.log(["| scene | d yaw | d pitch | d pupil | glyph-idx gelijk % (verschil) | gem. abs glyph | toon gelijk % | IoU zwart | HUD gelijk % (cellen) | max abs rgb | max stap glyph/rgb |",
    "|---|---|---|---|---|---|---|---|---|---|---|"].concat(rows).join("\n"));
  if (process.env.ASCII_EYE_METRICS_OUT) {
    fs.writeFileSync(process.env.ASCII_EYE_METRICS_OUT, JSON.stringify(results, null, 2));
  }
});
