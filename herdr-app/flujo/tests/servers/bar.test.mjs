// T12b (S5 e/f + A-M3, A-L2, A-L4, A-L6, B-M5): the Servidores bar of the Logs tab (Copiar URL, Ver todos), what the tab
// polls, the restored source, the 13th file, and what the publisher (es-inspector/publisher.js) reads and publishes. The mods run for real under node with the
// host stubbed (tabs/_host-stub.mjs).
// Run:  node --test flujo/tests/servers/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods");
const url = (rel) => pathToFileURL(path.join(mods, rel)).href;
const read = (...p) => fs.readFileSync(path.join(mods, ...p), "utf8");
const code = (s) => s.replace(/\/\/.*$/gm, "");
installHostStubs();
const root = "C:\\x\\AppAlfa";
const term = (name, role, state = "live", extra = {}) => ({ address: `t-${name}`, name, state, cwd: root, labels: { "flujo.role": role, "flujo.root": root }, ...extra });
const tick = () => new Promise((r) => setTimeout(r, 5));

// ---- Servidores bar: Copiar URL ------------------------------------------------------------------------------------
const { ServersSection } = await import(url("es-inspector/servers-section.js"));

function cxStub() {
  const cx = { clip: [], notifies: 0, timers: [] };
  cx.write_to_clipboard = (t) => { cx.clip.push(t); };
  cx.notify = () => { cx.notifies++; };
  cx.timer = { after: (ms, f) => { cx.timers.push([ms, f]); } };
  cx.spawn = (f) => f(cx);
  return cx;
}
const colors = new Proxy({}, { get: () => "#ffffff" });

test("Copiar URL copies the URL of the server (BE and FE alike), flashes ✓ and the flash ends by itself", () => {
  const sv = new ServersSection();
  const cx = cxStub();
  const fe = { role: "FE", term: term("app-fe", "FE", "live", { labels: { "flujo.role": "FE", "flujo.root": root, "flujo.cmd": "vite --port 5173" } }) };
  const be = { role: "BE", term: term("app-be", "BE") };
  assert.equal(sv.url(fe, ""), "http://localhost:5173");
  assert.equal(sv.url(be, "Backend escuchando en :9802"), "http://localhost:9802");
  assert.equal(sv.url(be, ""), "http://localhost:9802", "kept once the line scrolled out of the log window");
  assert.equal(sv.isCopied(fe.term.address), false);
  sv.copyUrl(fe, cx);
  sv.copyUrl(be, cx);
  assert.deepEqual(cx.clip, ["http://localhost:5173", "http://localhost:9802"]);
  assert.equal(sv.isCopied(fe.term.address), true);
  assert.ok(cx.notifies >= 2);
  assert.ok(cx.timers.length >= 1, "a timer redraws once the flash is over");
  const real = Date.now;
  Date.now = () => real() + 5000;
  try { assert.equal(sv.isCopied(fe.term.address), false); } finally { Date.now = real; }
});

test("Copiar URL uses the url the publisher published when the log tail no longer says it; the port shown comes from it too", () => {
  globalThis.__host = { shared: (k) => (k === "flujo.logs" ? { [root]: { FE: { name: "app-fe", url: "https://localhost:5173" } } } : undefined) };
  const sv = new ServersSection();
  const cx = cxStub();
  const s = { role: "FE", term: term("app-fe", "FE") };
  assert.equal(sv.url(s, "50 lines with no address"), "https://localhost:5173");
  assert.equal(sv.port(s, "50 lines with no address"), 5173);
  sv.copyUrl(s, cx);
  assert.deepEqual(cx.clip, ["https://localhost:5173"]);
  globalThis.__host = {};
});

test("Copiar URL with no port known copies nothing", () => {
  const sv = new ServersSection();
  const cx = cxStub();
  const s = { role: "FE", term: term("app-fe", "FE") };
  assert.equal(sv.url(s, "compiled"), null);
  sv.copyUrl(s, cx);
  assert.deepEqual(cx.clip, []);
  assert.equal(sv.isCopied(s.term.address), false);
});

test("view: the bar builds with a row per server, with Ver todos, and with none (the empty state is unchanged)", () => {
  const sv = new ServersSection();
  const raw = () => "Backend escuchando en :9802";
  const opts = { onAll: () => {}, allActive: true };
  const be = term("app-be", "BE");
  assert.equal(sv.view(colors, "", [], raw, opts), null);
  assert.ok(sv.view(colors, root, [], raw, opts), "none: compact line + Iniciar flujo");
  assert.ok(sv.view(colors, root, [be, term("app-fe", "FE", "exited", { exit_code: 1 })], raw, opts));
  assert.ok(sv.view(colors, root, [be], raw), "opts are optional");
});

test("servers-section.js / logs-tab.js wiring (gentle-unico T10, S14): Copiar URL per server block; the segmented Todos | BE | FE replaces Ver todos; Detener/Reiniciar/Ver stay", () => {
  const s = code(read("es-inspector", "servers-section.js"));
  assert.match(s, /"Copiar URL"/);
  assert.match(s, /this\.copyUrl\(s, cx\)/);
  assert.match(s, /write_to_clipboard\(url\)/);
  assert.match(s, /"✓ Copiado"/);
  assert.ok(!/"Ver todos"/.test(s), "no Ver todos button: the Todos segment of the logs does it");
  assert.ok(!/onAll/.test(s));
  assert.match(s, /export const SEGMENTS = \[\{ id: ALL, label: "Todos" \}, \{ id: serverId\("BE"\), label: "BE" \}, \{ id: serverId\("FE"\), label: "FE" \}\]/);
  assert.match(s, /onClick: \(\) => this\.askStop\(s\)/);
  assert.match(s, /onClick: \(_e, cx\) => this\.act\(s, "restart", cx\)/);
  assert.match(s, /run\("terminal\.peek", \{ terminal: address \}\)/);
  const t = code(read("es-inspector", "logs-tab.js"));
  assert.match(t, /SEGMENTS\.map\(\(sg\) =>/, "the Logs tab draws the segmented control");
  assert.match(t, /\.on_click\(\(_e, cx2\) => this\.setActive\(sg\.id, cx2\)\)/, "a segment selects its source; Todos is ALL");
  assert.ok(!/onAll/.test(t));
  assert.match(t, /pickByRole\(terminals\(\), root\)/, "the Logs tab picks servers with the bar's rule");
  assert.ok(!/serversByRole\(/.test(t));
});

// ---- the Logs tab: polling, restored source, 13th file -------------------------------------------------------------------
const { LogsTab } = await import(url("es-inspector/logs-tab.js"));
const { LogModel, ALL, fileId } = await import(url("es-inspector/model.js"));
const { MAX_FILES } = await import(url("es-inspector/sources.js"));

function fakeDeps() {
  const d = { delta: [], hc: [] };
  Object.assign(d, {
    now: () => Date.now(),
    hcRead: async (a) => { d.hc.push(a); return "x"; },
    readText: async () => null,
    runPs: async () => "MISSING",
    readDelta: async (p) => { d.delta.push(p); return "MISSING"; },
    sharedLog: () => null,
  });
  return d;
}
function tabWith(paths, active = ALL) {
  const tab = Object.create(LogsTab.prototype);
  tab.deps = fakeDeps();
  tab.model = new LogModel(tab.deps);
  tab.model.setFiles(paths);
  tab.files = paths;
  tab.root = root;
  tab.active = active;
  tab.tail = true;
  tab.fileAt = new Map();
  return tab;
}
const A = "C:\\logs\\a.log", B = "C:\\logs\\b.log";
const filesIn = (ids) => ids.filter((i) => i.startsWith("file:"));
function markLoaded(tab) { for (const id of tab.model.ids()) tab.model.get(id).loaded = true; }

test("A-M3: a file source that is not the active one is not polled every tick (only Todos reads it, at most every 15 s)", () => {
  const tab = tabWith([A, B], fileId(A));
  markLoaded(tab);
  assert.deepEqual(filesIn(tab.pollIds(false)), [fileId(A)], "active file only");
  const all = tabWith([A, B], ALL);
  markLoaded(all);
  const now = Date.now();
  all.fileAt = new Map([[fileId(A), now - 3000], [fileId(B), now - 3000]]);
  assert.deepEqual(filesIn(all.pollIds(false)), [], "Todos: files read 3 s ago are left alone");
  all.fileAt = new Map([[fileId(A), now - 16000], [fileId(B), now - 3000]]);
  assert.deepEqual(filesIn(all.pollIds(false)), [fileId(A)], "Todos: a stale one is read again");
  const srv = tabWith([A], "sv:BE");
  markLoaded(srv);
  assert.deepEqual(filesIn(srv.pollIds(false)), [], "a server shown: no file is read");
  assert.ok(srv.pollIds(false).includes("sv:BE") && srv.pollIds(false).includes("sv:FE"), "servers keep their 2 s read");
});

test("A-M3: poll() stamps the files it reads, so a tick later they are not read again; unloaded files are read once", async () => {
  const tab = tabWith([A, B], ALL);
  tab.polling = false;
  const cx = { spawn: (f) => f({ notify() {} }) };
  globalThis.__host = { window: () => ({ visible: true }) };
  assert.equal(filesIn(tab.pollIds(false)).length, 2, "never read: both are read once");
  tab.poll(cx);
  await tick();
  assert.equal(tab.deps.delta.length, 2);
  markLoaded(tab);
  assert.deepEqual(filesIn(tab.pollIds(false)), [], "just read: left alone for 15 s");
  tab.poll(cx);
  await tick();
  assert.equal(tab.deps.delta.length, 2, "no powershell per file on the next tick");
});

test("A-L4: the source picked before the restart is restored once the files load", async () => {
  const store = new Map([["logsSource", fileId(A)]]);
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, String(v)); } };
  globalThis.__host = {
    checking: () => true, appHome: () => "C:\\H", terminals: () => [],
    readTextFile: async () => JSON.stringify({ version: 1, files: [A, B] }),
  };
  const cx = { notify() {}, spawn: (f) => f({ notify() {} }) };
  const tab = tabWith([], ALL);
  tab.loadStore(root, cx);
  await tick(); await tick();
  assert.equal(tab.active, fileId(A));
  assert.equal(store.get("logsSource"), fileId(A), "the stored choice is not overwritten");
  // a stored source that no longer exists stays on Todos
  store.set("logsSource", fileId("C:\\gone.log"));
  const tab2 = tabWith([], ALL);
  tab2.loadStore(root, cx);
  await tick(); await tick();
  assert.equal(tab2.active, ALL);
});

test("A-L4: adding a 13th file says so instead of dropping it silently", async () => {
  const many = Array.from({ length: MAX_FILES + 2 }, (_, i) => `C:\\logs\\f${i}.log`);
  const tab = tabWith([], ALL);
  tab.saveStore = () => {};
  tab.poll = () => {};
  tab.setActive = () => {};
  tab.toast = "";
  globalThis.__host = { pickFiles: async () => many };
  await tab.pick({ notify() {}, timer: { after() {} } });
  assert.equal(tab.files.length, MAX_FILES);
  assert.match(tab.toast, new RegExp(String(MAX_FILES)));
  assert.match(tab.toast, /2 /);
  tab.toast = "";
  globalThis.__host = { pickFiles: async () => [many[0]] };
  await tab.pick({ notify() {}, timer: { after() {} } }); // a file already open: nothing dropped, nothing said
  assert.equal(tab.toast, "");
});

// ---- the publisher: reads only for a consumer, publishes a bounded tail, clears dead keys ---------------------------------------
async function panel(list) {
  const { default: Panel } = await import(url("es-inspector/publisher.js"));
  const p = Object.create(Panel.prototype);
  p.logs = new Map(); p.pub = null; p.pubAt = null; p.beatAt = null; p.pubPending = false; p.loading = false;
  p.readRoots = new Set();
  p.servers = () => list;
  return p;
}
function host(extra = {}) {
  const h = { sets: [], store: new Map(), hc: [] };
  globalThis.__host = {
    terminals: () => (extra.terms ?? []), shared: (k) => h.store.get(k), setShared: (k, v) => { h.sets.push([k, v]); h.store.set(k, v); },
    window: () => ({ visible: true }), panes: () => extra.panes ?? [],
    hc: async (args) => { h.hc.push(args); return { code: 0, stdout: Array.from({ length: 300 }, (_, i) => `line ${i}`).join("\n"), stderr: "" }; },
  };
  return h;
}
const cxNow = () => { const cx = { timer: { after: (_ms, f) => f(cx) }, notify() {} }; cx.spawn = (f) => f(cx); return cx; };

test("the publisher reads `hc read --lines 300` only while a consumer shows", async () => {
  const be = term("a-be", "BE");
  const h = host({ terms: [be] });
  const p = await panel([{ role: "BE", term: be }]);
  const cx = cxNow();
  p.refresh(cx); await tick();
  assert.equal(h.hc.length, 0, "no consumer: no hc read");
  h.store.set("es-inspector.tab", "logs");
  p.refresh(cx); await tick();
  assert.deepEqual(h.hc, [["read", "t-a-be", "--lines", "300"]]);
  h.store.set("es-inspector.tab", "agentes");
  h.hc.length = 0;
  p.refresh(cx); await tick();
  assert.equal(h.hc.length, 0, "the consumer left");
  h.store.set("flujo-logs.shown", Date.now());
  p.refresh(cx); await tick();
  assert.equal(h.hc.length, 1, "a shown flujo-logs tab is a consumer too");
});

test("the publisher publishes at most 50 lines per server in flujo.logs", async () => {
  const be = term("a-be", "BE");
  const h = host({ terms: [be] });
  h.store.set("es-inspector.tab", "logs");
  const p = await panel([{ role: "BE", term: be }]);
  p.refresh(cxNow()); await tick(); await tick();
  const pub = h.sets.filter(([k]) => k === "flujo.logs").at(-1)[1];
  const lines = pub[root].BE.lines;
  assert.equal(lines.length, 50);
  assert.equal(lines.at(-1), "line 299");
  assert.equal(lines[0], "line 250");
});

test("the publisher clears the dead dbg.* / t38d.* keys of the shared store once", async () => {
  const h = host({ panes: [{ pane: "pX1" }] });
  h.store.set("dbg.BE", { given: 1 });
  h.store.set("dbg.FE", { given: 2 });
  h.store.set("dbg.head.pX1", { props: 1 });
  h.store.set("t38d.deps", { x: 1 });
  h.store.set("flujo.logs", { keep: 1 });
  const p = await panel([]);
  p.cleanDeadKeys();
  const cleared = h.sets.map(([k, v]) => [k, v]).sort();
  assert.deepEqual(cleared.map(([k]) => k), ["dbg.BE", "dbg.FE", "dbg.head.pX1", "t38d.deps"]);
  assert.ok(cleared.every(([, v]) => v === null));
  assert.deepEqual(h.store.get("flujo.logs"), { keep: 1 }, "live keys are not touched");
  p.cleanDeadKeys();
  assert.equal(h.sets.length, 4, "once");
});

test("publisher.js: the 300-line read constant, the consumer check and the one-time cleanup are wired", () => {
  const s = code(read("es-inspector", "publisher.js"));
  assert.match(s, /String\(READ_LINES\)/);
  assert.match(s, /consumerShowing\(/);
  assert.match(s, /this\.cleanDeadKeys\(\)/);
});
