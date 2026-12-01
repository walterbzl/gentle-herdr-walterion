// trabajo/actividad.js: the «Actividad» list of the Trabajo tab (gentle-unico T3 / S4): the latest tool calls of the focused Gentle Shell
// session as one-liners (`Read src/courses/Courses.ts`, `Grep "CourseRepository"`, `Edit CourseReviewPublisher.ts`,
// `linear get_issue CRS-142`, `task · 3 subagentes en paralelo`). Pure: no host module, no file access (node tests:
// flujo/tests/trabajo/actividad.test.mjs); the tab reads the file and hands the text in.
//
// Source (nothing is invented): the desktop feed (docs/desktop-feed.md) never carries tool arguments ("It never holds prompts, tool
// arguments other than an open question, tool output ...") and its `activity` holds only state / phase / counts, so the calls come
// from the session's own pi file, `<agentDir>/sessions/--<cwd>--/<time>_<sessionId>.jsonl` (docs/session-format.md): one JSON entry per
// line, `{ type: "message", timestamp, message }`; an assistant message has `content[]` parts `{ type: "toolCall", id, name, arguments }`
// and the answer is a later `toolResult` message with the same `toolCallId` (and `isError`). A call with no result yet is running.
// The subagent tool of Gentle Shell is `subagent_run` ({ agent, task, label, mode }): several in ONE assistant message run in parallel.

export const MAX_LINES = 8;
const MAX_TEXT = 96;

const clean = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const fwd = (p) => String(p ?? "").replace(/\\/g, "/");

// The session entries of `text` that are messages: [{ ts, message }] in file order (a cut or foreign line is skipped).
export function parseEntries(text) {
  const out = [];
  for (const line of String(text ?? "").split("\n")) {
    if (!line.includes('"message"')) continue;
    try {
      const e = JSON.parse(line);
      if (e?.type === "message" && e.message && typeof e.message === "object") {
        const ts = Date.parse(e.timestamp);
        out.push({ ts: Number.isFinite(ts) ? ts : Number(e.message.timestamp) || 0, message: e.message });
      }
    } catch { /* a cut or foreign line */ }
  }
  return out;
}

// A path as a person reads it: relative to the session's folder when it is inside it, and its end when it is long.
export function shortPath(p, cwd = "") {
  let s = fwd(clean(p));
  const base = fwd(cwd).replace(/\/+$/, "");
  if (base && s.toLowerCase().startsWith(`${base.toLowerCase()}/`)) s = s.slice(base.length + 1);
  if (s.length > 56) { const parts = s.split("/"); s = `…/${parts.slice(-3).join("/")}`; if (s.length > 56) s = `…${s.slice(-54)}`; }
  return s;
}

const str = (v) => (typeof v === "string" && v.trim() ? v : "");
const first = (args, keys) => keys.map((k) => str(args?.[k])).find(Boolean) ?? "";

// The first scalar of an MCP call's arguments (an id, a key, a query): the thing a person would recognise.
function mcpArg(args) {
  if (!args || typeof args !== "object") return "";
  const keys = ["id", "key", "identifier", "issueId", "issue", "ticket", "query", "name", "path", "url", "title"];
  for (const k of keys) { const v = args[k]; if (typeof v === "string" && v.trim()) return clean(v); if (typeof v === "number") return String(v); }
  const v = Object.values(args).find((x) => (typeof x === "string" && x.trim()) || typeof x === "number");
  return v === undefined ? "" : clean(String(v));
}

// `mcp__linear__get_issue` -> { server: "linear", tool: "get_issue" } (pi names MCP tools mcp__<server>__<tool>), else null.
export function mcpName(name) {
  const m = /^mcp__([^_](?:[^_]|_(?!_))*)__(.+)$/.exec(String(name ?? ""));
  return m ? { server: m[1], tool: m[2] } : null;
}

// One tool call -> the one-liner. `kind` groups it for the glyph (read | search | edit | run | mcp | task | other).
export function callLine(name, args, { cwd = "" } = {}) {
  const n = String(name ?? "");
  const lower = n.toLowerCase();
  const a = args && typeof args === "object" ? args : {};
  const path = () => shortPath(first(a, ["path", "file_path", "filePath", "file", "notebook_path"]), cwd);
  const mcp = mcpName(n);
  let text;
  let kind = "other";
  if (mcp) { text = [mcp.server, mcp.tool, mcpArg(a)].filter(Boolean).join(" "); kind = "mcp"; }
  else if (lower === "read") { text = `Read ${path()}`.trim(); kind = "read"; }
  else if (lower === "grep") { const p = first(a, ["pattern", "query"]); text = p ? `Grep "${cut(clean(p), 48)}"` : "Grep"; kind = "search"; }
  else if (lower === "find") { text = `Find ${clean(first(a, ["pattern", "name", "path"]))}`.trim(); kind = "search"; }
  else if (lower === "ls") { text = `Ls ${path()}`.trim(); kind = "read"; }
  else if (lower === "edit" || lower === "multiedit") { text = `Edit ${path()}`.trim(); kind = "edit"; }
  else if (lower === "write") { text = `Write ${path()}`.trim(); kind = "edit"; }
  else if (lower === "bash") { text = `Bash ${clean(first(a, ["command"]).split(/\r?\n/)[0])}`.trim(); kind = "run"; }
  else if (lower === "codemode") {
    const line = String(a.code ?? "").split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith("//") && !l.startsWith("/*")) ?? "";
    text = line ? `codemode · ${clean(line)}` : "codemode"; kind = "run";
  } else if (lower.startsWith("subagent_")) {
    const rest = n.slice(9);
    const what = clean(first(a, ["label", "agent"]));
    text = `task · ${rest === "run" ? what || "subagente" : [rest, what].filter(Boolean).join(" ")}`; kind = "task";
  } else {
    text = [n, clean(first(a, ["path", "command", "pattern", "query", "url", "name", "label", "id", "title"]))].filter(Boolean).join(" ");
  }
  return { text: cut(text || n || "herramienta", MAX_TEXT), kind };
}

// entries (parseEntries) -> the latest `limit` activity lines, newest first:
//   { id, text, kind, at, state: "running" | "ok" | "error", count }
// `subagent_run` calls of one assistant message become ONE line: `task · N subagentes en paralelo` (a lone one is `task · <label>`).
export function activityList(entries, { limit = MAX_LINES, cwd = "" } = {}) {
  const results = new Map();
  for (const { message: m } of entries ?? []) if (m.role === "toolResult" && typeof m.toolCallId === "string") results.set(m.toolCallId, m.isError === true);
  const lines = [];
  for (const { ts, message: m } of entries ?? []) {
    if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
    const calls = m.content.filter((p) => p?.type === "toolCall" && typeof p.name === "string");
    const subs = calls.filter((p) => p.name === "subagent_run");
    const stateOf = (list) => (list.some((p) => !results.has(p.id)) ? "running" : list.some((p) => results.get(p.id)) ? "error" : "ok");
    let folded = false;
    for (const p of calls) {
      if (subs.length > 1 && p.name === "subagent_run") {
        if (folded) continue;
        folded = true;
        lines.push({ id: p.id, text: `task · ${subs.length} subagentes en paralelo`, kind: "task", at: ts, state: stateOf(subs), count: subs.length });
        continue;
      }
      const line = callLine(p.name, p.arguments, { cwd });
      lines.push({ id: p.id, text: line.text, kind: line.kind, at: ts, state: stateOf([p]), count: 1 });
    }
  }
  return lines.slice(-Math.max(1, limit)).reverse();
}

// The block summary: the newest call (the thing it does now) or «—».
export const activitySummary = (lines) => (lines?.length ? lines[0].text : "—");
