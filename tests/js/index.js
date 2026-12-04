// Ingang voor `node --test tests/js/`.
// Nieuwere Node-versies (>= 22) behandelen een map-argument als module en
// laden dan dit index.js; dat laadt alle *.test.js uit deze map. Oudere
// versies zoeken zelf naar *.test.js en slaan dit bestand over (geen
// testnaam), dus er draait niets dubbel. Losse bestanden kan ook:
// `node --test tests/js/compare.test.js`.
"use strict";

const fs = require("node:fs");
const path = require("node:path");

for (const f of fs.readdirSync(__dirname).sort()) {
  if (f.endsWith(".test.js")) require(path.join(__dirname, f));
}
