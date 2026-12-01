// mods cannot import each other, so the shared log modules exist once per mod. They must be byte-identical
// (flujo-agentes C29): flujo-logs is the source copy, es-inspector holds the other.
// Run:  node --test flujo/tests/logs/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods");
const read = (mod, file) => fs.readFileSync(path.join(mods, mod, file), "utf8");

for (const file of ["logs.js", "sources.js", "model.js", "shared.js"]) {
  test(`${file} is identical in flujo-logs and es-inspector`, () => {
    assert.equal(read("es-inspector", file), read("flujo-logs", file));
  });
}

test("the shared modules import only each other (no host module, so node can run them)", () => {
  for (const file of ["logs.js", "sources.js", "model.js", "shared.js"]) {
    const imports = [...read("flujo-logs", file).matchAll(/^import .* from "([^"]+)"/gm)].map((m) => m[1]);
    assert.ok(imports.every((i) => i.startsWith("./")), `${file}: ${imports.join(", ")}`);
  }
});
