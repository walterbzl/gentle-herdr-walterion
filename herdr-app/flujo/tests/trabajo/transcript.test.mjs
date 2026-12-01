// S18: the live output of a Gentle Shell subagent as terminal-like lines (the floating «Abrir terminal» window).
// Run:  node --test flujo/tests/trabajo/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const mod = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "mods", "es-inspector", "trabajo");
const T = await import(pathToFileURL(path.join(mod, "transcript.js")).href);

const e = (message) => ({ ts: 0, message });
const entries = [
  e({ role: "user", content: [{ type: "text", text: "Spec: odd/tasks/x.md, T1\n\nDo the thing\nand more" }] }),
  e({ role: "assistant", content: [{ type: "thinking", thinking: "plan A\nplan B" }, { type: "text", text: "Voy a leer el archivo.\n\nLuego edito." }, { type: "toolCall", id: "c1", name: "Read", arguments: { path: "src/a.js" } }] }),
  e({ role: "toolResult", toolCallId: "c1", isError: false, content: [{ type: "text", text: "l1\nl2\nl3\nl4\nl5\nl6\nl7\nl8" }] }),
  e({ role: "assistant", content: [{ type: "toolCall", id: "c2", name: "Bash", arguments: { command: "npm test" } }] }),
  e({ role: "toolResult", toolCallId: "c2", isError: true, content: [{ type: "text", text: "boom" }] }),
];

test("transcriptLines: the prompt (2 lines), thoughts, what it says, each tool call, the tool output (bounded) in the order they happened", () => {
  const l = T.transcriptLines(entries);
  assert.deepEqual(l.slice(0, 2).map((x) => [x.kind, x.text]), [["user", "› Spec: odd/tasks/x.md, T1"], ["user", "  Do the thing"]]);
  const kinds = l.map((x) => x.kind);
  assert.deepEqual(kinds.slice(2, 4), ["thought", "thought"]);
  assert.ok(l.some((x) => x.kind === "say" && x.text === "Voy a leer el archivo."));
  assert.ok(l.some((x) => x.kind === "call" && x.text === "▸ Read src/a.js"));
  const result = l.filter((x) => x.kind === "result");
  assert.equal(result.length, 6, "output bounded to 6 lines");
  assert.ok(l.some((x) => x.kind === "gap" && /2 líneas más/.test(x.text)));
  assert.ok(l.some((x) => x.kind === "error" && x.text === "▸ Bash npm test"), "a call whose result failed is an error");
  assert.ok(l.some((x) => x.kind === "error" && x.text === "  boom"));
  assert.ok(l.findIndex((x) => x.text === "▸ Read src/a.js") < l.findIndex((x) => x.text === "▸ Bash npm test"));
});

test("transcriptLines: bounded (the last N lines), control characters dropped, no entries -> no lines", () => {
  assert.deepEqual(T.transcriptLines([]), []);
  assert.deepEqual(T.transcriptLines(null), []);
  const many = Array.from({ length: 50 }, (_, i) => e({ role: "assistant", content: [{ type: "text", text: `line ${i}` }] }));
  const l = T.transcriptLines(many, { max: 10 });
  assert.equal(l.length, 10);
  assert.equal(l.at(-1).text, "line 49");
  const dirty = T.transcriptLines([e({ role: "assistant", content: [{ type: "text", text: "a\u0007b\u001b[0m" }] })]);
  assert.ok(!/[\u0000-\u0008\u001b]/.test(dirty[0].text));
});

test("transcriptSteps (T18b): ONE box per step: the prompt, a thought, what it says, and each tool call with its output beneath (paired by id; running until the result arrives; error flagged)", () => {
  const st = T.transcriptSteps(entries);
  assert.deepEqual(st.map((x) => x.kind), ["user", "thought", "say", "call", "call"]);
  assert.deepEqual(st[0].lines, ["Spec: odd/tasks/x.md, T1", "Do the thing", "and more"]);
  assert.deepEqual(st[1].lines, ["plan A", "plan B"]);
  assert.deepEqual(st[2].lines, ["Voy a leer el archivo.", "Luego edito."]);
  assert.deepEqual([st[3].head, st[3].lines.length, st[3].more, st[3].error, st[3].running], ["Read src/a.js", 8, 0, false, false]);
  assert.deepEqual([st[4].head, st[4].lines, st[4].error, st[4].running], ["Bash npm test", ["boom"], true, false]);
  const open = T.transcriptSteps([e({ role: "assistant", content: [{ type: "toolCall", id: "z", name: "Edit", arguments: { path: "a.js" } }] })]);
  assert.deepEqual([open[0].head, open[0].running, open[0].lines], ["Edit a.js", true, []]);
  const orphan = T.transcriptSteps([e({ role: "toolResult", toolCallId: "gone", isError: false, content: [{ type: "text", text: "tail of a cut call" }] })]);
  assert.deepEqual([orphan[0].kind, orphan[0].lines], ["result", ["tail of a cut call"]]);
  const long = T.transcriptSteps([e({ role: "assistant", content: [{ type: "toolCall", id: "l", name: "Bash", arguments: { command: "ls" } }] }), e({ role: "toolResult", toolCallId: "l", content: [{ type: "text", text: Array.from({ length: 20 }, (_, i) => "r" + i).join("\n") }] })]);
  assert.deepEqual([long[0].lines.length, long[0].more], [8, 12], "the output is bounded; the rest is counted");
});

test("transcriptSteps: bounded to the last N steps, control characters dropped, nothing -> no steps", () => {
  assert.deepEqual(T.transcriptSteps([]), []);
  assert.deepEqual(T.transcriptSteps(null), []);
  const many = Array.from({ length: 80 }, (_, i) => e({ role: "assistant", content: [{ type: "text", text: "line " + i }] }));
  assert.equal(T.transcriptSteps(many).length, T.MAX_STEPS);
  assert.equal(T.transcriptSteps(many, { max: 5 }).at(-1).lines[0], "line 79");
  assert.ok(!/[\u0000-\u0008\u001b]/.test(T.transcriptSteps([e({ role: "assistant", content: [{ type: "text", text: "a\u0007b\u001b[0m" }] })])[0].lines[0]));
});
