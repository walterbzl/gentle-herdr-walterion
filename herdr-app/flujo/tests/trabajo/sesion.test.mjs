// gentle-unico T3 / S4: the Trabajo node of the ONE focused Gentle Shell session built from its desktop feed: header (ODD phase, current task
// doc#T#, model / profile), children (live subagents and jobs), the collapsible blocks. Pure (mods/es-inspector/trabajo/sesion.js).
// Run:  node --test flujo/tests/trabajo/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector");
const S = await import(pathToFileURL(path.join(mod, "trabajo", "sesion.js")).href);

const feed = (o = {}) => ({
  identity: { sessionId: "s1", sessionName: "π - Cursos · cursos", agentDir: "C:/a", cwd: "C:/p" },
  model: { id: "claude-bridge/claude-opus-5-5", effort: "high", profile: { name: "Equipo", tier: "standard" } },
  todo: { items: [{ id: 1, title: "T2 listo", state: "done" }, { id: 2, title: "T3 Trabajo y Tareas", state: "in_progress", note: "writer" }, { id: 3, title: "T4 Cumplimiento", state: "pending" }], progress: { done: 1, total: 3, open: 2 } },
  changes: { files: [{ path: "src/a.ts", status: "modified", added: 3, deleted: 1 }], summary: { files: 1, added: 3, deleted: 1 }, worktrees: [{ root: "C:/p" }] },
  agents: { items: [{ id: "a1", name: "gentle-ai-worker", state: "running", spend: { tokens: 2000 } }, { id: "a2", name: "gentle-ai-explore", state: "done", spend: { tokens: 900 } }], active: 1, spend: { runs: 4, tokens: 5000, cost: 1 } },
  jobs: { running: [{ id: "j1", uid: "u1", label: "npm run dev", startedAt: 1000 }], recent: [] },
  stats: { turns: 3, toolCalls: 9, toolErrors: 0, cost: 1.5, input: 10, output: 20, cacheRead: 5, cacheHitRate: 0.5, durationMs: 90000, models: [] }, cost: { total: 1.5 },
  activity: { state: "working", streaming: true, phase: "build", phaseLabel: "Implementar", agents: 1, jobs: 1 }, review: null, permission: { mode: "normal" },
  ...o,
});
const info = (id) => (id === "a1" ? { label: "Trabajo y Tareas del inspector", since: 5000, tool: { name: "Read", arg: "src/x.ts" } } : null);

test("header: name, status, ODD phase from the feed, current task as doc#T# from the in-progress to-do, model and profile", () => {
  const m = S.sessionModel({ feed: feed(), info, docFile: "gentle-unico.md", now: 65000 });
  assert.equal(m.kind, "session");
  assert.equal(m.name, "Cursos");
  assert.deepEqual([m.status.status, m.status.word], ["working", "trabajando"]);
  assert.deepEqual(m.phase, { id: "build", label: "Implementar" });
  assert.deepEqual(m.task, { doc: "gentle-unico", ref: "T3", title: "Trabajo y Tareas", text: "gentle-unico#T3" });
  assert.equal(m.model, "opus-5-5 · high");
  assert.equal(m.profile, "Equipo");
});

test("header: no phase / no task / no model are null or «—», never invented; an ODD document missing gives the bare T#", () => {
  const m = S.sessionModel({ feed: feed({ activity: { state: "idle" }, todo: undefined, model: undefined }), docFile: "" });
  assert.equal(m.phase, null);
  assert.equal(m.task, null);
  assert.equal(m.model, "—");
  assert.equal(m.profile, null);
  assert.equal(S.sessionModel({ feed: feed(), docFile: "" }).task.text, "T3");
  assert.equal(S.sessionModel({ feed: null }).kind, "empty");
});

test("children: live subagents (label, role, tool, time, Detener) then background jobs; finished subagents are not children", () => {
  const m = S.sessionModel({ feed: feed(), info, now: 65000 });
  assert.deepEqual(m.kids.map((k) => [k.type, k.id, k.label, k.role, k.tool, k.time, k.stoppable]), [
    ["agent", "a1", "Trabajo y Tareas del inspector", "worker", "Read src/x.ts", "1m00s", true],
    ["job", "j1", "npm run dev", "job", null, "1m04s", true],
  ]);
  assert.deepEqual(S.sessionModel({ feed: feed({ agents: undefined, jobs: undefined }) }).kids, []);
});

test("blocks: ACTIVIDAD, TODOS, AGENTS, CHANGES, STATS in that order; no flow block (INTEGRATIONS) and no ORQ / BE / FE anywhere", () => {
  const m = S.sessionModel({ feed: feed(), info, now: 65000 });
  assert.deepEqual(m.blocks.map((b) => [b.id, b.title]), [["actividad", "ACTIVIDAD"], ["todos", "TODOS"], ["agents", "AGENTS"], ["changes", "CHANGES"], ["stats", "STATS"]]);
  assert.deepEqual(m.blocks.find((b) => b.id === "agents").rows.map((r) => r.id), ["a2"], "AGENTS keeps the finished ones; the live ones are the children");
  assert.equal(m.blocks.find((b) => b.id === "todos").summary, "1/3");
  assert.ok(!JSON.stringify(m).includes("ORQ"));
  assert.ok(!("integ" in Object.fromEntries(m.blocks.map((b) => [b.id, 1]))));
});

test("ACTIVIDAD block: without the session file it is «—» (no data); with lines it summarises the newest call and counts the running ones", () => {
  const none = S.sessionModel({ feed: feed(), actividad: null }).blocks[0];
  assert.deepEqual([none.present, none.summary], [false, "—"]);
  assert.equal(S.sessionModel({ feed: feed(), actividad: null, actividadState: "none" }).blocks[0].summary, "sin archivo de sesión");
  const lines = [{ text: "Edit src/b.ts", state: "running" }, { text: "Read a", state: "ok" }];
  const b = S.sessionModel({ feed: feed(), actividad: lines }).blocks[0];
  assert.deepEqual([b.present, b.running, b.summary], [true, 1, "1 en curso · Edit src/b.ts"]);
  assert.equal(S.sessionModel({ feed: feed(), actividad: [] }).blocks[0].summary, "sin llamadas");
});

test("fold: ACTIVIDAD and TODOS open by default; the one control folds everything, and opens the defaults again", () => {
  let f = S.foldNew();
  assert.deepEqual([...f.open].sort(), ["actividad", "todos"]);
  f = S.foldToggle(f, "stats");
  assert.ok(f.open.has("stats"));
  f = S.foldToggle(f, "todos");
  assert.ok(!f.open.has("todos"));
  f = S.foldAll(f);
  assert.equal(S.foldAny(f), false);
  assert.deepEqual([...S.foldAll(f).open].sort(), ["actividad", "todos"]);
});

test("the module imports only its siblings and runs nothing", () => {
  const text = fs.readFileSync(path.join(mod, "trabajo", "sesion.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/^\s*import\b(?!.*from "\.\/[a-z-]+\.js";)/m.test(text));
  assert.ok(!/writeFile|writeTextFile|(?<![.\w])exec\(|\bfetch\(|\bfs\./.test(text));
});
