// T33 (S31, Gentle Shell Desktop lesson): nothing on the agent cards animates continuously while an agent works.
// The «Working…» pill, the sub-agent spinner and the rail dot become a STATIC dot (+ word), like Desktop's stateDot
// (mods/gentle-tokens/tokens.js): any native animation (.frames / .spin / .loop) redraws the whole window every frame.
// Replaces T28 (S27), which only slowed the pill frames to 800 ms. The rose keeps its pulse (flower.js, pulse.js).
// marks.js imports the host's `gpui-kit`: here it is replaced by a recording stub (every call is recorded on its element).
// Run:  node --test flujo/tests/cards/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const MOD = path.join(here, "..", "..", "..", "mods", "flujo-agent-cards");
const code = (file) => fs.readFileSync(path.join(MOD, file), "utf8").replace(/\/\/.*$/gm, "");

const STUB = `
export const div = () => { const el = { calls: [] }; const p = new Proxy(el, { get: (o, k) => (k === "calls" ? o.calls : (...a) => { o.calls.push([k, ...a]); return p; }) }); return p; };
`;

async function loadMarks() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t33-marks-"));
  try {
    const stub = path.join(dir, "gpui-stub.mjs");
    fs.writeFileSync(stub, STUB);
    const src = fs.readFileSync(path.join(MOD, "marks.js"), "utf8").replace(/from "gpui-kit"/, `from ${JSON.stringify(pathToFileURL(stub).href)}`);
    const file = path.join(dir, "marks.mjs");
    fs.writeFileSync(file, src);
    return await import(pathToFileURL(file).href);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const T = { working: "#a9c7ee", blocked: "#e0c27a", idle: "#888888", done: "#7fd88f", dim: "#777777" };
const ANIM = new Set(["frames", "spin", "loop"]);
const call = (el, name) => el.calls.find((c) => c[0] === name);
const animated = (el) => el.calls.some((c) => ANIM.has(c[0]));

test("main.js: no continuous animation left on the cards (.frames / .spin / .loop)", () => {
  const src = code("main.js");
  assert.doesNotMatch(src, /\.frames\(/, "the Working pill still cycles frames");
  assert.doesNotMatch(src, /\.spin\(/, "the sub-agent spinner still spins");
  assert.doesNotMatch(src, /\.loop\(/, "the rail dot still pulses");
});

test("main.js: the pill, the sub-agent mark and the rail use the static marks", () => {
  const src = code("main.js");
  assert.match(src, /import \{[^}]*\bstatusDot\b[^}]*\} from "\.\/marks\.js"/);
  assert.match(src, /pill\(t, status\) \{[\s\S]*?statusDot\(t, status\)[\s\S]*?LABEL\[status\]/, "pill = dot + word");
  assert.match(src, /mark\(t, status\) \{[\s\S]*?statusDot\(t, status\)/, "sub-agent mark = dot");
  assert.match(src, /railRow\(t, a, i\) \{[\s\S]*?railDot\(t, a\.status\)/, "rail = static dot");
  assert.doesNotMatch(src, /spinner\.svg/);
});

const M = await loadMarks();

test("the pill word for working is «Working» (no dots cycling); the other words are unchanged", () => {
  assert.deepEqual(M.LABEL, { working: "Working", idle: "Sleeping", blocked: "Needs you", done: "Done" });
});

test("statusDot working: a static 7 px dot filled in the info (working) colour", () => {
  const d = M.statusDot(T, "working");
  assert.deepEqual(call(d, "size"), ["size", 7]);
  assert.deepEqual(call(d, "bg"), ["bg", T.working]);
  assert.equal(animated(d), false);
});

test("statusDot idle: a ring (border, no fill) in the idle colour, static", () => {
  const d = M.statusDot(T, "idle");
  assert.deepEqual(call(d, "size"), ["size", 7]);
  assert.deepEqual(call(d, "border_color"), ["border_color", T.idle]);
  assert.equal(call(d, "bg"), undefined);
  assert.equal(animated(d), false);
});

test("statusDot blocked / done / unknown: filled in the state colour (dim when unknown), static", () => {
  assert.deepEqual(call(M.statusDot(T, "blocked"), "bg"), ["bg", T.blocked]);
  assert.deepEqual(call(M.statusDot(T, "done"), "bg"), ["bg", T.done]);
  assert.deepEqual(call(M.statusDot(T, "mystery"), "bg"), ["bg", T.dim]);
  for (const s of ["blocked", "done", "mystery"]) assert.equal(animated(M.statusDot(T, s)), false);
});

test("railDot: working is a static filled dot; blocked is a static ring in the warn (blocked) colour", () => {
  const w = M.railDot(T, "working");
  assert.deepEqual(call(w, "size"), ["size", 8]);
  assert.deepEqual(call(w, "bg"), ["bg", T.working]);
  assert.equal(animated(w), false);
  const b = M.railDot(T, "blocked");
  assert.deepEqual(call(b, "size"), ["size", 8]);
  assert.deepEqual(call(b, "border_color"), ["border_color", T.blocked]);
  assert.equal(call(b, "bg"), undefined);
  assert.equal(animated(b), false);
});

test("railDot idle / done keep their filled dot (previous look)", () => {
  assert.deepEqual(call(M.railDot(T, "idle"), "bg"), ["bg", T.idle]);
  assert.deepEqual(call(M.railDot(T, "done"), "bg"), ["bg", T.done]);
});
