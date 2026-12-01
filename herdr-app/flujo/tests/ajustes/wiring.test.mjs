// mods/flujo-ajustes wiring: mod.json (window overlay + palette entry) and the pure module's imports.
// Run:  node --test flujo/tests/ajustes/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, "..", "..", "..", "mods", "flujo-ajustes");
const json = JSON.parse(fs.readFileSync(path.join(dir, "mod.json"), "utf8"));

// CHANGED (T44, S18): no key any more: a keyed window reopened where it was once dropped (x 1037, over the panel); unkeyed, the host centers it.
test("mod.json: a centered window overlay (no key, no fixed spot, height a share ≤ 0.85), no docked copy", () => {
  assert.equal(json.place, "none");
  assert.equal(json.overlay.kind, "window");
  assert.equal(json.overlay.key, undefined);
  assert.equal(json.overlay.at, undefined);
  assert.ok(json.overlay.height > 0 && json.overlay.height <= 0.85);
});

test("palette: 'Ajustes de tamaño (app / terminal / interfaz)' runs mod.open flujo-ajustes", () => {
  assert.equal(json.palette.length, 1);
  assert.equal(json.palette[0].title, "Ajustes de tamaño (app / terminal / interfaz)");
  assert.equal(json.palette[0].command, "mod.open");
  assert.deepEqual(json.palette[0].args, { name: "flujo-ajustes" });
});

test("ajustes.js stays pure (no host imports); main.js writes only through ajustes.applyPatch", () => {
  const pure = fs.readFileSync(path.join(dir, "ajustes.js"), "utf8");
  assert.equal(/^\s*import\s/m.test(pure), false);
  const view = fs.readFileSync(path.join(dir, "main.js"), "utf8");
  assert.equal(/writeTextFile\(this\.file\(\), out\.text, raw\)/.test(view), true);
  assert.equal(/ui_font_size/.test(view.replace(/\/\/.*$/gm, "")), false); // never written: Herdr ignores it
});
