// gentle-unico T3 + T4 + T6 (S4, S6, S7, S10, S12): the Trabajo / Tareas / Cumplimiento tabs (mods/es-inspector/trabajo-tab.js) under node with the host
// stubbed, over a fictitious monorepo in a temp folder: what they load (repos, components, ODD documents, tests, the session's activity), the report
// they build, the task -> compliance link, the «Auditar pruebas» prompt, that every panel draws, and that the flow is gone.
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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gu34-"));
test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ } });
const w = (rel, text) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const fwd = (p) => p.replace(/\\/g, "/");

const PROJECT = fwd(path.join(tmp, "cursos"));
const HERDR = fwd(path.join(tmp, "herdr-home"));
const AGENT = fwd(path.join(tmp, "agent"));
w("cursos/odd/tasks/cursos.md", "# Feature: cursos\n## Specs\n- **S1 Listar.** x\n- **S2 Publicar.** y\n## Tasks\n- [x] T1 [S1] Listar — route: parent — commit: abc1234\n- [ ] T2 [S2] Publicar curso — route: writer\n## Log\n- L1\n");
w("cursos/AGENTS.md", "# reglas\n");
w("cursos/backend/package.json", JSON.stringify({ name: "cursos-api", dependencies: { express: "^5.0.0", pg: "^8.0.0" }, devDependencies: { vitest: "^2.0.0", typescript: "^5.0.0" } }));
w("cursos/backend/tsconfig.json", "{}");
w("cursos/backend/tests/unit/CreateCourse.test.ts", 'import { CreateCourse } from "../../src/courses/application/CreateCourse";\nit("x", () => {});\n');
w("cursos/backend/tests/api/courses.test.ts", 'import request from "supertest";\nimport { app } from "../../src/app";\nit("x", async () => { await request(app).get("/courses"); });\n');
w("cursos/frontend/package.json", JSON.stringify({ name: "cursos-web", dependencies: { vue: "^3.5.0" }, devDependencies: { vite: "^6.0.0" } }));
w("herdr-home/.keep", "");
globalThis.__host = { checking: () => false, appHome: () => HERDR, home: () => tmp, theme: () => ({}), fonts: () => [], agents: () => [], terminals: () => [], panes: () => [], spaces: () => [], focused: () => null, layout: () => null, shared: () => undefined };
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

const { TrabajoTab, TRABAJO_TABS } = await import(url("trabajo-tab.js"));
const { tokens } = await import(url("tokens.js"));
const P = await import(url("auditor", "pruebas.js"));

const makeCx = () => {
  const jobs = [];
  const cx = { notify() {}, spawn: (f) => { jobs.push(f(cx)); }, timer: { after() {} } };
  return { cx, done: () => Promise.all(jobs) };
};
const fresh = () => { const t = new TrabajoTab(); t.root = PROJECT; t.gen = 1; t.st = {}; return t; };
const loaded = async () => { const t = fresh(); const { cx, done } = makeCx(); t.loadProject(cx); await done(); return t; };

const SESSION_ID = "sid-1";
const feed = (extra = {}) => ({
  identity: { sessionId: SESSION_ID, sessionName: "π - Cursos · cursos", agentDir: AGENT, cwd: PROJECT },
  model: { id: "claude-bridge/claude-opus-5-5", effort: "high", profile: { name: "Equipo", tier: "standard" } },
  todo: { items: [{ id: 1, title: "T2 Publicar curso", state: "in_progress" }], progress: { done: 0, total: 1, open: 1 } },
  changes: { files: [{ path: "backend/src/a.ts", status: "modified", added: 1, deleted: 0 }], summary: { files: 1, added: 1, deleted: 0 }, worktrees: [{ root: PROJECT }] },
  agents: { items: [{ id: "a1", name: "gentle-ai-worker", state: "running", spend: { tokens: 10 } }], active: 1, spend: { runs: 1, tokens: 10, cost: 0 } },
  jobs: { running: [{ id: "j1", label: "npm run dev", startedAt: Date.now() - 5000 }], recent: [] },
  stats: { turns: 1, toolCalls: 2, toolErrors: 0, cost: 1, input: 1, output: 1, cacheRead: 1, cacheHitRate: 0.5, durationMs: 1000, models: [] }, cost: { total: 1 },
  activity: { state: "working", phase: "build", phaseLabel: "Implementar" }, permission: { mode: "normal" }, review: null, updatedAt: 1,
  ...extra,
});
const fakeView = (f, extra = {}) => ({ feed: f, live: { byId: new Map() }, busy: null, selected: [], select(id) { this.selected.push(id); }, owner() {}, openDiff() {}, ...extra });

test("the tab ids are the three work tabs; flow tabs are not a thing here", () => {
  assert.deepEqual(TRABAJO_TABS, ["trabajo", "tareas", "cumplimiento"]);
});

test("loadProject: the repo, its components (backend / frontend with their role), ODD documents, AGENTS.md and the OpenSpec check; tests are scanned per component", async () => {
  const t = await loaded();
  const d = t.st.proj.data;
  assert.equal(d.repos.length, 1);
  const repo = d.repos[0];
  assert.deepEqual(repo.comps.map((c) => [c.label, c.role, c.scanning]), [["backend", "backend", false], ["frontend", "frontend", false]]);
  assert.equal(repo.comps[0].path, `${PROJECT}/backend`);
  assert.deepEqual(repo.docs.map((x) => [x.file, x.feature, x.phase]), [["cursos.md", "cursos", "build"]]);
  assert.equal(repo.files.agents, "# reglas\n");
  assert.equal(repo.files.pin, null);
  assert.ok(repo.cumpl && Array.isArray(repo.cumpl.levels));
  const be = repo.comps[0].items.filter((i) => i.group === "Pruebas mínimas");
  assert.deepEqual(be.map((i) => [i.n, i.status]), [[1, "ok"], [2, "fail"], [3, "ok"]]);
  assert.match(be[1].action, /^crea backend\/tests\/integration\/Repositorio\.test\.ts: /);
  const fe = repo.comps[1].items.filter((i) => i.group === "Pruebas mínimas");
  assert.deepEqual(fe.map((i) => i.status), ["fail", "fail", "info"], "a frontend has no API: 3 is not counted");
});

test("update: one report repo -> component with the session group on top; counts roll up; the strip's neutral badges; no flow member anywhere", async () => {
  const t = await loaded();
  t.update({ session: feed(), rdd: { effective: "off" }, members: [{ short: "ORQ", feed: feed() }] });
  const r = t.model.report;
  assert.deepEqual(r.repos.map((x) => x.name), ["cursos"]);
  assert.deepEqual(r.repos[0].comps.map((c) => c.label), ["backend", "frontend"]);
  assert.ok(r.repos[0].groups.some((g) => g.id === "gentle" && g.good.some((i) => i.key === "file:AGENTS.md")));
  assert.ok(r.sesion.bad.some((i) => i.key === "gentle:rdd"), "RDD off is a session warning with its action");
  assert.ok(r.counts.fail >= 3);
  assert.deepEqual(Object.keys(t.badges()), ["trabajo", "tareas", "cumplimiento"]);
  assert.equal(t.badges().tareas[0], "1");
  assert.match(t.badges().cumplimiento[0], /fallan$/);
  assert.ok(!JSON.stringify(t.model.report).includes("ORQ"));
  assert.deepEqual(fresh().badges(), { trabajo: ["", null], tareas: ["", null], cumplimiento: ["", null] }, "no badge before the first update");
});

test("the task -> compliance link: a task's changed files / subagent surfaces give a badge; opening it focuses Cumplimiento on those components and Ver todo clears it", async () => {
  const t = await loaded();
  t.update({ session: feed(), rdd: { effective: "on" } });
  const view = fakeView(feed());
  const row = { id: "T2", touch: { rel: [], abs: [`${PROJECT}/backend/src/a.ts`] } };
  const badge = t.taskBadge(row);
  assert.equal(badge.level, "fail");
  assert.deepEqual(badge.keys.length, 1);
  assert.equal(t.taskBadge({ id: "T1", touch: { rel: [], abs: [] } }), null, "no known folder: no badge");
  const { cx } = makeCx();
  t.openCompliance(view, row, badge, cx);
  assert.deepEqual(view.selected, ["cumplimiento"]);
  assert.equal(t.focus.label, "T2 · backend");
  const c = tokens();
  assert.ok(t.workPanel(c, view, "cumplimiento"), "the focused panel draws");
  t.focus = null;
});

test("Auditar pruebas: the action copies `Usa la skill auditar-pruebas sobre <component path>` and says it was not typed anywhere", async () => {
  const t = await loaded();
  const comp = t.st.proj.data.repos[0].comps[0];
  const a = t.auditarAction(comp);
  assert.equal(a.prompt, `Usa la skill auditar-pruebas sobre ${PROJECT}/backend`);
  assert.equal(a.prompt, P.auditarPrompt(comp.path));
  const copied = [];
  const cx2 = { write_to_clipboard: (x) => copied.push(x), notify() {}, timer: { after() {} } };
  a.onClick(null, cx2);
  assert.deepEqual(copied, [a.prompt]);
  assert.match(t.toast, /no se escribe solo/);
});

test("ACTIVIDAD: the tail of the session's own pi file (<agentDir>/sessions/--<cwd>--/<time>_<id>.jsonl) becomes the latest tool calls; no file is «none», never invented", async () => {
  const enc = `--${PROJECT.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
  const e = (n, name, args) => JSON.stringify({ type: "message", timestamp: `2026-01-01T10:00:0${n}.000Z`, message: { role: "assistant", content: [{ type: "toolCall", id: `c${n}`, name, arguments: args }] } });
  w(`agent/sessions/${enc}/2026-01-01T10-00-00-000Z_${SESSION_ID}.jsonl`, [e(1, "read", { path: `${PROJECT}/backend/src/courses/Courses.ts` }), e(2, "grep", { pattern: "CourseRepository" }), e(3, "mcp__linear__get_issue", { id: "CRS-142" })].join("\n") + "\n");
  const t = fresh();
  t.update({ session: feed(), rdd: null });
  const { cx, done } = makeCx();
  t.syncActivity(cx);
  await done();
  assert.equal(t.act.state, "");
  assert.deepEqual(t.act.lines.map((l) => l.text), ["linear get_issue CRS-142", 'Grep "CourseRepository"', "Read backend/src/courses/Courses.ts"]);
  const other = fresh();
  other.update({ session: feed({ identity: { sessionId: "nope", agentDir: AGENT, cwd: PROJECT } }), rdd: null });
  const m2 = makeCx();
  other.syncActivity(m2.cx);
  await m2.done();
  assert.equal(other.act.lines, null);
  assert.equal(other.act.state, "none");
  const bad = fresh();
  bad.update({ session: feed({ identity: { sessionId: "../x", agentDir: AGENT } }), rdd: null });
  bad.syncActivity(makeCx().cx);
  assert.equal(bad.act, null, "an unsafe session id reads nothing");
});

test("every panel draws: with a session, with none, with no project; the filters and the fold control only change this tab's state", async () => {
  const t = await loaded();
  const c = tokens();
  const f = feed();
  const view = fakeView(f);
  t.update({ session: f, rdd: { effective: "on" } });
  for (const tab of TRABAJO_TABS) assert.ok(t.workPanel(c, view, tab), `session ${tab}`);
  for (const id of ["all", "pending", "active", "done"]) { t.filter = id; assert.ok(t.workPanel(c, view, "tareas"), `filter ${id}`); }
  t.okOpen.add("gentle");
  assert.ok(t.workPanel(c, view, "cumplimiento"));
  assert.ok(t.workPanel(c, fakeView(null), "trabajo"), "no session in this tab");
  t.update({ session: null, rdd: null });
  for (const tab of TRABAJO_TABS) assert.ok(t.workPanel(c, fakeView(null), tab), `no session ${tab}`);
  const nop = new TrabajoTab();
  nop.update({});
  for (const tab of TRABAJO_TABS) assert.ok(nop.workPanel(c, view, tab), `no project ${tab}`);
});

test("the flow is gone from the tabs: no ORQ / BE / FE, no flow chips, no mailbox or ACK; the slow refresh and the commands still work", () => {
  const src = fs.readFileSync(path.join(mod, "trabajo-tab.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/ORQ|AGENTE_BE|AGENTE_FE|flowInfo|flowBar|flowRow|inbox|mensajes|ACK\b|INTEGRATIONS|flujo-msg/.test(src));
  const t = fresh();
  assert.equal(typeof t.refreshSlow, "function");
  assert.equal(typeof t.syncActivity, "function", "main.js calls syncActivity");
  assert.equal(t.syncInbox, undefined, "the flow-era alias syncInbox is gone");
});

test("the tabs only read: nothing is written, no network, no env or credential file, no organisation named; the only process is `tail` on the session file", () => {
  const src = fs.readFileSync(path.join(mod, "trabajo-tab.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/writeFile|writeTextFile|mkdir|unlink|\bfetch\(/.test(src));
  const execs = src.match(/(?<![.\w])exec\(/g) ?? [];
  assert.equal(execs.length, 1);
  assert.match(src, /exec\("tail", \["-c"/);
  assert.ok(!/auth\.json|_authToken|NPM_TOKEN|Authorization/i.test(src));
  assert.ok(!new RegExp("\\." + "env").test(src));
  assert.ok(!new RegExp(["ran" + "co", "ran" + "cagua", "exporta" + "dora", "estima" + "ciones"].join("|"), "i").test(src));
});

test("servers-section.js: no «Iniciar flujo» button and no run of es-tabs.flujo; a neutral hint says the session starts the servers", () => {
  const src = fs.readFileSync(path.join(mod, "servers-section.js"), "utf8");
  assert.ok(!/Iniciar flujo|iniciar-flujo|es-tabs\.flujo|orquestador|AGENTE_/i.test(src.replace(/\/\/.*$/gm, "")));
  assert.match(src, /SERVERS_HINT = "Los servidores los inicia la sesión de Gentle Shell/);
});
