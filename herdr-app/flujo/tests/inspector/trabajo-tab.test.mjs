// RB-12g (S5) / gentle-unico T3 + T4: the Trabajo / Tareas / Cumplimiento tabs (mods/es-inspector/trabajo-tab.js) under node with the host stubbed:
// what they read from the project and the Herdr home (ODD documents, AGENTS.md, the profile pin, the local rule pack), the compliance model they build
// (one verdict, Gentle Shell first, RDD group), the strip's neutral badges and that every panel draws. One session: there is no flow, no mailbox.
// More cases (components, tests, activity, tasks): flujo/tests/trabajo/. Run:  node --test flujo/tests/inspector/        (from the Herdr home)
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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "trabajo-"));
test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ } });
const w = (rel, text) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const fwd = (p) => p.replace(/\\/g, "/");

const PROJECT = fwd(path.join(tmp, "demo-app"));
const HERDR = fwd(path.join(tmp, "herdr-home"));
w("demo-app/odd/tasks/demo.md", "# Feature: demo\n## Specs\n- **S1 Uno.** x\n- **S2 Dos.** y\n## Tasks\n- [x] T1 [S1] a — route: parent — commit: abc1234\n- [ ] T2 [S1] b — route: writer\n## Log\n- L1\n");
w("demo-app/odd/tasks/notes.txt", "not markdown");
w("demo-app/AGENTS.md", "# reglas\n");
w("demo-app/package.json", JSON.stringify({ name: "demo-app", dependencies: { express: "^5.0.0" } }));
w("herdr-home/.keep", "");
globalThis.__host = { checking: () => false, appHome: () => HERDR, home: () => tmp, theme: () => ({}), fonts: () => [], agents: () => [], terminals: () => [], panes: () => [], spaces: () => [], focused: () => null, layout: () => null, shared: () => undefined };
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

const { TrabajoTab, TRABAJO_TABS } = await import(url("trabajo-tab.js"));
const Main = await import(url("main.js"));
const S = await import(url("trabajo", "sesion.js"));

const runLoads = async (tab, ...names) => {
  const jobs = [];
  const cx = { notify() {}, spawn: (f) => { jobs.push(f(cx)); }, timer: { after() {} } };
  for (const n of names.length ? names : ["loadProject"]) tab[n](cx);
  await Promise.all(jobs);
};
const fresh = () => { const t = new TrabajoTab(); t.root = PROJECT; t.gen = 1; t.st = {}; return t; };
const repo0 = (t) => t.st.proj.data.repos[0];

test("the tab ids of the work tabs; the rejected Auditor tab is gone and the old tab ids still resolve (T10: they land on the new tabs)", () => {
  assert.deepEqual(TRABAJO_TABS, ["trabajo", "tareas", "cumplimiento"]);
  assert.equal(fs.existsSync(path.join(mod, "auditor-tab.js")), false, "the merged Auditor tab is removed");
  assert.deepEqual(Main.TABS.map((t) => t.id), ["changes", "workers", "todos", "auditorias", "servidores", "proyecto"]);
  const map = { auditor: "auditorias", todo: "todos", agents: "workers", agentes: "workers", jobs: "workers", trabajos: "workers", review: "todos", revision: "todos", cumplimiento: "todos", tareas: "todos", trabajo: "workers" };
  for (const [old, now] of Object.entries(map)) assert.equal(Main.tabFrom(old), now, old);
  assert.equal(Main.tabFrom("nope"), "changes");
});

test("loadProject reads the repo's ODD documents, AGENTS.md and the profile pin (missing = null), under the project root only", async () => {
  const t = fresh();
  await runLoads(t);
  assert.equal(t.st.proj.loading, false);
  const r = repo0(t);
  assert.deepEqual(r.docs.map((d) => [d.file, d.feature, d.phase]), [["demo.md", "demo", "build"]], "only *.md under odd/tasks");
  assert.deepEqual(r.docs[0].allTasks.map((k) => [k.id, k.commit]), [["T1", "abc1234"], ["T2", ""]]);
  assert.equal(r.files.agents, "# reglas\n");
  assert.equal(r.files.pin, null);
  assert.deepEqual(r.rules, { state: "none" }, "no local rule pack: `sin paquete local`");
});

test("there is no mailbox any more: no loadInbox, no messages, the Trabajo badge is empty", async () => {
  const t = fresh();
  assert.equal(t.loadInbox, undefined);
  assert.equal(t.messagesOf, undefined);
  t.update({ session: null, rdd: null });
  assert.deepEqual(t.badges().trabajo, ["", null]);
});

test("a local rule pack is loaded from the Herdr home and evaluated against each repo; a broken one is reported, not thrown", async () => {
  w("herdr-home/flujo/auditor-reglas.local.json", JSON.stringify({ nombre: "Pack demo", reglas: [
    { id: "agents", titulo: "AGENTS.md existe", tipo: "existe", ruta: "AGENTS.md" },
    { id: "docker", titulo: "Dockerfile", tipo: "existe", ruta: "Dockerfile", accion: "crea Dockerfile" },
    { id: "bad", tipo: "existe", ruta: "../x" },
  ] }));
  const t = fresh();
  await runLoads(t);
  const r = repo0(t).rules;
  assert.equal(r.state, "ok");
  assert.deepEqual(r.items.map((i) => [i.key, i.status, i.action]), [["reglas:agents", "ok", null], ["reglas:docker", "warn", "crea Dockerfile"]]);
  t.update({ session: null, rdd: null });
  const keys = t.model.repos[0].items.map((i) => i.key);
  assert.ok(keys.includes("reglas:docker") && keys.includes("reglas:ignoradas"));
  assert.equal(t.model.repos[0].items.find((i) => i.key === "reglas:ignoradas").action, "corrige en flujo/auditor-reglas.local.json la regla «bad»: ruta con «..»");
  w("herdr-home/flujo/auditor-reglas.local.json", "{oops");
  const b = fresh();
  await runLoads(b);
  assert.deepEqual(repo0(b).rules, { state: "error", error: "no es JSON válido" });
  b.update({ session: null, rdd: null });
  assert.equal(b.model.repos[0].items.find((i) => i.key === "reglas:paquete").status, "warn");
  fs.rmSync(path.join(tmp, "herdr-home", "flujo"), { recursive: true, force: true });
});

test("a load that finishes after the project changed is dropped (generation check)", async () => {
  const t = fresh();
  const jobs = [];
  const cx = { notify() {}, spawn: (f) => { jobs.push(f(cx)); }, timer: { after() {} } };
  t.loadProject(cx);
  t.gen++;
  await Promise.all(jobs);
  assert.equal(t.st.proj.loading, true, "the stale answer did not replace the state");
  assert.equal(t.st.proj.data, undefined);
});

const feedOf = (mode, profile = "Flujo", extra = {}) => ({ model: { id: "m", profile: { name: profile, tier: "standard" } }, permission: { mode }, profiles: { active: profile }, review: null, ...extra });

test("update: ONE verdict over OpenSpec + ODD + RDD + Gentle Shell + local rules; AGENTS.md is reported once per repo, under the Gentle Shell standard; the strip's counters", async () => {
  const t = fresh();
  await runLoads(t);
  t.update({ session: feedOf("super-yolo", "default"), rdd: { effective: "off" } });
  const v = t.model.verdict;
  assert.equal(v.level, "fail", "the OpenSpec base level is missing in the fixture");
  const r = t.model.repos[0];
  const agents = r.items.filter((i) => i.key === "file:AGENTS.md");
  assert.equal(agents.length, 1);
  assert.equal(agents[0].group, "Gentle Shell", "the Gentle Shell standard owns AGENTS.md (it is read from the project)");
  assert.equal(agents[0].status, "ok");
  assert.ok(t.model.sesionItems.some((i) => i.key === "gentle:rdd" && i.group === "RDD" && i.status === "warn"));
  assert.deepEqual(t.model.sesionItems.filter((i) => i.key === "gentle:perfil:sesion").map((i) => i.status), ["warn"], "a lone session is told, not failed, about the profile");
  assert.ok(v.items.slice(0, v.fails + v.warns).every((i) => i.status === "fail" || i.status === "warn"), "failing items come first");
  assert.ok(v.failing.every((i) => i.action), "every failing item has its exact action");
  assert.ok(/fallan$|avisos$/.test(t.badges().cumplimiento[0]));
  assert.equal(t.badges().tareas[0], "1", "open tasks of the active document");
  assert.deepEqual(fresh().badges(), { trabajo: ["", null], tareas: ["", null], cumplimiento: ["", null] }, "no badge before the first update");
  const none = new TrabajoTab();
  none.update({});
  assert.equal(none.model.verdict.level, "none", "no project, no session: only uncounted notes (Sin datos)");
});

test("every panel draws (single session, no session, no project) under the stubbed host", async () => {
  const t = fresh();
  await runLoads(t);
  const view = new Main.default();
  view.live = new (await import(url("live.js"))).LiveAgents();
  const { tokens } = await import(url("tokens.js"));
  const c = tokens();
  const feed = { activity: { state: "working" }, todo: { items: [{ id: 1, title: "T2 algo", state: "in_progress", note: "razón" }, { id: 2, title: "T1 listo", state: "done" }], progress: { done: 1, total: 2 } }, agents: { items: [{ id: "a1", name: "gentle-ai-explore", state: "running", spend: { tokens: 10 } }], active: 1, spend: { runs: 1, tokens: 10, cost: 0 } }, jobs: { running: [], recent: [] }, review: null, changes: { files: [{ path: "a/b.cs", status: "modified", added: 1, deleted: 0 }], summary: { files: 1, added: 1, deleted: 0 }, worktrees: [{ root: PROJECT }] }, stats: { turns: 1, toolCalls: 2, toolErrors: 1, cost: 1, input: 1, output: 1, cacheRead: 1, cacheHitRate: 0.5, durationMs: 1000, models: [] }, cost: { total: 1 }, ...feedOf("normal") };
  view.feed = feed;
  t.update({ session: feed, rdd: { effective: "on" } });
  for (const tab of TRABAJO_TABS) assert.ok(t.workPanel(c, view, tab), `single ${tab}`);
  t.okOpen.add("gentle");
  for (const f of ["pending", "active", "done", "all"]) { t.filter = f; assert.ok(t.workPanel(c, view, "tareas"), `filter ${f}`); }
  view.feed = null;
  t.update({ session: null, rdd: null });
  for (const tab of TRABAJO_TABS) assert.ok(t.workPanel(c, view, tab), `no session ${tab}`);
  const nop = new TrabajoTab();
  nop.update({});
  for (const tab of TRABAJO_TABS) assert.ok(nop.workPanel(c, view, tab), `no project ${tab}`);
});

test("the fold control and a block header only change this tab's own state: ACTIVIDAD and TODOS are open at first", () => {
  const t = fresh();
  assert.deepEqual([...t.fold.open].sort(), ["actividad", "todos"]);
  t.fold = S.foldToggle(t.fold, "stats");
  assert.ok(t.fold.open.has("stats"));
  t.fold = S.foldAll(t.fold);
  assert.equal(t.fold.open.size, 0);
});

test("the tabs only read the project, the Herdr home and the session's file: no write, no network, no env or credential file, no organisation named; the only process is `tail`", () => {
  const src = fs.readFileSync(path.join(mod, "trabajo-tab.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/writeFile|writeTextFile|mkdir|unlink|\bfetch\(/.test(src));
  assert.deepEqual(src.match(/(?<![.\w])exec\(\s*"[a-z]+"/g), ['exec("tail"']);
  assert.ok(!/auth\.json|_authToken|NPM_TOKEN|Authorization/i.test(src));
  assert.ok(!new RegExp("\\." + "env").test(src));
  assert.ok(!new RegExp(["ran" + "co", "ran" + "cagua", "exporta" + "dora", "estima" + "ciones"].join("|"), "i").test(src));
});

test("the inspector's badges come from each tab's count() (T10); the old counts() is gone", () => {
  const v = new Main.default();
  assert.equal(typeof v.counts, "undefined");
  assert.equal(typeof v.tabBadges, "function");
});
