// RB-12f / A-M5: mods cannot import each other, so tokens.js exists once per mod. Every es-* and flujo-* copy must be byte-identical to
// es-tokens/tokens.js (the canonical one). The upstream gentle-* mods are not ours; es-chat keeps its own, different tokens.js
// (palette / LAYOUT_COLORS API, documented in its header) and is the only declared exception.
// Run:  node --test flujo/tests/ui/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const mods = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "mods");
const OWN_API = ["es-chat"];
const owners = fs.readdirSync(mods).filter((m) => /^(es|flujo)-/.test(m) && fs.existsSync(path.join(mods, m, "tokens.js")));
const canon = fs.readFileSync(path.join(mods, "es-tokens", "tokens.js"), "utf8");

for (const m of owners.filter((x) => x !== "es-tokens" && !OWN_API.includes(x))) {
  test(`tokens.js is byte-identical in es-tokens and ${m}`, () => {
    assert.equal(fs.readFileSync(path.join(mods, m, "tokens.js"), "utf8"), canon, `${m}/tokens.js drifted from es-tokens/tokens.js`);
  });
}

test("the declared exception (es-chat) really has its own API, so it is not a drifted copy", () => {
  for (const m of OWN_API.filter((x) => fs.existsSync(path.join(mods, x, "tokens.js")))) {
    const src = fs.readFileSync(path.join(mods, m, "tokens.js"), "utf8");
    assert.match(src, /export function palette\(/);
    assert.ok(!/export function tokens\(/.test(src));
  }
});

test("every es-* / flujo-* mod that has a tokens.js is covered (a new copy cannot drift unnoticed)", () => {
  assert.ok(owners.length >= 15, owners.join(", "));
  assert.ok(owners.includes("es-inspector") && owners.includes("flujo-notas") && owners.includes("flujo-logs"));
  assert.ok(!owners.some((m) => m.startsWith("gentle-")));
});
