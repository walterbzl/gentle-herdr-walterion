// shared.js: what the log views and the Proyecto tab read from Herdr's shared state (T38d / C36 items 5, 13, 14, 15).
// Pure, no host imports (node tests: flujo/tests/logs/shared.test.mjs). The SAME file lives in mods/flujo-logs/ and
// mods/es-inspector/ (copies.test.mjs asserts it).
//   sharedServerLog   shared("flujo.logs") (published by es-servers) -> the lines of one project's BE / FE server, when fresh
//   sharedProject     shared("flujo.proyecto") (published by es-tabs) -> the C30 project root of the active tab
//   ownTabShown       is the tab of THIS flujo-logs instance the one shown (it polls only then)
//   toolTabNoProject  the active tab is a tool tab (API / SQL / Logs) and no project resolved yet: look again soon
//   sharedJobs        shared("flujo.logs.jobs") (published by the inspector's Servidores tab, T36) -> the job servers of one project

import { normPath, rootsRelate } from "./sources.js";
import { toolPaneOf } from "./project.js";

export const LOGS_KEY = "flujo.logs";
export const READ_AT_KEY = "flujo.logs.readAt"; // T38e: { [root]: ts of es-servers' last poll } (heartbeat, published only while a consumer shows, T40)
export const PROYECTO_KEY = "flujo.proyecto";
export const JOBS_KEY = "flujo.logs.jobs"; // T36 (S28): { root, name, jobs: [{ id, path, role, title }] } of the project the inspector's Servidores follows
export const LOGS_FRESH_MS = 5000; // the `ts` rule (no heartbeat)
export const READ_AT_FRESH_MS = 10000; // T40: the heartbeat goes out at most every 5 s, so it is trusted for 10 s
export const RETRY_MS = 1000;
export const RETRY_MAX_MS = 30000;
// RB-12d / A-L1: the delay of the n-th look at an unresolved project (n from 0): 1 s, 2 s, 4 s … 30 s.
export const retryDelay = (attempt) => Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** Math.max(0, Math.min(Number(attempt) || 0, 16)));

// shared("flujo.logs.readAt") = { [root]: ts } -> the poll time of `root` (same matching as the lines), or null when unknown.
export function readAtOf(readAt, root) {
  if (!readAt || typeof readAt !== "object" || Array.isArray(readAt) || !normPath(root)) return null;
  const want = normPath(root);
  const keys = Object.keys(readAt);
  const key = keys.find((k) => normPath(k) === want) ?? keys.find((k) => rootsRelate(k, root));
  if (key === undefined) return null;
  const ts = Number(readAt[key]);
  return Number.isFinite(ts) ? ts : null;
}

// value: shared("flujo.logs") = { [root]: { BE: { name, state, lines, ts }, FE: {...} } }; `lines`: an array of strings or
// the text. -> { text, name, state } for the server of `role` of the project `root` when its `ts` is younger than
// `maxAge` ms (and, when `name` is given, it is that terminal), else null (read with `hc read` yourself).
// T38e: `readAt` = shared("flujo.logs.readAt"). When it has an entry for the root, freshness is that poll time (a quiet
// server keeps its old `ts`) within READ_AT_FRESH_MS (10 s, T40); with no `readAt` (or none for the root) the old `ts` rule
// applies within LOGS_FRESH_MS (5 s). `maxAge` overrides either window.
export function sharedServerLog(value, root, role, { now = Date.now(), name = "", maxAge = null, readAt = null } = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value) || !normPath(root)) return null;
  const want = normPath(root);
  const keys = Object.keys(value);
  const key = keys.find((k) => normPath(k) === want) ?? keys.find((k) => rootsRelate(k, root));
  const e = key === undefined ? null : value[key]?.[String(role).toUpperCase()];
  if (!e || typeof e !== "object") return null;
  const polled = readAtOf(readAt, root);
  const ts = polled === null ? Number(e.ts) : polled;
  if (!Number.isFinite(ts) || now - ts >= (maxAge ?? (polled === null ? LOGS_FRESH_MS : READ_AT_FRESH_MS)) || ts - now > 2000) return null;
  if (name && e.name && String(e.name).toLowerCase() !== String(name).toLowerCase()) return null;
  let text;
  if (Array.isArray(e.lines)) text = e.lines.map((l) => String(l ?? "")).join("\n");
  else if (typeof e.lines === "string") text = e.lines;
  else return null;
  return { text, name: String(e.name ?? ""), state: String(e.state ?? "") };
}

// value: shared("flujo.proyecto") = { tabId, root, ts }. -> the root when it was published for `tabId`, else "".
export function sharedProject(value, tabId) {
  if (!value || typeof value !== "object" || !tabId) return "";
  if (String(value.tabId ?? "") !== String(tabId)) return "";
  return typeof value.root === "string" && value.root.trim() ? value.root : "";
}

// Is the tab shown (the active tab of the active space) the one of this flujo-logs instance? A hidden instance must not
// poll. `resolvedRoot`: the project the watcher resolves for the shown tab ("" when unknown). With more than one
// flujo-logs tab the project tells them apart; with one, being in the shown tab is enough.
export function ownTabShown({ spaces, panes, mod = "flujo-logs", root = "", resolvedRoot = "" }) {
  const space = (spaces ?? []).find((s) => s.active);
  const tab = space?.tabs?.find((t) => t.active);
  if (!tab) return false;
  const mine = (panes ?? []).filter((p) => p.mod === mod);
  if (!mine.some((p) => p.tab === tab.id)) return false;
  if (mine.length <= 1) return true;
  return Boolean(normPath(resolvedRoot)) && normPath(resolvedRoot) === normPath(root);
}

// T36: value = shared("flujo.logs.jobs") = { root, name, jobs }. -> { name, jobs } when it was published for `root` (same
// matching as the server lines), else null (no job servers known for that project). Jobs without an id or a log path are left out.
export function sharedJobs(value, root) {
  if (!value || typeof value !== "object" || Array.isArray(value) || !normPath(root) || !normPath(value.root)) return null;
  if (normPath(value.root) !== normPath(root) && !rootsRelate(value.root, root)) return null;
  const jobs = (Array.isArray(value.jobs) ? value.jobs : []).filter((j) => j && typeof j === "object" && j.id && j.path)
    .map((j) => ({ id: String(j.id), path: String(j.path), role: j.role === "BE" || j.role === "FE" ? j.role : null, title: String(j.title ?? j.id) }));
  return { name: typeof value.name === "string" ? value.name : "", jobs };
}

// The active tab hosts a tool mod and the project is still empty: the registry (flujo/tabs.json) may not be written yet.
export function toolTabNoProject({ root, tab, panes }) {
  return !root && Boolean(tab) && Boolean(toolPaneOf(tab.id, panes));
}
