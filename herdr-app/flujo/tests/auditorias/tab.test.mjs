// gentle-unico T10d: behaviour of the Auditorías tab (mods/es-inspector/auditorias-tab.js) under node with the host stubbed: what it reads, the
// badge, the copied prompts (never typed anywhere), the scope menu, opening a report and the empty state.
// Run:  node --test flujo/tests/auditorias/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector");
installHostStubs();

const execs = [];
const runs = [];
const world = { shared: undefined, editor: 0, hc: { code: 0, stdout: '{"address":"t5"}', stderr: "" } };
const hcCalls = [];
const exec = async (cmd, args, o = {}) => {
  execs.push({ cmd, args, cwd: o.cwd });
  if (cmd === "git") return { code: 0, stdout: "feat/T18-pedidos\n", stderr: "" };
  if (cmd === "code") return { code: world.editor, stdout: "", stderr: world.editor ? "no existe code" : "" };
  return { code: 1, stdout: "", stderr: "x" };
};
globalThis.__host = { checking: () => false, appHome: () => "C:/home/herdr", home: () => "C:/Users/u", theme: () => ({}), fonts: () => [], settings: () => ({}), shared: (k) => (k === "es-inspector.seleccion" ? world.shared : undefined), exec, run: (n, a) => runs.push([n, a]), hc: async (a) => { hcCalls.push(a); return world.hc; } };
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

const { AuditoriasTab, STALE_MS, SELECTION_KEY } = await import(pathToFileURL(path.join(mod, "auditorias-tab.js")).href);

const pending = [];
const mkcx = () => {
  const cx = { notified: 0, clip: [], timers: [], notify() { cx.notified++; }, spawn(f) { pending.push(f(cx)); }, write_to_clipboard(t) { cx.clip.push(t); }, timer: { after(ms, f) { cx.timers.push([ms, f]); } } };
  return cx;
};
const settle = async () => { while (pending.length) await pending.shift(); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "au-tab-"));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const withReports = path.join(tmp, "proj", "main");
const without = path.join(tmp, "vacio", "main");
fs.mkdirSync(path.join(withReports, "agentes", "auditorias"), { recursive: true });
fs.mkdirSync(without, { recursive: true });
for (const f of ["backend_001_20261110.md", "cerrado_002_20261111.md", "sintabla_003_20261112.md"]) fs.copyFileSync(path.join(here, "fixtures", f), path.join(withReports, "agentes", "auditorias", f));

const make = (root) => { const host = { root }; return { host, tab: new AuditoriasTab(host) }; };

test("render reads the repo's agentes/auditorias/ once; the badge counts reports with pending findings; a second render within STALE_MS reads nothing", async () => {
  const { tab } = make(withReports);
  const cx = mkcx();
  assert.equal(tab.count(), 0, "nothing read yet");
  tab.render(cx);
  await settle();
  assert.deepEqual(tab.data.reports.map((r) => [r.file, r.status]), [["sintabla_003_20261112.md", "unknown"], ["cerrado_002_20261111.md", "closed"], ["backend_001_20261110.md", "pending"]]);
  assert.equal(tab.count(), 1);
  assert.equal(tab.branch, "feat/T18-pedidos");
  const gits = execs.length;
  tab.render(cx);
  await settle();
  assert.equal(execs.length, gits, "no re-read");
  assert.equal(cx.timers.length, 0, "no timer: it reads on render");
  tab.loadedAt -= STALE_MS + 1;
  tab.render(cx);
  await settle();
  assert.ok(execs.length > gits, "a render of a stale tab reads again");
});

test("a project without agentes/auditorias/ shows the empty state and keeps working (Auditar copies)", async () => {
  const { tab } = make(without);
  const cx = mkcx();
  tab.render(cx);
  await settle();
  assert.deepEqual([tab.data.reports.length, tab.data.folders[0].exists, tab.count()], [0, false, 0]);
  tab.render(cx);
  tab.copyAudit(cx);
  assert.match(cx.clip[0], /skill auditor/);
  assert.match(cx.clip[0], /el proyecto|todo el proyecto/);
});

test("without a project nothing is read and render does not fail", () => {
  const { tab } = make("");
  const cx = mkcx();
  const before = execs.length;
  tab.render(cx);
  assert.equal(execs.length, before);
  assert.equal(tab.count(), 0);
});

test("changing the project drops the old reports and reads the new folder", async () => {
  const { host, tab } = make(withReports);
  const cx = mkcx();
  tab.render(cx);
  await settle();
  assert.equal(tab.data.reports.length, 3);
  host.root = () => without;
  tab.render(cx);
  assert.equal(tab.data.reports.length, 0, "stale reports are gone at once");
  await settle();
  assert.equal(tab.data.folders[0].exists, false);
});

test("Auditar and Revisar COPY the prompt with the chosen scope and say so; nothing is run or typed", async () => {
  const { tab } = make(withReports);
  const cx = mkcx();
  tab.render(cx);
  await settle();
  runs.length = 0;
  const before = execs.length;
  tab.copyAudit(cx);
  assert.match(cx.clip[0], /skill auditor \(\/skill auditor\)/);
  assert.match(cx.clip[0], /todo el proyecto/);
  assert.match(tab.toast, /Prompt del auditor copiado \(Proyecto completo\)/);
  tab.copyReview(cx);
  assert.match(cx.clip[1], /skill revisor \(\/skill revisor\)/);
  assert.match(cx.clip[1], /agentes\/auditorias\/backend_001_20261110\.md/, "the newest report with pending findings");
  assert.match(tab.toast, /Prompt del revisor copiado \(backend_001_20261110\.md\)/);
  assert.deepEqual([runs.length, execs.length - before], [0, 0]);
});

test("scope menu: worker diff comes from the shared selection and falls back to the project when it goes away; the branch comes from git", async () => {
  const { tab } = make(withReports);
  const cx = mkcx();
  world.shared = undefined;
  tab.render(cx);
  await settle();
  assert.equal(SELECTION_KEY, "es-inspector.seleccion");
  assert.equal(tab.scopes().find((s) => s.id === "worker").disabled, true);
  tab.pickScope("worker", cx);
  assert.equal(tab.scope().id, "project", "a disabled scope cannot be picked");
  world.shared = { worker: "worker-3", branch: "feat/T18", worktree: "C:/w/3" };
  tab.toggleScope(cx);
  assert.equal(tab.scopeOpen, true);
  tab.pickScope("worker", cx);
  assert.equal(tab.scopeOpen, false);
  assert.equal(tab.scope().label, "diff worker-3");
  tab.copyAudit(cx);
  assert.match(cx.clip.at(-1), /solo el diff del worker worker-3 \(rama feat\/T18\) en C:\/w\/3/);
  world.shared = undefined;
  assert.equal(tab.scope().id, "project");
  tab.pickScope("branch", cx);
  assert.equal(tab.scope().label, "rama feat/T18-pedidos");
  tab.copyAudit(cx);
  assert.match(cx.clip.at(-1), /la rama actual \(feat\/T18-pedidos\)/);
  world.shared = undefined;
});

test("a report row copies the revisor prompt of THAT report; rows expand and fold", async () => {
  const { tab } = make(withReports);
  const cx = mkcx();
  tab.render(cx);
  await settle();
  const r = tab.data.reports.find((x) => x.file === "cerrado_002_20261111.md");
  tab.copyReportPrompt(r, cx);
  assert.match(cx.clip[0], /agentes\/auditorias\/cerrado_002_20261111\.md/);
  assert.match(tab.toast, /cerrado_002_20261111\.md/);
  tab.toggleEvents(`ext:${r.path}`, cx);
  assert.ok(tab.evOpen.has(`ext:${r.path}`));
  tab.render(cx);
  tab.toggleEvents(`ext:${r.path}`, cx);
  assert.ok(!tab.evOpen.has(`ext:${r.path}`));
});

test("T16b: sub-tabs Auditor / Revisor / Tester, the last one is remembered per project; Copiar of a pending correction copies a fix prompt for that ID", async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const { tab } = make(withReports);
  const cx = mkcx();
  tab.render(cx);
  await settle();
  assert.equal(tab.agentId, "auditor");
  tab.selectAgent("tester", cx);
  assert.equal(tab.agentId, "tester");
  tab.render(cx);
  const again = make(withReports).tab;
  assert.equal(again.agentId, "tester", "kept per project");
  assert.equal(make(without).tab.agentId, "auditor", "another project has its own");
  tab.selectAgent("nadie", cx);
  assert.equal(tab.agentId, "tester", "an unknown agent is ignored");
  tab.selectAgent("auditor", cx);
  const { buildTree } = await import(pathToFileURL(path.join(mod, "auditorias", "arbol.js")).href);
  const corr = buildTree({ agent: "auditor", views: [], reports: tab.data.reports }).corrections;
  assert.deepEqual(corr.map((e) => e.finding.id), ["A-01", "A-02"]);
  tab.copyCorrection(corr[0], cx);
  assert.match(cx.clip.at(-1), /Corrige el hallazgo A-01 .*backend_001_20261110\.md/);
  assert.match(cx.clip.at(-1), /fix\(auditoria\): .* \[A-01\]/);
  assert.match(tab.toast, /corrección de A-01 copiado/);
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
});

test("Abrir reporte opens the file in a Herdr window (hc run --bg + terminal.peek, never another program); a failure copies the path and says so; a host.openFile overrides", async () => {
  const { host, tab } = make(withReports);
  const cx = mkcx();
  tab.render(cx);
  await settle();
  const r = tab.data.reports[0];
  execs.length = 0;
  runs.length = 0;
  tab.openReport(r, cx);
  await settle();
  assert.equal(hcCalls.length, 1);
  assert.ok(hcCalls[0].includes(r.path.replace(/\\/g, "/")), "the report is the viewer's argument");
  assert.ok(hcCalls[0].some((x) => String(x).endsWith("flujo/ver/md.mjs")), "the Markdown viewer");
  assert.deepEqual(runs.at(-1), ["terminal.peek", { terminal: "t5" }]);
  assert.equal(execs.some((e) => e.cmd === "code" || e.cmd === "code.cmd" || e.cmd === "cmd"), false, "no external editor");
  assert.match(tab.toast, /Abierto sintabla_003_20261112\.md/);
  world.hc = { code: 1, stdout: "", stderr: "sin core" };
  runs.length = 0;
  cx.clip.length = 0;
  tab.openReport(r, cx);
  await settle();
  assert.deepEqual(cx.clip, [r.path]);
  assert.equal(runs.length, 0, "nothing to peek");
  assert.match(tab.toast, /No se pudo abrir sintabla_003_20261112\.md \(sin core\)/);
  const opened = [];
  host.openFile = (p) => opened.push(p);
  hcCalls.length = 0;
  tab.openReport(r, cx);
  assert.deepEqual([opened, hcCalls.length], [[r.path], 0]);
  world.hc = { code: 0, stdout: '{"address":"t5"}', stderr: "" };
});
