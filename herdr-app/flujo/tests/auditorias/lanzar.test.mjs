// gentle-unico T16 (S17): the AGENTES cards of the Auditorías tab (Lanzar / Copiar prompt), the EJECUCIONES list (append-only JSONL, live state,
// report link) and the launch request that opens a new Gentle Shell tab. Pure modules under node; the tab with the host stubbed.
// Run:  node --test flujo/tests/auditorias/        (from the Herdr home; exit code 0 = all pass)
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
const url = (...p) => pathToFileURL(path.join(...p)).href;
installHostStubs();

const world = { tabs: [], agents: [], runs: [], execs: [], dry: null, files: new Map() };
globalThis.__host = {
  checking: () => false, appHome: () => "C:/home/herdr", home: () => "C:/Users/u", theme: () => ({}), fonts: () => [], settings: () => ({}), shared: () => undefined,
  window: () => ({ platform: "windows" }),
  spaces: () => [{ id: "sp1", tabs: world.tabs }], agents: () => world.agents, terminals: () => [], panes: () => [],
  exec: async (cmd, args) => { world.execs.push([cmd, args]); return cmd === "cmd.exe" ? { code: 0, stdout: "C:\\Users\\u\\AppData\\Local\r\n", stderr: "" } : { code: 1, stdout: "", stderr: "x" }; },
  run: (n, a) => world.runs.push([n, a]),
};
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

const A = await import(url(mod, "auditorias", "agentes.js"));
const E = await import(url(mod, "auditorias", "ejecuciones.js"));
const L = await import(url(mod, "auditorias", "launch.js"));
const T = await import(url(home, "mods", "es-tabs", "launch.js"));
const { AuditoriasTab } = await import(url(mod, "auditorias-tab.js"));

// ---- agents and the launch message ----

test("three agents: Auditor, Revisor and Tester, each with its skill and a one-line description", () => {
  assert.deepEqual(A.AGENTES.map((a) => [a.id, a.label, a.skill]), [["auditor", "Auditor", "auditor"], ["revisor", "Revisor", "revisor"], ["tester", "Tester", "tester"]]);
  for (const a of A.AGENTES) assert.ok(a.desc && !a.desc.includes("\n"), a.id);
});

test("prompts invoke the skill by name with the scope; the Tester never runs against production without an OK", () => {
  const scope = { text: "el repositorio api (C:/p/api)" };
  assert.match(A.agentPrompt("auditor", { scope }), /\/skill auditor\) para auditar el repositorio api/);
  assert.match(A.agentPrompt("tester", { scope }), /\/skill tester\) para probar el repositorio api/);
  assert.match(A.agentPrompt("tester", { scope }), /nunca contra producción/);
  assert.match(A.agentPrompt("revisor", { scope, report: { file: "api_001_20261110.md" } }), /\/skill revisor\) para revisar la auditoría agentes\/auditorias\/api_001_20261110\.md/);
  assert.throws(() => A.agentPrompt("otro", {}));
});

test("launchMessage is ONE line with none of the characters cmd.exe or PowerShell read, and keeps the skill, the scope and the report folder", () => {
  const scope = { text: 'la carpeta C:/Mis Proyectos/a&b (100%) "x" $env:X `y` ^z; |q| <t>' };
  for (const id of ["auditor", "revisor", "tester"]) {
    const m = A.launchMessage(id, { scope, report: { file: "r_001_20261110.md", root: "C:/p" } });
    assert.ok(!/[\r\n"%^&;$`<>|]/.test(m), `${id}: ${m}`);
    assert.match(m, new RegExp(`skill ${id}`));
    assert.match(m, /agentes\/auditorias\//);
  }
  assert.equal(A.oneLine("it's\nok"), "it\u2019s ok");
});

test("tab name: `<Agente> · <Proyecto>`", () => {
  assert.equal(A.tabNameOf("auditor", "ProyectoAlfa"), "Auditor · ProyectoAlfa");
  assert.equal(A.tabNameOf("tester", ""), "Tester · Proyecto");
});

// ---- launch request (es-tabs/launch.js, copied byte for byte into the inspector) ----

test("agentRequest: the absolute real Gentle Shell entry, -n <name>, the message as first argument, the project folder", () => {
  const r = T.agentRequest({ name: "Auditor · P", message: "hola mundo", platform: "windows", localAppData: "C:\\Users\\u\\AppData\\Local", home: "C:\\Users\\u", project: "C:\\p", spaceId: "sp1" });
  assert.deepEqual(r, { name: "Auditor · P", argv: ["C:\\Users\\u\\AppData\\Local\\gentle-shell\\bin\\gentle-shell.cmd", "-n", "Auditor · P", "hola mundo"], folder: "C:\\p", space: "sp1" });
  const dry = T.agentRequest({ name: "n", message: "m", platform: "windows", home: "C:\\Users\\u", entry: "C:\\fake\\gentle-shell.cmd" });
  assert.equal(dry.argv[0], "C:\\fake\\gentle-shell.cmd");
  assert.equal("folder" in dry, false);
});

test("the inspector's launch.js is a byte-identical copy of es-tabs/launch.js; the existing kinds still answer as before", () => {
  assert.equal(fs.readFileSync(path.join(mod, "auditorias", "launch.js"), "utf8"), fs.readFileSync(path.join(home, "mods", "es-tabs", "launch.js"), "utf8"));
  assert.deepEqual(L.launchRequest({ kind: "claude", platform: "windows", home: "C:\\u", project: "C:\\p" }), { argv: ["claude"], folder: "C:\\p" });
});

// ---- the runs file ----

const memIo = () => { const files = new Map(); return { files, read: async (p) => files.get(p) ?? null, write: async (p, t, expected) => { if ((files.get(p) ?? null) !== expected) throw new Error("stale"); files.set(p, t); }, mkdirp: async () => {} }; };
const scope = { id: "project", label: "Proyecto completo", text: "todo el proyecto P" };

test("append-only JSONL: start, link and end lines are appended in order and never rewritten; the file is `<home>/flujo/auditorias/<identity>.jsonl`", async () => {
  const io = memIo();
  const file = E.runsFile("C:\\home\\herdr", "p-1234abcd");
  assert.equal(file, "C:/home/herdr/flujo/auditorias/p-1234abcd.jsonl");
  const t0 = Date.parse("2026-11-30T10:00:00Z");
  await E.appendRecord(io, file, E.startRecord({ id: "r1", agent: "tester", scope, root: "C:\\p", name: "Tester · P", now: t0 }));
  const first = io.files.get(file);
  await E.appendRecord(io, file, E.linkRecord({ id: "r1", tabId: "tb1", terminal: "t9", now: t0 + 1000 }));
  await E.appendRecord(io, file, E.endRecord({ id: "r1", state: "terminada", now: t0 + 60000 }));
  assert.ok(io.files.get(file).startsWith(first), "earlier lines untouched");
  const lines = io.files.get(file).trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.type), ["start", "link", "end"]);
  assert.deepEqual([lines[0].agent, lines[0].scope.label, lines[0].startedAt, lines[0].root], ["tester", "Proyecto completo", "2026-11-30T10:00:00.000Z", "C:/p"]);
  const [run] = E.parseRuns(io.files.get(file));
  assert.deepEqual([run.agent, run.tabId, run.terminal, run.end.state, run.end.at - run.startedAt], ["tester", "tb1", "t9", "terminada", 60000]);
});

test("parseRuns: garbage and orphan lines are skipped, the first end wins, the newest run comes first, a session id completes a run", () => {
  const t = (s) => new Date(Date.parse("2026-11-30T10:00:00Z") + s * 1000).toISOString();
  const text = [
    JSON.stringify({ v: 1, type: "start", id: "a", agent: "auditor", scope, startedAt: t(0), root: "C:/p", name: "x" }),
    "not json",
    JSON.stringify({ type: "link", id: "zz", tabId: "tbX" }),
    JSON.stringify({ v: 1, type: "link", id: "a", at: t(1), tabId: "tb1" }),
    JSON.stringify({ v: 1, type: "link", id: "a", at: t(9), tabId: "", sessionId: "s-123" }),
    JSON.stringify({ v: 1, type: "end", id: "a", at: t(30), state: "terminada" }),
    JSON.stringify({ v: 1, type: "end", id: "a", at: t(99), state: "cerrada" }),
    JSON.stringify({ v: 1, type: "start", id: "b", agent: "tester", scope, startedAt: t(100), root: "C:/p", name: "y" }),
  ].join("\n");
  const runs = E.parseRuns(text);
  assert.deepEqual(runs.map((r) => r.id), ["b", "a"]);
  assert.deepEqual([runs[1].tabId, runs[1].sessionId, runs[1].end.state], ["tb1", "s-123", "terminada"]);
});

// ---- live state, elapsed time, report link ----

test("runState: closed tab -> cerrada; blocked -> esperando; working or subagents -> en curso; idle after work or with a report -> terminada; idle at the start -> en curso, later esperando", () => {
  const run = { startedAt: 1000 };
  const s = (o) => E.runState({ run, now: 1000 + 5000, tabOpen: true, ...o });
  assert.equal(s({ tabOpen: false, status: "working" }), "cerrada");
  assert.equal(s({ status: "blocked" }), "esperando");
  assert.equal(s({ status: "working" }), "en curso");
  assert.equal(s({ status: "idle", busy: true }), "en curso");
  assert.equal(s({ status: "idle", seenWorking: true }), "terminada");
  assert.equal(s({ status: "done", hasReport: true }), "terminada");
  assert.equal(s({ status: null }), "en curso");
  assert.equal(E.runState({ run, now: 1000 + 120000, tabOpen: true, status: "idle" }), "esperando");
});

test("elapsed: running ones count to now; finished ones to the recorded end (same state) or their report; none -> null; formatted as s / min / h", () => {
  const run = { startedAt: 0, end: { at: 90000, state: "terminada" } };
  assert.equal(E.elapsedOf({ run, state: "en curso", now: 42000 }), 42000);
  assert.equal(E.elapsedOf({ run, state: "terminada" }), 90000);
  assert.equal(E.elapsedOf({ run, state: "cerrada", report: { mtimeMs: 300000 } }), 300000, "an end of another state is not this one");
  assert.equal(E.elapsedOf({ run: { startedAt: 0 }, state: "cerrada" }), null);
  assert.deepEqual([42000, 7 * 60000, 3900000, null].map((x) => (x === null ? E.formatElapsed(NaN) : E.formatElapsed(x))), ["42 s", "7 min", "1 h 05 min", "—"]);
});

test("reportOf: Tester -> tester_*; Auditor -> the other reports; both within the launch window and before the next launch of the same agent; Revisor -> its target", () => {
  const day = (y, m, d) => new Date(y, m - 1, d).getTime();
  const t0 = Date.parse("2026-11-30T10:00:00Z");
  const rep = (file, mtimeMs, number, date) => ({ file, path: `C:/p/agentes/auditorias/${file}`, mtimeMs, number, date });
  const reports = [
    rep("api_002_20261130.md", t0 + 600000, 2, day(2026, 11, 30)),
    rep("tester_001_20261130.md", t0 + 300000, 1, day(2026, 11, 30)),
    rep("old_001_20261101.md", t0 - 86400000 * 5, 1, day(2026, 11, 1)),
    rep("later_003_20261130.md", t0 + 7200000, 3, day(2026, 11, 30)),
  ];
  const a = { id: "a", agent: "auditor", startedAt: t0 };
  const nextA = { id: "a2", agent: "auditor", startedAt: t0 + 3600000 };
  const tester = { id: "t", agent: "tester", startedAt: t0 };
  assert.equal(E.reportOf(tester, reports, [tester, a, nextA]).file, "tester_001_20261130.md");
  assert.equal(E.reportOf(a, reports, [a, nextA, tester]).file, "api_002_20261130.md", "a report after the next auditor launch belongs to that one");
  assert.equal(E.reportOf(nextA, reports, [a, nextA]).file, "later_003_20261130.md");
  assert.equal(E.reportOf({ id: "x", agent: "auditor", startedAt: t0 - 86400000 * 9 }, [reports[2]].map((r) => ({ ...r, mtimeMs: null })), []), null);
  assert.equal(E.reportOf({ id: "r", agent: "revisor", startedAt: t0, target: "C:\\p\\agentes\\auditorias\\old_001_20261101.md" }, reports, []).file, "old_001_20261101.md");
  assert.equal(E.reportOf({ id: "r", agent: "revisor", startedAt: t0 }, reports, []), null);
  assert.equal(E.reportOf(tester, [], []), null);
});

test("findNewTab: the new tab with the name we gave; else the only new one; never an old tab", () => {
  const before = new Set(["a", "b"]);
  assert.equal(E.findNewTab(before, [{ id: "a", name: "Tester · P" }, { id: "c", name: "otro" }, { id: "d", name: "Tester · P" }], "Tester · P").id, "d");
  assert.equal(E.findNewTab(before, [{ id: "a", name: "x" }, { id: "c", name: "1" }], "Tester · P").id, "c");
  assert.equal(E.findNewTab(before, [{ id: "a", name: "Tester · P" }], "Tester · P"), null);
  assert.equal(E.findNewTab(before, [{ id: "c", name: "1" }, { id: "d", name: "2" }], "Tester · P"), null);
});

// ---- the tab ----

const pending = [];
const mkcx = () => { const cx = { notified: 0, clip: [], timers: [], notify() { cx.notified++; }, spawn(f) { pending.push(f(cx)); }, write_to_clipboard(t) { cx.clip.push(t); }, timer: { after(ms, f) { cx.timers.push([ms, f]); } } }; return cx; };
const settle = async () => { while (pending.length) await pending.shift(); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "au-lanzar-"));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const proj = path.join(tmp, "Proyecto");
fs.mkdirSync(path.join(proj, "agentes", "auditorias"), { recursive: true });
fs.copyFileSync(path.join(here, "fixtures", "backend_001_20261110.md"), path.join(proj, "agentes", "auditorias", "backend_001_20261110.md"));
const empty = path.join(tmp, "Vacio");
fs.mkdirSync(empty, { recursive: true });

const make = (root, io = memIo()) => { const host = { root, runsIo: io, appHome: () => "C:/home/herdr" }; return { host, io, tab: new AuditoriasTab(host) }; };
const reset = () => { world.runs.length = 0; world.execs.length = 0; world.tabs = [{ id: "tb-old", name: "1" }]; world.agents = []; pending.length = 0; };
const linesOf = (io) => [...io.files.values()].flatMap((t) => t.trim().split("\n").map((l) => JSON.parse(l)));

test("Lanzar (Tester): opens ONE new tab named `Tester · <Proyecto>` in the project folder through the real entry, with the skill prompt + scope as first message; records the run and links the new tab; nothing is typed anywhere", async () => {
  reset();
  const { tab, io } = make(proj);
  const cx = mkcx();
  tab.render(cx);
  await settle();
  tab.launchAgent("tester", cx);
  await settle();
  assert.equal(world.runs.length, 1);
  const [name, req] = world.runs[0];
  assert.equal(name, "tab.new");
  assert.equal(req.name, "Tester · Proyecto");
  assert.equal(req.folder, proj);
  assert.deepEqual(req.argv.slice(0, 3), ["C:\\Users\\u\\AppData\\Local\\gentle-shell\\bin\\gentle-shell.cmd", "-n", "Tester · Proyecto"]);
  assert.equal(req.argv.length, 4);
  assert.match(req.argv[3], /^Usa la skill tester \(\/skill tester\) para probar todo el proyecto Proyecto/);
  assert.ok(!/[\r\n"%^&;$`<>|]/.test(req.argv[3]));
  assert.ok(world.runs.every(([n]) => n === "tab.new"), "no terminal.paste / pane command was sent");
  const recorded = linesOf(io);
  assert.deepEqual(recorded.map((l) => l.type), ["start"]);
  assert.deepEqual([recorded[0].agent, recorded[0].scope.label, recorded[0].name], ["tester", "Proyecto completo", "Tester · Proyecto"]);
  // the host shows the new tab a moment later: the poll links it
  world.tabs = [{ id: "tb-old", name: "1" }, { id: "tb-new", name: "Tester · Proyecto" }];
  world.agents = [{ tab: "tb-new", address: "t77", status: "working" }];
  assert.equal(cx.timers.length >= 1, true);
  const [, poll] = cx.timers.shift();
  poll(cx);
  await settle();
  assert.deepEqual(linesOf(io).map((l) => l.type), ["start", "link"]);
  assert.deepEqual([linesOf(io)[1].tabId, linesOf(io)[1].terminal], ["tb-new", "t77"]);
  assert.equal(tab.runs[0].tabId, "tb-new");
  // a second Lanzar press while the first is still being launched is ignored
  tab.launching = true;
  tab.launchAgent("tester", cx);
  assert.equal(world.runs.length, 1);
});

test("without a project Lanzar launches nothing and says so", async () => {
  reset();
  const { tab } = make("");
  const cx = mkcx();
  tab.launchAgent("auditor", cx);
  await settle();
  assert.deepEqual(world.runs, []);
  assert.match(tab.toast, /Sin proyecto/);
  assert.equal(tab.toastTone, "err");
});

test("Lanzar (Revisor) needs a report: none -> nothing launched and a message; with reports it takes the newest with pending IDs unless another is picked, and records it as the run's target", async () => {
  reset();
  const none = make(empty);
  const cx0 = mkcx();
  none.tab.render(cx0);
  await settle();
  none.tab.launchAgent("revisor", cx0);
  await settle();
  assert.deepEqual(world.runs, []);
  assert.match(none.tab.toast, /No hay reportes que revisar/);
  none.tab.copyAgent("revisor", cx0);
  assert.deepEqual(cx0.clip, [], "nothing copied either");

  const { tab, io } = make(proj);
  const cx = mkcx();
  tab.render(cx);
  await settle();
  assert.equal(tab.revisorReport().file, "backend_001_20261110.md");
  tab.launchAgent("revisor", cx);
  await settle();
  assert.match(world.runs[0][1].argv[3], /skill revisor.*backend_001_20261110\.md/);
  assert.equal(linesOf(io)[0].target.endsWith("agentes/auditorias/backend_001_20261110.md"), true);
  tab.pickTarget(tab.data.reports[0].path, cx);
  assert.equal(tab.revisorReport().path, tab.data.reports[0].path);
});

test("Copiar prompt copies the same text for each agent and says so; it opens and records nothing", async () => {
  reset();
  const { tab, io } = make(proj);
  const cx = mkcx();
  tab.render(cx);
  await settle();
  for (const id of ["auditor", "revisor", "tester"]) tab.copyAgent(id, cx);
  assert.match(cx.clip[0], /skill auditor/);
  assert.match(cx.clip[1], /skill revisor.*backend_001_20261110\.md/s);
  assert.match(cx.clip[2], /skill tester/);
  assert.match(tab.toast, /Prompt del tester copiado/);
  assert.deepEqual([world.runs.length, io.files.size], [0, 0]);
});

test("dry run: with .herdr-dryrun in the project folder, Lanzar starts the script named there (not Gentle Shell) and the run is marked `prueba`", async () => {
  reset();
  const fixture = path.join(tmp, "Seco");
  fs.mkdirSync(fixture, { recursive: true });
  fs.writeFileSync(path.join(fixture, ".herdr-dryrun"), "C:\\fake\\gentle-shell.cmd\n");
  const rd = (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return null; } };
  const io = memIo();
  const base = io.read;
  io.read = async (p) => (p.endsWith(".herdr-dryrun") ? rd(p) : base(p));
  const { tab } = make(fixture, io);
  const cx = mkcx();
  tab.render(cx);
  await settle();
  tab.launchAgent("auditor", cx);
  await settle();
  assert.equal(world.runs[0][1].argv[0], "C:\\fake\\gentle-shell.cmd");
  assert.equal(linesOf(io)[0].dry, true);
  assert.equal(tab.runs[0].dry, true);
  // and without that file the real entry is used
  reset();
  const real = make(proj);
  const cx2 = mkcx();
  real.tab.render(cx2);
  await settle();
  real.tab.launchAgent("auditor", cx2);
  await settle();
  assert.match(world.runs[0][1].argv[0], /gentle-shell\\bin\\gentle-shell\.cmd$/);
  assert.equal(linesOf(real.io)[0].dry, undefined);
});

test("EJECUCIONES: the run shows its live state from the host; closing the tab shows `cerrada` and records the end once; a click focuses its tab, a closed one only says so", async () => {
  reset();
  const { tab, io } = make(proj);
  const cx = mkcx();
  tab.render(cx);
  await settle();
  tab.launchAgent("tester", cx);
  await settle();
  world.tabs = [{ id: "tb-old", name: "1" }, { id: "tb-new", name: "Tester · Proyecto" }];
  world.agents = [{ tab: "tb-new", address: "t77", status: "working" }];
  cx.timers.shift()[1](cx);
  await settle();
  const view = () => tab.viewRun(tab.runs[0], tab.world(), Date.now(), cx);
  assert.equal(view().state, "en curso");
  world.agents = [{ tab: "tb-new", address: "t77", status: "blocked" }];
  assert.equal(view().state, "esperando");
  world.agents = [{ tab: "tb-new", address: "t77", status: "idle" }];
  assert.equal(view().state, "terminada", "it worked before: finished");
  await settle();
  assert.equal(linesOf(io).filter((l) => l.type === "end").length, 1);
  world.runs.length = 0;
  tab.focusRun(view(), cx);
  assert.deepEqual(world.runs, [["tab.select", { id: "tb-new" }]]);
  // the tab goes away: only after a few seconds is it `cerrada` for good; the list says so at once
  world.tabs = [{ id: "tb-old", name: "1" }];
  assert.equal(view().state, "cerrada");
  world.runs.length = 0;
  tab.focusRun(view(), cx);
  assert.deepEqual(world.runs, []);
  assert.match(tab.toast, /ya se cerró/);
});

test("a tab missing for an instant (the host re-reading its spaces) does not write a `cerrada` end; a lasting one does", async () => {
  reset();
  const { tab, io } = make(proj);
  const cx = mkcx();
  tab.render(cx);
  await settle();
  tab.local.set("r9", { id: "r9", agent: "tester", scope, root: proj, name: "Tester · Proyecto", target: null, dry: false, startedAt: Date.now() - 600000, tabId: "tb-gone", terminal: null, sessionId: null, end: null });
  tab.runs = tab.mergeLocal([]);
  world.tabs = [{ id: "tb-old", name: "1" }];
  const t0 = Date.now();
  tab.viewRun(tab.runs[0], tab.world(), t0, cx);
  await settle();
  assert.deepEqual(linesOf(io), [], "first sighting: nothing written yet");
  tab.viewRun(tab.runs[0], tab.world(), t0 + 4000, cx);
  await settle();
  assert.deepEqual(linesOf(io).map((l) => [l.type, l.state]), [["end", "cerrada"]]);
});

test("render draws AGENTES (three cards), EJECUCIONES and REPORTES without throwing; the old Auditar / Revisar copy methods still copy", async () => {
  reset();
  const { tab } = make(proj);
  const cx = mkcx();
  tab.render(cx);
  await settle();
  assert.doesNotThrow(() => tab.render(cx));
  assert.doesNotThrow(() => { tab.toggleTarget(cx); tab.render(cx); tab.toggleTarget(cx); });
  tab.copyAudit(cx);
  tab.copyReview(cx);
  assert.match(cx.clip[0], /skill auditor/);
  assert.match(cx.clip[1], /skill revisor/);
});
