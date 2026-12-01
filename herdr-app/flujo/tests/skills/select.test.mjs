// flujo-skills, T38b (C36 items 9 and 20): no auto-selection of the first skill on open (the last one used, else none with a
// hint), arrow keys that start from nothing, one font scale for list and detail, and the scan cache key that lets a prewarm
// (the window opened with props.prewarm, no UI) serve the first real open.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "flujo-skills");
const S = await import(pathToFileURL(path.join(mod, "scan.js")).href);
const main = await fs.readFile(path.join(mod, "main.js"), "utf8");
const groups = [{ id: "project|a" }, { id: "global|b" }, { id: "global|c" }];

test("initialPick: the last used skill when it is still listed; otherwise nothing (never the first row)", () => {
  assert.equal(S.initialPick(groups, "global|b"), groups[1]);
  assert.equal(S.initialPick(groups, "global|gone"), null);
  assert.equal(S.initialPick(groups, ""), null);
  assert.equal(S.initialPick([], "global|b"), null);
  assert.equal(S.initialPick(groups, undefined), null);
});

test("stepPick: arrows move from the selection; with nothing selected, down = first row and up = last row", () => {
  assert.equal(S.stepPick(groups, "project|a", 1), groups[1]);
  assert.equal(S.stepPick(groups, "global|c", 1), groups[2], "clamped at the end");
  assert.equal(S.stepPick(groups, "project|a", -1), groups[0], "clamped at the start");
  assert.equal(S.stepPick(groups, "global|c", -1), groups[1]);
  assert.equal(S.stepPick(groups, "", 1), groups[0]);
  assert.equal(S.stepPick(groups, "", 8), groups[0], "a page down from nothing also starts at the first row");
  assert.equal(S.stepPick(groups, "", -1), groups[2]);
  assert.equal(S.stepPick(groups, "global|gone", 1), groups[0]);
  assert.equal(S.stepPick([], "", 1), null);
  assert.equal(S.stepPick(groups, "global|b", 8), groups[2]);
});

test("last used: packed as JSON, parsed back; garbage gives none", () => {
  assert.equal(S.parseLast(S.packLast("global|add-marketplace")), "global|add-marketplace");
  assert.equal(S.parseLast(""), "");
  assert.equal(S.parseLast("not json"), "");
  assert.equal(S.parseLast('{"sel":5}'), "");
  assert.equal(S.parseLast(null), "");
});

test("rootCacheKey: project roots carry the project, every other root is shared by all projects", () => {
  const ctx = (project) => ({ home: "C:/Users/x", activeGentle: "C:/g/1.0", project });
  const global = { id: "claude", path: "~/.claude/skills" };
  const proj = { id: "proyecto-claude", path: "<project>/.claude/skills" };
  assert.equal(S.rootCacheKey(global, ctx("C:/p/A")), S.rootCacheKey(global, ctx("C:/p/B")), "global roots are not rescanned per project");
  assert.equal(S.rootCacheKey(global, ctx(null)), S.rootCacheKey(global, ctx("C:/p/A")));
  assert.notEqual(S.rootCacheKey(proj, ctx("C:/p/A")), S.rootCacheKey(proj, ctx("C:/p/B")));
  assert.notEqual(S.rootCacheKey(proj, ctx(null)), S.rootCacheKey(proj, ctx("C:/p/A")));
  assert.notEqual(S.rootCacheKey(global, ctx(null)), S.rootCacheKey({ ...global, id: "otra" }, ctx(null)));
  assert.notEqual(S.rootCacheKey(global, { ...ctx(null), home: "C:/Users/y" }), S.rootCacheKey(global, ctx(null)));
  assert.notEqual(S.rootCacheKey({ id: "g", path: "<active-gentle>/skills" }, ctx(null)), S.rootCacheKey({ id: "g", path: "<active-gentle>/skills" }, { ...ctx(null), activeGentle: "C:/g/2.0" }), "the active gentle version is part of the key");
});

test("main.js: opening does not select the first row; the last used one comes back; arrows use stepPick", () => {
  assert.ok(!/this\.pick\(cx, this\.groups\(\)\[0\]/.test(main.replace(/\/\/.*$/gm, "")) || /query\.trim\(\)/.test(main), "the first row is only picked for a non-empty search");
  assert.ok(/initialPick\(/.test(main), "the open path asks initialPick");
  assert.ok(/stepPick\(/.test(main), "arrow keys use stepPick");
  assert.ok(/parseLast\(/.test(main) && /packLast\(/.test(main), "last used is read and written");
  assert.ok(/Elige una skill/.test(main), "the empty detail keeps its hint");
});

test("main.js: list and detail share one font scale (FS), no numeric text sizes inside them", () => {
  const fs3 = /const FS = \{([^}]*)\}/.exec(main)?.[1] ?? "";
  const sizes = [...fs3.matchAll(/(\w+):\s*([\d.]+)/g)].map((m) => [m[1], Number(m[2])]);
  assert.deepEqual(sizes.map((s) => s[0]).sort(), ["body", "meta", "title"]);
  const size = Object.fromEntries(sizes);
  assert.ok(size.title >= size.body && size.body >= size.meta, "title >= body >= meta");
  const method = (name) => {
    const i = main.indexOf(`\n  ${name}(`);
    assert.ok(i > 0, `${name} exists`);
    const j = main.indexOf("\n  }\n", i);
    return main.slice(i, j);
  };
  for (const name of ["badge", "row", "sectionHead", "sectionHint", "pill", "detail"]) {
    const body = method(name);
    assert.ok(!/text_size\(\s*[\d.]+\s*\)/.test(body), `${name}: text sizes come from FS`);
    assert.ok(/text_size\(FS\./.test(body), `${name} uses FS`);
  }
  // the name in the list row and the title in the detail are the same size
  assert.ok(/text_size\(FS\.title\)/.test(method("row")) && /text_size\(FS\.title\)/.test(method("detail")));
});

test("main.js: props.prewarm scans without drawing or focusing, and closes itself; the scan cache uses rootCacheKey", () => {
  assert.ok(/prewarm/.test(main) && /props\(\)/.test(main));
  assert.ok(/this\.prewarm/.test(main));
  assert.ok(/rootCacheKey\(/.test(main), "cache key through the shared helper");
  assert.ok(!/const ctxKey/.test(main), "the old per-project key for every root is gone");
});
