// gentle-unico T10c (S4, S6, S14): the Workers and Todos tabs under node with the host stubbed: the selection record written by a click, count(), that every
// panel draws (with a session, with none, with no project), «Abrir terminal» without a Herdr terminal, the OpenSpec reader and the files of a task.
// Run:  node --test flujo/tests/trabajo/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector");
const url = (...p) => pathToFileURL(path.join(mod, ...p)).href;
installHostStubs();

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "t10c-"));
test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ } });
const w = (rel, text) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const fwd = (p) => p.replace(/\\/g, "/");
const PROJECT = fwd(path.join(tmp, "cursos"));
w("cursos/odd/tasks/cursos.md", "# Feature: cursos\n## Specs\n- **S1 Listar.** x\n- **S2 Publicar.** y\n## Tasks\n- [x] T1 [S1] Listar — route: parent\n- [ ] T2 [S2] Publicar curso — route: writer\n## Log\n- L1\n");
w("cursos/backend/package.json", JSON.stringify({ name: "api", dependencies: { express: "^5.0.0" }, devDependencies: { vitest: "^2.0.0" } }));
w("cursos/openspec/changes/t2-publicar/proposal.md", "# p\n");
w("cursos/openspec/changes/t2-publicar/design.md", "# d\n");
w("cursos/openspec/changes/archive/2025-t1-listar/tasks.md", "Spec: odd/tasks/cursos.md, T1\n");

const store = new Map();
globalThis.__host = {
  checking: () => false, appHome: () => fwd(path.join(tmp, "home")), home: () => tmp, theme: () => ({}), fonts: () => [], agents: () => [], terminals: () => [], panes: () => [], spaces: () => [], focused: () => null, layout: () => null,
  shared: (k) => store.get(k), setShared: (k, v) => { store.set(k, v); return null; }, run: () => null,
};
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

const { WorkersTab } = await import(url("workers-tab.js"));
const { TodosTab, readChanges, taskFiles } = await import(url("todos-tab.js"));
const { TrabajoTab } = await import(url("trabajo-tab.js"));
const SEL = "es-inspector.seleccion";
const makeCx = () => { const jobs = []; const cx = { notify() {}, spawn: (f) => { jobs.push(f(cx)); }, timer: { after() {} } }; return { cx, done: () => Promise.all(jobs) }; };

const PROMPT = "Spec: odd/tasks/cursos.md, T2. Trabaja en la rama feat/T2-publicar. ## Allowed edit surfaces - backend/src/**";
const feed = () => ({
  identity: { sessionId: "s1", agentDir: path.join(tmp, "agent"), cwd: PROJECT },
  agents: { items: [{ id: "a1", name: "gentle-ai-worker", state: "running" }, { id: "a2", name: "gentle-ai-explore", state: "done" }], active: 1 },
  jobs: { running: [{ id: "j1", label: "npm run dev", startedAt: Date.now() - 4000 }], recent: [] },
  todo: { items: [{ id: 1, title: "T2 Publicar curso", state: "in_progress" }] }, changes: { files: [], worktrees: [{ root: PROJECT }] },
});
const live = () => ({ byId: new Map([["a1", { meta: { label: "Publicar", full: PROMPT, since: Date.now() - 9000 }, view: { tool: { name: "Edit", arg: "backend/src/CursoController.cs" }, thought: [] }, msgs: [] }]]) });

test("WorkersTab: count() = running subagents + jobs; none without a session", () => {
  const t = new WorkersTab({ feed: feed(), live: live() });
  assert.equal(t.count(), 2);
  assert.equal(new WorkersTab({ feed: null }).count(), 0);
  assert.equal(new WorkersTab().count(), 0);
});

test("WorkersTab: clicking a worker writes es-inspector.seleccion = { worker, branch, task } exactly; clicking it again clears it", () => {
  store.clear();
  const t = new WorkersTab({ feed: feed(), live: live() });
  const row = t.model().agents.rows[0];
  assert.deepEqual([row.name, row.action], ["Publicar", "Editando CursoController.cs"]);
  t.selectWorker(row, makeCx().cx);
  assert.deepEqual(store.get(SEL), { worker: "Publicar", branch: "feat/T2-publicar", task: "T2" });
  assert.equal(t.model().agents.rows[0].selected, true);
  t.selectWorker(t.model().agents.rows[0], makeCx().cx);
  assert.equal(store.get(SEL), null);
  t.selectWorker(row, makeCx().cx);
  t.clearSelection(makeCx().cx);
  assert.equal(store.get(SEL), null);
});

test("WorkersTab: «Abrir terminal» without a Herdr terminal and without a known session file says so (no inline block, no window); a host opener wins (the window itself: peek.test.mjs)", () => {
  const t = new WorkersTab({ feed: feed(), live: live() });
  const row = t.model().agents.rows[0];
  assert.equal(t.openTerminal(row, makeCx().cx), "none");
  assert.equal(t.terminal, undefined, "no inline output any more");
  const seen = [];
  const h = new WorkersTab({ feed: feed(), live: live(), openAgentTerminal: (r) => seen.push(r.id) });
  assert.equal(h.openTerminal(row, makeCx().cx), "host");
  assert.deepEqual(seen, ["a1"]);
});

test("WorkersTab.render draws with a session (sections folded and open, a selection, the terminal output) and with none", () => {
  store.clear();
  const t = new WorkersTab({ feed: feed(), live: live(), work: new TrabajoTab() });
  const { cx } = makeCx();
  assert.ok(t.render(cx));
  for (const id of ["finalizados", "actividad"]) t.open.add(id);
  t.selectWorker(t.model().agents.rows[0], cx);
  assert.ok(t.render(cx));
  assert.ok(new WorkersTab({ feed: null }).render(cx));
});

const loadedWork = async () => {
  const t = new TrabajoTab();
  t.root = PROJECT; t.gen = 1; t.st = {};
  const { cx, done } = makeCx();
  t.loadProject(cx);
  await done();
  t.update({ session: feed() });
  return t;
};

test("TodosTab: count() = done/total of the plan; rows, chips and the worker link come from the loaded project; the selection filters", async () => {
  store.clear();
  const work = await loadedWork();
  const t = new TodosTab({ feed: feed(), live: live(), work });
  assert.equal(t.count(), "1/2");
  const m = t.model();
  assert.deepEqual(m.todos.rows.map((r) => [r.id, r.state, r.chip.text, r.workers.length]), [["T1", "done", "ODD: hecha", 0], ["T2", "active", "ODD: en curso", 1]]);
  store.set(SEL, { worker: "Publicar", branch: null, task: null });
  assert.deepEqual(t.model().todos.rows.map((r) => r.id), ["T2"]);
  store.set(SEL, { worker: null, branch: null, task: "T1" });
  assert.deepEqual(t.model().todos.rows.map((r) => r.id), ["T1"]);
  store.clear();
  t.filter = "done";
  assert.deepEqual(t.model().todos.rows.map((r) => r.id), ["T1"]);
});

test("TodosTab: openWorkers writes the selection {worker, task} and opens Workers; OpenSpec changes feed the chips; expanding a task loads its CODELY checklist", async () => {
  store.clear();
  const work = await loadedWork();
  const shownTabs = [];
  const t = new TodosTab({ feed: feed(), live: live(), work, select: (id) => shownTabs.push(id) });
  const row = t.model().todos.rows.find((r) => r.id === "T2");
  t.openWorkers(row, makeCx().cx);
  assert.deepEqual(store.get(SEL), { worker: "Publicar", branch: null, task: "T2" });
  assert.deepEqual(shownTabs, ["workers"]);
  const c1 = makeCx();
  t.syncChanges(c1.cx, t.model().repos);
  await c1.done();
  store.clear(); // openWorkers' selection (task T2) would filter the rows
  const chips = Object.fromEntries(t.model().todos.rows.map((r) => [r.id, r.chip.text]));
  assert.deepEqual(chips, { T1: "OpenSpec: archive", T2: "OpenSpec: design" });
  const c2 = makeCx();
  t.toggleRow(row, t.model().repos[0], t.model().comps, c2.cx);
  assert.equal(t.codely.get(row.key).state, "loading");
  await c2.done();
  const res = t.codely.get(row.key).result;
  assert.equal(res.total, 4);
  assert.ok(res.items.every((i) => i.known === false || typeof i.ok === "boolean"));
  t.toggleRow(row, t.model().repos[0], t.model().comps, makeCx().cx);
  assert.equal(t.openRows.has(row.key), false);
});

test("TodosTab.render draws: loaded project (open row, filters, selection, doc menu), no project; without a host work it owns a TrabajoTab", async () => {
  store.clear();
  const work = await loadedWork();
  const t = new TodosTab({ feed: feed(), live: live(), work });
  const { cx } = makeCx();
  const row = t.model().todos.rows[1];
  t.openRows.add(row.key);
  t.codely.set(row.key, { state: "done", result: { items: [{ id: "names", label: "Nombres expresivos", ok: true, known: true, tip: "x" }], score: 1, total: 4 } });
  t.docMenu = true;
  store.set(SEL, { worker: "Publicar", branch: null, task: "T2" });
  for (const f of ["all", "pending", "active", "done"]) { t.filter = f; assert.ok(t.render(cx), f); }
  assert.ok(new TodosTab({ feed: null, work: new TrabajoTab() }).render(cx));
  const lone = new TodosTab({ feed: feed() });
  assert.ok(lone.render(cx));
  assert.ok(lone.own);
});

test("readChanges: live and archived openspec changes with their files and the proposal / tasks text; none without the folder", async () => {
  const r = await readChanges(PROJECT);
  assert.deepEqual(r.map((c) => [c.name, c.archived, c.files.slice().sort()]), [["t2-publicar", false, ["design.md", "proposal.md"]], ["2025-t1-listar", true, ["tasks.md"]]]);
  assert.match(r[1].text, /odd\/tasks\/cursos\.md, T1/);
  assert.deepEqual(await readChanges(path.join(tmp, "nada")), []);
});

test("taskFiles: the session's changed files for its own task, else the files its commit lists (injected runner); none known -> files null; failures are swallowed", async () => {
  const read = async (p) => `text of ${p}`;
  const own = await taskFiles({ touch: { abs: ["C:/w/a/Foo.cs", "C:/w/a/readme.md"] }, commit: null, root: "C:/w/a", read });
  assert.deepEqual(own.files, [{ path: "C:/w/a/Foo.cs", text: "text of C:/w/a/Foo.cs" }, { path: "C:/w/a/readme.md", text: null }]);
  const HASH = "c0ffee1";
  const calls = [];
  const listed = await taskFiles({ touch: { abs: [] }, commit: { hash: HASH }, root: "C:/w/a", read, run: async (cmd, args) => { calls.push([cmd, ...args]); return { code: 0, stdout: "src/A.ts\n\nsrc/B.ts\n" }; } });
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes(HASH) && calls[0].includes("--name-only") && calls[0].includes("C:/w/a"), "one read-only listing of the commit's files");
  assert.deepEqual(listed.abs, ["C:/w/a/src/A.ts", "C:/w/a/src/B.ts"]);
  assert.equal((await taskFiles({ touch: { abs: [] }, commit: null, root: "C:/w/a", read })).files, null);
  assert.equal((await taskFiles({ touch: { abs: [] }, commit: { hash: HASH }, root: "C:/w/a", read, run: async () => { throw new Error("sin git"); } })).files, null);
});

test("TodosTab (S15b): the doc chosen in the dropdown is remembered per session; another session starts from its own default", async () => {
  store.clear();
  const work = await loadedWork();
  const f1 = { ...feed(), identity: { ...feed().identity, sessionId: "s1" } };
  const host = { feed: f1, live: live(), work };
  const t = new TodosTab(host);
  assert.equal(t.model().todos.doc.file, "cursos.md");
  t.docFile = "cursos.md";
  host.feed = { ...f1, identity: { ...f1.identity, sessionId: "s2" } };
  assert.equal(t.docFile, null, "a new session has no manual choice");
  t.docFile = "otro.md";
  host.feed = f1;
  assert.equal(t.docFile, "cursos.md", "back on the first session: its own choice");
  host.feed = { ...f1, identity: { ...f1.identity, sessionId: "s2" } };
  assert.equal(t.docFile, "otro.md");
});

test("TodosTab (S15b): a task that touches no code component shows `Codely: no aplica` and no 0/4; the render draws it", async () => {
  store.clear();
  const work = await loadedWork();
  const t = new TodosTab({ feed: feed(), live: live(), work });
  const row = t.model().todos.rows[1];
  t.openRows.add(row.key);
  t.codely.set(row.key, { state: "done", result: { applies: false, items: [], score: 0, total: 4 } });
  const { cx } = makeCx();
  assert.ok(t.render(cx));
  assert.equal(t.codelyText(t.codely.get(row.key)), "Codely: no aplica");
  assert.equal(t.codelyText({ state: "done", result: { applies: true, items: [], score: 2, total: 4 } }), "2/4");
  assert.equal(t.codelyText({ state: "loading", result: null }), "…");
});

test("TodosTab (S15b): a session with to-dos but no project/document lists them (never 0/0, never «Sin proyecto»); count() is the session's d/t", async () => {
  store.clear();
  const f = { identity: { sessionId: "s9", agentDir: path.join(tmp, "agent"), cwd: tmp }, agents: { items: [] }, jobs: { running: [], recent: [] }, changes: { files: [], worktrees: [] },
    todo: { items: [{ id: 1, title: "T20 BE concurrencia", state: "in_progress" }, { id: 2, title: "Nivel 2: bundle", state: "blocked", note: "falta acceso" }, { id: 3, title: "Hecha", state: "done" }], progress: { done: 1, total: 3 } } };
  const t = new TodosTab({ feed: f, live: { byId: new Map() } });
  assert.equal(t.count(), "1/3");
  const m = t.model();
  assert.deepEqual(m.todos.session.rows.map((r) => [r.id, r.state]), [["T20", "active"], ["·", "blocked"], ["·", "done"]]);
  const { cx } = makeCx();
  for (const fl of ["all", "pending", "active", "done"]) { t.filter = fl; assert.ok(t.render(cx), fl); }
  const withDoc = new TodosTab({ feed: feed(), live: live(), work: await loadedWork() });
  assert.ok(withDoc.render(cx));
  assert.ok(withDoc.sessionRowView({ muted: "#888", text: "#fff", line: "#222", warn: "#fa0" }, { key: "sesion|1", id: "·", title: "x", state: "blocked", done: false, glyph: "⊘", note: "n" }));
});
