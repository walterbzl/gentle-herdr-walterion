// S18: «Abrir terminal» / «Ver» open the same peek window: a Herdr terminal -> terminal.peek; a Gentle Shell subagent (no Herdr terminal) -> the floating
// window of the same look streaming its session; nothing found -> a visible line, no window. Under node with the host stubbed.
// Run:  node --test flujo/tests/trabajo/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const home = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const mod = path.join(home, "mods", "es-inspector");
installHostStubs();
const calls = { run: [], overlay: [], close: [] };
globalThis.__host = {
  checking: () => false, theme: () => ({}), fonts: () => [], home: () => "C:/u", appHome: () => home,
  run: (name, args) => { calls.run.push([name, args]); return null; },
  openOverlay: (spec) => { calls.overlay.push(spec); return "ov1"; },
  closeOverlay: (id) => { calls.close.push(id); return null; },
  props: () => ({ overlay: "ov9" }),
  terminals: () => [{ address: "t9", name: "job-abc123 build" }],
  agents: () => [],
  exec: async () => ({ code: 1, stdout: "", stderr: "" }),
  readTextFile: async () => null,
};
const W = await import(pathToFileURL(path.join(mod, "workers-tab.js")).href);
const P = await import(pathToFileURL(path.join(mod, "trabajo", "peek.js")).href);
const cx = { notify() {}, spawn() {}, timer: { after() {} } };

test("peekSpec: a floating window of the inspector mod keyed per subagent, carrying only the file and the title", () => {
  const s = P.peekSpec({ id: "ag1", file: "C:/s/a.jsonl", title: "worker T10C" });
  assert.deepEqual(s, { mod: "es-inspector", kind: "window", key: "es-peek-ag1", width: 0.62, height: 0.7, props: { peek: { file: "C:/s/a.jsonl", title: "worker T10C" } } });
});

test("Abrir terminal of a subagent: its session file -> the peek window; a Herdr terminal that carries the id -> terminal.peek; no file yet -> a visible line and no window", () => {
  calls.run.length = 0; calls.overlay.length = 0;
  const host = { live: { byId: new Map([["ag1", { file: "C:/s/a.jsonl" }]]) }, error: null };
  const t = new W.WorkersTab(host);
  assert.equal(t.openTerminal({ id: "ag1", name: "worker T10C" }, cx), "window");
  assert.equal(calls.overlay.length, 1);
  assert.equal(calls.overlay[0].props.peek.file, "C:/s/a.jsonl");
  assert.equal(calls.overlay[0].props.peek.title, "worker T10C");
  assert.deepEqual(calls.run, []);
  // a job that has its own Herdr terminal
  assert.equal(t.openTerminal({ id: "abc123", name: "build" }, cx), "peek");
  assert.deepEqual(calls.run.at(-1), ["terminal.peek", { terminal: "t9" }]);
  assert.equal(calls.overlay.length, 1, "no second window");
  // nothing known
  host.error = null;
  assert.equal(t.openTerminal({ id: "zzz", name: "x" }, cx), "none");
  assert.match(host.error, /no se encontró la sesión/);
  assert.equal(calls.overlay.length, 1);
});

test("the inline SALIDA block is gone from Workers, and every job offers «Ver salida» (T18: its Herdr terminal when it has one, else its log)", () => {
  const src = fs.readFileSync(path.join(mod, "workers-tab.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/SALIDA|terminalView|this\.terminal\b/.test(src));
  assert.match(src, /wk-job-out-/);
  assert.ok(!/wk-job-term-/.test(src));
  const t = new W.WorkersTab({});
  assert.equal(t.herdrTerminalOf({ id: "abc123" }), "t9");
  assert.equal(t.herdrTerminalOf({ id: "nope" }), null);
  assert.equal(t.herdrTerminalOf({}), null);
});

test("PeekWindow: title bar with the name, ↗ keep and ✕; ✕ closes this window's overlay; keep reopens it with keep: true; renders before and after reading", () => {
  calls.overlay.length = 0; calls.close.length = 0;
  const w = new P.PeekWindow({ file: "C:/s/a.jsonl", title: "worker T10C" });
  assert.ok(w.render(), "before the first read");
  w.lines = [{ kind: "user", head: "", lines: ["Spec: x"], more: 0 }, { kind: "thought", head: "", lines: ["plan"], more: 1 }, { kind: "say", head: "", lines: ["fine"], more: 0 },
    { kind: "call", head: "Read a.js", lines: ["fine"], more: 2, error: false, running: false }, { kind: "call", head: "Bash npm test", lines: [], more: 0, error: false, running: true },
    { kind: "call", head: "Bash x", lines: ["boom"], more: 0, error: true, running: false }, { kind: "result", head: "", lines: ["orphan"], more: 0 }, { kind: "chunk", head: "", lines: ["a"], more: 3, before: true, error: true }];
  assert.ok(w.render(), "with one box of every kind");
  assert.doesNotThrow(() => w.close()); // closeOverlay is the host's (not in the node stub)
  w.keep();
  assert.equal(calls.overlay.at(-1).keep, true);
  assert.equal(calls.overlay.at(-1).props.peek.title, "worker T10C");
  const src = fs.readFileSync(path.join(mod, "trabajo", "peek.js"), "utf8");
  assert.match(src, /"↗ keep"/);
  assert.match(src, /"✕"/);
});

test("PeekWindow.read: tails the subagent's session file and keeps the lines; a missing file says so", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t10-peek-"));
  try {
    const file = path.join(dir, "s.jsonl").replace(/\\/g, "/");
    const entry = (message) => JSON.stringify({ type: "message", timestamp: "2026-01-01T00:00:00Z", message });
    fs.writeFileSync(file, [entry({ role: "assistant", content: [{ type: "toolCall", id: "c1", name: "Read", arguments: { path: "a.js" } }] }), entry({ role: "toolResult", toolCallId: "c1", content: [{ type: "text", text: "hello" }] })].join("\n") + "\n");
    const w = new P.PeekWindow({ file, title: "t" });
    globalThis.__host.exec = async (cmd, args) => ({ code: 0, stdout: fs.readFileSync(args.at(-1), "utf8"), stderr: "" });
    let spawned = null;
    w.read({ spawn: (f) => { spawned = f(cx); } });
    await spawned;
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(w.lines.map((l) => [l.kind, l.head, l.lines, l.running]), [["call", "Read a.js", ["hello"], false]], "the call and its output are ONE box");
    assert.ok(w.render(), "the boxes draw");
    const gone = new P.PeekWindow({ file: file + ".nope", title: "t" });
    globalThis.__host.exec = async () => ({ code: 1, stdout: "", stderr: "" });
    globalThis.__host.readTextFile = async () => null;
    gone.read({ spawn: (f) => { spawned = f(cx); } });
    await spawned;
    await new Promise((r) => setTimeout(r, 10));
    assert.match(gone.error, /No se encontró la sesión/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("main.js draws the peek instead of the inspector when the window carries props.peek", () => {
  const src = fs.readFileSync(path.join(mod, "main.js"), "utf8");
  assert.match(src, /import \{ makePeek \} from "\.\/trabajo\/peek\.js"/); // T18: a job's log or a subagent's session, by props.peek.kind
  assert.match(src, /this\.peek = peek\.gh \? new GhWindow\(peek\) : makePeek\(peek\)/); // T26: a pull request / issue window (props.peek.gh) or the job / subagent output
  assert.match(src, /peek = _props\?\.peek \?\? props\(\)\?\.peek/);
  assert.match(src, /if \(this\.peek\) return this\.peek\.render\(cx\)/);
});
