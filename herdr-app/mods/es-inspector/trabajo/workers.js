// trabajo/workers.js: the Workers tab as DATA (gentle-unico T10c / S4, S14). Pure: no host module, no file access (node tests:
// flujo/tests/trabajo/workers.test.mjs). The tab (workers-tab.js) only draws what this builds.
//   JOBS       the background jobs of the session (feed.jobs.running: id, label, startedAt, and a progress when the feed gives one) and the PARALLEL
//              SUBAGENT BATCHES: subagents of one role launched within BATCH_MS of each other (the launch record's time, live.js) are one `worker ×N`
//              row with each member's real state (listo / ejecutando / en cola / esperando / falló) and `+N más`; its bar is members done / N.
//   AGENTES    the live subagents (queued / running / waiting): name (the task label, else the role), branch / worktree chip when the launch
//              prompt names one, T# chip (its `Spec: odd/tasks/<doc>.md, T#` line), elapsed, the line of what it does now (the last tool call of its
//              own session file, live.js) and Detener.
//   FINALIZADOS the finished subagents and recent jobs.
// The selection (`es-inspector.seleccion` = { worker, branch, task }) is written by the tab when a worker is clicked; Cambios and Todos filter by it.
// Nothing is invented: no progress in the feed = an indeterminate bar, no launch record = no elapsed time, no tool = no action line.

import { DASH, fmtElapsed, taskRef } from "./model.js";
import { specRef } from "./pendientes.js";

export const SELECTION_KEY = "es-inspector.seleccion";
export const BATCH_MS = 5000; // subagents of one role launched this close are one parallel batch
export const MAX_AGENTS = 8;
export const MAX_MEMBERS = 3;
export const MAX_LABEL = 80;
export const MAX_FINISHED = 5;
const LIVE = new Set(["queued", "running", "waiting"]);
const WORD = { queued: "en cola", running: "ejecutando", waiting: "esperando", failed: "falló", timed_out: "falló" };

const clean = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
const leaf = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").split("/").pop() ?? "";
const roleOf = (name) => String(name ?? "agente").replace(/^gentle-ai-/, "").replace(/^gentle-/, "");
const num = (n) => (typeof n === "number" && Number.isFinite(n) ? n : null);

// What a subagent does now, in one line (Spanish verbs, the file name only): `Editando EstimacionController.cs`. tool = { name, arg } | null
// (the last tool call without a result), idle = "thinking" | "answering" | null (live.js summarizeMessages). null when nothing is known.
export function actionLine(tool, idle, state) {
  if (tool?.name) {
    const name = String(tool.name);
    const arg = clean(tool.arg);
    const l = name.toLowerCase();
    if (l === "edit" || l === "multiedit" || l === "write") return `Editando ${leaf(arg) || "archivo"}`.trim();
    if (l === "read") return `Leyendo ${leaf(arg)}`.trim();
    if (l === "grep" || l === "find" || l === "ls") return `Buscando ${arg}`.trim();
    if (l === "bash") return `Ejecutando ${arg}`.trim();
    return [name, arg].filter(Boolean).join(" ");
  }
  if (state === "queued") return "En cola";
  if (state === "waiting") return "Esperando";
  if (idle === "answering") return "Respondiendo…";
  if (idle === "thinking") return "Pensando…";
  return null;
}

// The branch or worktree a launch prompt names: { kind: "branch" | "worktree", text } or null.
export function branchOf(prompt) {
  const p = String(prompt ?? "");
  const b = /\b(?:branch|rama)\s*[:=]?\s*[`'"]?([A-Za-z][\w.-]*(?:\/[\w.-]+)+|[A-Za-z][\w.-]{2,})/i.exec(p);
  if (b && !/^(de|del|la|el|que|and|the|actual|current)$/i.test(b[1])) return { kind: "branch", text: b[1].replace(/[.-]+$/, "") };
  const w = /[\\/]\.?worktrees?[\\/]([\w.-]+)/i.exec(p);
  return w ? { kind: "worktree", text: w[1] } : null;
}

// 0..1 from what a job reports: progress (0..1), percent (0..100) or { done, total }; null when it reports nothing (indeterminate).
function progressOf(j) {
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const p = j?.progress;
  if (typeof p === "number" && Number.isFinite(p)) return clamp(p > 1 ? p / 100 : p);
  if (p && typeof p === "object" && num(p.total) > 0 && num(p.done) !== null) return clamp(p.done / p.total);
  const pc = num(j?.percent);
  return pc === null ? null : clamp(pc / 100);
}

// The record a click on a worker writes: exactly { worker, branch, task }.
export const selectionOf = (row) => ({ worker: row?.name ?? null, branch: row?.branch?.text ?? null, task: row?.task ?? null });

// Clicking the selected worker again clears the selection.
export function toggleSelection(current, next) {
  if (current && next && current.worker === next.worker && current.branch === next.branch && current.task === next.task) return null;
  return next ?? null;
}

// The selection as read back from shared state: an object with at least one of worker / task, else null.
export function readSelection(raw) {
  if (!raw || typeof raw !== "object") return null;
  const worker = typeof raw.worker === "string" && raw.worker ? raw.worker : null;
  const task = typeof raw.task === "string" && raw.task ? raw.task : null;
  if (!worker && !task) return null;
  return { worker, branch: typeof raw.branch === "string" && raw.branch ? raw.branch : null, task };
}

// feed: the focused session's snapshot (or null); info(id) -> { label, since, tool, idle, prompt } | null (the launch record and the session file).
export function buildWorkers({ feed, info = () => null, now = Date.now(), selection = null } = {}) {
  const items = Array.isArray(feed?.agents?.items) ? feed.agents.items : [];
  const meta = new Map(items.map((a) => [a.id, info(a.id) ?? null]));
  const nameOf = (a) => clean(meta.get(a.id)?.label) || roleOf(a.name);
  // A batch member: its task label / first line of its launch; the generic role name ("worker") is never shown, `#n` (its place in the batch) only when nothing exists.
  const memberName = (a, i) => { const l = clean(meta.get(a.id)?.label); return l ? l.slice(0, MAX_LABEL) : `#${i + 1}`; };
  const refsOf = (a) => specRef(meta.get(a.id)?.prompt)?.refs ?? [];
  const sel = selection?.worker ?? null;

  // parallel batches: per role, clusters of launch times
  const clusters = [];
  for (const a of items) {
    const role = roleOf(a.name);
    const since = num(meta.get(a.id)?.since) || 0;
    const mine = clusters.filter((c) => c.role === role);
    let home = null;
    if (since > 0) home = mine.find((c) => c.min > 0 && since >= c.min - BATCH_MS && since <= c.max + BATCH_MS) ?? null;
    else home = mine[mine.length - 1] ?? null;
    if (!home) { home = { role, members: [], min: 0, max: 0 }; clusters.push(home); }
    home.members.push(a);
    if (since > 0) { home.min = home.min ? Math.min(home.min, since) : since; home.max = Math.max(home.max, since); }
  }
  const batches = clusters.filter((c) => c.members.length >= 2 && c.members.some((a) => LIVE.has(a.state))).map((c) => {
    const done = c.members.filter((a) => !LIVE.has(a.state) && !WORD[a.state]).length;
    const first = c.members.map((a) => num(meta.get(a.id)?.since) || 0).filter(Boolean);
    return {
      type: "batch", id: `batch-${c.members[0].id}`, name: c.role, n: c.members.length, done, progress: done / c.members.length,
      elapsed: first.length ? fmtElapsed(now - Math.min(...first)) : null,
      members: c.members.slice(0, MAX_MEMBERS).map((a, i) => ({ id: a.id, name: memberName(a, i), task: refsOf(a)[0] ?? taskRef(meta.get(a.id)?.label) ?? null, state: a.state, word: WORD[a.state] ?? "listo" })),
      more: Math.max(0, c.members.length - MAX_MEMBERS),
    };
  });

  const jobsRaw = Array.isArray(feed?.jobs?.running) ? feed.jobs.running : [];
  const jobRows = jobsRaw.map((j) => {
    const started = num(Number(j.startedAt));
    const label = clean(j.label) || "trabajo en segundo plano";
    return { type: "job", id: j.id ?? j.uid ?? null, name: label, task: taskRef(label), elapsed: started ? fmtElapsed(now - started) : null, progress: progressOf(j), stoppable: Boolean(j.id), selected: sel !== null && sel === label };
  });

  const live = items.filter((a) => LIVE.has(a.state));
  const agentRows = live.slice(0, MAX_AGENTS).map((a) => {
    const m = meta.get(a.id);
    const refs = refsOf(a);
    const name = nameOf(a);
    return {
      id: a.id, name, role: roleOf(a.name), state: a.state, branch: branchOf(m?.prompt), task: refs[0] ?? taskRef(m?.label) ?? null, tasks: refs,
      elapsed: num(m?.since) ? fmtElapsed(now - m.since) : null, action: actionLine(m?.tool ?? null, m?.idle ?? null, a.state), stoppable: Boolean(a.id),
      selected: sel !== null && sel === name,
    };
  });

  const doneAgents = items.filter((a) => !LIVE.has(a.state));
  const recentJobs = Array.isArray(feed?.jobs?.recent) ? feed.jobs.recent : [];
  const finishedRows = [
    ...doneAgents.map((a) => ({ id: a.id, name: nameOf(a), role: roleOf(a.name), word: WORD[a.state] ?? "listo", failed: Boolean(WORD[a.state]) })),
    ...recentJobs.map((j) => ({ id: j.id ?? j.uid ?? null, name: clean(j.label) || "trabajo en segundo plano", role: "job", word: "listo", failed: false })),
  ];
  return {
    running: live.length + jobsRaw.length,
    jobs: { count: jobsRaw.length, rows: [...jobRows, ...batches] },
    agents: { count: live.length, rows: agentRows, more: Math.max(0, live.length - agentRows.length) },
    finished: { count: finishedRows.length, rows: finishedRows.slice(0, MAX_FINISHED), more: Math.max(0, finishedRows.length - MAX_FINISHED) },
  };
}

export { DASH };

// ---- the live output of one subagent (the inline «terminal») --------------------------------------------------------------------------------------

import { activityList } from "./actividad.js";

export const TAIL_LINES = 12;

// msgs: the session messages live.js keeps for a subagent (oldest first), thought: its latest thought lines. -> chronological lines
// [{ text, state: "running" | "ok" | "error" | "thought" }] (the latest tool calls, then the thought); [] when nothing was read.
export function tailLines(msgs, thought = [], limit = TAIL_LINES) {
  const calls = activityList((msgs ?? []).map((message) => ({ ts: 0, message })), { limit }).reverse().map((l) => ({ text: l.text, state: l.state }));
  const said = (thought ?? []).map((t) => clean(t)).filter(Boolean).map((text) => ({ text, state: "thought" }));
  return [...calls, ...said].slice(-limit);
}

// S16 (user: "QUITA LOS STATS, SOLO ME IMPORTA EL CACHE HITS %"): the only statistic the panel keeps is the session's cache hit rate: "cache 97%", or
// "" when the feed does not carry it (never a made-up number).
export function cacheChip(feed) {
  const rate = feed?.stats?.cacheHitRate;
  return typeof rate === "number" && Number.isFinite(rate) && rate >= 0 ? `cache ${Math.round(Math.min(1, rate) * 100)}%` : "";
}
