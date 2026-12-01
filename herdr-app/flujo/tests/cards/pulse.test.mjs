// Unit tests for mods/flujo-agent-cards/pulse.js (pure pulse logic of the rose, S34 / C37).
// Run:  node --test flujo/tests/cards/        (from the Herdr home; exit code 0 = all pass)
import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const P = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "flujo-agent-cards", "pulse.js")).href);

test("the pulse window is 10 s", () => assert.equal(P.PULSE_MS, 10000));

test("first appearance starts a pulse", () => {
  const e = P.observe(undefined, "idle", 1000);
  assert.deepEqual(e, { s: "idle", at: 1000 });
  assert.equal(P.isPulsing(e, 1000), true);
  assert.equal(P.isPulsing(e, 10999), true);
});

test("a status change starts a pulse that ends after 10 s", () => {
  const e = P.observe({ s: "idle", at: 0 }, "working", 50000);
  assert.deepEqual(e, { s: "working", at: 50000 });
  assert.equal(P.isPulsing(e, 59999), true);
  assert.equal(P.isPulsing(e, 60000), false);
  assert.equal(P.isPulsing(e, 3600000), false);
});

test("an unchanged status stays static: same entry, the pulse is not restarted", () => {
  const first = P.observe(undefined, "idle", 0);
  const again = P.observe(first, "idle", 20000);
  assert.equal(again, first);
  assert.equal(P.isPulsing(again, 20000), false);
});

test("a new change after the pulse ended restarts it; one during a pulse restarts the window", () => {
  const a = P.observe(P.observe(undefined, "idle", 0), "blocked", 30000);
  assert.equal(P.isPulsing(a, 30001), true);
  const b = P.observe(a, "done", 35000);
  assert.deepEqual(b, { s: "done", at: 35000 });
  assert.equal(P.isPulsing(b, 44999), true);
  assert.equal(P.isPulsing(b, 45000), false);
  // the first pulse would have ended at 40000: the new change restarted the window
  assert.equal(P.isPulsing(b, 41000), true);
});

test("an unknown entry never pulses", () => assert.equal(P.isPulsing(undefined, 5), false));

test("nextWake: null when nothing pulses (no timer to schedule)", () => {
  assert.equal(P.nextWake([], 0), null);
  assert.equal(P.nextWake([{ s: "idle", at: 0 }, undefined], 20000), null);
});

test("nextWake: the earliest pulse end among several cards, finished ones ignored", () => {
  const now = 100000;
  const entries = [
    { s: "idle", at: now - 30000 }, // ended long ago
    { s: "working", at: now - 2000 }, // ends in 8000
    { s: "blocked", at: now - 7000 }, // ends in 3000: the earliest
    { s: "done", at: now - 500 }, // ends in 9500
  ];
  assert.equal(P.nextWake(entries, now), 3000);
  assert.equal(P.nextWake(entries.slice(0, 2).concat(entries[3]), now), 8000);
});

test("nextWake: a pulse ending right now still gives at least 1 ms; ended gives null", () => {
  assert.equal(P.nextWake([{ s: "x", at: 0 }], 9999), 1);
  assert.equal(P.nextWake([{ s: "x", at: 0 }], 10000), null);
});

test("nextWake accepts a custom window", () => {
  assert.equal(P.nextWake([{ s: "x", at: 0 }], 1000, 5000), 4000);
});

test("prune drops the entries whose card is gone and keeps the rest", () => {
  const entries = { a: { s: "idle", at: 1 }, "group:t1": { s: "done", at: 2 }, b: { s: "idle", at: 3 } };
  P.prune(entries, new Set(["a", "group:t1"]));
  assert.deepEqual(Object.keys(entries), ["a", "group:t1"]);
});
