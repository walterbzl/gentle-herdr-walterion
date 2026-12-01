// trabajo/transcript.js: the live output of ONE Gentle Shell subagent as terminal-like lines (gentle-unico S18: «Abrir terminal» opens a floating window that
// looks like Herdr's own terminal peek and streams this). Pure: sibling imports only, no host module, no file access (node tests:
// flujo/tests/trabajo/transcript.test.mjs); trabajo/peek.js reads the subagent's session file and draws what this builds.
// Source (nothing is invented): the subagent's own pi session file (docs/session-format.md): `{ type: "message", message }` entries: the launch prompt
// (user), assistant messages with `text` / `thinking` / `toolCall` parts, and `toolResult` messages with the tool's output.

import { callLine } from "./actividad.js";

export const MAX_LINES = 400;
const MAX_LINE = 400;
const RESULT_LINES = 6;
const clean = (s) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, "").replace(/\t/g, "  ");
const cut = (s, n = MAX_LINE) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const textOf = (content) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((p) => (typeof p === "string" ? p : p?.type === "text" ? p.text ?? "" : "")).join("\n") : "");

// entries (activity.js parseEntries) -> [{ text, kind }], kind: user | say | thought | call | result | error | gap. Oldest first, the last MAX_LINES kept.
export function transcriptLines(entries, { max = MAX_LINES, cwd = "" } = {}) {
  const out = [];
  const push = (text, kind) => out.push({ text: cut(clean(text)), kind });
  const errors = new Map();
  for (const { message: m } of entries ?? []) if (m?.role === "toolResult" && typeof m.toolCallId === "string") errors.set(m.toolCallId, m.isError === true);
  for (const { message: m } of entries ?? []) {
    if (!m || typeof m !== "object") continue;
    if (m.role === "user") {
      const first = textOf(m.content).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 2);
      first.forEach((l, i) => push(`${i === 0 ? "› " : "  "}${l}`, "user"));
    } else if (m.role === "assistant" && Array.isArray(m.content)) {
      for (const p of m.content) {
        if (p?.type === "text" && typeof p.text === "string") for (const l of p.text.split(/\r?\n/)) { if (l.trim() || out.at(-1)?.kind === "say") push(l, "say"); }
        else if (p?.type === "thinking") {
          const t = String(p.thinking ?? p.text ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 3);
          t.forEach((l) => push(`… ${l}`, "thought"));
        } else if (p?.type === "toolCall" && typeof p.name === "string") {
          const line = callLine(p.name, p.arguments, { cwd });
          push(`▸ ${line.text}`, errors.get(p.id) === true ? "error" : "call");
        }
      }
    } else if (m.role === "toolResult") {
      const lines = textOf(m.content).split(/\r?\n/).filter((l) => l.trim());
      const kind = m.isError === true ? "error" : "result";
      lines.slice(0, RESULT_LINES).forEach((l) => push(`  ${l}`, kind));
      if (lines.length > RESULT_LINES) push(`  … ${lines.length - RESULT_LINES} líneas más`, "gap");
    }
  }
  return out.slice(-Math.max(1, max));
}

// ---- steps (T18b / S19): the same stream as ONE BOX per step instead of one continuous text ----
// entries -> [{ kind, head, lines, more, error, running }], oldest first, the last `max` kept. kind: user (the prompt) | say (the answer) | thought | call (header
// `Bash cat …` / `Edit …` with the tool's output beneath, paired by toolCallId; `running` until its result arrives) | result (an output whose call was cut off).
export const MAX_STEPS = 60;
const STEP_LINES = { user: 3, say: 14, thought: 6, call: 8, result: 8 };
const wrapKeep = (text, n) => {
  const all = String(text ?? "").split(/\r?\n/).map((l) => cut(clean(l).replace(/\s+$/, ""))).filter((l) => l.trim());
  return { lines: all.slice(0, n), more: Math.max(0, all.length - n) };
};

export function transcriptSteps(entries, { max = MAX_STEPS, cwd = "" } = {}) {
  const steps = [];
  const byCall = new Map();
  for (const { message: m } of entries ?? []) {
    if (!m || typeof m !== "object") continue;
    if (m.role === "user") {
      const t = wrapKeep(textOf(m.content), STEP_LINES.user);
      if (t.lines.length) steps.push({ kind: "user", head: "", lines: t.lines, more: t.more, error: false, running: false });
    } else if (m.role === "assistant" && Array.isArray(m.content)) {
      for (const p of m.content) {
        if (p?.type === "text" && typeof p.text === "string") {
          const t = wrapKeep(p.text, STEP_LINES.say);
          if (t.lines.length) steps.push({ kind: "say", head: "", lines: t.lines, more: t.more, error: false, running: false });
        } else if (p?.type === "thinking") {
          const t = wrapKeep(p.thinking ?? p.text ?? "", STEP_LINES.thought);
          if (t.lines.length) steps.push({ kind: "thought", head: "", lines: t.lines, more: t.more, error: false, running: false });
        } else if (p?.type === "toolCall" && typeof p.name === "string") {
          const step = { kind: "call", tool: p.name, head: callLine(p.name, p.arguments, { cwd }).text, lines: [], more: 0, error: false, running: true }; // T42 / S35: `tool` names the «Tool · <name>» label
          steps.push(step);
          if (typeof p.id === "string") byCall.set(p.id, step);
        }
      }
    } else if (m.role === "toolResult") {
      const t = wrapKeep(textOf(m.content), STEP_LINES.call);
      const step = byCall.get(m.toolCallId);
      if (step) { step.lines = t.lines; step.more = t.more; step.error = m.isError === true; step.running = false; }
      else if (t.lines.length) steps.push({ kind: "result", head: "", lines: t.lines, more: t.more, error: m.isError === true, running: false });
    }
  }
  return steps.slice(-Math.max(1, max));
}
