// gentle-unico T3 / S4: the «Actividad» list of Trabajo: the latest tool calls of the session as one-liners, read from the session's own pi file
// (the desktop feed carries no tool arguments). Pure (mods/es-inspector/trabajo/actividad.js); fixtures are fictitious sessions.
// Run:  node --test flujo/tests/trabajo/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector");
const A = await import(pathToFileURL(path.join(mod, "trabajo", "actividad.js")).href);

const CWD = "C:/work/cursos";
const line = (e) => JSON.stringify(e);
const asst = (ts, ...calls) => line({ type: "message", id: `m${ts}`, timestamp: `2026-01-01T10:00:${String(ts).padStart(2, "0")}.000Z`, message: { role: "assistant", content: [{ type: "text", text: "voy" }, ...calls.map(([id, name, args]) => ({ type: "toolCall", id, name, arguments: args }))] } });
const res = (id, isError = false) => line({ type: "message", id: `r${id}`, timestamp: "2026-01-01T10:01:00.000Z", message: { role: "toolResult", toolCallId: id, toolName: "x", content: [{ type: "text", text: "ok" }], isError } });

test("callLine: the user's examples — Read path, Grep \"pattern\", Edit file, an MCP call `server tool arg`", () => {
  assert.equal(A.callLine("read", { path: "C:\\work\\cursos\\src\\courses\\Courses.ts" }, { cwd: CWD }).text, "Read src/courses/Courses.ts");
  assert.equal(A.callLine("grep", { pattern: "CourseRepository", path: "src" }).text, 'Grep "CourseRepository"');
  assert.equal(A.callLine("edit", { path: "src/courses/CourseReviewPublisher.ts", oldText: "a", newText: "b" }).text, "Edit src/courses/CourseReviewPublisher.ts");
  assert.equal(A.callLine("mcp__linear__get_issue", { id: "CRS-142" }).text, "linear get_issue CRS-142");
  assert.equal(A.callLine("mcp__my_server__list", { query: "open bugs" }).text, "my_server list open bugs");
  assert.deepEqual(A.mcpName("mcp__linear__get_issue"), { server: "linear", tool: "get_issue" });
  assert.equal(A.mcpName("read"), null);
});

test("callLine: bash, find, ls, write, codemode, subagent and unknown tools; kinds; long paths keep their end; text is bounded", () => {
  assert.equal(A.callLine("bash", { command: "npm test -- --run\nsecond line" }).text, "Bash npm test -- --run");
  assert.equal(A.callLine("find", { pattern: "*.test.ts" }).text, "Find *.test.ts");
  assert.equal(A.callLine("write", { path: "a/b.md" }).text, "Write a/b.md");
  assert.equal(A.callLine("codemode", { code: "// fetch\nconst r = await tools.read({ path: 'x' });" }).text, "codemode · const r = await tools.read({ path: 'x' });");
  assert.equal(A.callLine("subagent_run", { agent: "gentle-ai-worker", label: "map footer data" }).text, "task · map footer data");
  assert.equal(A.callLine("gentle_odd_phase", { phase: "build" }).text, "gentle_odd_phase");
  assert.equal(A.callLine("mem_save", { title: "Decision X" }).text, "mem_save Decision X");
  assert.equal(A.callLine("read", { path: "C:/work/cursos/src/modules/courses/application/usecases/publisher/Very.ts" }, { cwd: CWD }).text, "Read …/usecases/publisher/Very.ts");
  assert.ok(A.callLine("bash", { command: "x".repeat(300) }).text.length <= 96);
  assert.deepEqual(["read", "grep", "edit", "bash", "mcp__a__b", "subagent_run", "foo"].map((n) => A.callLine(n, {}).kind), ["read", "search", "edit", "run", "mcp", "task", "other"]);
});

test("activityList: newest first, at most `limit`; a call with no result yet is running, an error result is error; ts comes from the entry", () => {
  const text = [asst(1, ["c1", "read", { path: "src/a.ts" }]), res("c1"), asst(2, ["c2", "grep", { pattern: "X" }]), res("c2", true), asst(3, ["c3", "edit", { path: "src/b.ts" }])].join("\n");
  const list = A.activityList(A.parseEntries(text), { limit: 8, cwd: CWD });
  assert.deepEqual(list.map((l) => [l.text, l.state]), [["Edit src/b.ts", "running"], ['Grep "X"', "error"], ["Read src/a.ts", "ok"]]);
  assert.equal(list[0].at, Date.parse("2026-01-01T10:00:03.000Z"));
  assert.deepEqual(A.activityList(A.parseEntries(text), { limit: 2 }).map((l) => l.text), ["Edit src/b.ts", 'Grep "X"']);
});

test("activityList: several subagent_run calls of ONE assistant message are one line `task · N subagentes en paralelo`; a lone one names its label", () => {
  const par = [asst(1, ["s1", "subagent_run", { agent: "w", label: "uno" }], ["s2", "subagent_run", { agent: "w", label: "dos" }], ["s3", "subagent_run", { agent: "w", label: "tres" }]), res("s1"), res("s2")].join("\n");
  const list = A.activityList(A.parseEntries(par));
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].text, list[0].count, list[0].state], ["task · 3 subagentes en paralelo", 3, "running"]);
  const seq = [asst(1, ["s1", "subagent_run", { agent: "w", label: "uno" }]), asst(2, ["s2", "subagent_run", { agent: "w", label: "dos" }])].join("\n");
  assert.deepEqual(A.activityList(A.parseEntries(seq)).map((l) => l.text), ["task · dos", "task · uno"]);
});

test("parseEntries: skips cut lines, other entry types and non-objects; the first (cut) line of a tail is harmless; empty or missing text is an empty list", () => {
  const text = ['{"type":"message","timestamp":"2026-01-01T10:00:0', line({ type: "session", id: "s" }), "not json", asst(5, ["c", "read", { path: "x" }]), ""].join("\n");
  assert.equal(A.parseEntries(text).length, 1);
  assert.deepEqual(A.parseEntries(""), []);
  assert.deepEqual(A.parseEntries(undefined), []);
  assert.deepEqual(A.activityList([]), []);
  assert.equal(A.activitySummary([]), "—");
  assert.equal(A.activitySummary([{ text: "Read a" }]), "Read a");
});

test("the module is pure: no import, nothing written or run", () => {
  const text = fs.readFileSync(path.join(mod, "trabajo", "actividad.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/^\s*import\b/m.test(text));
  assert.ok(!/writeFile|writeTextFile|(?<![.\w])exec\(|\bfetch\(|\bfs\./.test(text));
});
