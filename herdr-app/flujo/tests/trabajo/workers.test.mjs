// gentle-unico T10c (S4, S14): the Workers tab as data: JOBS (background jobs, parallel subagent batches `worker ×N` with each member's real state),
// AGENTES (live subagents: branch chip, T# chip, elapsed, current action), FINALIZADOS, the count and the selection record.
// Pure (mods/es-inspector/trabajo/workers.js). Fixtures are fictitious.
// Run:  node --test flujo/tests/trabajo/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector");
const W = await import(pathToFileURL(path.join(mod, "trabajo", "workers.js")).href);

const NOW = 1_000_000;
const PROMPT = "Spec: odd/tasks/cursos.md, T18 + T19. Trabaja en la rama feat/T18-pedidos. ## Allowed edit surfaces - backend/src/** ## Verification - npm test";
const agent = (id, state, name = "gentle-ai-worker") => ({ id, name, state, spend: { tokens: 1 } });
const meta = { a1: { label: "Estimación", since: NOW - 125000, prompt: PROMPT, tool: { name: "Edit", arg: "backend/src/EstimacionController.cs" } } };
const info = (id) => meta[id] ?? null;

test("actionLine: Edit -> «Editando <archivo>», Read/Grep/Bash verbs, thinking when no tool, nothing invented without data", () => {
  assert.equal(W.actionLine({ name: "Edit", arg: "backend/src/EstimacionController.cs" }, null, "running"), "Editando EstimacionController.cs");
  assert.equal(W.actionLine({ name: "Write", arg: "a/b/New.ts" }, null, "running"), "Editando New.ts");
  assert.equal(W.actionLine({ name: "Read", arg: "src/a.ts" }, null, "running"), "Leyendo a.ts");
  assert.equal(W.actionLine({ name: "Grep", arg: "CourseRepository" }, null, "running"), "Buscando CourseRepository");
  assert.equal(W.actionLine({ name: "bash", arg: "npm test" }, null, "running"), "Ejecutando npm test");
  assert.equal(W.actionLine({ name: "linear_get", arg: "CRS-1" }, null, "running"), "linear_get CRS-1");
  assert.equal(W.actionLine(null, "thinking", "running"), "Pensando…");
  assert.equal(W.actionLine(null, "answering", "running"), "Respondiendo…");
  assert.equal(W.actionLine(null, null, "queued"), "En cola");
  assert.equal(W.actionLine(null, null, "running"), null, "no data, no line");
});

test("branchOf: the branch or worktree a launch prompt names; null when it names none", () => {
  assert.deepEqual(W.branchOf(PROMPT), { kind: "branch", text: "feat/T18-pedidos" });
  assert.deepEqual(W.branchOf("trabaja en C:/x/.worktrees/worker-3/src"), { kind: "worktree", text: "worker-3" });
  assert.equal(W.branchOf("Spec: odd/tasks/x.md, T1"), null);
});

test("buildWorkers: AGENTES rows carry name, branch chip, T# chip, elapsed and the current action; count() = live agents + running jobs", () => {
  const feed = { agents: { items: [agent("a1", "running"), agent("a2", "done")], active: 1 }, jobs: { running: [{ id: "j1", label: "npm run dev T18", startedAt: NOW - 61000 }], recent: [] } };
  const r = W.buildWorkers({ feed, info, now: NOW });
  assert.equal(r.agents.count, 1);
  const a = r.agents.rows[0];
  assert.deepEqual([a.id, a.name, a.role, a.branch, a.task, a.elapsed, a.action, a.stoppable], ["a1", "Estimación", "worker", { kind: "branch", text: "feat/T18-pedidos" }, "T18", "2m05s", "Editando EstimacionController.cs", true]);
  assert.equal(r.jobs.count, 1);
  assert.deepEqual([r.jobs.rows[0].type, r.jobs.rows[0].id, r.jobs.rows[0].task, r.jobs.rows[0].elapsed, r.jobs.rows[0].progress], ["job", "j1", "T18", "1m01s", null], "no progress in the feed: indeterminate (null), never invented");
  assert.equal(r.running, 2);
  assert.equal(r.finished.count, 1);
  assert.deepEqual(r.finished.rows.map((x) => x.id), ["a2"]);
});

test("buildWorkers: a job with a determinable progress (number 0..1, percent, {done,total}) gets a progress fraction", () => {
  const feed = { jobs: { running: [{ id: "a", startedAt: NOW, progress: 0.4 }, { id: "b", startedAt: NOW, percent: 75 }, { id: "c", startedAt: NOW, progress: { done: 1, total: 4 } }] } };
  assert.deepEqual(W.buildWorkers({ feed, now: NOW }).jobs.rows.map((j) => j.progress), [0.4, 0.75, 0.25]);
});

test("buildWorkers: parallel subagents of one role launched together are ONE `worker ×N` row in JOBS with each member's real state and `+N más`", () => {
  const items = Array.from({ length: 6 }, (_, i) => agent(`w${i}`, ["done", "running", "queued", "running", "queued", "done"][i]));
  const m = Object.fromEntries(items.map((a, i) => [a.id, { label: `w-0${i + 1}`, since: a.state === "queued" ? 0 : NOW - 3000 + i * 100, prompt: "" }]));
  const feed = { agents: { items, active: 4 } };
  const r = W.buildWorkers({ feed, info: (id) => m[id] ?? null, now: NOW });
  assert.equal(r.jobs.rows.length, 1);
  const b = r.jobs.rows[0];
  assert.deepEqual([b.type, b.name, b.n, b.done, b.progress], ["batch", "worker", 6, 2, 2 / 6]);
  assert.deepEqual(b.members.map((x) => [x.name, x.word]), [["w-01", "listo"], ["w-02", "ejecutando"], ["w-03", "en cola"]]);
  assert.equal(b.more, 3);
  assert.equal(r.jobs.count, 0, "a batch is its members: not counted twice");
  assert.equal(r.running, 4);
  assert.equal(r.agents.count, 4);
});

test("buildWorkers: two agents of different roles, or one alone, are no batch; a batch whose members all finished goes to FINALIZADOS", () => {
  const feed = { agents: { items: [agent("a1", "running", "gentle-ai-explore"), agent("a2", "running", "gentle-ai-worker")], active: 2 } };
  assert.equal(W.buildWorkers({ feed, info: () => ({ since: NOW - 1000 }), now: NOW }).jobs.rows.length, 0);
  const past = { agents: { items: [agent("x1", "done"), agent("x2", "done")], active: 0 } };
  const r = W.buildWorkers({ feed: past, info: () => ({ since: NOW - 1000 }), now: NOW });
  assert.equal(r.jobs.rows.length, 0);
  assert.equal(r.finished.count, 2);
});

test("buildWorkers: the selected worker is marked; selectionOf builds exactly {worker, branch, task}; the same one again clears it", () => {
  const feed = { agents: { items: [agent("a1", "running")], active: 1 } };
  const sel = W.selectionOf(W.buildWorkers({ feed, info, now: NOW }).agents.rows[0]);
  assert.deepEqual(sel, { worker: "Estimación", branch: "feat/T18-pedidos", task: "T18" });
  assert.equal(W.buildWorkers({ feed, info, now: NOW, selection: sel }).agents.rows[0].selected, true);
  assert.equal(W.buildWorkers({ feed, info, now: NOW, selection: null }).agents.rows[0].selected, false);
  assert.equal(W.toggleSelection(sel, sel), null);
  assert.deepEqual(W.toggleSelection(null, sel), sel);
  assert.deepEqual(W.selectionOf({ name: "x", branch: null, task: null }), { worker: "x", branch: null, task: null });
});

test("buildWorkers: without a feed everything is empty (count 0), the row limit gives `more`", () => {
  const r = W.buildWorkers({ feed: null, now: NOW });
  assert.deepEqual([r.running, r.jobs.count, r.agents.count, r.finished.count], [0, 0, 0, 0]);
  const items = Array.from({ length: 10 }, (_, i) => agent(`q${i}`, "running", `gentle-ai-r${i}`));
  const big = W.buildWorkers({ feed: { agents: { items, active: 10 } }, now: NOW });
  assert.equal(big.agents.rows.length, 8);
  assert.equal(big.agents.more, 2);
});

test("tailLines: the latest tool calls of a subagent's own session, oldest first, then its thought; empty without data", () => {
  const msgs = [
    { role: "assistant", content: [{ type: "toolCall", id: "c1", name: "Read", arguments: { path: "src/a.ts" } }] },
    { role: "toolResult", toolCallId: "c1", isError: false },
    { role: "assistant", content: [{ type: "toolCall", id: "c2", name: "Edit", arguments: { path: "src/a.ts" } }] },
  ];
  const lines = W.tailLines(msgs, ["Voy a validar la entrada."]);
  assert.deepEqual(lines.map((l) => [l.text, l.state]), [["Read src/a.ts", "ok"], ["Edit src/a.ts", "running"], ["Voy a validar la entrada.", "thought"]]);
  assert.deepEqual(W.tailLines([], []), []);
  assert.deepEqual(W.tailLines(null, null), []);
});

test("readSelection: only an object with a worker or a task counts; junk is null", () => {
  assert.deepEqual(W.readSelection({ worker: "w", branch: "b", task: "T1" }), { worker: "w", branch: "b", task: "T1" });
  assert.deepEqual(W.readSelection({ worker: "w" }), { worker: "w", branch: null, task: null });
  for (const bad of [null, undefined, "x", {}, { worker: "", task: "" }, { branch: "b" }]) assert.equal(W.readSelection(bad), null);
});

// fixvis (S14): a batch member shows its real label (the subagent task label / first line of its launch) with its T# chip; `#n` only when nothing exists;
// never the generic role name.
test("buildWorkers: batch members show their real label and T# (never `worker`); `#n` when no launch record exists", () => {
  const items = Array.from({ length: 4 }, (_, i) => agent(`m${i}`, i === 3 ? "done" : "running"));
  const m = {
    m0: { label: "auditoría campo frontend offline", since: NOW - 3000, prompt: "Spec: odd/tasks/cursos.md, T4. Auditar." },
    m1: { label: "", since: NOW - 2900, prompt: "" }, // a record without label and prompt
  };
  const info = (id) => (id === "m1" ? { ...m.m1 } : m[id] ?? null);
  const r = W.buildWorkers({ feed: { agents: { items, active: 3 } }, info, now: NOW });
  const b = r.jobs.rows[0];
  assert.equal(b.type, "batch");
  assert.equal(b.members[0].name, "auditoría campo frontend offline");
  assert.equal(b.members[0].task, "T4");
  assert.equal(b.members[1].name, "#2", "nothing known: `#n`, its place in the batch");
  assert.equal(b.members[2].name, "#3");
  assert.ok(b.members.every((x) => x.name !== "worker"));
});

test("buildWorkers: a long label is cut to MAX_LABEL characters", () => {
  const items = [agent("l0", "running"), agent("l1", "running")];
  const r = W.buildWorkers({ feed: { agents: { items } }, info: (id) => ({ label: "x".repeat(200), since: NOW - 1000, prompt: "" }), now: NOW });
  assert.ok(r.jobs.rows[0].members.every((x) => x.name.length <= W.MAX_LABEL));
});
