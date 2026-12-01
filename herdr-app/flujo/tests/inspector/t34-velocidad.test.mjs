// T34 (S31, Gentle Shell Desktop lessons): speed without touching animations. The publisher's poll exists only while a logs consumer shows,
// the notes / settings windows have no standing timers, shared state is set only on a real change, the work model is cached by the session's
// updatedAt and flujo-logs draws 100 rows at once (with «Mostrar … más antiguas»). The inspector's render / syncPass split is in flow.test.mjs.
// Run:  node --test flujo/tests/inspector/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods");
const url = (...p) => pathToFileURL(path.join(mods, ...p)).href;
const code = (...p) => fs.readFileSync(path.join(mods, ...p), "utf8").replace(/\/\/.*$/gm, "");
installHostStubs();

test("publisher: no timer without a consumer; ensure() creates ONE poll while one shows; the poll cancels itself once none does (after one last pass)", async () => {
  const store = {};
  globalThis.__host = { checking: () => false, shared: (k) => store[k], setShared: (k, v) => { store[k] = v; }, panes: () => [], terminals: () => [], spaces: () => [], window: () => ({ visible: true }) };
  const { ServersPublisher } = await import(url("es-inspector", "publisher.js"));
  const everies = [];
  let cancelled = 0;
  const cx = { spawn() {}, notify() {}, timer: { after() {}, every(ms, fn) { everies.push([ms, fn]); return { cancel() { cancelled++; } }; } } };
  const p = new ServersPublisher();
  let refreshed = 0;
  p.refresh = () => { refreshed++; };
  p.start(cx);
  assert.deepEqual(everies, [], "no consumer: no poll timer");
  store["es-inspector.tab"] = "logs";
  p.ensure(cx);
  p.ensure(cx);
  assert.deepEqual(everies.map(([ms]) => ms), [2000], "one poll while a consumer shows, never two");
  const before = refreshed;
  everies[0][1](cx);
  assert.equal(refreshed, before + 1, "the poll reads while the consumer shows");
  assert.equal(cancelled, 0);
  store["es-inspector.tab"] = "changes";
  everies[0][1](cx);
  assert.equal(cancelled, 1, "nobody shows: the poll cancels itself");
  assert.equal(refreshed, before + 2, "after one last pass (the no-consumer publish)");
  store["flujo-logs.shown"] = Date.now();
  p.ensure(cx);
  assert.equal(everies.length, 2, "a fresh flujo-logs.shown stamp starts it again");
});

test("flujo-notas: no standing timer: the 3 s re-read is a chain armed only while the face is on screen; no 1 s layout poll", () => {
  const src = code("flujo-notas", "main.js");
  assert.ok(!/timer\.every|setInterval/.test(src), "no timer.every");
  assert.match(src, /armTick\(cx\) \{\n    if \(this\.checkRun \|\| this\.ticking \|\| !this\.active\(\)\) return;/);
  assert.match(src, /reconcileSoon\(cx, again = 1\)/);
});

test("flujo-ajustes: settings.json changes arrive through watchFolder, not a 1 s readTextFile poll", () => {
  const src = code("flujo-ajustes", "main.js");
  assert.ok(!/timer\.every|setInterval|POLL_MS/.test(src), "no poll");
  assert.match(src, /await watchFolder\(dir\)/);
  assert.match(src, /n === file \|\| n === root/, "only a batch naming settings.json (or the whole folder) reads it again");
});

test("flujo-logs: 100 rows drawn at once; «Mostrar … más antiguas» still adds 100", () => {
  const src = fs.readFileSync(path.join(mods, "flujo-logs", "main.js"), "utf8");
  assert.match(src, /const ROWS = 100;/);
  assert.match(src, /this\.cap \+= ROWS;/);
  assert.match(src, /Mostrar \$\{Math\.min\(ROWS, tail\.older\)\} más antiguas/);
});

test("setShared only on a real change: Workers' selection, the inspector's worker, es-tabs' flujo.proyecto", async () => {
  const store = { "es-inspector.seleccion": { worker: "w1", branch: null, task: null } };
  const sets = [];
  globalThis.__host = { checking: () => true, shared: (k) => store[k], setShared: (k, v) => { sets.push(k); store[k] = v; }, theme: () => ({}), fonts: () => [] };
  const { WorkersTab } = await import(url("es-inspector", "workers-tab.js"));
  const w = Object.create(WorkersTab.prototype);
  w.sel = null;
  w.clearSelection(null);
  assert.equal(sets.length, 1, "clearing a held selection writes once");
  w.clearSelection(null);
  assert.equal(sets.length, 1, "clearing an empty one writes nothing");
  assert.match(code("es-inspector", "main.js"), /if \(JSON\.stringify\(shared\("es-inspector\.seleccion"\) \?\? null\) !== JSON\.stringify\(next\)\) setShared\("es-inspector\.seleccion", next\)/);
  assert.match(code("es-tabs", "main.js"), /if \(cur && \(cur\.tabId \?\? null\) === \(tab\?\.id \?\? null\) && \(cur\.root \?\? ""\) === \(p\.root \|\| ""\)\) return;/);
});

test("TrabajoTab.update: cached by the session's id + updatedAt, the RDD state, the loaded project and its tests (rev)", async () => {
  globalThis.__host = { checking: () => true, appHome: () => mods, home: () => mods, theme: () => ({}), fonts: () => [], shared: () => undefined };
  const { TrabajoTab } = await import(url("es-inspector", "trabajo-tab.js"));
  const t = new TrabajoTab();
  const s1 = { identity: { sessionId: "s" }, updatedAt: "1" };
  const m1 = t.update({ session: s1, rdd: null });
  assert.equal(t.update({ session: { ...s1 }, rdd: null }), m1, "same session and updatedAt: the same model");
  const m2 = t.update({ session: { ...s1, updatedAt: "2" }, rdd: null });
  assert.notEqual(m2, m1, "a new updatedAt rebuilds");
  t.rev = (t.rev ?? 0) + 1;
  assert.notEqual(t.update({ session: { ...s1, updatedAt: "2" }, rdd: null }), m2, "tests read in place (rev) rebuild");
});
