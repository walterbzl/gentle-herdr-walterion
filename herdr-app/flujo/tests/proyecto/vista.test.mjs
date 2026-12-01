// T38d / C36 item 18: the Proyecto tab strip badge reads `Nivel –` / `Nivel 0..2`; the other consumers of cumplimiento.js
// keep their short form (that module is shared byte for byte and is not edited).
// Run:  node --test flujo/tests/proyecto/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods");
const V = await import(pathToFileURL(path.join(mods, "es-inspector", "proyecto", "vista.js")).href);
const C = await import(pathToFileURL(path.join(mods, "es-inspector", "proyecto", "cumplimiento.js")).href);

test("nivelBadge: `Nivel –` without a level, `Nivel 0`, `Nivel 1`, `Nivel 2` otherwise", () => {
  assert.equal(V.nivelBadge({ level: -1 }), "Nivel –");
  assert.equal(V.nivelBadge(null), "Nivel –");
  assert.equal(V.nivelBadge(undefined), "Nivel –");
  for (const n of [0, 1, 2]) assert.equal(V.nivelBadge({ level: n }), `Nivel ${n}`);
});

test("the other consumers keep cumplimiento.js's short badge (N–, N0): only the tab strip changed", () => {
  assert.equal(C.badge({ level: -1 }), "N–");
  assert.equal(C.badge({ level: 1 }), "N1");
});

test("the tab strip count (T45: of the Cumplimiento OpenSpec tab) comes from nivelBadge, not from the short badge", () => {
  const src = fs.readFileSync(path.join(mods, "es-inspector", "cumplimiento-tab.js"), "utf8");
  assert.ok(/nivelBadge\(/.test(src));
  assert.ok(!/levelBadge\(/.test(src), "the short `N–` badge is gone from the tab");
});
