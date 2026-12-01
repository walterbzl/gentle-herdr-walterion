// gentle-unico (S1, S12): the inspector follows ONE Gentle Shell session (the focused one of the shown Herdr tab). The flow-tab merge of the
// 3-terminal flow (T47 / S42: flowMembers, mergeFeeds, ORQ/BE/FE chips) is gone from flow.js and main.js; flow.js keeps `singleSession` (the
// member list the work tabs read) and `memberState` (the state words the metrics sampler shares). Static checks over the wiring (the mod files
// import host modules, so node cannot run them) and the pure functions. The flow-merge tests live on in flow.test.mjs.bak-before-rb12g (the last copy taken; none was taken right before this rewrite).
// Run:  node --test flujo/tests/inspector/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector");
const read = (f) => fs.readFileSync(path.join(mod, f), "utf8");
const code = (text) => text.replace(/\/\/.*$/gm, "");
const flow = await import(pathToFileURL(path.join(mod, "flow.js")).href);

const feed = { identity: { sessionId: "s1" }, activity: { state: "working" } };

test("singleSession: the one session of the shown tab as the member list of the work tabs (no tag, no role); none without a snapshot", () => {
  assert.deepEqual(flow.singleSession(feed, "t1"), [{ short: null, role: "", feed, address: "t1" }]);
  assert.deepEqual(flow.singleSession(feed, undefined), [{ short: null, role: "", feed, address: null }]);
  assert.deepEqual(flow.singleSession(null, "t1"), []);
  assert.deepEqual(flow.singleSession(undefined, undefined), []);
});

test("memberState: a session's state in one word (blocked > working > waiting > idle), as before", () => {
  assert.equal(flow.memberState({ activity: { state: "blocked" } }).status, "blocked");
  assert.equal(flow.memberState({ pendingQuestion: { kind: "choice" } }).status, "blocked");
  assert.equal(flow.memberState({ activity: { state: "working" } }).status, "working");
  assert.equal(flow.memberState({ activity: { streaming: true } }).status, "working");
  assert.equal(flow.memberState({ activity: { state: "idle" } }).status, "idle");
  assert.equal(flow.memberState({ activity: { state: "idle" }, agents: { active: 2 } }).status, "waiting");
  assert.equal(flow.memberState({ activity: { state: "idle" }, jobs: { running: [{}] } }).status, "waiting");
  assert.equal(flow.memberState({ activity: { state: "blocked" } }).label, "Te necesita");
  assert.equal(flow.memberState(null).status, "idle");
});

test("the flow merge is gone from flow.js: no roles, no chips, no merge functions", () => {
  assert.deepEqual(Object.keys(flow).sort(), ["memberState", "singleSession"]);
  const src = code(read("flow.js"));
  assert.ok(!/ORQUESTADOR|AGENTE_BE_SQL|AGENTE_FE|mergeFeeds|flowMembers|CHIPS/.test(src));
});

test("flow.js stays pure: no host imports, no timers", () => {
  const src = code(read("flow.js"));
  assert.ok(!/^\s*import\b/m.test(src));
  assert.ok(!/timer\.every|setInterval/.test(src));
});

// ---- wiring (static) ----
test("main.js: no flow tab, no ORQ/BE/FE chip row, no merged view; the single session feeds the work tabs", () => {
  const src = code(read("main.js"));
  assert.match(src, /import \{ singleSession \} from "\.\/flow\.js"/);
  assert.match(src, /singleSession\(f, this\.address\)/);
  for (const gone of ["flowMembers", "mergeFeeds", "filterForTab", "countFor", "FLOW_TABS", "CHIPS", "pickMembers", "flowBar(", "ORQ", "AGENTE_BE_SQL", "AGENTE_FE", "this.view", "filterTab", "reviewFlow", "mergeChanges", "syncInbox"]) {
    assert.ok(!src.includes(gone), `main.js has no ${gone}`);
  }
});

test("main.js keeps the two always-off fields trabajo-tab.js still reads (flowInfo null, filter all) until T3 drops them", () => {
  const src = code(read("main.js"));
  assert.match(src, /this\.flowInfo = null;/);
  assert.match(src, /this\.filter = "all";/);
  assert.ok(!/this\.flowInfo = (?!null)/.test(src), "flowInfo is never set to anything else");
});

test("main.js: Stop / Cancel and the diff viewer go to the owner of the item, not to the focused session; no-foreign-session rules stay", () => {
  const src = code(read("main.js"));
  assert.match(src, /owner\(key, kind, args, cx, feed\)/);
  assert.match(src, /sendAction\(cx, feed \?\? this\.feed,/);
  assert.match(src, /openDiff\(path, cx, root\)/);
  assert.match(src, /this\.source\.tabTarget\(\)/, "the session of the shown Herdr tab only (snapshot.js tabSession)");
});

test("the file watchers and timers did not grow: still one FeedSource, no new setInterval / timer.every in main.js or the Cambios tab", () => {
  const main = code(read("main.js"));
  assert.equal((main.match(/new FeedSource\(/g) ?? []).length, 1);
  assert.ok(!/timer\.every|setInterval/.test(main));
  assert.ok(!/timer\.every|setInterval|watchFolder/.test(code(read("cambios-tab.js"))), "Cambios has no standing timer or watcher");
});

// ---- restored from the pre-gu5 flow.test.mjs (they were never about the flow merge) ----
// RB-12d / A-L9: by behaviour (main.js rendered under node with the host stubbed) instead of a regex over its source.
// T34 (S31): render() only draws; the same sync work runs in syncPass (from a timer, or select()), with the same conditions as before.
test("syncPass (T10 + T34): the work object is resolved whatever tab shows; its slow refresh is armed only while Workers or Todos show; Cambios is told when it left; render itself syncs nothing and only the shown tab draws", async () => {
  installHostStubs();
  globalThis.__host = { checking: () => true, appHome: () => path.join(mod, "..", ".."), home: () => path.join(mod, "..", "..", ".."), theme: () => ({}), fonts: () => [], agents: () => [], terminals: () => [], panes: () => [], spaces: () => [], focused: () => null, layout: () => null, shared: () => undefined };
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  const Main = await import(pathToFileURL(path.join(mod, "main.js")).href);
  const cx = { notify() {}, spawn() {}, timer: { after() {}, every() {} } };
  for (const tab of ["changes", "workers", "todos", "auditorias", "servidores"]) {
    const v = new Main.default();
    v.init({}, cx);
    v.tab = tab;
    const calls = [];
    v.work.sync = () => calls.push("sync");
    v.work.update = () => calls.push("update");
    v.work.arm = (_cx, showing) => calls.push(`arm:${showing()}`);
    v.notas.sync = () => calls.push("notas");
    v.live.syncAll = () => calls.push("live");
    v.scan.sync = () => calls.push("scan");
    const drawn = [];
    const cambios = [];
    const synced = [];
    const fake = (id) => ({ render: () => { drawn.push(id); return null; }, sync() { synced.push(id); }, arm() { synced.push(`${id}:arm`); }, count: () => "", leave() { cambios.push("leave"); } });
    v.cambios = { ...fake("changes"), cd: { sections: [] } };
    v.workers = fake("workers"); v.todos = fake("todos"); v.auditorias = fake("auditorias"); v.servidores = fake("servidores");
    v.proyecto = { ...fake("proyecto") };
    v.tabs = { changes: v.cambios, workers: v.workers, todos: v.todos, auditorias: v.auditorias, servidores: v.servidores };
    v.render(cx);
    assert.deepEqual(calls, ["update"], `${tab}: render only updates the cached model (no sync work)`);
    assert.deepEqual(synced, [], `${tab}: render syncs no tab`);
    assert.deepEqual(cambios, [], `${tab}: render tells Cambios nothing`);
    assert.deepEqual(drawn, [tab], `${tab}: only the shown tab draws`);
    calls.length = 0;
    v.syncPass(cx);
    const shows = tab === "workers" || tab === "todos";
    assert.deepEqual(calls.filter((c) => !c.startsWith("arm")), ["notas", "live", "sync", "scan"], `${tab}: the pass runs the old render's sync calls in order`);
    assert.equal(v.work.shown, shows, `${tab}: shown flag`);
    assert.deepEqual(calls.filter((c) => c.startsWith("arm")), shows ? ["arm:true"] : [], `${tab}: slow refresh only while shown`);
    assert.deepEqual(cambios, tab === "changes" ? [] : ["leave"], `${tab}: Cambios is told when it left`);
    assert.ok(synced.includes("servidores"), `${tab}: Servidores follows its project whatever tab shows`);
    assert.equal(synced.includes("servidores:arm"), tab === "servidores", `${tab}: the Servidores 2 s chain only while it shows`);
    assert.equal(synced.includes("proyecto"), tab === "servidores", `${tab}: the components' stack (tech chips) only while Servidores shows`);
    assert.equal(synced.includes("auditorias"), tab !== "auditorias", `${tab}: Auditorías' badge read when it is not the shown tab (its render reads it)`);
  }
});

test("render (T34): a change of what the pass follows runs it 1 ms later; any other redraw at most SYNC_MS later, one coalesced timer; the pass redraws only when it changed something", async () => {
  installHostStubs();
  const store = { "gentle-shell.feeds.digest": "d1" };
  globalThis.__host = { checking: () => false, appHome: () => path.join(mod, "..", ".."), home: () => path.join(mod, "..", "..", ".."), theme: () => ({}), fonts: () => [], agents: () => [], terminals: () => [], panes: () => [], spaces: () => [], focused: () => null, layout: () => null, shared: (k) => store[k], setShared: (k, v) => { store[k] = v; }, nextCommand: () => new Promise(() => {}), window: () => ({ visible: true }) };
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  const Main = await import(pathToFileURL(path.join(mod, "main.js")).href);
  const afters = [];
  const everies = [];
  let notified = 0;
  const cx = { notify() { notified++; }, spawn() {}, timer: { after(ms, fn) { afters.push([ms, fn]); return { cancel() {} }; }, every(ms) { everies.push(ms); return { cancel() {} }; } } };
  const v = new Main.default();
  v.init({}, cx);
  assert.deepEqual(everies, [], "no standing timer at init (the publisher's poll waits for a consumer)");
  let passes = 0;
  v.syncPass = function () { passes++; this.syncedKey = this.syncKeyOf(this.feed); };
  v.tabs[v.tab] = { render: () => null, count: () => "" };
  afters.length = 0;
  v.render(cx);
  assert.deepEqual(afters.map(([ms]) => ms), [1], "first render: the key is new, the pass runs 1 ms later");
  assert.equal(passes, 0, "never inside render");
  afters.shift()[1](cx);
  assert.equal(passes, 1);
  v.render(cx); v.render(cx); v.render(cx);
  assert.deepEqual(afters.map(([ms]) => ms), [Main.SYNC_MS], "three redraws with the same key: one coalesced pass SYNC_MS later");
  const n = notified;
  afters.shift()[1](cx);
  assert.equal(passes, 2);
  assert.equal(notified, n, "a pass that changed nothing does not redraw (no loop)");
  store["gentle-shell.feeds.digest"] = "d2";
  v.render(cx);
  assert.deepEqual(afters.map(([ms]) => ms), [1], "the feeds digest changed: the pass runs at once");
});

test("render (T10): a tab that throws does not blank the inspector: its error is the body", async () => {
  installHostStubs();
  globalThis.__host = { checking: () => true, appHome: () => path.join(mod, "..", ".."), home: () => path.join(mod, "..", "..", ".."), theme: () => ({}), fonts: () => [], agents: () => [], terminals: () => [], panes: () => [], spaces: () => [], focused: () => null, layout: () => null, shared: () => undefined };
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  const Main = await import(pathToFileURL(path.join(mod, "main.js")).href);
  const cx = { notify() {}, spawn() {}, timer: { after() {}, every() {} } };
  const v = new Main.default();
  v.init({}, cx);
  v.tab = "workers";
  v.work.sync = () => {}; v.work.update = () => {}; v.work.arm = () => {};
  v.servidores.sync = () => {}; v.auditorias.sync = () => {};
  v.tabs.workers = { render: () => { throw new Error("boom"); }, count: () => "" };
  assert.doesNotThrow(() => v.render(cx));
});

test("the strip's badges: each tab's count(); Cambios falls back to its older badge pair, else the session's own count", async () => {
  installHostStubs();
  globalThis.__host = { checking: () => true, theme: () => ({}), fonts: () => [], shared: () => undefined };
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  const Main = await import(pathToFileURL(path.join(mod, "main.js")).href);
  const v = new Main.default();
  v.tabs = { changes: { badge: () => null }, workers: { count: () => "3" } };
  v.cambios = { badge: () => ["7", null] };
  assert.equal(v.tabBadges(null).changes, "7");
  assert.equal(v.tabBadges(null).workers, "3");
  v.cambios = { badge: () => null };
  assert.equal(v.tabBadges({ changes: { summary: { files: 2 } } }).changes, "2");
  v.tabs.changes = { count: () => "9" };
  assert.equal(v.tabBadges(null).changes, "9");
});

test("cumplimiento-tab.js: age refresh and its timer only while the tab is shown (no new tight polling)", () => {
  const src = code(read("cumplimiento-tab.js"));
  assert.match(src, /freshMark\(\) \{ return this\.shown \? this\.st\.cumpl : null; \}/);
  assert.match(src, /arm\(cx, showing\)/);
  const m = /const SLOW_MS = (\d[\d_]*)/.exec(src);
  assert.ok(m && Number(m[1].replace(/_/g, "")) >= 60000, "slow interval (≥ 60 s)");
});

test("live.js: the Agents tab reads the subagent files of every shown session, once per MIN_MS, only while it shows", () => {
  const src = code(read("live.js"));
  assert.match(src, /syncAll\(cx, feeds, visible\)/);
  assert.match(src, /sync\(cx, feed, visible\) \{ this\.syncAll\(cx, \[feed\], visible\); \}/, "the single-session call keeps working");
  assert.match(src, /for \(const g of groups\) await this\.pass\(g\.dir, g\.live\)/);
  assert.match(src, /a\.short/, "the subagent card shows its agent's tag");
  assert.match(src, /view\.owner\(`agent-\$\{a\.id\}`, "cancel_subagent", \{ id: a\.id \}, cx, a\.owner\)/);
});
