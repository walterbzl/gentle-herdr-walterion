// RB-13b (S6): the capture of the per-task metrics log by es-inspector: WHEN to sample, how a session maps to mode / role / task, the
// fields taken from the desktop feed, the heartbeat, and the whole sampler writing under the Herdr home (never in the project).
// Fixtures use fictitious projects. Host modules are stubbed (flujo/tests/tabs/_host-stub.mjs).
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
const mod = path.join(home, "mods", "es-inspector");
const url = (...p) => pathToFileURL(path.join(mod, ...p)).href;
installHostStubs();

const D = await import(url("metricas", "decidir.js"));
const A = await import(url("metricas", "agregar.js"));
const Snap = await import(url("snapshot.js"));
const { MetricasSampler, datosDir } = await import(url("metricas", "capturar.js"));
const { slugOf } = await import(url("project.js"));
const core = await import(pathToFileURL(path.join(home, "flujo", "metricas", "muestras.mjs")).href);

const T0 = Date.parse("2026-03-02T10:00:00Z");
const MIN = 60000;
const DOC_A = "entrega-semanal.md";
const DOC_B = "panel-ventas.md";

// A desktop-feed v1 snapshot of one agent (docs/desktop-feed.md).
const feed = (o = {}) => ({
  identity: { sessionId: "s-be", sessionName: "AGENTE_BE_SQL · demo-app", agentDir: "C:/a", cwd: "C:/demo/app", ...(o.identity ?? {}) },
  project: { cwd: "C:/demo/app" },
  cost: { total: 1.25 },
  stats: { input: 1200, output: 300, cacheRead: 5000, cacheHitRate: 0.873, toolCalls: 12, toolErrors: 2, turns: 4, durationMs: 90000 },
  todo: { items: [{ id: 1, title: "T1 Leer esquema", state: "done" }, { id: 2, title: "T2 Controller semanales", state: "in_progress" }, { id: 3, title: "T2 Prueba", state: "pending" }], progress: { done: 1, total: 3 } },
  agents: { active: 1, items: [] },
  activity: { state: "working" },
  changes: { files: [{ path: "src/api.js", status: "modified" }, { path: "src/db.js", status: "added" }], summary: { files: 2 } },
  ...Object.fromEntries(Object.entries(o).filter(([k]) => k !== "identity")),
});
const mode = (m, role = null) => ({ mode: m, role });

// ---- mode and role ---------------------------------------------------------------------------------------------------
const sess = (id, address, o = {}) => ({ key: `k|${id}`, feed: feed({ identity: { sessionId: id } }), terminal: address ? { address } : null, ...o });
const ag = (address, role, extra = {}) => ({ address, tab: "tab1", pane_name: role, title: role, app: "pi", ...extra });

test("planSessions: the 3-terminal flow is gone: every live session is una-terminal with no role, even in a tab whose panes are named like the old flow", () => {
  const sessions = [sess("orq", "t1"), sess("be", "t2"), sess("fe", "t3"), sess("solo", "t9"), sess("tui", null)];
  const plan = D.planSessions({ sessions, agents: [ag("t1", "ORQUESTADOR"), ag("t2", "AGENTE_BE_SQL", { app: "claude-code" }), ag("t3", "AGENTE_FE")] });
  assert.deepEqual(plan.map((p) => [p.feed.identity.sessionId, p.mode, p.role]), ["orq", "be", "fe", "solo", "tui"].map((id) => [id, "una-terminal", null]));
  assert.equal(D.MODE, "una-terminal");
});

test("planSessions: sessions without a feed or a session id are skipped", () => {
  const sessions = [sess("a", "t1"), { key: "terminal|t5", feed: null, terminal: { address: "t5" } }, { key: "x", feed: { identity: {} }, terminal: { address: "t6" } }];
  assert.deepEqual(D.planSessions({ sessions }).map((p) => p.feed.identity.sessionId), ["a"]);
  assert.deepEqual(D.planSessions({}), []);
});

// ---- the feed -> an observation --------------------------------------------------------------------------------------
test("obsOf: stats tokens / cache / tools, cost, to-do progress, agents running, changed files, the T# in progress", () => {
  assert.deepEqual(D.obsOf(feed(), mode("una-terminal")), {
    mode: "una-terminal", session: "s-be", role: null, ref: "T2", todo: { done: 1, total: 3 }, state: "working", blockedKind: null,
    costUsd: 1.25, tokensIn: 1200, tokensOut: 300, cacheHitPct: 87.3, toolCalls: 12, toolFailed: 2, subagentsRunning: 1, changesFiles: ["src/api.js", "src/db.js"],
  });
});

test("obsOf: a feed without stats / cost / todo / changes gives nulls and zeros, never invented numbers", () => {
  const o = D.obsOf({ identity: { sessionId: "s1" }, activity: { state: "idle" } }, mode("una-terminal"));
  assert.deepEqual(o, { mode: "una-terminal", session: "s1", role: null, ref: null, todo: { done: 0, total: 0 }, state: "idle", blockedKind: null, costUsd: null, tokensIn: null, tokensOut: null, cacheHitPct: null, toolCalls: null, toolFailed: null, subagentsRunning: 0, changesFiles: [] });
  assert.equal(D.obsOf(feed({ cost: undefined, stats: { cost: 0.4 } }), mode("una-terminal")).costUsd, 0.4, "the stats cost when there is no cost section");
});

test("obsOf: state and blockedKind: a permission prompt, a question, a consent, a plain blocker; waiting on subagents; done when every to-do is done and nothing runs", () => {
  const at = (pq, extra = {}) => D.obsOf(feed({ activity: { state: "blocked" }, pendingQuestion: pq, ...extra }), mode("una-terminal"));
  assert.deepEqual([at({ kind: "prompt" }).state, at({ kind: "prompt" }).blockedKind], ["blocked", "permission"]);
  assert.equal(at({ kind: "choice" }).blockedKind, "question");
  assert.equal(at({ kind: "questionnaire" }).blockedKind, "question");
  assert.equal(at({ kind: "consent" }).blockedKind, "consent");
  assert.equal(at(undefined).blockedKind, "blocked");
  assert.equal(D.obsOf(feed({ activity: { state: "idle", agents: 2 } }), mode("una-terminal")).state, "waiting");
  const allDone = feed({ activity: { state: "idle" }, agents: { active: 0, items: [] }, todo: { items: [{ id: 1, title: "T2 x", state: "done" }], progress: { done: 1, total: 1 } } });
  assert.deepEqual([D.obsOf(allDone, mode("una-terminal")).state, D.obsOf(allDone, mode("una-terminal")).ref], ["done", null]);
  const working = feed({ activity: { state: "working" }, todo: allDone.todo });
  assert.equal(D.obsOf(working, mode("una-terminal")).state, "working", "still working: not done");
  assert.equal(D.obsOf(feed({ activity: { state: "idle" }, agents: { active: 0, items: [] }, todo: { items: [], progress: { done: 0, total: 0 } } }), mode("una-terminal")).state, "idle", "no to-dos is not done");
});

test("waitKind agrees with snapshot.js needsYou for every pending-question kind", () => {
  for (const f of [{ pendingQuestion: { kind: "prompt" } }, { pendingQuestion: { kind: "choice" } }, { pendingQuestion: { kind: "questionnaire" } }, { pendingQuestion: { kind: "consent" } }, { pendingQuestion: { kind: "otro" } }, { activity: { state: "blocked" } }, { activity: { state: "working" } }, {}]) {
    assert.equal(D.waitKind(f), Snap.needsYou(f)?.kind ?? null, JSON.stringify(f));
  }
});

test("activeRef: the first in-progress item that names a T# (with a letter suffix); none without one", () => {
  const todo = (...items) => ({ todo: { items: items.map(([title, state], i) => ({ id: i, title, state })) } });
  assert.equal(D.activeRef(todo(["T12g Paneles", "in_progress"])), "T12g");
  assert.equal(D.activeRef(todo(["Leer esquema", "in_progress"], ["T3 Tests", "in_progress"])), "T3");
  assert.equal(D.activeRef(todo(["T3 Tests", "pending"], ["T4 Otra", "done"])), null);
  assert.equal(D.activeRef({}), null);
});

// ---- when to sample ----------------------------------------------------------------------------------------------------
const obs = (o = {}) => ({ ...D.obsOf(feed(), mode("una-terminal")), ...o });
const at0 = D.remember(obs(), T0);

test("decide: the first sight of a session writes; the same observation a moment later does not", () => {
  assert.deepEqual(D.decide(null, obs(), T0), { write: true, reason: "inicio" });
  assert.deepEqual(D.decide(at0, obs(), T0 + 5000), { write: false, reason: null });
});

test("decide: transitions write at once: the in-progress T# changes, blocked starts / changes kind / ends, everything done, the to-do count moves", () => {
  const soon = T0 + 3000;
  assert.deepEqual(D.decide(at0, obs({ ref: "T3" }), soon), { write: true, reason: "tarea" });
  assert.deepEqual(D.decide(at0, obs({ ref: null }), soon), { write: true, reason: "tarea" });
  assert.deepEqual(D.decide(at0, obs({ state: "blocked", blockedKind: "permission" }), soon), { write: true, reason: "bloqueo" });
  const blocked = D.remember(obs({ state: "blocked", blockedKind: "permission" }), T0);
  assert.deepEqual(D.decide(blocked, obs({ state: "blocked", blockedKind: "question" }), soon), { write: true, reason: "bloqueo" });
  assert.deepEqual(D.decide(blocked, obs({ state: "working", blockedKind: null }), soon), { write: true, reason: "bloqueo" });
  assert.deepEqual(D.decide(blocked, obs({ state: "blocked", blockedKind: "permission" }), soon), { write: false, reason: null }, "still blocked for the same reason");
  assert.deepEqual(D.decide(at0, obs({ ref: null, state: "done", todo: { done: 3, total: 3 } }), soon).write, true);
  assert.deepEqual(D.decide(at0, obs({ todo: { done: 2, total: 3 } }), soon), { write: true, reason: "todo" });
  const done = D.remember(obs({ ref: null, state: "done", todo: { done: 3, total: 3 } }), T0);
  assert.deepEqual(D.decide(done, obs({ ref: null, state: "idle", todo: { done: 3, total: 3 } }), soon), { write: true, reason: "hecho" }, "leaving done is a transition too");
});

test("decide: a change that is not a transition (counters, files) waits for the next minute; nothing changed but time writes nothing (idle)", () => {
  const cost = obs({ costUsd: 2 });
  assert.equal(D.decide(at0, cost, T0 + 59000).write, false);
  assert.deepEqual(D.decide(at0, cost, T0 + 60000), { write: true, reason: "cambio" });
  const idle = D.remember(obs({ state: "idle", ref: null }), T0);
  for (const dt of [60000, 5 * MIN, 30 * MIN]) assert.equal(D.decide(idle, obs({ state: "idle", ref: null }), T0 + dt).write, false, `idle unchanged after ${dt / MIN} min`);
});

test("decide: heartbeat every 4 min while working / blocked / waiting even if nothing changed; never for idle or done", () => {
  assert.equal(D.HEARTBEAT_MS, 4 * MIN);
  assert.equal(D.SAMPLE_EVERY_MS, 60000);
  assert.equal(D.decide(at0, obs(), T0 + 4 * MIN - 1).write, false);
  assert.deepEqual(D.decide(at0, obs(), T0 + 4 * MIN), { write: true, reason: "latido" });
  const blocked = D.remember(obs({ state: "blocked", blockedKind: "question" }), T0);
  assert.equal(D.decide(blocked, obs({ state: "blocked", blockedKind: "question" }), T0 + 4 * MIN).reason, "latido");
  const waiting = D.remember(obs({ state: "waiting" }), T0);
  assert.equal(D.decide(waiting, obs({ state: "waiting" }), T0 + 4 * MIN).reason, "latido");
  const done = D.remember(obs({ state: "done", ref: null }), T0);
  assert.equal(D.decide(done, obs({ state: "done", ref: null }), T0 + 10 * MIN).write, false);
});

// ---- the ODD document of a T# ------------------------------------------------------------------------------------------
const odd = (file, mtime, ...lines) => ({ file, mtime, text: ["# x", "## Tasks", ...lines].join("\n") });

test("indexOdd / pickDoc: the only document that has the T#; none -> `?`", () => {
  const idx = D.indexOdd([odd(DOC_A, 0, "- [ ] T1 [S1] a", "- [x] T2 [S1] b"), odd(DOC_B, 0, "- [ ] T7 [S1] c", "- [ ] T12g [S2] d")]);
  assert.equal(D.pickDoc("T7", idx), DOC_B);
  assert.equal(D.pickDoc("t7", idx), DOC_B, "case-insensitive");
  assert.equal(D.pickDoc("T12g", idx), DOC_B);
  assert.equal(D.pickDoc("T99", idx), "?");
  assert.equal(D.pickDoc("T1", []), "?");
});

test("pickDoc: with several documents the one where the T# is still open wins, then the most recently modified; a tie or no mtime is `?`", () => {
  const open = (a, b) => D.indexOdd([odd(DOC_A, a, "- [x] T1 [S1] hecho"), odd(DOC_B, b, "- [ ] T1 [S1] abierto")]);
  assert.equal(D.pickDoc("T1", open(500, 0)), DOC_B, "open beats a newer done one");
  const both = (a, b) => D.indexOdd([odd(DOC_A, a, "- [ ] T1 [S1] x"), odd(DOC_B, b, "- [ ] T1 [S1] y")]);
  assert.equal(D.pickDoc("T1", both(100, 200)), DOC_B, "most recently modified");
  assert.equal(D.pickDoc("T1", both(300, 200)), DOC_A);
  assert.equal(D.pickDoc("T1", both(200, 200)), "?", "tie");
  assert.equal(D.pickDoc("T1", both(0, 0)), "?", "no modification time known");
  const allDone = D.indexOdd([odd(DOC_A, 100, "- [x] T1 [S1] x"), odd(DOC_B, 200, "- [x] T1 [S1] y")]);
  assert.equal(D.pickDoc("T1", allDone), DOC_B, "all done: the newest");
});

test("stickyDoc: while the same T# stays in progress its document does not change", () => {
  assert.equal(D.stickyDoc({ ref: "T2", doc: DOC_A }, "T2", DOC_B), DOC_A);
  assert.equal(D.stickyDoc({ ref: "T2", doc: DOC_A }, "T3", DOC_B), DOC_B);
  assert.equal(D.stickyDoc(null, "T2", DOC_B), DOC_B);
  assert.equal(D.stickyDoc({ ref: "T2", doc: null }, "T2", DOC_B), DOC_B);
  const prev = D.remember(obs(), T0, DOC_A);
  assert.equal(prev.doc, DOC_A);
  assert.equal(D.remember(obs(), T0 + 1, null, prev).doc, DOC_A, "kept across samples of the same T#");
  assert.equal(D.remember(obs({ ref: null }), T0 + 1, null, prev).doc, null, "no T#, no document");
});

// ---- the line ------------------------------------------------------------------------------------------------------------------
test("buildSample: the v:2 line with the composite task key `doc#T#`, mode una-terminal, no role, msgPendingAck 0 (the fields stay for the history); a session without a T# has task null; the core accepts it", () => {
  const s = D.buildSample({ obs: D.obsOf(feed(), mode("una-terminal")), root: "C:\\demo\\app", doc: DOC_A, now: T0 });
  assert.deepEqual(s, {
    v: 2, at: "2026-03-02T10:00:00.000Z", root: "C:\\demo\\app", mode: "una-terminal", session: "s-be", role: null, task: `${DOC_A}#T2`, todo: { done: 1, total: 3 }, state: "working",
    blockedKind: null, costUsd: 1.25, tokensIn: 1200, tokensOut: 300, cacheHitPct: 87.3, toolCalls: 12, toolFailed: 2, subagentsRunning: 1, changesFiles: ["src/api.js", "src/db.js"], msgPendingAck: 0,
  });
  assert.equal(core.prepareSample(s).v, 2);
  const none = D.buildSample({ obs: D.obsOf(feed({ todo: { items: [], progress: { done: 0, total: 0 } } }), mode("una-terminal")), root: "C:\\demo\\app", now: T0 });
  assert.equal(none.task, null);
  assert.equal(none.msgPendingAck, 0);
});

test("a session worked for 12 minutes through decide + buildSample: the samples aggregate to ONE done task `doc#T2` with its time, cost and the permission intervention", () => {
  const samples = [];
  let prev = null;
  const step = (min, f) => {
    const now = T0 + min * MIN;
    const o = D.obsOf(f, mode("una-terminal"));
    const d = D.decide(prev, o, now);
    if (!d.write) return;
    const doc = D.stickyDoc(prev, o.ref, DOC_A);
    samples.push(D.buildSample({ obs: o, root: "C:\\demo\\app", doc, now }));
    prev = D.remember(o, now, doc, prev);
  };
  const todo = (done, cur) => ({ items: [{ id: 1, title: "T2 x", state: cur ? "in_progress" : "done" }], progress: { done, total: 1 } });
  const fd = (min, cost, extra = {}) => feed({ cost: { total: cost }, todo: todo(0, true), ...extra });
  for (let m = 0; m <= 12; m += 0.5) {
    if (m < 4) step(m, fd(m, m * 0.1));
    else if (m < 6) step(m, fd(m, 0.4, { activity: { state: "blocked" }, pendingQuestion: { kind: "prompt" } }));
    else if (m < 12) step(m, fd(m, 0.4 + (m - 6) * 0.1));
    else step(m, feed({ cost: { total: 1.0 }, activity: { state: "idle" }, agents: { active: 0, items: [] }, todo: todo(1, false) }));
  }
  const tareas = A.agregar(samples);
  assert.equal(tareas.length, 1, JSON.stringify(tareas.map((t) => t.task)));
  const t = tareas[0];
  assert.equal(t.task, `${DOC_A}#T2`);
  assert.equal(t.estado, "hecha");
  assert.equal(t.intervenciones, 1);
  assert.ok(Math.abs(t.wallMin - 12) < 1e-9, `${t.wallMin}`);
  assert.ok(Math.abs(t.costUsd - 1.0) < 1e-9, `${t.costUsd}`);
  assert.ok(samples.length < 26, `fewer than one sample per tick: ${samples.length}`);
});

// ---- the sampler, end to end (the host and the file system are real temp folders) -----------------------------------------
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "rb13b-"));
const rmTmp = (d) => fs.rmSync(d, { recursive: true, force: true });
function world() {
  const dir = tmp();
  const homeDir = path.join(dir, "home").replace(/\\/g, "/");
  const appHome = `${homeDir}/.config/herdr-app`;
  const project = `${homeDir}/work/demo-app`;
  fs.mkdirSync(`${project}/odd/tasks`, { recursive: true });
  fs.mkdirSync(appHome, { recursive: true });
  const w = { dir, homeDir, appHome, project, clock: T0, checking: false, sessions: [], agents: [] };
  globalThis.__host = {
    checking: () => w.checking, appHome: () => appHome, home: () => homeDir, agents: () => w.agents, terminals: () => [],
    readTextFile: async (p) => (fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null),
    writeTextFile: async (p, text, expected) => {
      const cur = fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null;
      if (cur !== expected) throw new Error("stale");
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, text);
      return null;
    },
  };
  w.sampler = new MetricasSampler({ sessions: () => w.sessions, now: () => w.clock });
  w.tick = async () => {
    const pending = [];
    w.sampler.tick({ spawn: (fn) => { pending.push(fn({})); } });
    await Promise.all(pending);
  };
  w.advance = (ms) => { w.clock += ms; };
  w.file = () => path.join(appHome, "flujo", "metricas", "datos", `${slugOf(project)}.jsonl`);
  w.lines = () => (fs.existsSync(w.file()) ? fs.readFileSync(w.file(), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  return w;
}
const feedIn = (w, o = {}) => feed({ project: { cwd: w.project }, ...o, identity: { sessionId: "s-be", cwd: w.project, realCwd: w.project, ...(o.identity ?? {}) } });

test("sampler: the first tick writes a sample per session under <Herdr home>/flujo/metricas/datos/<identity>.jsonl (una-terminal, composite task, fields); nothing is written in the project", async () => {
  const w = world();
  try {
    fs.writeFileSync(`${w.project}/odd/tasks/${DOC_A}`, "## Tasks\n- [ ] T1 [S1] a\n- [ ] T2 [S1] b\n");
    w.sessions = [{ key: "k", feed: feedIn(w), terminal: { address: "t2" } }, { key: "k2", feed: feedIn(w, { identity: { sessionId: "s-orq" } }), terminal: { address: "t1" } }, { key: "k3", feed: feedIn(w, { identity: { sessionId: "s-fe" } }), terminal: { address: "t3" } }];
    w.agents = [ag("t1", "ORQUESTADOR"), ag("t2", "AGENTE_BE_SQL"), ag("t3", "AGENTE_FE")]; // panes named like the old flow: still single-terminal samples
    await w.tick();
    const lines = w.lines();
    assert.equal(lines.length, 3);
    const be = lines.find((l) => l.session === "s-be");
    assert.deepEqual([be.v, be.mode, be.role, be.task, be.state, be.root, be.msgPendingAck], [2, "una-terminal", null, `${DOC_A}#T2`, "working", w.project, 0]);
    assert.deepEqual(lines.map((l) => [l.mode, l.role]), [["una-terminal", null], ["una-terminal", null], ["una-terminal", null]]);
    assert.deepEqual([be.costUsd, be.tokensIn, be.toolFailed, be.cacheHitPct, be.todo], [1.25, 1200, 2, 87.3, { done: 1, total: 3 }]);
    assert.ok(w.file().replaceAll("\\", "/").startsWith(`${w.appHome}/flujo/metricas/datos/`));
    assert.equal(datosDir(w.appHome), `${w.appHome}/flujo/metricas/datos`);
    assert.deepEqual(fs.readdirSync(w.project).sort(), ["odd"], "no file written in the project");
    assert.deepEqual(fs.readdirSync(`${w.project}/odd/tasks`), [DOC_A]);
    assert.equal(core.readSamples(w.file()).samples.length, 3, "the core reads what the mod wrote");
  } finally { rmTmp(w.dir); }
});

test("sampler: cadence — nothing changed = no line; a change waits for the minute; a transition writes at once; a heartbeat at 4 min while working; idle writes nothing", async () => {
  const w = world();
  try {
    w.sessions = [{ key: "k", feed: feedIn(w), terminal: null }];
    await w.tick();
    assert.equal(w.lines().length, 1);
    w.advance(2000); await w.tick();
    assert.equal(w.lines().length, 1, "nothing changed");
    w.sessions = [{ key: "k", feed: feedIn(w, { cost: { total: 2 } }), terminal: null }];
    w.advance(30000); await w.tick();
    assert.equal(w.lines().length, 1, "a counter changed 32 s after the last sample: wait for the minute");
    w.advance(30000); await w.tick();
    assert.equal(w.lines().length, 2, "62 s: the change is written");
    w.sessions = [{ key: "k", feed: feedIn(w, { cost: { total: 2 }, activity: { state: "blocked" }, pendingQuestion: { kind: "prompt" } }), terminal: null }];
    w.advance(1000); await w.tick();
    const lines = w.lines();
    assert.equal(lines.length, 3, "blocked starts: written at once");
    assert.deepEqual([lines[2].state, lines[2].blockedKind], ["blocked", "permission"]);
    w.advance(3 * MIN); await w.tick();
    assert.equal(w.lines().length, 3, "3 min blocked, nothing changed: no heartbeat yet");
    w.advance(MIN + 1000); await w.tick();
    assert.equal(w.lines().length, 4, "4 min since the last sample while blocked: heartbeat");
    w.sessions = [{ key: "k", feed: feedIn(w, { cost: { total: 2 }, activity: { state: "idle" }, agents: { active: 0, items: [] } }), terminal: null }];
    w.advance(1000); await w.tick();
    const n = w.lines().length;
    w.advance(30 * MIN); await w.tick();
    assert.equal(w.lines().length, n, "idle and unchanged: no more lines");
    w.advance(30 * MIN); await w.tick();
    assert.equal(w.lines().length, n);
  } finally { rmTmp(w.dir); }
});

test("sampler: the in-progress T# changes -> a sample at once with the new key; the document stays the same while the T# stays", async () => {
  const w = world();
  try {
    fs.writeFileSync(`${w.project}/odd/tasks/${DOC_A}`, "- [x] T1 [S1] a\n- [ ] T2 [S1] b\n- [ ] T3 [S1] c\n");
    const todoOf = (cur) => ({ items: [{ id: 1, title: `${cur} algo`, state: "in_progress" }], progress: { done: 0, total: 2 } });
    w.sessions = [{ key: "k", feed: feedIn(w, { todo: todoOf("T2") }), terminal: null }];
    await w.tick();
    fs.writeFileSync(`${w.project}/odd/tasks/${DOC_B}`, "- [ ] T2 [S1] otro documento nuevo\n");
    fs.utimesSync(`${w.project}/odd/tasks/${DOC_A}`, new Date(T0 - 5000000), new Date(T0 - 5000000));
    fs.utimesSync(`${w.project}/odd/tasks/${DOC_B}`, new Date(T0), new Date(T0));
    w.advance(100 * 1000); await w.tick(); // the 90 s document cache expired; same T#: no sample (nothing changed), key kept
    w.sessions = [{ key: "k", feed: feedIn(w, { todo: todoOf("T3") }), terminal: null }];
    w.advance(1000); await w.tick();
    w.sessions = [{ key: "k", feed: feedIn(w, { todo: todoOf("T2") }), terminal: null }];
    w.advance(1000); await w.tick();
    assert.deepEqual(w.lines().map((l) => l.task), [`${DOC_A}#T2`, `${DOC_A}#T3`, `${DOC_B}#T2`], "T2 again (not the run that started in DOC_A): both documents open it, the most recently modified wins");
  } finally { rmTmp(w.dir); }
});

test("sampler: the flow mailboxes (.agents/inbox) are no longer read: msgPendingAck stays 0 and the project is untouched", async () => {
  const w = world();
  try {
    fs.mkdirSync(`${w.project}/.agents/inbox`, { recursive: true });
    const inbox = `${w.project}/.agents/inbox/AGENTE_BE_SQL.md`;
    fs.writeFileSync(inbox, "---\n[2026-03-02T09:00:00Z]\nORQUESTADOR → AGENTE_BE_SQL | T2 | ASIGNACION\nRef: r\nMensaje: m\nNecesito: n\n");
    w.sessions = [{ key: "k", feed: feedIn(w), terminal: { address: "t2" } }];
    await w.tick();
    assert.equal(w.lines()[0].msgPendingAck, 0);
    assert.deepEqual(fs.readdirSync(`${w.project}/.agents/inbox`), ["AGENTE_BE_SQL.md"]);
    assert.ok(!/inbox|mailTexts|ackPending/.test(fs.readFileSync(path.join(mod, "metricas", "capturar.js"), "utf8").replace(/\/\/.*$/gm, "")), "capturar.js has no mailbox code");
    assert.ok(!("ackPending" in D));
  } finally { rmTmp(w.dir); }
});

test("sampler: never under checking(), and no session or no folder writes nothing", async () => {
  const w = world();
  try {
    w.sessions = [{ key: "k", feed: feedIn(w), terminal: null }];
    w.checking = true;
    await w.tick();
    assert.equal(w.lines().length, 0);
    assert.equal(fs.existsSync(path.join(w.appHome, "flujo")), false, "under check nothing is created");
    w.checking = false;
    w.sessions = [];
    await w.tick();
    assert.equal(w.lines().length, 0);
    w.sessions = [{ key: "k", feed: { identity: { sessionId: "nowhere" }, activity: { state: "working" } }, terminal: null }];
    await w.tick();
    assert.equal(w.lines().length, 0, "a feed with no folder has no project");
    w.sessions = [{ key: "k", feed: feed({ identity: { sessionId: "in-home", cwd: w.homeDir, realCwd: w.homeDir }, project: { cwd: w.homeDir } }), terminal: null }];
    w.advance(MIN); await w.tick();
    assert.equal(w.lines().length, 0, "a session working from the home folder has no project: nothing is written (and no file for the home folder)");
    assert.equal(fs.existsSync(path.join(w.appHome, "flujo")), false);
  } finally { rmTmp(w.dir); }
});

test("sampler: a failing write is logged once and never throws; the next tick can try again", async () => {
  const w = world();
  try {
    w.sessions = [{ key: "k", feed: feedIn(w), terminal: null }];
    const ok = globalThis.__host.writeTextFile;
    globalThis.__host.writeTextFile = async () => { throw new Error("disco lleno"); };
    await w.tick();
    assert.equal(w.lines().length, 0);
    assert.equal(w.sampler.logged.size, 1);
    globalThis.__host.writeTextFile = ok;
    w.advance(2000); await w.tick();
    assert.equal(w.lines().length, 1, "a failed sample was not remembered: the retry writes it");
  } finally { rmTmp(w.dir); }
});
