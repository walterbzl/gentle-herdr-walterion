// C36 item 1: the idle / done / waiting scenes of mods/flujo-agent-cards/flower.js must be much slower and cheaper
// (>= 4x longer shortest loop period, at most half the native loops); working and blocked stay as they were.
// flower.js imports the host's `gpui-kit`: here it is replaced by a recording stub (every element call chains, every
// `.loop(prop, policy)` is recorded), so the real scene code runs under node.
// Run:  node --test flujo/tests/cards/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(here, "..", "..", "..", "mods", "flujo-agent-cards", "flower.js");

const STUB = `
export const loops = [];
const make = () => new Proxy(function () {}, {
  get: (_t, k) => (k === "loop" ? (prop, policy) => { loops.push({ prop, ...policy }); return make(); } : () => make()),
  apply: () => make(),
});
export const div = () => make();
export const image = () => make();
`;

async function load() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t38a-flower-"));
  try {
    const stub = path.join(dir, "gpui-stub.mjs");
    fs.writeFileSync(stub, STUB);
    const src = fs.readFileSync(SRC, "utf8").replace(/from "gpui-kit"/, `from ${JSON.stringify(pathToFileURL(stub).href)}`);
    const file = path.join(dir, "flower.mjs");
    fs.writeFileSync(file, src);
    const flower = await import(pathToFileURL(file).href);
    const st = await import(pathToFileURL(stub).href);
    return { flower, st };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const { flower, st } = await load();
const COLORS = { working: "#0f0", idle: "#888", blocked: "#f00", done: "#0ff", waiting: "#ff0", muted: "#999", dim: "#777" };
const scene = (status) => {
  st.loops.length = 0;
  flower.flowerStage(COLORS, status);
  return st.loops.slice();
};
const minPeriod = (ls) => Math.min(...ls.map((l) => l.period ?? 1000));

// Measured on the scenes before C36 item 1: loop count, shortest loop period (ms).
const BEFORE = { idle: { loops: 18, min: 1300 }, done: { loops: 17, min: 550 }, waiting: { loops: 12, min: 700 } };

for (const status of ["idle", "done", "waiting"]) {
  test(`${status}: shortest loop period is at least 4x longer and loops are at most half`, () => {
    const ls = scene(status);
    assert.ok(ls.length > 0, "the scene still moves");
    assert.ok(minPeriod(ls) >= BEFORE[status].min * 4, `${status} min period ${minPeriod(ls)} < ${BEFORE[status].min * 4}`);
    assert.ok(ls.length <= BEFORE[status].loops / 2, `${status} has ${ls.length} loops (was ${BEFORE[status].loops})`);
  });
}

test("working and blocked scenes are unchanged (same loop count and periods)", () => {
  const w = scene("working");
  assert.equal(w.length, 15);
  assert.equal(minPeriod(w), 675); // spark opacity 1350/2
  assert.ok(w.some((l) => l.period === 900 && l.prop === "top"));
  const b = scene("blocked");
  assert.equal(b.length, 12);
  assert.equal(minPeriod(b), 240); // the shake
  assert.ok(b.some((l) => l.prop === "left" && l.period === 240));
});

// C37 (S34): after the 10 s pulse the flower is a static pose: same stage, no native loops at all.
const STATUSES = ["working", "idle", "blocked", "done", "waiting"];
const pose = (status) => {
  st.loops.length = 0;
  flower.flowerStage(COLORS, status, false);
  return st.loops.slice();
};

for (const status of STATUSES) {
  test(`${status}: the static pose has no loops, the animated scene still has them`, () => {
    assert.equal(pose(status).length, 0, `${status} pose recorded loops`);
    assert.ok(scene(status).length > 0, `${status} animated scene lost its loops`);
    assert.ok(flower.flowerStage(COLORS, status, false), "the pose returns a stage");
  });
}

test("an unknown status falls back to the idle pose / scene", () => {
  assert.equal(pose("mystery").length, 0);
  assert.equal(scene("mystery").length, scene("idle").length);
});

test("flowerStage without the flag still animates (previous behavior)", () => {
  assert.equal(scene("working").length, 15);
});
