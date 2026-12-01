// T40 (a): the `flujo.logs.readAt` heartbeat is published only while a consumer is showing (inspector on its Logs tab, or a
// fresh `flujo-logs.shown` stamp from a shown flujo-logs tab), at most every 5 s; the lines key is still only set on change.
// es-inspector/publisher.js and flujo-logs/main.js run for real under node with the host stubbed (tabs/_host-stub.mjs).
// Run:  node --test flujo/tests/panel/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods");
const url = (rel) => pathToFileURL(path.join(mods, rel)).href;
installHostStubs();
const L = await import(url("es-inspector/servers-logic.js"));

const A = "C:/x/A", B = "C:/x/B";
const term = (name, role, root, state = "live") => ({ address: `t-${name}`, name, state, labels: { "flujo.role": role, "flujo.root": root }, cwd: root });
const NOW = 1_800_000_000_000;

// ---- logic: who is a consumer, when a beat is due --------------------------------------------------------------------
test("consumerShowing: inspector on Logs, or a fresh flujo-logs.shown stamp (< 6 s); nothing else", () => {
  assert.equal(L.consumerShowing({ inspectorTab: "logs", now: NOW }), true);
  assert.equal(L.consumerShowing({ inspectorTab: "agentes", now: NOW }), false);
  assert.equal(L.consumerShowing({ inspectorTab: null, shownAt: null, now: NOW }), false);
  assert.equal(L.consumerShowing({ now: NOW }), false);
  assert.equal(L.consumerShowing({ shownAt: NOW - 5999, now: NOW }), true, "just under 6 s");
  assert.equal(L.consumerShowing({ shownAt: NOW - 6000, now: NOW }), false, "6 s old is stale");
  assert.equal(L.consumerShowing({ shownAt: NOW + 3000, now: NOW }), false, "a future stamp is not trusted");
  for (const bad of ["x", {}, [], NaN, undefined]) assert.equal(L.consumerShowing({ shownAt: bad, now: NOW }), false, JSON.stringify(bad));
  assert.equal(L.BEAT_MS, 5000);
  assert.equal(L.SHOWN_KEY, "flujo-logs.shown");
  assert.equal(L.INSPECTOR_TAB_KEY, "es-inspector.tab");
});

test("readAtStep: no heartbeat without a consumer, whatever the poll read", () => {
  const terms = [term("a-be", "BE", A)];
  const r = L.readAtStep({ prev: null, terms, readRoots: [A], now: NOW, lastBeat: null, inspectorTab: "agentes", shownAt: null });
  assert.equal(r.changed, false);
  assert.equal(r.beat, false);
  const stale = L.readAtStep({ prev: { [A]: NOW - 1 }, terms, readRoots: [A], now: NOW, shownAt: NOW - 60000 });
  assert.equal(stale.changed, false);
  assert.deepEqual(stale.value, { [A]: NOW - 1 }, "the previous value stays");
});

test("readAtStep: with the inspector on Logs the first poll beats, then at most every 5 s", () => {
  const terms = [term("a-be", "BE", A)];
  let prev = null, last = null;
  const beats = [];
  for (let t = 0; t <= 20000; t += 2000) { // the publisher polls every 2 s
    const r = L.readAtStep({ prev, terms, readRoots: [A], now: NOW + t, lastBeat: last, inspectorTab: "logs" });
    if (r.changed) { prev = r.value; if (r.beat) last = NOW + t; beats.push(t); }
  }
  assert.deepEqual(beats, [0, 6000, 12000, 18000], "every ≥ 5 s (poll grid 2 s -> every 6 s), never faster");
  assert.ok(beats.every((b, i) => i === 0 || b - beats[i - 1] >= 5000));
  assert.deepEqual(prev, { [A]: NOW + 18000 });
});

test("readAtStep: exactly 5 s after the last beat is due; 4999 ms is not; a clock that went back is due", () => {
  const terms = [term("a-be", "BE", A)];
  const at = (now) => L.readAtStep({ prev: { [A]: NOW }, terms, readRoots: [A], now, lastBeat: NOW, inspectorTab: "logs" });
  assert.equal(at(NOW + 4999).changed, false);
  assert.equal(at(NOW + 5000).changed, true);
  assert.equal(at(NOW - 1000).changed, true);
});

test("readAtStep: a root not read this poll keeps its value; a fresh flujo-logs stamp is a consumer too", () => {
  const terms = [term("a-be", "BE", A), term("b-be", "BE", B)];
  const r = L.readAtStep({ prev: { [A]: NOW - 9000, [B]: NOW - 9000 }, terms, readRoots: [A], now: NOW, lastBeat: NOW - 9000, shownAt: NOW - 1000 });
  assert.equal(r.beat, true);
  assert.deepEqual(r.value, { [A]: NOW, [B]: NOW - 9000 });
});

test("readAtStep: a consumer showing but no servers at all publishes nothing (no empty setShared)", () => {
  const r = L.readAtStep({ prev: null, terms: [], readRoots: [], now: NOW, inspectorTab: "logs" });
  assert.equal(r.changed, false);
  assert.equal(r.beat, false);
});

// ---- the publisher: the publish step as the panel runs it --------------------------------------------------------------------
async function panel() {
  const { default: Panel } = await import(url("es-inspector/publisher.js"));
  const p = Object.create(Panel.prototype);
  p.logs = new Map();
  p.pub = null; p.pubAt = null; p.beatAt = null; p.pubPending = false;
  p.readRoots = new Set([A]);
  return p;
}
function host(terms) {
  const h = { sets: [], store: new Map() };
  globalThis.__host = {
    terminals: () => terms, shared: (k) => h.store.get(k),
    setShared: (k, v) => { h.sets.push([k, JSON.parse(JSON.stringify(v))]); h.store.set(k, v); },
  };
  return h;
}
const cxNow = { timer: { after: (_ms, f) => f() } };
const withClock = (t, f) => { const real = Date.now; Date.now = () => t; try { return f(); } finally { Date.now = real; } };
const readAtSets = (h) => h.sets.filter(([k]) => k === "flujo.logs.readAt");

test("publisher: no consumer -> no readAt setShared (the lines key still goes out on change)", async () => {
  const terms = [term("a-be", "BE", A)];
  const h = host(terms);
  const p = await panel();
  p.logs.set("t-a-be", { raw: "[10:00:00] INFO: uno" });
  for (let i = 0; i < 4; i++) withClock(NOW + i * 2000, () => p.schedulePublish(cxNow));
  assert.equal(readAtSets(h).length, 0, "no heartbeat");
  assert.equal(h.sets.filter(([k]) => k === "flujo.logs").length, 1, "lines published once, only on change");
});

test("publisher: inspector on Logs -> heartbeat at most every 5 s; the lines key only on change", async () => {
  const terms = [term("a-be", "BE", A)];
  const h = host(terms);
  h.store.set("es-inspector.tab", "logs");
  const p = await panel();
  p.logs.set("t-a-be", { raw: "[10:00:00] INFO: uno" });
  const beats = [];
  for (let i = 0; i <= 10; i++) { // 20 s of 2 s polls
    const n = readAtSets(h).length;
    withClock(NOW + i * 2000, () => p.schedulePublish(cxNow));
    if (readAtSets(h).length > n) beats.push(i * 2000);
  }
  assert.deepEqual(beats, [0, 6000, 12000, 18000]);
  assert.equal(h.sets.filter(([k]) => k === "flujo.logs").length, 1);
  assert.deepEqual(readAtSets(h).at(-1)[1], { [A]: NOW + 18000 });
});

test("publisher: a fresh flujo-logs.shown stamp is a consumer; when it goes stale the heartbeat stops", async () => {
  const terms = [term("a-be", "BE", A)];
  const h = host(terms);
  const p = await panel();
  h.store.set("flujo-logs.shown", NOW);
  withClock(NOW + 1000, () => p.schedulePublish(cxNow));
  assert.equal(readAtSets(h).length, 1);
  withClock(NOW + 7000, () => p.schedulePublish(cxNow)); // stamp 7 s old: stale
  assert.equal(readAtSets(h).length, 1, "no consumer any more");
  h.store.set("flujo-logs.shown", NOW + 7000);
  withClock(NOW + 8000, () => p.schedulePublish(cxNow)); // 7 s after the last beat, stamp fresh
  assert.equal(readAtSets(h).length, 2);
});

test("publisher: a root not read this poll keeps its readAt value through a heartbeat", async () => {
  const terms = [term("a-be", "BE", A), term("b-be", "BE", B)];
  const h = host(terms);
  h.store.set("es-inspector.tab", "logs");
  const p = await panel();
  p.readRoots = new Set([A, B]);
  withClock(NOW, () => p.schedulePublish(cxNow));
  p.readRoots = new Set([A]); // project switched: only A is read now
  withClock(NOW + 6000, () => p.schedulePublish(cxNow));
  assert.deepEqual(readAtSets(h).at(-1)[1], { [A]: NOW + 6000, [B]: NOW });
});

// ---- flujo-logs: publishes the stamp while its own tab is shown and it has flujo server sources --------------------------
async function logsView(addresses) {
  const { default: View } = await import(url("flujo-logs/main.js"));
  const v = Object.create(View.prototype);
  v.model = { get: (id) => (addresses[id] ? { address: addresses[id] } : { address: null }) };
  return v;
}

test("flujo-logs: publishShown stamps flujo-logs.shown about every 3 s, only with a flujo server source", async () => {
  const h = host([]);
  const v = await logsView({ "sv:BE": "t1" });
  const stamps = [];
  for (let t = 0; t <= 12000; t += 2000) { // poll every 2 s
    const n = h.sets.length;
    withClock(NOW + t, () => v.publishShown());
    if (h.sets.length > n) stamps.push([t, h.sets.at(-1)[1]]);
  }
  assert.ok(h.sets.every(([k]) => k === "flujo-logs.shown"));
  assert.deepEqual(stamps.map(([t]) => t), [0, 4000, 8000, 12000], "never faster than every 3 s, and well inside the publisher's 6 s window");
  assert.deepEqual(stamps.map(([, v2]) => v2), [NOW, NOW + 4000, NOW + 8000, NOW + 12000]);
});

test("flujo-logs: no flujo server sources (files only / no project) -> nothing published", async () => {
  const h = host([]);
  const v = await logsView({});
  withClock(NOW, () => v.publishShown());
  assert.deepEqual(h.sets, []);
});

test("flujo-logs: publishes only from its non-forced poll after the shown() check (wiring)", () => {
  const s = fs.readFileSync(path.join(mods, "flujo-logs", "main.js"), "utf8");
  const poll = s.slice(s.indexOf("  poll(cx, force = false) {"));
  assert.ok(poll.indexOf("this.shown()") < poll.indexOf("this.publishShown()"), "after the own-tab check");
  assert.match(poll, /if \(!force\) this\.publishShown\(\)/);
});

// T36 (L103 fix): the inspector's logs tab id is `servidores` (T10); consumerShowing checked only the old `logs`, so the publisher never saw it.
test("T36: consumerShowing: the inspector on Servidores is a consumer (the old `logs` id still counts)", () => {
  assert.equal(L.consumerShowing({ inspectorTab: "servidores", now: NOW }), true);
  assert.equal(L.consumerShowing({ inspectorTab: "logs", now: NOW }), true);
  for (const other of ["workers", "todos", "changes", "auditorias", "notas", "core", "proyecto"]) assert.equal(L.consumerShowing({ inspectorTab: other, now: NOW }), false, other);
  assert.equal(L.readAtStep({ prev: {}, terms: [term("vigia-be", "BE", A)], readRoots: [A], now: NOW, inspectorTab: "servidores" }).changed, true);
});
