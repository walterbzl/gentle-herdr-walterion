// T42 / S35: «Ver todos» as two rows of side-by-side vertical columns: JOBS on top (one column per job) and WORKERS below (one column per worker), each column
// rendered like Gentle Shell's agent viewer in the terminal: a muted header line (● name · state · elapsed), «Thinking» (accent) with indented muted text,
// «Tool · <name> · Complete / Running / Error» with the call beneath, «Output» with indented monospace lines; a job: «Output» + its log lines in level colours.
// Under node with the host stubbed.
// Run:  node --test flujo/tests/trabajo/vertodos-t42.test.mjs        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const home = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const mod = path.join(home, "mods", "es-inspector");
installHostStubs();
const calls = { run: [], overlay: [] };
globalThis.__host = {
  checking: () => false, theme: () => ({}), fonts: () => [], home: () => "C:/u", appHome: () => home,
  run: (name, args) => { calls.run.push([name, args]); return null; },
  openOverlay: (spec) => { calls.overlay.push(spec); return `ov${calls.overlay.length}`; },
  props: () => ({ overlay: "ov9" }),
  terminals: () => [],
  agents: () => [],
  exec: async () => ({ code: 1, stdout: "", stderr: "" }),
  readTextFile: async () => null,
};
const url = (p) => pathToFileURL(path.join(mod, p)).href;
const S = await import(url("trabajo/salida.js"));
const P = await import(url("trabajo/peek.js"));
const T = await import(url("trabajo/transcript.js"));
const W = await import(url("workers-tab.js"));
const ESC = String.fromCharCode(27);

test("columnBlocks (agent): Gentle Shell sections — Prompt, «Thinking» accent + indented muted text, «Tool · bash · Complete» + the call + «Output» with indented code, Running / Error, the answer as text", () => {
  const steps = [
    { kind: "user", head: "", lines: ["Spec: x.md, T1"], more: 0, error: false, running: false },
    { kind: "thought", head: "", lines: ["plan A", "plan B"], more: 0, error: false, running: false },
    { kind: "call", tool: "bash", head: "Bash git status", lines: ["On branch main", "nothing to commit"], more: 3, error: false, running: false },
    { kind: "call", tool: "read", head: "Read src/a.ts", lines: [], more: 0, error: false, running: true },
    { kind: "call", tool: "edit", head: "Edit b.ts", lines: ["no match"], more: 0, error: true, running: false },
    { kind: "say", head: "", lines: ["Listo."], more: 0, error: false, running: false },
  ];
  assert.deepEqual(S.columnBlocks({ kind: "agent", steps }), [
    { t: "label", text: "Prompt", tone: "faint" },
    { t: "text", text: "Spec: x.md, T1", tone: "muted", indent: 1 },
    { t: "label", text: "Thinking", tone: "accentSoft" },
    { t: "text", text: "plan A", tone: "muted", indent: 1 },
    { t: "text", text: "plan B", tone: "muted", indent: 1 },
    { t: "label", text: "Tool · bash · Complete", tone: "accent" },
    { t: "code", text: "git status", tone: "muted", indent: 1 },
    { t: "label", text: "Output", tone: "muted" },
    { t: "code", text: "On branch main", tone: "text", indent: 1 },
    { t: "code", text: "nothing to commit", tone: "text", indent: 1 },
    { t: "note", text: "… 3 líneas más", tone: "faint", indent: 1 },
    { t: "label", text: "Tool · read · Running", tone: "accent" },
    { t: "code", text: "src/a.ts", tone: "muted", indent: 1 },
    { t: "label", text: "Tool · edit · Error", tone: "err" },
    { t: "code", text: "b.ts", tone: "muted", indent: 1 },
    { t: "label", text: "Output", tone: "muted" },
    { t: "code", text: "no match", tone: "err", indent: 1 },
    { t: "text", text: "Listo.", tone: "text", indent: 0 },
  ]);
  assert.deepEqual(S.columnBlocks({ kind: "agent", steps: [] }), []);
  // an MCP tool shows its short name; a step without `tool` falls back to the head's first word
  const mcp = S.columnBlocks({ kind: "agent", steps: [{ kind: "call", tool: "mcp__linear__get_issue", head: "linear get_issue CRS-142", lines: [], more: 0, error: false, running: false }, { kind: "call", head: "Grep \"x\"", lines: [], more: 0, error: false, running: false }] });
  assert.deepEqual(mcp.filter((b) => b.t === "label").map((b) => b.text), ["Tool · get_issue · Complete", "Tool · grep · Complete"]);
});

test("columnBlocks (job): «Output» then its log lines indented, ANSI removed, blank lines dropped, each with its level tone; nothing printed -> []", () => {
  const log = ["vite v5 ready", "", `${ESC}[31mERROR db down${ESC}[0m`, "WARN slow", "INFO ok", ""].join("\n");
  assert.deepEqual(S.columnBlocks({ kind: "job", text: log }), [
    { t: "label", text: "Output", tone: "muted" },
    { t: "code", text: "vite v5 ready", tone: "text", indent: 1 },
    { t: "code", text: "ERROR db down", tone: "err", indent: 1 },
    { t: "code", text: "WARN slow", tone: "warn", indent: 1 },
    { t: "code", text: "INFO ok", tone: "info", indent: 1 },
  ]);
  assert.deepEqual(S.columnBlocks({ kind: "job", text: "" }), []);
  assert.equal(S.columnBlocks({ kind: "job", text: Array.from({ length: 500 }, (_, i) => `l${i}`).join("\n") }).length, 1 + S.COL_LOG_LINES, "the newest COL_LOG_LINES lines");
});

test("transcriptSteps: a tool call step carries its tool name (`tool`) for the «Tool · <name>» label", () => {
  const e = (message) => ({ type: "message", message });
  const st = T.transcriptSteps([e({ role: "assistant", content: [{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "ls" } }] })]);
  assert.equal(st[0].tool, "bash");
  assert.equal(st[0].head, "Bash ls");
});

const pane = (kind, id, extra = {}) => ({ kind, id, title: `${kind}-${id}`, elapsed: "6h", file: `C:/f/${id}`, terminal: "", state: "running", ...extra });
const peekOf = (n) => n.content?.props?.peek;

test("columnsSpec: heading `JOBS n · WORKERS m` + ✕; row 1 = one column per job, row 2 = one per worker, both rows the same number of equal slots (blanks pad); a quiet item is a compact «sin salida» column; ≤ 90% x 85%, keyless", () => {
  const t = { jobs: [pane("job", "j1"), pane("job", "j2"), pane("job", "j3"), pane("job", "j4")], agents: [pane("agent", "a1"), pane("agent", "a2")], jobsTotal: 4, agentsTotal: 2, moreJobs: 0, moreAgents: 0 };
  const spec = S.columnsSpec(t, { quiet: ["a2"] });
  assert.equal(spec.kind, "window");
  assert.equal(spec.key, undefined, "T19: keyless, centered by the host");
  assert.ok(spec.width <= 0.9 && spec.height <= 0.85 && spec.width > 0 && spec.height > 0);
  assert.equal(spec.width, 0.9, "4 columns -> the widest window");
  assert.equal(spec.layout.type, "column");
  const [head, jobs, workers, ...rest] = spec.layout.children;
  assert.equal(rest.length, 0);
  assert.equal(head.window_drag, true);
  assert.deepEqual(peekOf(head), { part: "head", kind: "cols", title: "JOBS 4 · WORKERS 2", count: 0, more: 0, closeAll: true });
  assert.equal(jobs.type, "row");
  assert.equal(workers.type, "row");
  assert.equal(jobs.children.length, 4);
  assert.equal(workers.children.length, 4, "padded to the same slots as the jobs row: equal widths, aligned columns");
  assert.deepEqual(peekOf(jobs.children[0]), { part: "col", file: "C:/f/j1", title: "job-j1", kind: "job", elapsed: "6h", state: "running", quiet: false });
  assert.deepEqual(workers.children.map((n) => peekOf(n).part), ["col", "col", "blank", "blank"]);
  assert.equal(peekOf(workers.children[1]).quiet, true);
  assert.equal(peekOf(workers.children[1]).title, "agent-a2");
  assert.equal(jobs.size, undefined, "a row with output shares the height");
  assert.equal(workers.size, undefined);
});

test("columnsSpec: more than MAX_COLS -> the newest 4 + «+n más» in the heading; one kind empty -> the other row takes the whole height; an all-quiet row is only the header strip; a job's own Herdr terminal = bar over the terminal", () => {
  assert.equal(S.MAX_COLS, 4);
  const many = { jobs: Array.from({ length: 6 }, (_, i) => pane("job", `j${i}`)), agents: [], jobsTotal: 7, agentsTotal: 0, moreJobs: 1, moreAgents: 0 };
  const a = S.columnsSpec(many);
  assert.equal(a.layout.children.length, 2, "heading + the jobs row only");
  assert.deepEqual(a.layout.children[1].children.map((n) => peekOf(n).title), ["job-j2", "job-j3", "job-j4", "job-j5"], "the newest 4 (the last ones)");
  assert.deepEqual(peekOf(a.layout.children[0]), { part: "head", kind: "cols", title: "JOBS 7 · WORKERS 0", count: 0, more: 3, closeAll: true });
  const onlyAgents = S.columnsSpec({ jobs: [], agents: [pane("agent", "a1")], jobsTotal: 0, agentsTotal: 1 });
  assert.equal(onlyAgents.layout.children.length, 2);
  assert.equal(onlyAgents.layout.children[1].children.length, 1);
  assert.equal(peekOf(onlyAgents.layout.children[1].children[0]).kind, "agent");
  const quietRow = S.columnsSpec({ jobs: [pane("job", "j1")], agents: [pane("agent", "a1"), pane("agent", "a2")], jobsTotal: 1, agentsTotal: 2 }, { quiet: ["a1", "a2"] });
  const [, jr, ar] = quietRow.layout.children;
  assert.deepEqual(ar.size, { px: S.COL_HEAD_H }, "no output in the whole row: the compact headers only");
  assert.equal(jr.size, undefined);
  assert.deepEqual(jr.children.map((n) => peekOf(n)?.part ?? n.type), ["col", "blank"]);
  const term = S.columnsSpec({ jobs: [pane("job", "j1", { terminal: "t7" })], agents: [], jobsTotal: 1, agentsTotal: 0 }, { quiet: ["j1"] });
  const col = term.layout.children[1].children[0];
  assert.equal(col.type, "column");
  assert.equal(peekOf(col.children[0]).part, "bar");
  assert.deepEqual(col.children[1].content, { terminal: "t7" });
  assert.ok(term.width < 0.9 && term.height < 0.85);
});

test("tilePanes newest: takes the LAST perCol items of each kind (the most recent), the rest counted", () => {
  const m = { jobs: { rows: Array.from({ length: 6 }, (_, i) => ({ type: "job", id: `j${i}`, name: `job ${i}` })) }, agents: { rows: [{ id: "a1", name: "w", state: "running" }], count: 1 } };
  const t = S.tilePanes(m, { perCol: 4, newest: true });
  assert.deepEqual(t.jobs.map((p) => p.id), ["j2", "j3", "j4", "j5"]);
  assert.equal(t.moreJobs, 2);
  assert.equal(t.jobsTotal, 6);
  assert.deepEqual(S.tilePanes(m, { perCol: 4 }).jobs.map((p) => p.id), ["j0", "j1", "j2", "j3"], "default order unchanged");
});

test("ColumnPane (part col): makePeek gives it; an agent column converts its session to Gentle Shell blocks, a job column its log; a quiet column never reads; all render", () => {
  let spawned = 0;
  const cx = { spawn: () => { spawned += 1; }, timer: { after() {} }, notify() {} };
  const job = P.makePeek({ part: "col", kind: "job", file: "C:/l/job-1.log", title: "frontend", elapsed: "6h", state: "running", quiet: false });
  assert.ok(job instanceof P.ColumnPane);
  assert.deepEqual(job.convert("a\nERROR b\n"), [{ t: "label", text: "Output", tone: "muted" }, { t: "code", text: "a", tone: "text", indent: 1 }, { t: "code", text: "ERROR b", tone: "err", indent: 1 }]);
  job.start(cx);
  assert.equal(spawned, 1, "a column with output reads its source");
  assert.ok(job.render());
  const ag = P.makePeek({ part: "col", kind: "agent", file: "C:/s/a.jsonl", title: "worker", state: "running" });
  const line = JSON.stringify({ type: "message", message: { role: "assistant", content: [{ type: "thinking", thinking: "voy" }, { type: "toolCall", id: "c1", name: "bash", arguments: { command: "npm test" } }] } });
  assert.deepEqual(ag.convert(`${line}\n`).map((b) => b.text), ["Thinking", "voy", "Tool · bash · Running", "npm test"]);
  const quiet = P.makePeek({ part: "col", kind: "agent", file: "C:/s/b.jsonl", title: "idle", state: "running", quiet: true });
  quiet.start(cx);
  assert.equal(spawned, 1, "a quiet column never reads");
  assert.ok(quiet.render());
  job.lines = null; assert.ok(job.render(), "while reading");
  job.lines = []; assert.ok(job.render(), "nothing yet");
  job.error = "x"; assert.ok(job.render(), "an error");
});

test("verTodos: opens ONE window with the job columns on top and the worker columns below (columnsSpec), the newest MAX_COLS of each; button and command stay", async () => {
  const log = "C:/tmp/gentle-jobs-x/job-7.log";
  globalThis.__host.exec = async (cmd, args) => {
    if (cmd === "grep") return { code: 0, stdout: `gentleJobs":{"jobId":"job-7","label":"frontend","status":"running","outputPath":"${log}"`, stderr: "" };
    if (cmd === "tail" && args.at(-1) === log) return { code: 0, stdout: "vite v5\nERROR boom\n", stderr: "" };
    return { code: 1, stdout: "", stderr: "" };
  };
  calls.overlay.length = 0;
  const feed = { identity: { sessionId: "abc-123", agentDir: "C:/ad" }, jobs: { running: [{ id: "job-7", label: "frontend", startedAt: Date.now() - 60000 }] }, agents: { items: [{ id: "a1", name: "verificar", state: "running" }] } };
  const host = { feed, work: { locateSession: async () => "C:/ad/s.jsonl" }, live: { byId: new Map() }, error: null };
  const t = new W.WorkersTab(host);
  let work = null;
  t.verTodos({ spawn: (f) => { work = f({ notify() {} }); } });
  await work;
  assert.equal(calls.overlay.length, 1);
  const spec = calls.overlay[0];
  const [head, jobs, workers] = spec.layout.children;
  assert.equal(peekOf(head).title, "JOBS 1 · WORKERS 1");
  const jc = peekOf(jobs.children[0]);
  assert.match(jc.elapsed, /^1m/);
  assert.deepEqual({ ...jc, elapsed: "" }, { part: "col", file: log, title: "frontend", kind: "job", elapsed: "", state: "running", quiet: false });
  assert.deepEqual(peekOf(workers.children[0]), { part: "col", file: "", title: "verificar", kind: "agent", elapsed: "", state: "running", quiet: true });
  assert.deepEqual(workers.size, { px: S.COL_HEAD_H });
  globalThis.__host.exec = async () => ({ code: 1, stdout: "", stderr: "" });
  const wsrc = fs.readFileSync(path.join(mod, "workers-tab.js"), "utf8");
  assert.match(wsrc, /"wk-ver-todos", "Ver todos"/, "the header button stays");
  const msrc = fs.readFileSync(path.join(mod, "main.js"), "utf8");
  assert.match(msrc, /else if \(c === "ver-todos"\) this\.workers\?\.command\?\.\("ver-todos", cx\)/, "the command stays");
});
