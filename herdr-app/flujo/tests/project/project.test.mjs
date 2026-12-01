// Unit tests for project.js (flujo-agentes S24 / C30): the one rule for "which project is the person in".
// Run:  node --test flujo/tests/project/        (from the Herdr home; exit code 0 = all pass)
import test from "node:test";
import assert from "node:assert/strict";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const P = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "es-inspector", "project.js")).href);

const HOME = "C:\\Users\\demo";
const ACME = `${HOME}\\Desktop\\Proyectos_Acme`;
const NOVA = `${ACME}\\NOVA_Compras`;
const OKFHUB = `${ACME}\\OkfHub-OKF`;
const VIGIA = `${HOME}\\Desktop\\appsDemo\\AppAlfa`;

// A fake disk: `entries` are paths that exist (files or folders). readdir lists the direct children of a path.
function fakeIo(entries) {
  const norm = (p) => String(p).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const all = new Map(entries.map((e) => [norm(e), e]));
  // every ancestor exists too
  for (const e of entries) {
    const parts = String(e).split(/[\\/]/);
    for (let i = 1; i < parts.length; i++) { const a = parts.slice(0, i).join("\\"); if (!all.has(norm(a))) all.set(norm(a), a); }
  }
  const calls = { exists: 0, readdir: 0 };
  return {
    calls,
    exists: async (p) => { calls.exists++; return all.has(norm(p)); },
    readdir: async (p) => {
      calls.readdir++;
      const base = `${norm(p)}/`;
      const names = new Set();
      for (const [k, v] of all) if (k.startsWith(base) && !k.slice(base.length).includes("/")) names.add(String(v).split(/[\\/]/).pop());
      return [...names];
    },
  };
}

// The machine of this user, as far as markers go (names only; no file contents are involved).
const DISK = [
  `${HOME}\\.gitconfig`, `${HOME}\\.claude`, `${HOME}\\.agents`, `${HOME}\\Desktop\\desktop.ini`,
  // NOVA: bare layout, nested repo with its own .git
  `${NOVA}\\.bare`, `${NOVA}\\REGLAS_AGENTES.md`, `${NOVA}\\odd`, `${NOVA}\\main\\Compras_backend\\.git`, `${NOVA}\\main\\Compras_backend\\package.json`,
  `${NOVA}\\main\\Compras_frontend\\package.json`, `${NOVA}\\main\\.atl`,
  // OkfHub-OKF
  `${OKFHUB}\\.git`, `${OKFHUB}\\.agents`, `${OKFHUB}\\package.json`, `${OKFHUB}\\apps\\x\\package.json`,
  // Vigia
  `${VIGIA}\\.git`, `${VIGIA}\\.agents`, `${VIGIA}\\beta-backend\\package.json`, `${VIGIA}\\beta-frontend\\package.json`,
  // other repos so that Proyectos_Acme looks like the container it is
  `${ACME}\\Gamma\\.git`, `${ACME}\\Delta\\.git`, `${ACME}\\.atl`,
];
const io = () => fakeIo(DISK);
const run = (cwd, extra = {}) => P.projectOfCwd({ cwd, home: HOME, known: [], io: io(), ...extra });

test("NOVA: any cwd inside it resolves to the NOVA root, even in the nested repo with its own .git", async () => {
  for (const cwd of [`${NOVA}\\main\\Compras_backend`, `${NOVA}\\main\\Compras_frontend\\src`, NOVA, `${NOVA}\\odd`]) {
    const r = await run(cwd);
    assert.equal(r.root, NOVA, cwd);
    assert.equal(r.source, "marker");
  }
});

test("Vigia: the frontend / backend folders resolve to the Vigia root", async () => {
  assert.equal((await run(`${VIGIA}\\beta-frontend`)).root, VIGIA);
  assert.equal((await run(`${VIGIA}\\beta-backend\\src\\x`)).root, VIGIA);
  assert.equal((await run(VIGIA)).root, VIGIA);
});

test("OkfHub-OKF resolves to its root, not to a package.json folder inside it", async () => {
  assert.equal((await run(`${OKFHUB}\\apps\\x`)).root, OKFHUB);
});

test("home, a drive root and a folder above home give none (no project, no data)", async () => {
  for (const cwd of [HOME, "C:\\", "C:\\Users", "", null, undefined]) {
    const r = await run(cwd);
    assert.equal(r.root, "", String(cwd));
    assert.equal(r.source, "none");
  }
});

test("container folders (Desktop, Proyectos_Acme, appsDemo) are never the project", async () => {
  assert.equal((await run(`${HOME}\\Desktop`)).root, "");
  assert.equal((await run(ACME)).root, "");
  assert.equal((await run(`${HOME}\\Desktop\\appsDemo`)).root, "");
});

test("container guard: a folder with a weak marker and 2+ child repos is skipped, the real project below it wins", async () => {
  const disk = [...DISK, `${ACME}\\CLAUDE.md`]; // someone drops a CLAUDE.md in the container
  const r = await P.projectOfCwd({ cwd: `${OKFHUB}\\apps\\x`, home: HOME, known: [], io: fakeIo(disk) });
  assert.equal(r.root, OKFHUB);
  const none = await P.projectOfCwd({ cwd: `${ACME}\\sin-marcas`, home: HOME, known: [], io: fakeIo([...disk, `${ACME}\\sin-marcas\\x.txt`]) });
  assert.equal(none.root, "", "the container itself is not a project");
});

test("a repo (.git or .bare) is never a container even when its children are repos (bare layout with worktrees)", async () => {
  const disk = [`${NOVA}\\.bare`, `${NOVA}\\main\\.git`, `${NOVA}\\feature\\.git`, `${NOVA}\\main\\src\\a.ts`];
  assert.equal((await P.projectOfCwd({ cwd: `${NOVA}\\main\\src`, home: HOME, known: [], io: fakeIo(disk) })).root, NOVA);
});

test("a known flow root wins over markers", async () => {
  const known = [`${OKFHUB}\\apps`];
  const r = await run(`${OKFHUB}\\apps\\x`, { known });
  assert.deepEqual([r.root, r.source], [`${OKFHUB}\\apps`, "known"]);
  const miss = await run(`${VIGIA}\\beta-frontend`, { known });
  assert.equal(miss.root, VIGIA, "a known root that does not contain the cwd is irrelevant");
});

test("known roots nested in another known root are dropped: a flow started in beta-frontend does not make it the project", async () => {
  const known = [`${VIGIA}\\beta-frontend`, VIGIA];
  const r = await run(`${VIGIA}\\beta-frontend`, { known });
  assert.deepEqual([r.root, r.source], [VIGIA, "known"]);
  assert.deepEqual(P.outermostRoots([`${VIGIA}\\beta-frontend`, VIGIA, NOVA]), [VIGIA, NOVA]);
});

test("known roots: the deepest of the unrelated ones that contains the cwd; unusable ones (home, drive) are ignored", async () => {
  assert.equal(P.knownRootFor(`${NOVA}\\main`, [HOME, "C:\\", NOVA, VIGIA], HOME), NOVA);
  assert.equal(P.knownRootFor(HOME, [HOME], HOME), "");
});

test("flowRoots: registries plus live flujo servers, unusable and repeated ones left out; dead servers do not count", () => {
  const terms = [
    { labels: { "flujo.role": "BE", "flujo.root": `${NOVA}\\` }, state: "live" },
    { labels: { "flujo.role": "FE", "flujo.root": VIGIA }, state: "exited" },
    { labels: { "flujo.root": OKFHUB }, state: "live" }, // not a flujo server (no role)
  ];
  const roots = P.flowRoots({ sessions: [{ root: NOVA }, { root: HOME }, VIGIA, { nope: 1 }], terms, home: HOME });
  assert.deepEqual(roots, [NOVA, VIGIA]);
});

test("no marker anywhere: the nearest folder with package.json; nothing at all: none", async () => {
  const disk = [`${HOME}\\Desktop\\suelto\\app\\package.json`, `${HOME}\\Desktop\\suelto\\app\\src\\a.js`, `${HOME}\\Desktop\\vacio\\x.txt`];
  const a = await P.projectOfCwd({ cwd: `${HOME}\\Desktop\\suelto\\app\\src`, home: HOME, known: [], io: fakeIo(disk) });
  assert.deepEqual([a.root, a.source], [`${HOME}\\Desktop\\suelto\\app`, "package"]);
  const b = await P.projectOfCwd({ cwd: `${HOME}\\Desktop\\vacio`, home: HOME, known: [], io: fakeIo(disk) });
  assert.deepEqual([b.root, b.source], ["", "none"]);
});

test("a cwd outside home still stops before the drive root", async () => {
  const disk = ["D:\\work\\app\\.git", "D:\\work\\app\\src\\a.js"];
  assert.equal((await P.projectOfCwd({ cwd: "D:\\work\\app\\src", home: HOME, known: [], io: fakeIo(disk) })).root, "D:\\work\\app");
  assert.equal((await P.projectOfCwd({ cwd: "D:\\", home: HOME, known: [], io: fakeIo(disk) })).root, "");
});

test("forward-slash paths work the same", async () => {
  const disk = ["/home/demo/proj/.git", "/home/demo/proj/src/a.js"];
  const r = await P.projectOfCwd({ cwd: "/home/demo/proj/src", home: "/home/demo", known: [], io: fakeIo(disk) });
  assert.equal(r.root, "/home/demo/proj");
});

// ---- tabs ----------------------------------------------------------------------------------------------------

const tab = (id, name = "1") => ({ id, name, active: true });
const term = (tabId, cwd, focused = false, pane = `p-${tabId}-${cwd}`) => ({ pane, terminal: `t-${pane}`, tab: tabId, cwd, focused });
const modPane = (tabId, mod) => ({ pane: `m-${tabId}`, terminal: null, mod, tab: tabId });

test("terminal tab: the FOCUSED terminal pane decides, not the others", async () => {
  const panes = [term("tb1", `${OKFHUB}`), term("tb1", `${NOVA}\\main\\Compras_backend`, true)];
  const r = await P.resolveTab({ tab: tab("tb1"), panes, home: HOME, io: io() });
  assert.equal(r.root, NOVA);
  assert.equal(r.project, "NOVA_Compras");
  const r2 = await P.resolveTab({ tab: tab("tb1"), panes: [term("tb1", OKFHUB, true), term("tb1", NOVA)], home: HOME, io: io() });
  assert.equal(r2.root, OKFHUB);
});

test("terminal tab: no focused terminal pane -> the first terminal pane; a mod pane never counts as the start", async () => {
  const panes = [modPane("tb1", "es-chat"), term("tb1", VIGIA), term("tb1", NOVA)];
  const r = await P.resolveTab({ tab: tab("tb1"), panes, home: HOME, io: io() });
  assert.equal(r.root, VIGIA);
});

test("terminal tab at home or with no terminal -> none", async () => {
  assert.equal((await P.resolveTab({ tab: tab("tb1"), panes: [term("tb1", HOME, true)], home: HOME, io: io() })).root, "");
  assert.equal((await P.resolveTab({ tab: tab("tb1"), panes: [modPane("tb1", "es-chat")], home: HOME, io: io() })).root, "");
  assert.equal((await P.resolveTab({ tab: null, panes: [], home: HOME, io: io() })).root, "");
});

test("mismatched space folders are ignored: the space is not even an input", async () => {
  // the user's spaces: NOVA_Compras -> folder OkfHub-OKF; ~ -> folder NOVA. Only the pane cwd matters.
  const space = { name: "NOVA_Compras", folder: OKFHUB, active: true, tabs: [tab("tb1")] };
  const panes = [term("tb1", `${NOVA}\\main\\Compras_backend`, true)];
  const r = await P.resolveTab({ tab: space.tabs[0], panes, home: HOME, io: io() });
  assert.equal(r.root, NOVA);
  const home = await P.resolveTab({ tab: { id: "tb2", name: "1", active: true }, panes: [term("tb2", HOME, true)], home: HOME, io: io() });
  assert.equal(home.root, "", "a space whose folder is NOVA does not make a home tab NOVA");
});

test("tool tab: the root it was opened with (props) wins, then flujo/tabs.json, then the tab name against known roots only", async () => {
  const panes = [modPane("tb9", "flujo-api")];
  const t = tab("tb9", "API · AppAlfa");
  const byProps = await P.resolveTab({ tab: t, panes, home: HOME, propsRoot: NOVA, tabsMap: { tb9: VIGIA }, known: [VIGIA], io: io() });
  assert.deepEqual([byProps.root, byProps.source], [NOVA, "tool"]);
  const byReg = await P.resolveTab({ tab: t, panes, home: HOME, tabsMap: { tb9: NOVA }, known: [VIGIA], io: io() });
  assert.deepEqual([byReg.root, byReg.source], [NOVA, "tool"]);
  const byName = await P.resolveTab({ tab: t, panes, home: HOME, tabsMap: {}, known: [NOVA, VIGIA], io: io() });
  assert.deepEqual([byName.root, byName.source], [VIGIA, "tool-name"]);
});

test("tool tab: a name that matches no KNOWN root gives none (never found by looking around or via the space folder)", async () => {
  const panes = [modPane("tb9", "flujo-sql")];
  const t = tab("tb9", "SQL · OkfHub-OKF");
  const r = await P.resolveTab({ tab: t, panes, home: HOME, tabsMap: {}, known: [NOVA, VIGIA], io: io() });
  assert.equal(r.root, "");
  assert.equal(r.source, "none");
  // an ambiguous name (two known roots with that folder name) is none as well
  assert.equal(P.rootFromTabName("Logs · app", ["C:\\a\\app", "C:\\b\\app"]), "");
  assert.equal(P.rootFromTabName("Logs · app", ["C:\\a\\app", "C:\\a\\app\\"]), "C:\\a\\app");
  assert.equal(P.rootFromTabName("Sesión 1", [VIGIA]), "");
});

test("tool tab never falls back to terminal cwds of other tabs", async () => {
  const panes = [modPane("tb9", "flujo-logs"), term("tb1", NOVA, true)];
  const r = await P.resolveTab({ tab: tab("tb9", "Logs"), panes, home: HOME, tabsMap: {}, known: [], io: io() });
  assert.equal(r.root, "");
});

test("tool tab from tabs.json that points at home/unusable is ignored", async () => {
  const r = await P.resolveTab({ tab: tab("tb9", "API · x"), panes: [modPane("tb9", "flujo-api")], home: HOME, tabsMap: { tb9: HOME }, known: [], io: io() });
  assert.equal(r.root, "");
});

// ---- the registry flujo/tabs.json ------------------------------------------------------------------------------

test("tabs.json: parse tolerates garbage and BOM; nextTabsMap sets the tab and drops tabs that no longer exist", () => {
  assert.deepEqual(P.parseTabsMap("not json"), {});
  assert.deepEqual(P.parseTabsMap("\uFEFF" + JSON.stringify({ a: "C:\\x", b: 3, c: "" })), { a: "C:\\x" });
  assert.deepEqual(P.parseTabsMap(null), {});
  const r = P.nextTabsMap({ old: "C:\\old", keep: "C:\\keep" }, { tabId: "new", root: "C:\\new", liveTabIds: ["keep", "new"] });
  assert.deepEqual(r.map, { keep: "C:\\keep", new: "C:\\new" });
  assert.equal(r.changed, true);
  const same = P.nextTabsMap({ keep: "C:\\keep" }, { tabId: "keep", root: "C:\\keep", liveTabIds: ["keep"] });
  assert.equal(same.changed, false);
  const gone = P.nextTabsMap({}, { tabId: "ghost", root: "C:\\g", liveTabIds: ["other"] });
  assert.deepEqual(gone.map, {}, "a tab that does not exist is not recorded");
});

function watcherIo(files, dirs = {}, vigia = {}) {
  const store = new Map(Object.entries(files));
  const base = fakeIo(DISK);
  const w = {
    ...base,
    writes: [],
    readdir: async (p) => (dirs[String(p).replace(/\\/g, "/")] ? dirs[String(p).replace(/\\/g, "/")] : base.readdir(p)),
    readText: async (p) => store.get(String(p).replace(/\\/g, "/")) ?? null,
    writeText: async (p, text, expected) => {
      const cur = store.get(String(p).replace(/\\/g, "/")) ?? null;
      if (cur !== expected) throw new Error("stale");
      store.set(String(p).replace(/\\/g, "/"), text);
      w.writes.push([p, text]);
      return null;
    },
    store,
  };
  return w;
}
const APP = "C:/Users/demo/.config/herdr-app";

test("ProjectWatcher: pending first, then the project; notifies when it arrives; reads flujo/sesiones for known roots", async () => {
  const wio = watcherIo({
    [`${APP}/flujo/sesiones/nova.json`]: JSON.stringify({ root: NOVA }),
    [`${APP}/flujo/sesiones/rf.json`]: JSON.stringify({ root: `${VIGIA}\\beta-frontend` }),
    [`${APP}/flujo/sesiones/vigia.json`]: JSON.stringify({ root: VIGIA }),
  }, { [`${APP}/flujo/sesiones`]: ["nova.json", "rf.json", "vigia.json", "vigia-externos.json", "x-prompt.md"] });
  const w = new P.ProjectWatcher({ io: wio, appHome: APP.replace(/\//g, "\\"), home: HOME });
  const snap = { spaces: [{ active: true, folder: NOVA, tabs: [{ id: "tb1", name: "Flujo", active: true }] }], panes: [term("tb1", `${VIGIA}\\beta-frontend`, true)], terms: [] };
  let notified = 0;
  const first = w.get(snap, () => { notified++; });
  assert.equal(first.pending, true);
  assert.equal(first.root, "");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(notified, 1);
  const second = w.get(snap, () => { notified++; });
  assert.equal(second.root, VIGIA);
  assert.equal(second.project, "AppAlfa");
  assert.equal(second.source, "known");
  assert.equal(notified, 1, "no further notify when nothing changed");
});

test("ProjectWatcher: switching the tab switches the project at once from the cache; unknown project -> none, not the old one", async () => {
  const wio = watcherIo({}, { [`${APP}/flujo/sesiones`]: [] });
  const w = new P.ProjectWatcher({ io: wio, appHome: APP, home: HOME });
  const spaces = (active) => [{ active: true, tabs: [{ id: "a", name: "1", active: active === "a" }, { id: "b", name: "2", active: active === "b" }, { id: "c", name: "3", active: active === "c" }] }];
  const panes = [term("a", NOVA, true), term("b", VIGIA, true), term("c", HOME, true)];
  const view = (act) => w.get({ spaces: spaces(act), panes, terms: [] }, () => {});
  view("a"); view("b"); view("c");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(view("a").root, NOVA);
  assert.equal(view("b").root, VIGIA);
  assert.equal(view("c").root, "");
  assert.equal(view("c").pending, undefined);
});

test("ProjectWatcher: live flujo servers are known roots", async () => {
  const wio = watcherIo({}, { [`${APP}/flujo/sesiones`]: [] });
  const w = new P.ProjectWatcher({ io: wio, appHome: APP, home: HOME });
  const sp = [{ active: true, tabs: [{ id: "a", name: "1", active: true }] }];
  const snap = { spaces: sp, panes: [term("a", `${HOME}\\Desktop\\libre\\sub`, true)], terms: [{ labels: { "flujo.role": "BE", "flujo.root": `${HOME}\\Desktop\\libre` }, state: "live" }] };
  w.get(snap, () => {});
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(w.get(snap, () => {}).root, `${HOME}\\Desktop\\libre`);
});

test("registerTool: a tool mod writes {tabId: root}, drops dead tabs, ignores another instance's tab and a stale write", async () => {
  const file = `${APP}/flujo/tabs.json`;
  const wio = watcherIo({ [file]: JSON.stringify({ dead: "C:\\gone", keep: NOVA }) }, {});
  const w = new P.ProjectWatcher({ io: wio, appHome: APP, home: HOME });
  const snap = { spaces: [{ active: true, tabs: [{ id: "keep", name: "x", active: false }, { id: "tbA", name: "API · AppAlfa", active: true }] }], panes: [modPane("tbA", "flujo-api")], terms: [] };
  assert.equal(await w.registerTool(snap, "flujo-api", VIGIA), true);
  assert.deepEqual(JSON.parse(wio.store.get(file)), { keep: NOVA, tbA: VIGIA });
  // asking again is a no-op (no second write)
  assert.equal(await w.registerTool(snap, "flujo-api", VIGIA), false);
  assert.equal(wio.writes.length, 1);
  // another instance (root NOVA) rendering while the active tab is the Vigia one: tab name says otherwise -> left alone
  const w2 = new P.ProjectWatcher({ io: wio, appHome: APP, home: HOME });
  assert.equal(await w2.registerTool(snap, "flujo-api", NOVA), false);
  assert.deepEqual(JSON.parse(wio.store.get(file)).tbA, VIGIA);
  // the mod has no pane in the active tab: nothing is written
  assert.equal(await w2.registerTool({ ...snap, panes: [modPane("tbA", "flujo-sql")] }, "flujo-api", VIGIA), false);
  // home is never a root
  assert.equal(await w2.registerTool(snap, "flujo-api", HOME), false);
});

test("registerTool creates the file when it does not exist", async () => {
  const wio = watcherIo({}, {});
  const w = new P.ProjectWatcher({ io: wio, appHome: APP, home: HOME });
  const snap = { spaces: [{ active: true, tabs: [{ id: "t1", name: "SQL", active: true }] }], panes: [modPane("t1", "flujo-sql")], terms: [] };
  assert.equal(await w.registerTool(snap, "flujo-sql", NOVA), true);
  assert.deepEqual(JSON.parse(wio.store.get(`${APP}/flujo/tabs.json`)), { t1: NOVA });
});

test("a tool tab resolved from outside reads what the mod wrote (tabs.json), through the watcher", async () => {
  const wio = watcherIo({ [`${APP}/flujo/tabs.json`]: JSON.stringify({ tbA: NOVA }) }, { [`${APP}/flujo/sesiones`]: [] });
  const w = new P.ProjectWatcher({ io: wio, appHome: APP, home: HOME });
  const snap = { spaces: [{ active: true, tabs: [{ id: "tbA", name: "API · NOVA_Compras", active: true }] }], panes: [modPane("tbA", "flujo-api")], terms: [] };
  w.get(snap, () => {});
  await new Promise((r) => setTimeout(r, 20));
  const r = w.get(snap, () => {});
  assert.deepEqual([r.root, r.source], [NOVA, "tool"]);
});

test("the module is pure: no host import (node can load it) and it never reads the space folder", async () => {
  const src = (await import("node:fs")).readFileSync(path.join(here, "..", "..", "..", "mods", "es-inspector", "project.js"), "utf8");
  assert.ok(![...src.matchAll(/^import .* from "([^"]+)"/gm)].length);
  assert.ok(!/\.folder\b/.test(src.replace(/\/\/.*$/gm, "")), "project.js must not use space.folder");
});
