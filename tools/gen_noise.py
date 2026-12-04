"""Genereer web-static/noise.js: de vaste ruisvelden jit en grain uit eye.py.

eye.Eye.__init__ doet:
    rng = np.random.default_rng(7)
    self.jit   = rng.random((ROWS, COLS)).astype(np.float32)
    self.grain = rng.random((ROWS, COLS)).astype(np.float32)

Dit script maakt een Eye aan (leest eye.py, wijzigt niets) en schrijft precies
die twee float32-arrays als base64 (little-endian, row-major) naar noise.js,
zodat de browserversie dezelfde letterkeuze krijgt als de Python-versie.

Run:  uv run --with numpy --with pillow python tools/gen_noise.py
"""
import base64
import hashlib
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import numpy as np  # noqa: E402

import eye  # noqa: E402

OUT = os.path.join(ROOT, "web-static", "noise.js")

TEMPLATE = """// GEGENEREERD door tools/gen_noise.py - niet met de hand aanpassen.
// jit en grain uit eye.py: np.random.default_rng(7), eerst jit, dan grain,
// shape (%(rows)d, %(cols)d), float32 little-endian, row-major, base64.
// sha256(jit_bytes + grain_bytes) = %(sha)s
(function (root, factory) {
  var mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else root.AsciiEyeNoise = mod;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var ROWS = %(rows)d, COLS = %(cols)d;
  var JIT_B64 = "%(jit)s";
  var GRAIN_B64 = "%(grain)s";

  function decode(b64) {
    var bytes;
    if (typeof Buffer !== "undefined") {
      var buf = Buffer.from(b64, "base64");
      bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice();
    } else {
      var bin = atob(b64);
      bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    }
    // little-endian float32 lezen, onafhankelijk van de platform-endianness
    var view = new DataView(bytes.buffer);
    var out = new Float32Array(bytes.length / 4);
    for (var j = 0; j < out.length; j++) out[j] = view.getFloat32(j * 4, true);
    return out;
  }

  return {
    ROWS: ROWS,
    COLS: COLS,
    SHA256: "%(sha)s",
    jit: decode(JIT_B64),
    grain: decode(GRAIN_B64)
  };
});
"""


def noise_bytes():
    e = eye.Eye()
    jit = np.ascontiguousarray(e.jit, dtype="<f4")
    grain = np.ascontiguousarray(e.grain, dtype="<f4")
    assert jit.shape == grain.shape == (eye.ROWS, eye.COLS)
    return jit.tobytes(), grain.tobytes()


def main():
    jit, grain = noise_bytes()
    sha = hashlib.sha256(jit + grain).hexdigest()
    js = TEMPLATE % {
        "rows": eye.ROWS, "cols": eye.COLS, "sha": sha,
        "jit": base64.b64encode(jit).decode("ascii"),
        "grain": base64.b64encode(grain).decode("ascii"),
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="ascii") as f:
        f.write(js)
    print("wrote %s (%d bytes, sha256 %s)" % (os.path.relpath(OUT, ROOT), len(js), sha))


if __name__ == "__main__":
    main()
