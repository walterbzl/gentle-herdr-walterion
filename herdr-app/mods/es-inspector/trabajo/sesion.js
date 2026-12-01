// trabajo/sesion.js: the Trabajo tab for ONE Gentle Shell session as DATA (gentle-unico T3 / S4, design 04 style). Pure: no host module, no file
// access (node tests: flujo/tests/trabajo/sesion.test.mjs). The tab (trabajo-tab.js) only draws what this builds.
//
// One node = the focused session. Header: name, status, ODD phase (the feed's `activity.phase`), the current task (`doc#T#`, the in-progress
// to-do's T# in the active ODD document) and model / profile. Children of the node: its live subagents (task, tool, time, Detener) and its
// background jobs. Blocks, each collapsible: ACTIVIDAD (the latest tool calls, ./actividad.js), TODOS, AGENTS (finished ones and spend),
// CHANGES, STATS. The block builders are the ones of ./model.js (the feed -> block mapping did not change); what is not in the feed is «—».
// One session: no roles, no chips, no mailbox.

import { DASH, GLYPH, todosBlock, agentsBlock, changesBlock, statsBlock, shortModel, statusOf, sessionLabel, fmtElapsed, fmtCost } from "./model.js";
import { activitySummary } from "./actividad.js";

export const BLOCKS = ["actividad", "todos", "agents", "changes", "stats"];
export const BLOCK_TITLE = { actividad: "ACTIVIDAD", todos: "TODOS", agents: "AGENTS", changes: "CHANGES", stats: "STATS" };
export const DEFAULT_OPEN = ["actividad", "todos"];

const clean = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
const num = (n) => (typeof n === "number" && Number.isFinite(n) ? n : null);

// The ODD phase the session reports: { id, label } or null (the feed's `activity.phase` / `phaseLabel`).
export function phaseOf(feed) {
  const a = feed?.activity;
  const id = typeof a?.phase === "string" && a.phase ? a.phase : null;
  const label = typeof a?.phaseLabel === "string" && a.phaseLabel ? clean(a.phaseLabel) : null;
  return id || label ? { id, label: label ?? id } : null;
}

// The current task of the session: { doc, ref, title, text } (`doc#T#`) from the in-progress (else first open) to-do that names a T#; null otherwise.
// `doc` is the stem of the active ODD document (the newest with open tasks) or "" when the project has none.
export function currentTask(todos, docFile = "") {
  const t = todos.items.find((i) => i.kind === "active" && i.ref) ?? todos.items.find((i) => i.ref) ?? null;
  if (!t) return null;
  const doc = String(docFile ?? "").replace(/\.md$/i, "");
  let title = t.title;
  if (title.startsWith(t.ref)) title = title.slice(t.ref.length).replace(/^[\s:.\-–—]+/, "");
  return { doc, ref: t.ref, title, text: doc ? `${doc}#${t.ref}` : t.ref };
}

// The «Actividad» block: `lines` = activityList() or null while the session file is not read (no data, not «no activity»).
function actividadBlock(lines, state) {
  if (!Array.isArray(lines)) return { id: "actividad", present: false, lines: [], summary: state === "none" ? "sin archivo de sesión" : DASH, warn: false };
  const running = lines.filter((l) => l.state === "running").length;
  return { id: "actividad", present: true, lines, running, summary: lines.length ? (running ? `${running} en curso · ${activitySummary(lines)}` : activitySummary(lines)) : "sin llamadas", warn: lines.some((l) => l.state === "error") && lines[0]?.state === "error" };
}

// The live background jobs of the feed: { type: "job", id, label, time, stoppable }.
export function jobKids(feed, now = Date.now()) {
  const list = Array.isArray(feed?.jobs?.running) ? feed.jobs.running : [];
  return list.map((j) => ({
    type: "job", id: j.id ?? j.uid ?? null, label: clean(j.label) || "trabajo en segundo plano", glyph: GLYPH.active, kind: "active", role: "job", tool: null,
    time: num(Number(j.startedAt)) ? fmtElapsed(now - Number(j.startedAt)) : DASH, stoppable: Boolean(j.id),
  }));
}

// feed: the focused session's desktop snapshot; opts: { info(id) -> { label, since, tool } | null (live.js), actividad: lines | null,
// actividadState: "none" when the session file does not exist, docFile: the active ODD document's file name, now }.
export function sessionModel({ feed, info = () => null, actividad = null, actividadState = "", docFile = "", now = Date.now() }) {
  if (!feed) return { kind: "empty" };
  const todos = todosBlock(feed);
  const ag = agentsBlock(feed, info, now);
  const changes = changesBlock(feed);
  const stats = statsBlock(feed);
  const live = ag.rows.filter((r) => r.stoppable);
  const finished = ag.rows.filter((r) => !r.stoppable);
  const kids = [
    ...live.map((r) => ({ type: "agent", id: r.id, label: r.label, glyph: r.glyph, kind: r.kind, role: r.role, tool: r.tool, time: r.time, stoppable: Boolean(r.id) })),
    ...jobKids(feed, now),
  ];
  const act = actividadBlock(actividad, actividadState);
  const agents = { ...ag, rows: finished, live: live.length };
  const cost = num(feed?.cost?.total) ?? num(feed?.stats?.cost);
  const blocks = [
    { ...act, title: BLOCK_TITLE.actividad }, { ...todos, title: BLOCK_TITLE.todos }, { ...agents, title: BLOCK_TITLE.agents },
    { ...changes, title: BLOCK_TITLE.changes }, { ...stats, title: BLOCK_TITLE.stats },
  ];
  const profile = feed?.model?.profile?.name ?? feed?.profiles?.active ?? null;
  return {
    kind: "session", name: sessionLabel(feed), status: statusOf(feed), phase: phaseOf(feed), task: currentTask(todos, docFile),
    model: shortModel(feed?.model?.id, feed?.model?.effort), profile, kids, blocks, cost: cost === null ? DASH : fmtCost(cost), root: changes.root, feed,
    line: [`${todos.present ? todos.summary : DASH} todo`, `${ag.present ? ag.running : DASH} ag`, `${changes.present ? num(feed.changes.summary?.files) ?? changes.files.length : DASH} Δ`, cost === null ? DASH : fmtCost(cost)].join(" · "),
  };
}

// ---- fold state: ACTIVIDAD and TODOS open by default; one control folds or restores all ----------------------------------------------------
// state = { open: Set(block id), seen: boolean }.

export const foldNew = () => ({ open: new Set(DEFAULT_OPEN) });
export const foldToggle = (state, id) => { const open = new Set(state.open); if (open.has(id)) open.delete(id); else open.add(id); return { open }; };
export const foldAny = (state) => state.open.size > 0;
// Any block open -> every block folds to its title; none open -> the defaults open again.
export const foldAll = (state) => (foldAny(state) ? { open: new Set() } : foldNew());
