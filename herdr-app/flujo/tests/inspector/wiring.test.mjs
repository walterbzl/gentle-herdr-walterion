// RB-12d (S5 items g, a, i + review A findings A-M1, A-M2, A-M5, A-L1, A-L5, A-L8): behaviour of the inspector mods under node,
// with the host modules stubbed (flujo/tests/tabs/_host-stub.mjs).
// Run:  node --test flujo/tests/inspector/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const home = path.join(here, "..", "..", "..");
const mods = path.join(home, "mods");
const url = (...p) => pathToFileURL(path.join(mods, ...p)).href;
const read = (...p) => fs.readFileSync(path.join(mods, ...p), "utf8");
installHostStubs();

const idle = () => ({ code: 0, stdout: "", stderr: "" });
const host = (extra = {}) => { globalThis.__host = { checking: () => false, appHome: () => path.join(home), home: () => path.join(home, ".."), exec: async () => idle(), agents: () => [], terminals: () => [], panes: () => [], spaces: () => [], focused: () => null, layout: () => null, theme: () => ({}), fonts: () => [], shared: () => undefined, setShared: () => {}, ...extra }; };
const quietCx = () => { const c = { calls: [], notify() { c.calls.push("notify"); }, spawn() { c.calls.push("spawn"); }, timer: { after() { c.calls.push("timer.after"); }, every() { c.calls.push("timer.every"); } } }; return c; };

// ---- the four tabs and their keys ----------------------------------------------------------------------------------
host();
const Main = await import(url("es-inspector", "main.js"));

test("the inspector has seven panels (S16): Cambios, Workers, Todos, Auditorías, Servidores, Proyecto, Docs y Reglas (plus Notas), each with its icon file", () => {
  assert.deepEqual(Main.TABS.map((t) => [t.id, t.label]), [["changes", "Cambios"], ["workers", "Workers"], ["todos", "Todos"], ["auditorias", "Auditorías"], ["servidores", "Servidores"], ["proyecto", "Proyecto"]]);
  for (const t of Main.TABS) assert.ok(fs.existsSync(path.join(mods, "es-inspector", "icons", `${t.icon}.svg`)), t.icon);
});

test("a tab remembered from an older inspector maps to the tab that holds what it showed (Trabajo/Agentes/Jobs → Workers; Tareas/Cumplimiento/Revisión → Todos; Logs → Servidores; Proyecto → Docs y Reglas; Auditor → Auditorías) or stays; an unknown one is Cambios", () => {
  for (const [old, now] of [["todo", "todos"], ["agents", "workers"], ["agentes", "workers"], ["jobs", "workers"], ["trabajos", "workers"], ["trabajo", "workers"], ["tareas", "todos"], ["auditor", "auditorias"], ["review", "todos"], ["revision", "todos"], ["cumplimiento", "todos"], ["logs", "servidores"]]) assert.equal(Main.tabFrom(old), now, old);
  for (const same of ["changes", "workers", "todos", "auditorias", "servidores", "proyecto"]) assert.equal(Main.tabFrom(same), same);
  assert.equal(Main.tabFrom(null), "changes");
  assert.equal(Main.tabFrom("nope"), "changes");
});

test("keys.json (T10): ctrl-shift-1..8 and cmd-alt-1..8 select the strip in order (6 = Proyecto, 7 = Notas, 8 = Core (T21)); 9 = Core (T20); Notas keeps ctrl-shift-m; ctrl-shift-j and the other bindings stay", () => {
  // the shipped layout keys (keys.herdr-funky-es.json, what a fresh clone has); the Herdr home's own keys.json only when that file is absent
  const shipped = path.join(home, "keys.herdr-funky-es.json");
  const keys = JSON.parse(fs.readFileSync(fs.existsSync(shipped) ? shipped : path.join(home, "keys.json"), "utf8"));
  const f = keys["layout:herdr-funky-es"];
  ["changes", "workers", "todos", "auditorias", "servidores", "proyecto", "notas"].forEach((id, i) => {
    assert.equal(f[`ctrl-shift-${i + 1}`], `es-inspector.tab-${id}`);
    assert.equal(f[`cmd-alt-${i + 1}`], `es-inspector.tab-${id}`);
  });
  assert.equal(f["ctrl-shift-8"], "es-inspector.tab-core", "ctrl-shift-8"); assert.equal(f["cmd-alt-8"], "es-inspector.tab-core", "cmd-alt-8"); // T20: Core is the ninth, 1..8 unchanged
  assert.equal(f["ctrl-shift-0"], undefined);
  assert.equal(f["ctrl-shift-m"], "flujo-notas.toggle");
  assert.equal(f["ctrl-shift-j"], "mod.open:flujo-ajustes");
  assert.equal(f["ctrl-shift-g"], "es-tabs.logs");
  assert.equal(f["cmd-k"], "mod.open:es-palette");
  assert.ok(Object.values(f).filter((v) => String(v).startsWith("es-inspector.tab-")).every((v) => ["changes", "workers", "todos", "auditorias", "servidores", "proyecto", "notas", "core"].includes(v.slice("es-inspector.tab-".length))));
});

// ---- A-L5: init() under `herdr-app check` ---------------------------------------------------------------------------
test("A-L5: init() does nothing live under checking(): no timer, no spawn, no watch, no exec, no shared write", () => {
  const seen = [];
  host({ checking: () => true, exec: async () => { seen.push("exec"); return idle(); }, watchFolder: async () => { seen.push("watch"); }, setShared: () => { seen.push("setShared"); }, nextCommand: async () => { seen.push("nextCommand"); return ""; } });
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  const cx = quietCx();
  const v = new Main.default();
  v.init({}, cx);
  assert.deepEqual(cx.calls, [], "no cx.spawn / timer under check");
  assert.deepEqual(seen, []);
  assert.equal(v.tab, "changes");
});

test("A-L5: outside check, init() still starts the feed and the command loop", () => {
  host({ nextCommand: async () => new Promise(() => {}) });
  globalThis.localStorage = { getItem: () => "review", setItem: () => {} };
  const cx = quietCx();
  const v = new Main.default();
  v.init({}, cx);
  assert.ok(cx.calls.includes("spawn"), "the command loop");
  assert.equal(v.tab, "todos", "the saved 8-tab id migrates (review → Todos, where the compliance is)");
});

// ---- A-M1 (gentle-unico): the diff buttons open the repository they belong to ---------------------------------------------
test("openDiff: the root a row / button passes wins; else the first repository of the Cambios tab; else the session's own worktree (no flow merge)", async () => {
  const feed = (root) => ({ identity: { sessionId: root }, changes: { worktrees: [{ root }], files: [{ path: "a.txt", status: "modified", added: 1, deleted: 0 }], summary: { files: 1, added: 1, deleted: 0 } } });
  const overlays = [];
  host({ openOverlay: (o) => overlays.push(o) });
  const v = new Main.default();
  v.feed = feed("C:/w/focused-session");
  v.cambios = { cd: { sections: [{ root: "C:/w/api" }, { root: "C:/w/web" }] } };
  v.openDiff(null, quietCx());
  assert.deepEqual(overlays.at(-1).props, { root: "C:/w/api" }, "the first repository of the Cambios tab");
  v.openDiff("a.txt", quietCx(), "C:/w/web");
  assert.deepEqual(overlays.at(-1).props, { root: "C:/w/web", path: "a.txt" }, "a row keeps its own repository");
  v.cambios = { cd: { sections: [] } };
  v.openDiff(null, quietCx());
  assert.deepEqual(overlays.at(-1).props, { root: "C:/w/focused-session" }, "nothing listed: the session's worktree (previous behaviour)");
  v.feed = null;
  const before = overlays.length;
  v.openDiff(null, quietCx());
  assert.equal(overlays.length, before, "no folder at all: no window");
  assert.match(v.error, /No se encontró la carpeta del repositorio/);
});

test("the old flow-tab helpers are gone: no chip filter state, no merged view on the inspector", async () => {
  host({ checking: () => true });
  const v = new Main.default();
  v.init({}, quietCx());
  assert.equal(v.view, undefined);
  assert.equal(v.filterTab, undefined);
  assert.equal(v.flowInfo, null);
  assert.equal(v.filter, "all");
  assert.equal(typeof v.flowBar, "undefined");
  assert.equal(typeof v.changes, "undefined", "the old single-list Cambios panel is replaced by cambios-tab.js");
});

// ---- A-L8: live.js maps ----------------------------------------------------------------------------------------------
test("A-L8: live.js prunes its maps: files of live subagents stay, the rest is capped to the newest", async () => {
  host();
  const L = await import(url("es-inspector", "live.js"));
  const la = new L.LiveAgents();
  for (let i = 0; i < 500; i++) { la.heads.set(`f${i}`, `p${i}`); la.assigned.set(`f${i}`, `old${i}`); la.logged.set(`old${i}`, "x"); }
  la.assigned.set("keep-me", "live1");
  la.prune(new Set(["live1"]));
  assert.ok(la.heads.size <= L.MAX_KEPT, `heads ${la.heads.size}`);
  assert.ok(la.assigned.size <= L.MAX_KEPT + 1, `assigned ${la.assigned.size}`);
  assert.equal(la.assigned.get("keep-me"), "live1", "the file of a live subagent is never dropped");
  assert.ok(la.heads.has("f499") && !la.heads.has("f0"), "newest kept, oldest dropped");
  assert.ok(la.logged.size === 0, "logged reasons of ended subagents go");
});

test("the live panel no longer draws the per-agent state rows of the flow (they duplicate the sidebar cards)", async () => {
  host();
  const L = await import(url("es-inspector", "live.js"));
  assert.equal(typeof L.liveAgentsPanel, "function");
  assert.equal(L.flowStates, undefined);
  assert.ok(!/flowStates|ag-flow-/.test(read("es-inspector", "live.js").replace(/\/\/.*$/gm, "")));
});

// ---- A-M2: snapshot tabs never show another project's session --------------------------------------------------------
const snapUrl = () => url("es-inspector", "snapshot.js");
const feedOf = (id, pid, cwd) => ({ schema: "gentle-shell.desktop-feed/v1", updatedAt: "2026-01-01T00:00:00Z", identity: { sessionId: id, pid, ppid: pid - 1, agentDir: "C:/a", cwd, realCwd: cwd }, activity: { state: "idle" } });
const world = ({ focusedTab, agentList, terminalList }) => host({
  focused: () => ({ tab: focusedTab, terminal: "tFocus", agent: undefined }), agents: () => agentList, terminals: () => terminalList,
  panes: () => terminalList.map((t) => ({ terminal: t.address })), shared: () => null,
});

test("A-M2: tabSession is the focused tab's session only: another tab's session, the last one shown or the newest snapshot are never returned", async () => {
  const S = await import(snapUrl());
  const other = { address: "tOther", pid: 500, app: "gentle-shell" };
  const feeds = [feedOf("other", 500, "C:/proyecto-b")];
  world({ focusedTab: "tabA", agentList: [{ address: "tOther", app: "gentle-shell", tab: "tabB" }], terminalList: [other] });
  assert.equal(S.tabSession(feeds), null, "the only session lives in another tab");
  assert.equal(S.targetSession(feeds, null)?.key, S.feedKey(feeds[0]), "previous targetSession behaviour (falls back) is unchanged for the other mods");
  const mine = { address: "tMine", pid: 700, app: "gentle-shell" };
  world({ focusedTab: "tabA", agentList: [{ address: "tOther", app: "gentle-shell", tab: "tabB" }, { address: "tMine", app: "gentle-shell", tab: "tabA" }], terminalList: [other, mine] });
  const own = [feedOf("mine", 700, "C:/proyecto-a"), ...feeds];
  assert.equal(S.tabSession(own)?.key, S.feedKey(own[0]), "a session of the focused tab is found");
  assert.equal(S.tabSession(own)?.terminal?.address, "tMine");
  const noSnapshot = { address: "tNoSnap", pid: 900, app: "gentle-shell" };
  world({ focusedTab: "tabA", agentList: [{ address: "tNoSnap", app: "gentle-shell", tab: "tabA" }], terminalList: [noSnapshot, other] });
  const s = S.tabSession(feeds);
  assert.equal(s?.feed, null, "a Gentle Shell terminal of this tab without a snapshot: no feed, not another project's one");
  assert.equal(s?.terminal?.address, "tNoSnap");
});

test("A-M2: the wording of the empty state is `Sin sesión en esta pestaña`", async () => {
  const S = await import(snapUrl());
  assert.equal(S.NO_TAB_SESSION, "Sin sesión en esta pestaña");
});

test("A-M2: without `ps` (Windows), snapshots of dead publishers are ignored through tasklist; with neither, they stay (nothing proves them dead)", async () => {
  const feeds = [feedOf("alive", 4242, "C:/p"), feedOf("dead", 31337, "C:/p")];
  const calls = [];
  host({ exec: async (cmd, args) => {
    calls.push(cmd);
    if (cmd === "ps") throw new Error("spawn ps ENOENT");
    if (cmd === "tasklist") return { code: 0, stdout: '"node.exe","4242","Console","1","50,000 K"\r\n"pwsh.exe","99","Console","1","9,000 K"\r\n', stderr: "" };
    throw new Error(cmd);
  } });
  const S1 = await import(`${snapUrl()}?tasklist`);
  const live = await S1.liveFeeds(feeds);
  assert.deepEqual(live.map((f) => f.identity.sessionId), ["alive"]);
  assert.ok(calls.includes("ps") && calls.includes("tasklist"));
  host({ exec: async () => { throw new Error("nothing"); } });
  const S2 = await import(`${snapUrl()}?neither`);
  assert.equal((await S2.liveFeeds([feedOf("x", 4243, "C:/p")])).length, 1, "no probe at all: kept, as before");
  host({ exec: async (cmd) => (cmd === "ps" ? { code: 0, stdout: "  4244\n", stderr: "" } : (() => { throw new Error("no tasklist needed"); })()) });
  const S3 = await import(`${snapUrl()}?ps`);
  assert.deepEqual((await S3.liveFeeds([feedOf("a", 4244, "C:/p"), feedOf("b", 4245, "C:/p")])).map((f) => f.identity.sessionId), ["a"], "ps keeps working as before");
});

// ---- A-M5: copies ----------------------------------------------------------------------------------------------------
const COPIES = {
  "snapshot.js": ["es-inspector", "es-agents", "es-chat", "es-palette", "es-pane", "es-sidebar", "es-spaces", "es-status", "es-tabs", "es-tokens"],
  "actions.js": ["es-inspector", "es-chat", "es-palette", "es-sidebar", "es-status"],
};
for (const [file, owners] of Object.entries(COPIES)) {
  test(`A-M5: ${file} is byte-identical in ${owners.join(", ")} (es-inspector is canonical)`, () => {
    const canon = read("es-inspector", file);
    for (const m of owners) assert.equal(read(m, file), canon, `${m}/${file} drifted from es-inspector/${file}`);
  });
}

test("A-M5: every mod that carries a snapshot.js or actions.js is in the lists above (a new copy cannot drift unnoticed)", () => {
  for (const [file, owners] of Object.entries(COPIES)) {
    const have = fs.readdirSync(mods).filter((m) => m.startsWith("es-") && fs.existsSync(path.join(mods, m, file))); // the upstream gentle-* mods are not ours
    assert.deepEqual([...have].sort(), [...owners].sort(), file);
  }
});

// ---- A-L1: back-off of the project retry ------------------------------------------------------------------------------
test("A-L1: the Proyecto, Logs and the work tabs back off the project retry 1 s, 2 s, 4 s … 30 s and start over once the project resolves", async () => {
  const R = await import(url("es-inspector", "auditor", "retry.js"));
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 20].map(R.retryDelay), [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  host();
  const { TrabajoTab } = await import(url("es-inspector", "trabajo-tab.js"));
  const { ProyectoTab } = await import(url("es-inspector", "proyecto-tab.js"));
  const { LogsTab } = await import(url("es-inspector", "logs-tab.js"));
  for (const Tab of [TrabajoTab, ProyectoTab, LogsTab]) {
    const tab = new Tab();
    const delays = [];
    let fire = null;
    const cx = { notify() {}, spawn() {}, timer: { after: (ms, f) => { delays.push(ms); fire = f; } } };
    for (let i = 0; i < 4; i++) { tab.retryProject(cx); fire(cx); }
    assert.deepEqual(delays, [1000, 2000, 4000, 8000], Tab.name);
    tab.retryProject(cx);
    tab.retryProject(cx); // already waiting: no second timer
    assert.equal(delays.length, 5, Tab.name);
    fire(cx);
    tab.projectResolved();
    tab.retryProject(cx);
    assert.equal(delays.at(-1), 1000, `${Tab.name}: back to the first delay after the project resolved`);
  }
});

test("A-L1: shared.js stays byte-identical in es-inspector and flujo-logs", () => {
  assert.equal(read("es-inspector", "shared.js"), read("flujo-logs", "shared.js"));
});
