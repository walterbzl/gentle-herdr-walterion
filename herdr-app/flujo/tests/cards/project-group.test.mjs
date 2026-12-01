// gentle-unico T1 follow-up (S1, S12): agent cards are grouped BY PROJECT, not by role. Sessions whose resolved project
// root (C30, project.js) is the same render as ONE group card; a single session keeps the simple card; sessions with no
// project (home `~`) stay single. No ORQ/BE/FE logic.
// Unit tests for mods/flujo-agent-cards/projectgroup.js + roots.js (pure) and the wiring in main.js.
// Run:  node --test flujo/tests/cards/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods");
const mod = path.join(mods, "flujo-agent-cards");
const G = await import(pathToFileURL(path.join(mod, "projectgroup.js")).href);
const R = await import(pathToFileURL(path.join(mod, "roots.js")).href);
const L = await import(pathToFileURL(path.join(mod, "live.js")).href);

const agent = (address, over = {}) => ({ address, pane: `p-${address}`, tab: `tab-${address}`, status: "idle", title: "", ...over });
const P = "C:\\Users\\u\\Code\\ProyectoAlfa";
const rootMap = (m) => (a) => m[a.address] ?? "";

// ---- grouping by root ---------------------------------------------------------------------------------------------

test("two sessions with the same project root are ONE group card at the place of the first", () => {
  const list = [agent("t1"), agent("t2"), agent("t3")];
  const cards = G.groupByProject(list, rootMap({ t1: P, t2: "C:\\other\\App", t3: P }), () => undefined);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].kind, "group");
  assert.deepEqual(cards[0].rows.map((r) => r.agent.address), ["t1", "t3"]);
  assert.equal(cards[0].name, "ProyectoAlfa");
  assert.equal(cards[0].count, 2);
  assert.equal(cards[1].kind, "single");
  assert.equal(cards[1].agent.address, "t2");
});

test("roots compare case-insensitive and ignoring slash style / trailing slash", () => {
  const cards = G.groupByProject([agent("t1"), agent("t2")], rootMap({ t1: "C:\\Code\\App", t2: "c:/code/app/" }), () => undefined);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].kind, "group");
});

test("a project with a single session keeps the simple single card", () => {
  const cards = G.groupByProject([agent("t1"), agent("t2")], rootMap({ t1: P, t2: "C:\\other\\App" }), () => undefined);
  assert.deepEqual(cards.map((c) => c.kind), ["single", "single"]);
});

test("home / no-project sessions (root '') are never grouped together", () => {
  const cards = G.groupByProject([agent("t1"), agent("t2"), agent("t3")], rootMap({}), () => undefined);
  assert.deepEqual(cards.map((c) => c.kind), ["single", "single", "single"]);
  assert.deepEqual(cards.map((c) => c.agent.address), ["t1", "t2", "t3"]);
});

test("a no-project session does not join a project group", () => {
  const cards = G.groupByProject([agent("t1"), agent("t2"), agent("t3")], rootMap({ t1: P, t3: P }), () => undefined);
  assert.deepEqual(cards.map((c) => c.kind), ["group", "single"]);
  assert.equal(cards[1].agent.address, "t2");
});

test("the group is pinned / focused when any member is; since = the most recent change of its members", () => {
  const list = [agent("t1", { pinned: true }), agent("t2", { focused: true })];
  const at = { t1: 1000, t2: 5000 };
  const [g] = G.groupByProject(list, rootMap({ t1: P, t2: P }), (addr) => at[addr]);
  assert.equal(g.pinned, true);
  assert.equal(g.focused, true);
  assert.equal(g.since, 5000);
  const [h] = G.groupByProject([agent("a"), agent("b")], rootMap({ a: P, b: P }), () => undefined);
  assert.equal(h.pinned, false);
  assert.equal(h.since, undefined);
});

test("group key is stable and tells the project (project:<normalized root>)", () => {
  const [g] = G.groupByProject([agent("a"), agent("b")], rootMap({ a: "C:\\Code\\App\\", b: "c:/code/app" }), () => undefined);
  assert.equal(g.key, "project:c:/code/app");
});

test("no role logic: row order is the list order, whatever the sessions are called", () => {
  const list = [agent("t1", { title: "AGENTE_FE" }), agent("t2", { title: "ORQUESTADOR" })];
  const [g] = G.groupByProject(list, rootMap({ t1: P, t2: P }), () => undefined);
  assert.deepEqual(g.rows.map((r) => r.agent.address), ["t1", "t2"]);
});

// ---- aggregated state -----------------------------------------------------------------------------------------------

test("aggregated state: working when any session works, even if the others sleep", () => {
  assert.equal(G.aggregateStatus(["idle", "working", "idle"]), "working");
});

test("aggregated state: blocked wins over working", () => {
  assert.equal(G.aggregateStatus(["working", "blocked", "idle"]), "blocked");
});

test("aggregated state: working beats done; done beats idle; all calm = idle", () => {
  assert.equal(G.aggregateStatus(["done", "working"]), "working");
  assert.equal(G.aggregateStatus(["idle", "done"]), "done");
  assert.equal(G.aggregateStatus(["idle", "idle"]), "idle");
  assert.equal(G.aggregateStatus([]), "idle");
});

test("group status counts the sub-agents of the sessions: a sleeping session with a working subagent is a working group", () => {
  const list = [agent("t1", { status: "idle" }), agent("t2", { status: "idle" })];
  const subs = new Map([["t2", [{ status: "working" }]]]);
  const [g] = G.groupByProject(list, rootMap({ t1: P, t2: P }), () => undefined, (a) => subs.get(a.address) ?? []);
  assert.equal(g.status, "working");
  const blocked = new Map([["t1", [{ status: "blocked" }]]]);
  const [h] = G.groupByProject(list, rootMap({ t1: P, t2: P }), () => undefined, (a) => blocked.get(a.address) ?? []);
  assert.equal(h.status, "blocked");
});

test("group status uses the derived (live.js) status of each session: background jobs in a feed make the group working", () => {
  const feeds = [{ identity: { pid: 200, ppid: 1, ancestors: [] }, activity: { state: "waiting", streaming: false, agents: 0, jobs: 2 } }];
  const terms = [{ address: "t1", pid: 100 }, { address: "t2", pid: 200 }];
  const list = [agent("t1"), agent("t2")].map((a) => ({ ...a, status: L.cardStatus(a, terms, feeds) }));
  const [g] = G.groupByProject(list, rootMap({ t1: P, t2: P }), () => undefined);
  assert.equal(g.status, "working");
  assert.deepEqual(g.rows.map((r) => r.agent.status), ["idle", "working"]);
});

test("the calm hold (4 s) applies per session before the group goes calm", () => {
  let e = L.settle(undefined, "working", 0);
  e = L.settle(e, "idle", 1000);
  const held = [agent("t1", { status: e.shown }), agent("t2", { status: "idle" })];
  assert.equal(G.groupByProject(held, rootMap({ t1: P, t2: P }), () => undefined)[0].status, "working");
  e = L.settle(e, "idle", 6000);
  const calm = [agent("t1", { status: e.shown }), agent("t2", { status: "idle" })];
  assert.equal(G.groupByProject(calm, rootMap({ t1: P, t2: P }), () => undefined)[0].status, "idle");
});

// ---- labels -----------------------------------------------------------------------------------------------------------

test("sessionsText: 'N sesiones'", () => {
  assert.equal(G.sessionsText(2), "2 sesiones");
  assert.equal(G.sessionsText(5), "5 sesiones");
});

test("session label: the session title without the 'pi - ' prefix and without the ' · <project>' suffix", () => {
  assert.equal(G.sessionLabel(agent("t1", { title: "\u03c0 - Flujo \u00b7 ProyectoAlfa" }), "ProyectoAlfa"), "Flujo");
  assert.equal(G.sessionLabel(agent("t1", { title: "\u03c0 - Arreglar login" }), "ProyectoAlfa"), "Arreglar login");
});

test("session label: a title that tells nothing (program name, path) falls back to the tab name, then the address", () => {
  const a = agent("t7", { title: "C:\\Users\\u", program: { name: "Gentle Shell", key: "gentle" } });
  assert.equal(G.sessionLabel({ ...a, tab_name: "Backend" }, "App"), "Backend");
  assert.equal(G.sessionLabel(a, "App"), "t7");
  assert.equal(G.sessionLabel(agent("t8", { title: "Gentle Shell", program: { name: "Gentle Shell" } }), "App"), "t8");
});

test("session label: pane_name wins when it tells something", () => {
  assert.equal(G.sessionLabel(agent("t1", { pane_name: "Hotfix", title: "\u03c0 - otro" }), "App"), "Hotfix");
});

// ---- the project of each agent (C30, project.js) ---------------------------------------------------------------------

// A fake file system: a set of existing paths and the folder listings derived from it.
function fakeIo(paths) {
  const norm = (p) => String(p).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const set = new Set(paths.map(norm));
  return {
    exists: async (p) => set.has(norm(p)),
    readdir: async (p) => [...set].filter((x) => x.startsWith(`${norm(p)}/`) && !x.slice(norm(p).length + 1).includes("/")).map((x) => x.slice(norm(p).length + 1)),
    readText: async () => null,
    writeText: async () => {},
  };
}
const HOME = "C:\\Users\\u";
const OTHER = "C:\\Users\\u\\Code\\Other";
const io = fakeIo([`${P}\\.git`, `${P}\\backend`, `${P}\\frontend`, `${P}\\frontend\\package.json`, `${OTHER}\\.git`]);
const mk = () => new R.AgentRoots({ io, appHome: "C:\\Users\\u\\.config\\herdr-app", home: HOME });

test("AgentRoots: cwds in different folders of one repo resolve to the SAME root (marker rule, never space.folder)", async () => {
  const r = mk();
  await r.refresh([`${P}\\backend`, `${P}\\frontend`, P], []);
  assert.equal(r.rootOf(`${P}\\backend`), P);
  assert.equal(r.rootOf(`${P}\\frontend`), P);
  assert.equal(r.rootOf(P), P);
});

test("AgentRoots: a home cwd, an empty cwd and an unknown cwd have no root; two projects stay apart", async () => {
  const r = mk();
  await r.refresh([HOME, "", null, OTHER, P], []);
  assert.equal(r.rootOf(HOME), "");
  assert.equal(r.rootOf(""), "");
  assert.equal(r.rootOf(null), "");
  assert.equal(r.rootOf(OTHER), OTHER);
  assert.notEqual(r.rootOf(P), r.rootOf(OTHER));
});

test("AgentRoots: before the first answer a cwd has no root (pending): never another project's", () => {
  assert.equal(mk().rootOf(P), "");
});

test("AgentRoots: request() refreshes in the background and notifies when a root appears, not again when nothing changed", async () => {
  const r = mk();
  let n = 0;
  r.request([P], [], () => { n++; });
  await r.flying;
  assert.equal(n, 1);
  assert.equal(r.rootOf(P), P);
  r.request([P], [], () => { n++; });
  await r.flying;
  assert.equal(n, 1);
});

test("AgentRoots: a known flujo root (live flujo server label) is honored", async () => {
  const known = "C:\\Users\\u\\Code\\Mono";
  const r = new R.AgentRoots({ io: fakeIo([`${known}\\sub\\x`]), appHome: "C:\\h", home: HOME });
  await r.refresh([`${known}\\sub`], [{ state: "live", labels: { "flujo.role": "BE", "flujo.root": known } }]);
  assert.equal(r.rootOf(`${known}\\sub`), known);
});

// ---- wiring in main.js --------------------------------------------------------------------------------------------------

const code = (f) => fs.readFileSync(path.join(mod, f), "utf8").replace(/\/\/.*$/gm, "");

test("main.js groups by project: groupByProject + AgentRoots + projectIo, session rows focus their pane, no role logic", () => {
  const src = code("main.js");
  assert.match(src, /from "\.\/projectgroup\.js"/);
  assert.match(src, /from "\.\/roots\.js"/);
  assert.match(src, /from "\.\/projectio\.js"/);
  assert.match(src, /groupByProject\(/);
  // T37 (S32): the project card says «N terminales» (terminalrows.js), not «N sesiones».
  assert.match(src, /terminalsText\(/);
  assert.match(src, /run\("pane\.focus", \{ pane: /);
  assert.ok(!/ORQUESTADOR|AGENTE_|ROLE_ORDER|\/group\.js|roleLabel/.test(src), "no role / ORQ-BE-FE logic");
});

test("main.js never reads a space folder to decide a project (C30)", () => {
  assert.ok(!/\bsp(?:ace)?\??\.folder\b|spaceFolder/.test(code("main.js") + code("roots.js") + code("projectgroup.js")));
});

test("the new modules have no Herdr imports (node tests them)", () => {
  for (const f of ["projectgroup.js", "roots.js", "project.js"]) assert.ok(!/from "herdr"|from "gpui/.test(code(f)), f);
});

test("project.js / projectio.js are byte-identical copies of es-inspector's (C30)", () => {
  for (const f of ["project.js", "projectio.js"]) {
    assert.equal(fs.readFileSync(path.join(mod, f), "utf8"), fs.readFileSync(path.join(mods, "es-inspector", f), "utf8"), f);
  }
});

test("the home session (no project) still renders the simple card (card() is kept) and the project card reuses head()", () => {
  const src = code("main.js");
  assert.match(src, /\bcard\(t, /);
  assert.match(src, /projectCard\(/);
  assert.match(src, /this\.head\(/);
});

test("the demo (herdr-app do flujo-agent-cards.demo) shows one project card with 3 sessions", () => {
  const src = code("main.js");
  assert.match(src, /demoProject\(now\)/);
  assert.match(src, /groupByProject\(members/);
});
