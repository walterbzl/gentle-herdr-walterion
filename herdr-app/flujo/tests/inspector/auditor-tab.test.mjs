// RB-12g (S5): the merged Auditor tab (RB-12d) was rejected by the user and is gone; Trabajo, Tareas and Cumplimiento replace it
// (flujo/tests/inspector/trabajo-tab.test.mjs). This file keeps the guard that nothing of it comes back, and that its pure modules
// (mods/es-inspector/auditor/*.js) stay what the new tabs build on.
// Run:  node --test flujo/tests/inspector/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector");
const code = (...p) => fs.readFileSync(path.join(mod, ...p), "utf8").replace(/\/\/.*$/gm, "");

test("there is no Auditor tab: no file, no class, no tab id, no import in the inspector", () => {
  assert.equal(fs.existsSync(path.join(mod, "auditor-tab.js")), false);
  const main = code("main.js");
  assert.ok(!/AuditorTab|auditor-tab\.js|this\.auditor\b/.test(main));
  assert.ok(!/\{ id: "auditor"/.test(main));
  assert.ok(!/class AuditorTab/.test(code("trabajo-tab.js")));
});

test("the pure modules of the old Auditor are the data of the new tabs: odd, rules, gentle and verdict are imported by trabajo-tab.js", () => {
  const src = code("trabajo-tab.js");
  for (const f of ["odd.js", "rules.js", "gentle.js", "verdict.js"]) assert.ok(src.includes(`./auditor/${f}`), f);
  for (const f of ["odd.js", "rules.js", "gentle.js", "verdict.js", "retry.js"]) assert.ok(fs.existsSync(path.join(mod, "auditor", f)), f);
});
