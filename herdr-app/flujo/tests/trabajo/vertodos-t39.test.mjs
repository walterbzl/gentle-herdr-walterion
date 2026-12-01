// T39 / S33: «Ver todos» as an even mosaic of compact cards (state dot + name + kind chip + elapsed over the last 8 lines with level colours; tool lines for agents),
// the items without output as one-line rows at the bottom, one heading `JOBS n · AGENTES m` with ✕, and the command `es-inspector.ver-todos`.
// T41 / S31: «Ver salida» opens its own window whose ✕ ends its less terminal (no stale less.exe). Under node with the host stubbed.
// Run:  node --test flujo/tests/trabajo/vertodos-t39.test.mjs        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const home = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const mod = path.join(home, "mods", "es-inspector");
installHostStubs();
const calls = { run: [], overlay: [], hc: [] };
globalThis.__host = {
  checking: () => false, theme: () => ({}), fonts: () => [], home: () => "C:/u", appHome: () => home,
  run: (name, args) => { calls.run.push([name, args]); return null; },
  openOverlay: (spec) => { calls.overlay.push(spec); return `ov${calls.overlay.length}`; },
  props: () => ({ overlay: "ov9" }),
  terminals: () => [],
  agents: () => [],
  hc: async (args) => { calls.hc.push(args); return { code: 0, stdout: `{"address":"t${calls.hc.length + 4}"}`, stderr: "" }; },
  exec: async () => ({ code: 1, stdout: "", stderr: "" }),
  readTextFile: async () => null,
};
const url = (p) => pathToFileURL(path.join(mod, p)).href;
const S = await import(url("trabajo/salida.js"));
const P = await import(url("trabajo/peek.js"));
const W = await import(url("workers-tab.js"));

const ESC = String.fromCharCode(27);

test("levelOf / cardLines (job): the last 8 non-blank lines of the log, ANSI removed, each with its level tone (error / warn / info, else text)", () => {
  assert.equal(S.levelOf("[ERROR] boom"), "err");
  assert.equal(S.levelOf("Error: x"), "err");
  assert.equal(S.levelOf(" FAIL src/a.test.ts"), "err");
  assert.equal(S.levelOf("WARN deprecated"), "warn");
  assert.equal(S.levelOf("warning: unused"), "warn");
  assert.equal(S.levelOf("INFO listening"), "info");
  assert.equal(S.levelOf("vite hmr update /src/App.vue"), "");
  const log = [...Array.from({ length: 10 }, (_, i) => `l${i}`), "", `${ESC}[31mERROR db down${ESC}[0m`, "WARN slow", "INFO ok", ""].join("\n");
  const lines = S.cardLines({ kind: "job", text: log });
  assert.equal(lines.length, S.CARD_LINES);
  assert.equal(S.CARD_LINES, 8);
  assert.deepEqual(lines.slice(-3), [{ text: "ERROR db down", tone: "err" }, { text: "WARN slow", tone: "warn" }, { text: "INFO ok", tone: "info" }]);
  assert.deepEqual(lines[0], { text: "l5", tone: "text" }, "blank lines are dropped, the newest 8 kept");
  assert.deepEqual(S.cardLines({ kind: "job", text: "" }), []);
});

test("cardLines (agent): its transcript without the prompt; tool lines `▸ Bash …` info, errors red, results muted, thoughts faint; the last 8", () => {
  const lines = [{ text: "› do it", kind: "user" }, { text: "… thinking", kind: "thought" }, { text: "▸ Bash git grep z.enum", kind: "call" }, { text: "  src/a.ts:3", kind: "result" }, { text: "▸ Edit x.ts", kind: "error" }, { text: "Listo.", kind: "say" }];
  assert.deepEqual(S.cardLines({ kind: "agent", lines }), [
    { text: "… thinking", tone: "faint" }, { text: "▸ Bash git grep z.enum", tone: "info" }, { text: "  src/a.ts:3", tone: "muted" }, { text: "▸ Edit x.ts", tone: "err" }, { text: "Listo.", tone: "text" },
  ]);
  assert.equal(S.cardLines({ kind: "agent", lines: Array.from({ length: 20 }, (_, i) => ({ text: `▸ Read f${i}`, kind: "call" })) }).length, 8);
  assert.deepEqual(S.cardLines({ kind: "agent", lines: [{ text: "› only the prompt", kind: "user" }] }), []);
});

test("gridPlan: columns by how many cards (1 -> 1, 2..4 -> 2, 5+ -> 3), rows as needed", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 9].map((n) => S.gridPlan(n)), [
    { cols: 1, rows: 0 }, { cols: 1, rows: 1 }, { cols: 2, rows: 1 }, { cols: 2, rows: 2 }, { cols: 2, rows: 2 }, { cols: 3, rows: 2 }, { cols: 3, rows: 2 }, { cols: 3, rows: 3 }, { cols: 3, rows: 3 },
  ]);
});

const pane = (kind, id, extra = {}) => ({ kind, id, title: `${kind}-${id}`, elapsed: "6h", file: `C:/f/${id}`, terminal: "", state: "running", ...extra });

test("gridSpec: heading `JOBS n · AGENTES m` with ✕; even rows of equal cards (an incomplete row padded with blanks); quiet items as one-line rows at the bottom; ≤ 90% x 85%, keyless", () => {
  const t = { jobs: [pane("job", "j1"), pane("job", "j2"), pane("job", "j3"), pane("job", "j4")], agents: [pane("agent", "a1"), pane("agent", "a2"), pane("agent", "a3")], jobsTotal: 5, agentsTotal: 3, more: 1 };
  const spec = S.gridSpec(t, { quiet: ["j4", "a3"] });
  assert.equal(spec.kind, "window");
  assert.equal(spec.key, undefined, "T19: keyless, centered by the host");
  assert.ok(spec.width <= 0.9 && spec.height <= 0.85 && spec.width > 0 && spec.height > 0);
  assert.equal(spec.layout.type, "column");
  const [head, ...rest] = spec.layout.children;
  assert.equal(head.window_drag, true);
  assert.deepEqual(head.content.props.peek, { part: "head", kind: "grid", title: "JOBS 5 · AGENTES 3", count: 0, more: 1, closeAll: true });
  const rows = rest.filter((n) => n.type === "row");
  assert.equal(rows.length, 2, "5 cards -> 3 columns, 2 rows");
  assert.ok(rows.every((r) => r.children.length === 3), "every row has the same number of cells: equal card size");
  const cards = rows.flatMap((r) => r.children).map((n) => n.content.props.peek);
  assert.deepEqual(cards.map((p) => p.part), ["card", "card", "card", "card", "card", "blank"]);
  assert.deepEqual(cards.slice(0, 5).map((p) => p.title), ["job-j1", "job-j2", "job-j3", "agent-a1", "agent-a2"]);
  assert.deepEqual(cards[0], { file: "C:/f/j1", title: "job-j1", kind: "job", elapsed: "6h", state: "running", part: "card" });
  const quiet = rest.at(-1);
  assert.equal(quiet.size.px, 2 * S.QUIET_ROW_H + 8);
  assert.deepEqual(quiet.content.props.peek, { part: "quiet", rows: [{ kind: "job", title: "job-j4", elapsed: "6h", state: "running" }, { kind: "agent", title: "agent-a3", elapsed: "6h", state: "running" }] });
  assert.equal(spec.width, 0.9);
});

test("gridSpec: never empty (all quiet -> heading + quiet rows); a job with its own Herdr terminal is a card (bar over the terminal) even when it printed nothing; 2 cards -> one row of 2", () => {
  const allQuiet = S.gridSpec({ jobs: [pane("job", "j1")], agents: [pane("agent", "a1")], jobsTotal: 1, agentsTotal: 1 }, { quiet: ["j1", "a1"] });
  assert.equal(allQuiet.layout.children.length, 2);
  assert.equal(allQuiet.layout.children[1].content.props.peek.rows.length, 2);
  assert.ok(allQuiet.height > 0);
  const term = S.gridSpec({ jobs: [pane("job", "j1", { terminal: "t7" })], agents: [pane("agent", "a1")], jobsTotal: 1, agentsTotal: 1 }, { quiet: ["j1"] });
  const row = term.layout.children[1];
  assert.equal(row.type, "row");
  assert.equal(row.children.length, 2);
  assert.deepEqual(row.children[0].children[1].content, { terminal: "t7" });
  assert.equal(row.children[0].children[0].content.props.peek.part, "bar");
  assert.equal(term.width, 0.75);
});

test("PeekWindow parts card / quiet / blank: quiet and blank never read; a card reads its source and keeps its last lines; makePeek gives a CardPane for part card", () => {
  let spawned = 0;
  const cx = { spawn: () => { spawned += 1; }, timer: { after() {} }, notify() {} };
  for (const part of ["quiet", "blank"]) { const p = new P.PeekWindow({ part, rows: [{ kind: "job", title: "CI", elapsed: "1m" }] }); p.start(cx); assert.ok(p.render()); }
  assert.equal(spawned, 0);
  const card = P.makePeek({ part: "card", kind: "job", file: "C:/l/job-1.log", title: "frontend", elapsed: "6h" });
  assert.ok(card instanceof P.CardPane);
  assert.deepEqual(card.convert("a\nERROR b\n"), [{ text: "a", tone: "text" }, { text: "ERROR b", tone: "err" }]);
  card.start(cx);
  assert.equal(spawned, 1, "a card reads its source");
  assert.ok(card.render());
  const none = P.makePeek({ part: "card", kind: "agent", file: "", title: "ag" });
  none.start(cx);
  assert.equal(none.error, "Aún no se encontró la sesión de este subagente.");
  assert.ok(none.render());
});

const model = { identity: { sessionId: "abc-123", agentDir: "C:/ad" } };

// T42 / S35 superseded the mosaic window: verTodos now opens the job / worker columns (columnsSpec, vertodos-t42.test.mjs); the probe per source stays.
test("verTodos: reads each source once to decide a column with output vs a quiet one (a job log with lines -> output; an agent without a file -> quiet) and opens ONE window", async () => {
  const log = "C:/tmp/gentle-jobs-x/job-7.log";
  globalThis.__host.exec = async (cmd, args) => {
    if (cmd === "grep") return { code: 0, stdout: `gentleJobs":{"jobId":"job-7","label":"frontend","status":"running","outputPath":"${log}"`, stderr: "" };
    if (cmd === "tail" && args.at(-1) === log) return { code: 0, stdout: "vite v5\nERROR boom\n", stderr: "" };
    return { code: 1, stdout: "", stderr: "" };
  };
  calls.overlay.length = 0;
  const feed = { identity: model.identity, jobs: { running: [{ id: "job-7", label: "frontend", startedAt: Date.now() - 60000 }] }, agents: { items: [{ id: "a1", name: "verificar", state: "running" }] } };
  const host = { feed, work: { locateSession: async () => "C:/ad/s.jsonl" }, live: { byId: new Map() }, error: null };
  const t = new W.WorkersTab(host);
  let work = null;
  t.verTodos({ spawn: (f) => { work = f({ notify() {} }); } });
  await work;
  assert.equal(calls.overlay.length, 1);
  const spec = calls.overlay[0];
  assert.equal(spec.layout.children[0].content.props.peek.title, "JOBS 1 · WORKERS 1");
  const card = spec.layout.children[1].children[0].content.props.peek;
  assert.match(card.elapsed, /^1m/);
  assert.deepEqual({ ...card, elapsed: "" }, { part: "col", file: log, title: "frontend", kind: "job", elapsed: "", state: "running", quiet: false });
  assert.deepEqual(spec.layout.children[2].children.map((n) => [n.content.props.peek.title, n.content.props.peek.quiet]), [["verificar", true]]);
  globalThis.__host.exec = async () => ({ code: 1, stdout: "", stderr: "" });
});

test("command `ver-todos`: main.js routes `es-inspector.ver-todos` to Workers without selecting any tab; WorkersTab.command opens «Ver todos»", () => {
  const src = fs.readFileSync(path.join(mod, "main.js"), "utf8");
  assert.match(src, /else if \(c === "ver-todos"\) this\.workers\?\.command\?\.\("ver-todos", cx\)/);
  const t = new W.WorkersTab({ feed: null });
  let opened = 0;
  t.verTodos = () => { opened += 1; };
  assert.equal(t.command("ver-todos", {}), true);
  assert.equal(opened, 1);
  assert.equal(t.command("otra", {}), false);
  assert.equal(opened, 1);
  const wsrc = fs.readFileSync(path.join(mod, "workers-tab.js"), "utf8");
  assert.match(wsrc, /"wk-ver-todos", "Ver todos"/, "the header button stays");
});

test("T41 «Ver salida»: its own window (bar with ✕ that kills the terminal, over the terminal); a second one replaces the first and ends its less", async () => {
  const spec = S.salidaSpec({ terminal: "t5", title: "build", elapsed: "2m", file: "C:/l/j.log" });
  assert.equal(spec.kind, "window");
  assert.equal(spec.key, undefined);
  assert.deepEqual(spec.layout.children[1].content, { terminal: "t5" });
  assert.deepEqual(spec.layout.children[0].content.props.peek, { part: "bar", kind: "job", title: "build", elapsed: "2m", file: "C:/l/j.log", closeAll: true, kill: "t5" });
  calls.run.length = 0;
  const bar = new P.PeekWindow(spec.layout.children[0].content.props.peek);
  bar.start({ spawn() { throw new Error("a bar never reads"); }, timer: { after() {} } });
  assert.ok(bar.render());
  bar.close();
  assert.deepEqual(calls.run, [["terminal.kill", { terminal: "t5" }]], "✕ ends the less terminal (the host then drops the window; --rm removes the terminal)");
  calls.run.length = 0;
  new P.PeekWindow({ part: "bar", title: "x", closeAll: true }).close();
  assert.deepEqual(calls.run, [], "a window without a terminal of its own kills nothing");
  // two «Ver salida» in a row: the first terminal is ended when the second window opens
  const t = new W.WorkersTab({ feed: null });
  const cx2 = { timer: { after: (_ms, fn) => fn() } };
  calls.run.length = 0; calls.overlay.length = 0; calls.hc.length = 0;
  const r1 = await t.startAndPeek({ name: "a-0001", cwd: "C:/l", argv: ["less", "-R", "+F", "C:/l/a.log"], title: "a" }, cx2);
  const r2 = await t.startAndPeek({ name: "b-0001", cwd: "C:/l", argv: ["less", "-R", "+F", "C:/l/b.log"], title: "b" }, cx2);
  assert.equal(r1.ok && r2.ok, true);
  assert.equal(calls.overlay.length, 2);
  assert.deepEqual(calls.run, [["terminal.kill", { terminal: r1.address }]], "only the replaced window's terminal is ended");
  assert.equal(calls.run.filter((x) => x[0] === "terminal.peek").length, 0);
  calls.run.length = 0;
  assert.equal(W.closeSalida(), true);
  assert.deepEqual(calls.run, [["terminal.kill", { terminal: r2.address }]]);
  assert.equal(W.closeSalida(), false);
});
