// RB-13b (S6): the Métricas section at the end of the Trabajo tab (the project's tasks one by one + «Copiar comando del informe»; single-terminal work, no mode comparison) and how the sampler is
// wired into the inspector (the publisher's one timer, never under checking()). Fixtures use fictitious projects.
// Run:  node --test flujo/tests/inspector/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const home = path.join(here, "..", "..", "..");
const mods = path.join(home, "mods");
const url = (...p) => pathToFileURL(path.join(mods, ...p)).href;
const read = (...p) => fs.readFileSync(path.join(mods, ...p), "utf8");
installHostStubs();

const R = await import(url("es-inspector", "metricas", "resumen.js"));
const Mu = await import(url("es-inspector", "metricas", "muestras.js"));
const { slugOf } = await import(url("es-inspector", "project.js"));
const core = await import(pathToFileURL(path.join(home, "flujo", "metricas", "muestras.mjs")).href);
const coreGen = await import(pathToFileURL(path.join(home, "flujo", "metricas", "generar.mjs")).href);

const T0 = Date.parse("2026-03-02T10:00:00Z");
const ROOT = "C:\\Demo\\proyecto-alfa";
const OTRO = "C:\\Demo\\otro-proyecto";
const DOC = "entrega-semanal.md";
// One task done in `dur` min: samples every 5 min, a permission block when `interv`.
const tarea = (id, modo, ini, dur, { costo = 1, interv = 0, role = null } = {}) => {
  const out = [];
  const n = Math.max(1, Math.round(dur / 5));
  for (let i = 0; i <= n; i++) {
    const fin = i === n;
    out.push({
      v: 2, at: new Date(T0 + (ini + (i * dur) / n) * 60000).toISOString(), root: ROOT, mode: modo, session: `s-${id}`, role, task: fin ? null : `${DOC}#${id}`,
      todo: { done: fin ? 1 : 0, total: 2 }, state: fin ? "idle" : i >= 1 && i <= interv ? "blocked" : "working", blockedKind: !fin && i >= 1 && i <= interv ? "permission" : null,
      costUsd: (costo * i) / n, tokensIn: 1000 * i, tokensOut: 100 * i, changesFiles: [], msgPendingAck: 0,
    });
  }
  return out;
};
const seis = ({ durFlujo = 30 } = {}) => [
  ...["T1", "T2", "T3"].flatMap((t, i) => tarea(t, "una-terminal", i * 100, 60)),
  ...["T11", "T12", "T13"].flatMap((t, i) => tarea(t, "flujo-gentle", 1000 + i * 100, durFlujo, { costo: 2, role: "BE" })),
];

test("comandoInforme: `node <informe.mjs> --root <root>` with absolute, quoted, forward-slash paths (it runs from any folder)", () => {
  assert.equal(R.comandoInforme("D:\\Herdr\\app/flujo/metricas/informe.mjs", "C:\\Demo\\proyecto alfa"), 'node "D:/Herdr/app/flujo/metricas/informe.mjs" --root "C:/Demo/proyecto alfa"');
  assert.match(R.resumenVista([], { informe: "I/informe.mjs", root: "R" }).comando, /^node "I\/informe\.mjs" --root "R"$/);
});

test("resumenVista: no samples -> empty view, no rows, `sin muestras`; the command is there anyway", () => {
  const v = R.resumenVista([], { root: ROOT });
  assert.deepEqual([v.vacio, v.muestras, v.tareas, v.hechas, v.abiertas, v.filas, v.resumen], [true, 0, 0, 0, 0, [], "sin muestras"]);
  assert.ok(v.comando.includes("--root"));
  assert.ok(!("decision" in v) && !("regla" in v), "no mode comparison / decision line in the view (single-terminal work; the report keeps it)");
});

test("resumenVista: one row per task, newest first: label, state, time (done only), cost, waits, interventions; the mode does not matter (history from the flow is just tasks)", () => {
  const v = R.resumenVista([...seis(), ...tarea("T20", "una-terminal", 5000, 5000).slice(0, 2)], { root: ROOT });
  assert.equal(v.tareas, 7);
  assert.deepEqual([v.hechas, v.abiertas], [6, 1]);
  assert.match(v.resumen, /6 tareas hechas · 1 abierta/);
  assert.deepEqual(v.filas.map((f) => f.label), ["entrega-semanal#T20", "entrega-semanal#T13", "entrega-semanal#T12", "entrega-semanal#T11", "entrega-semanal#T3", "entrega-semanal#T2", "entrega-semanal#T1"]);
  assert.deepEqual(v.filas.map((f) => f.estado), ["abierta", "hecha", "hecha", "hecha", "hecha", "hecha", "hecha"]);
  const t1 = v.filas.find((f) => f.id === "T1");
  assert.deepEqual([t1.key, t1.doc, t1.tiempo, t1.costo, t1.esperas, t1.intervenciones], [`${DOC}#T1`, DOC, "1 h 00 min", "$1,00", "0 min", "0"]);
  const t11 = v.filas.find((f) => f.id === "T11");
  assert.deepEqual([t11.tiempo, t11.costo], ["30 min", "$2,00"]);
  assert.ok(v.filas.every((f) => !("modo" in f)), "rows carry no mode");
});

test("resumenVista: waits and interventions of a task (a permission prompt blocks it)", () => {
  const v = R.resumenVista(tarea("T5", "una-terminal", 0, 30, { interv: 2 }), { root: ROOT });
  assert.equal(v.filas[0].intervenciones, "1");
  assert.notEqual(v.filas[0].esperas, "0 min");
});

test("resumenVista: only the newest `max` rows (8 by default); the counts still cover every task; the same numbers as the report", async () => {
  const muchas = Array.from({ length: 10 }, (_, i) => tarea(`T${i + 1}`, "una-terminal", i * 100, 20)).flat();
  const v = R.resumenVista(muchas, { root: ROOT });
  assert.equal(R.MAX_FILAS, 8);
  assert.equal(v.filas.length, 8);
  assert.equal(v.tareas, 10);
  assert.equal(v.filas[0].id, "T10");
  assert.equal(R.resumenVista(muchas, { root: ROOT, max: 3 }).filas.length, 3);
  const rep = await coreGen.generarInforme({ samples: muchas, repo: null });
  const fila = v.filas.find((f) => f.id === "T4");
  const t = rep.tareas.find((x) => x.id === "T4");
  assert.equal(fila.tiempo, `${t.wallMin} min`);
});

test("resumenVista: two documents with the same T1 are two tasks, not one", () => {
  const a = tarea("T1", "una-terminal", 0, 60);
  const b = tarea("T1", "una-terminal", 200, 30).map((s) => ({ ...s, task: s.task ? "panel-ventas.md#T1" : null, session: "s-b" }));
  const v = R.resumenVista([...a, ...b], { root: ROOT });
  assert.equal(v.tareas, 2);
  assert.deepEqual(v.filas.map((f) => f.label), ["panel-ventas#T1", "entrega-semanal#T1"]);
});

test("taskLabel: `doc.md#T#` -> `doc#T#`; `?#T#` and anything else stay", () => {
  assert.equal(R.taskLabel("revision-bugs.md#T13b"), "revision-bugs#T13b");
  assert.equal(R.taskLabel("?#T2"), "?#T2");
  assert.equal(R.taskLabel(null), "");
});

// ---- the Trabajo tab's Métricas section ---------------------------------------------------------------------------------------
const idle = () => ({ code: 0, stdout: "", stderr: "" });
const host = (extra = {}) => { globalThis.__host = { checking: () => false, appHome: () => path.join(home), home: () => path.join(home, ".."), exec: async () => idle(), agents: () => [], terminals: () => [], panes: () => [], spaces: () => [], focused: () => null, layout: () => null, theme: () => ({}), fonts: () => [], shared: () => undefined, setShared: () => {}, readTextFile: async (p) => (fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null), ...extra }; };
const colors = new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `#${String(k)}`) });
const fakeCx = () => { const c = { pending: [], notified: 0, copied: [], notify() { c.notified++; }, spawn(fn) { c.pending.push(fn(c)); }, write_to_clipboard(t) { c.copied.push(t); }, timer: { after() {}, every() {} } }; return c; };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "rb13b-vista-"));
const store = (init = null) => { const m = new Map(init ? [["metricasOpen", init]] : []); globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; return m; };

host();
store();
const { MetricasBlock } = await import(url("es-inspector", "metricas", "bloque.js"));
const { TrabajoTab } = await import(url("es-inspector", "trabajo-tab.js"));
const { ProyectoTab } = await import(url("es-inspector", "proyecto-tab.js"));

test("the Métricas section is at the end of Trabajo, folded by default; the Proyecto tab draws per-component sections (T2: the three global blocks are gone)", () => {
  store();
  const tab = new TrabajoTab();
  assert.equal(tab.metricas.open, false);
  const src = read("es-inspector", "trabajo-tab.js");
  assert.ok(src.indexOf("body = [...body, this.metricasSection(c)]") > src.indexOf("let body;"), "the section is the last item of the Trabajo scroll");
  const proyecto = read("es-inspector", "proyecto-tab.js");
  assert.deepEqual([...proyecto.matchAll(/this\.block\(c, "(\w+)", "([^"]+)"/g)].map((m) => m[1]), [], "the three global blocks are gone");
  assert.match(proyecto, /componentSection\(/, "the tab uses per-component sections");
  assert.ok(!/metricas/i.test(proyecto), "nothing about metrics in the Proyecto tab");
  assert.equal(store("1") && new MetricasBlock().open, true, "the fold is remembered");
});

test("MetricasBlock: nothing is read until the section is opened; opening reads the project's samples from the Herdr home and fills the summary; ↻ reads again", async () => {
  const dir = tmp();
  try {
    const appHome = path.join(dir, "herdr").replaceAll("\\", "/");
    const reads = [];
    host({ appHome: () => appHome, readTextFile: async (p) => { reads.push(p); return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null; } });
    store();
    const file = `${appHome}/flujo/metricas/datos/${slugOf(ROOT)}.jsonl`;
    for (const s of seis()) core.appendSample(file, s);
    const m = new MetricasBlock();
    const cx = fakeCx();
    m.sync(cx, ROOT);
    assert.deepEqual([reads.length, cx.pending.length, m.st], [0, 0, null], "closed: reads nothing, even with a project");
    m.toggle(cx);
    await Promise.all(cx.pending);
    assert.equal(m.open, true);
    assert.equal(m.st.loading, false);
    assert.equal(m.st.error, undefined);
    assert.equal(m.st.view.tareas, 6);
    assert.deepEqual(m.st.view.filas.map((f) => f.id), ["T13", "T12", "T11", "T3", "T2", "T1"]);
    assert.equal(m.summary(), "6 tareas hechas");
    assert.equal(m.st.view.comando, `node "${appHome}/flujo/metricas/informe.mjs" --root "C:/Demo/proyecto-alfa"`);
    assert.ok(reads.every((p) => p.startsWith(`${appHome}/flujo/metricas/datos/`)), "only the data folder of the Herdr home is read");
    const n = reads.length;
    m.load(cx);
    await Promise.all(cx.pending);
    assert.ok(reads.length > n, "↻ reads the file again");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("MetricasBlock: a project change starts clean (and drops the old project's answer); an open section loads for the new project; a stale one reads again after 2 min; no project reads nothing", async () => {
  const dir = tmp();
  try {
    const appHome = path.join(dir, "herdr").replaceAll("\\", "/");
    const reads = [];
    host({ appHome: () => appHome, readTextFile: async (p) => { reads.push(p); return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null; } });
    store("1");
    const m = new MetricasBlock();
    const cx = fakeCx();
    m.sync(cx, ROOT);
    assert.equal(cx.pending.length, 1, "open + project: loads");
    const slow = cx.pending[0];
    m.sync(cx, OTRO);
    assert.equal(m.st?.view, undefined);
    await slow; // the first project's answer arrives late: dropped
    assert.equal(m.root, OTRO);
    await Promise.all(cx.pending);
    assert.ok(m.st.view?.vacio, "the new project has no samples");
    const before = cx.pending.length;
    m.sync(cx, OTRO);
    assert.equal(cx.pending.length, before, "fresh: no new read");
    m.st.at = Date.now() - 121000;
    m.sync(cx, OTRO);
    assert.equal(cx.pending.length, before + 1, "stale: read again");
    const none = new MetricasBlock();
    none.open = true;
    none.sync(fakeCx(), "");
    assert.equal(none.st, null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("MetricasBlock: the body draws no-project, loading, error, empty, no-task and task states, and «Copiar comando del informe» copies the command (✓ flash)", () => {
  store();
  const m = new MetricasBlock();
  m.root = ROOT;
  m.open = true;
  for (const st of [undefined, { loading: true }, { error: "no se pudo" }, { view: R.resumenVista([], { root: ROOT }) }, { view: R.resumenVista([{ at: "2026-03-02T10:00:00Z", root: ROOT, task: null }], { root: ROOT }) }, { view: R.resumenVista(seis(), { root: ROOT, max: 2 }), descartadas: 2 }]) {
    m.st = st;
    assert.doesNotThrow(() => m.body(colors), JSON.stringify(st)?.slice(0, 40));
  }
  m.root = "";
  assert.doesNotThrow(() => m.body(colors));
  m.root = ROOT;
  const t = new TrabajoTab();
  t.metricas = m;
  assert.doesNotThrow(() => t.metricasSection(colors));
  m.open = false;
  assert.doesNotThrow(() => t.metricasSection(colors));
  const cx = fakeCx();
  m.st = { view: R.resumenVista(seis(), { root: ROOT, informe: "I/informe.mjs" }) };
  m.copy(cx);
  assert.deepEqual(cx.copied, ['node "I/informe.mjs" --root "C:/Demo/proyecto-alfa"']);
  assert.equal(m.copied, true);
  const src = read("es-inspector", "metricas", "bloque.js");
  assert.ok(src.includes('"Copiar comando del informe"') && /solo local, nunca se exporta/.test(src));
  assert.ok(!/modo|mode/i.test(src.replace(/\/\/.*$/gm, "").replace(/"[^"\n]*"/g, "")), "no flow / mode UI in the section");
});

// ---- the sampler in the inspector ---------------------------------------------------------------------------------------------
const quietCx = () => { const c = { everies: [], afters: [], spawns: 0, notify() {}, spawn() { c.spawns++; }, timer: { after(ms) { c.afters.push(ms); }, every(ms, fn) { c.everies.push([ms, fn]); } } }; return c; };

// T34 (S31): no standing timer: the sampler ticks with every sync pass (the feed changed) and on its own METRICS_MS clock only while a live session exists.
test("wiring (T34): no timer.every at init; the sampler ticks with each sync pass and keeps one METRICS_MS clock only while a live session exists; a sampler failure never stops the pass", async () => {
  host({ nextCommand: async () => new Promise(() => {}) });
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  const Main = await import(url("es-inspector", "main.js"));
  const cx = quietCx();
  const v = new Main.default();
  v.init({}, cx);
  assert.deepEqual(cx.everies, [], "no standing timer in the inspector");
  const ticks = [];
  v.metricas.tick = (c) => { ticks.push(c); };
  let live = [];
  v.source.sessions = () => live;
  cx.afters.length = 0;
  v.tickMetricas(cx);
  assert.equal(ticks.length, 1, "a pass gives the sampler its turn");
  assert.deepEqual(cx.afters, [], "no live session: no clock");
  live = [{ key: "s1" }];
  v.tickMetricas(cx);
  v.tickMetricas(cx);
  assert.deepEqual(cx.afters, [Main.METRICS_MS], "one clock while a session lives, never two");
  v.metricas.tick = () => { throw new Error("boom"); };
  assert.doesNotThrow(() => v.tickMetricas(cx));
});

test("wiring: under `herdr-app check` init creates no sampler and no timer", async () => {
  host({ checking: () => true });
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  const Main = await import(url("es-inspector", "main.js"));
  const cx = quietCx();
  const v = new Main.default();
  v.init({}, cx);
  assert.equal(v.metricas, undefined);
  assert.equal(v.publisher, undefined);
  assert.deepEqual(cx.everies, []);
  const src = read("es-inspector", "main.js");
  assert.ok(src.indexOf("if (checking()) return;") < src.indexOf("new MetricasSampler"), "the sampler is created after the checking() return");
});

test("capture code never polls on its own and writes only through the injected file system, into the data folder of the Herdr home", () => {
  const code = read("es-inspector", "metricas", "capturar.js").replace(/\/\/.*$/gm, "");
  assert.ok(!/timer\.|setInterval|setTimeout|watchFolder/.test(code), "no timer of its own: the publisher's tick drives it");
  assert.equal([...code.matchAll(/appendSample\(/g)].length, 1);
  assert.ok(code.includes("appendSample(this.io, dataFileOf(slugOf(root), datosDir(ctx.base)), sample)"), "samples go to the data folder of the Herdr home");
  assert.deepEqual([...code.matchAll(/\b(writeTextFile|fs\.writeFile)\(/g)].map((m) => m[1]), ["writeTextFile", "fs.writeFile"], "the only raw writes are the injected io's");
});
