// mods cannot import each other, so project.js (flujo-agentes C30) exists once per consumer mod. All copies must be
// byte-identical; es-inspector holds the source copy (RB-12f: the es-servers mod is no longer mounted).
// Run:  node --test flujo/tests/project/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods");
const read = (mod, file = "project.js") => fs.readFileSync(path.join(mods, mod, file), "utf8");
const CONSUMERS = ["flujo-api", "flujo-sql", "flujo-logs", "flujo-skills", "es-tabs", "flujo-notas", "flujo-agent-cards", "es-spaces"];

for (const mod of CONSUMERS) {
  test(`project.js is identical in es-inspector and ${mod}`, () => {
    assert.equal(read(mod), read("es-inspector"));
  });
  test(`projectio.js is identical in es-inspector and ${mod}`, () => {
    assert.equal(read(mod, "projectio.js"), read("es-inspector", "projectio.js"));
  });
}

// Comments out, so a doc line may still talk about the old rule.
const code = (src) => src.split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");
const SPACE_FOLDER = /\bsp(?:ace)?\??\.folder\b|spaceFolder/;

// No consumer reads a space's own folder to decide a project (C30): the old per-mod rules are gone.
const FILES = {
  "flujo-api": ["main.js", "logic.js"], "flujo-sql": ["main.js", "logic.js"],
  "flujo-logs": ["main.js", "sources.js"], "es-inspector": ["logs-tab.js", "sources.js", "publisher.js", "servers-logic.js"], "flujo-skills": ["main.js", "scan.js"], "es-tabs": ["single.js"],
};
for (const [mod, files] of Object.entries(FILES)) {
  test(`${mod}: no space.folder / spaceFolder used for a project`, () => {
    for (const f of files) assert.ok(!SPACE_FOLDER.test(code(read(mod, f))), `${mod}/${f} still reads a space folder`);
  });
}

// es-tabs/main.js: the `+` button starts a new terminal in the space's folder (Herdr's own meaning of a space folder, not
// a project); the flow target no longer falls back to it (it used `sp?.folder`).
test("es-tabs/main.js: the flow target does not fall back to the space folder", () => {
  assert.ok(!/\bsp\??\.folder\b/.test(code(read("es-tabs", "main.js"))));
});

// flujo-api's static guard forbids writeTextFile in main.js (the token is never persisted): the registry writer lives in projectio.js.
test("main.js files never call writeTextFile themselves; projectio.js is its only caller", () => {
  for (const [mod] of Object.entries(FILES)) assert.ok(!/writeTextFile/.test(read(mod, "main.js")), mod);
  assert.ok(/writeTextFile/.test(read("es-inspector", "projectio.js")));
});
