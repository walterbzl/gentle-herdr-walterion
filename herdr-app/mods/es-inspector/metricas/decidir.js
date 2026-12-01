// metricas/decidir.js: WHAT to sample and how a Gentle Shell session maps to a metrics sample (RB-13b / S6). Pure: no host module, no
// file access (node tests: flujo/tests/inspector/metricas-captura.test.mjs). capturar.js does the reading and writing; this file only
// decides, from data it is handed.
//
//   planSessions   the live sessions to sample. Single-terminal work: every session is `una-terminal` with no role (the `mode`
//                  and `role` fields stay in the format for the history already written, flujo/metricas/FORMATO.md)
//   obsOf          the feed of a session -> an observation (the counters, the state, the T# in progress), the mapping of the Trabajo tab
//                  (trabajo/model.js: stats tokens / cache / tools, cost, to-do progress, permission / question, subagents, changes)
//   decide         WHEN to write: first sight; at once on a transition (the in-progress T# changes, blocked / permission / question
//                  starts, changes or ends, everything is done, the to-do count moves); every SAMPLE_EVERY_MS only if something besides
//                  time changed; a heartbeat every HEARTBEAT_MS while the session works (so the aggregator's 5 min rule keeps counting)
//   indexOdd / pickDoc / stickyDoc   the ODD document that holds the T# of the to-do (the key of a task is `doc#T#`, agregar.js)
//   buildSample    the line to write (format v:2, flujo/metricas/FORMATO.md)

import { taskKey, SIN_DOC } from "./agregar.js";
import { memberState } from "../flow.js"; // the state words of a session (working | blocked | waiting | idle), shared with the Trabajo tab
import { taskRef } from "../trabajo/model.js";

export const SAMPLE_EVERY_MS = 60000; // one sample per session at most this often (when something changed)
// "at least one heartbeat per 5 min while working": 4 min, so the next tick of a 2 s timer never lands past aggregar.js GAP_MS (5 min)
export const HEARTBEAT_MS = 4 * 60000;
export const MODE = "una-terminal";
const LIVE_STATES = new Set(["working", "blocked", "waiting"]);

const num = (n) => (typeof n === "number" && Number.isFinite(n) ? n : null);
const round1 = (n) => Math.round(n * 10) / 10;

// ---- the sessions ---------------------------------------------------------------------------------------------------------------

// sessions: snapshot.js allSessions(). -> [{ key, feed, mode, role }] one per live Gentle Shell session with a feed and a session id.
// Single-terminal work: the mode is always `una-terminal` and there is no role (the flow detection of flow.js is no longer used here).
export function planSessions({ sessions }) {
  const out = [];
  for (const s of sessions ?? []) {
    const id = s?.feed?.identity?.sessionId;
    if (!s?.feed || typeof id !== "string" || !id) continue;
    out.push({ key: s.key, feed: s.feed, mode: MODE, role: null });
  }
  return out;
}

// ---- the feed -> an observation -------------------------------------------------------------------------------------------------

// What the session waits for (the same words as snapshot.js needsYou, which a test compares): permission | question | consent | blocked | null.
export function waitKind(feed) {
  const q = feed?.pendingQuestion;
  if (!q && feed?.activity?.state !== "blocked") return null;
  if (!q) return "blocked";
  return q.kind === "choice" || q.kind === "questionnaire" ? "question" : q.kind === "prompt" ? "permission" : q.kind === "consent" ? "consent" : "blocked";
}

// The T# of the to-do in progress (the first in-progress item that names one), or null.
export function activeRef(feed) {
  for (const t of feed?.todo?.items ?? []) if (t?.state === "in_progress") { const r = taskRef(t.title); if (r) return r; }
  return null;
}

// The observation of one session: everything a sample says except `at`, the project root and the ODD document, which
// need reading. `ref` is the bare T#; `state` is working | blocked | waiting | idle | done (done: every to-do item is done and nothing runs).
export function obsOf(feed, { mode, role = null }) {
  const st = feed?.stats ?? null;
  const td = feed?.todo ?? null;
  const items = Array.isArray(td?.items) ? td.items : [];
  const done = num(td?.progress?.done) ?? items.filter((t) => t?.state === "done" || t?.state === "dropped").length;
  const total = num(td?.progress?.total) ?? items.length;
  const status = memberState(feed).status;
  const state = status === "idle" && total > 0 && done >= total ? "done" : status;
  const rate = num(st?.cacheHitRate);
  const files = Array.isArray(feed?.changes?.files) ? feed.changes.files.map((f) => String(f?.path ?? "")).filter(Boolean) : [];
  return {
    mode,
    session: String(feed?.identity?.sessionId ?? ""),
    role,
    ref: activeRef(feed),
    todo: { done, total },
    state,
    blockedKind: status === "blocked" ? waitKind(feed) : null,
    costUsd: num(feed?.cost?.total) ?? num(st?.cost),
    tokensIn: num(st?.input),
    tokensOut: num(st?.output),
    cacheHitPct: rate === null ? null : round1(rate * 100),
    toolCalls: num(st?.toolCalls),
    toolFailed: num(st?.toolErrors),
    subagentsRunning: num(feed?.agents?.active) ?? 0,
    changesFiles: files,
  };
}

export const fingerprint = (obs) => JSON.stringify(obs);

// What is remembered of a session between ticks (see decide).
export const remember = (obs, now, doc = null, prev = null) => ({
  fp: fingerprint(obs), at: now, ref: obs.ref, state: obs.state, blockedKind: obs.blockedKind, todoDone: obs.todo.done,
  doc: obs.ref ? doc ?? (prev && prev.ref === obs.ref ? prev.doc : null) : null,
});

// -> { write: boolean, reason: string | null }. `prev`: what remember() returned when the last sample was written (null = never seen).
export function decide(prev, obs, now) {
  if (!prev) return { write: true, reason: "inicio" };
  if (obs.ref !== prev.ref) return { write: true, reason: "tarea" };
  if (obs.state !== prev.state) {
    if (obs.state === "blocked" || prev.state === "blocked") return { write: true, reason: "bloqueo" };
    if (obs.state === "done" || prev.state === "done") return { write: true, reason: "hecho" };
  }
  if (obs.blockedKind !== prev.blockedKind) return { write: true, reason: "bloqueo" };
  if (obs.todo.done !== prev.todoDone) return { write: true, reason: "todo" };
  const age = now - prev.at;
  if (age < SAMPLE_EVERY_MS) return { write: false, reason: null };
  if (fingerprint(obs) !== prev.fp) return { write: true, reason: "cambio" };
  if (age >= HEARTBEAT_MS && LIVE_STATES.has(obs.state)) return { write: true, reason: "latido" };
  return { write: false, reason: null };
}

// ---- the ODD document of a T# ------------------------------------------------------------------------------------------------------

// docs: [{ file, text, mtime }] -> [{ file, mtime, all: Set(ids), open: Set(ids) }] from the task lines `- [ ] T12 ...` (ids lower-cased).
export function indexOdd(docs) {
  return (docs ?? []).map((d) => {
    const all = new Set();
    const open = new Set();
    for (const line of String(d?.text ?? "").split(/\r?\n/)) {
      const m = /^\s*[-*]\s*\[([^\]]?)\]\s*(T\d+[a-z]*)\b/i.exec(line);
      if (!m) continue;
      const id = m[2].toLowerCase();
      all.add(id);
      if (!m[1].trim()) open.add(id);
    }
    return { file: String(d?.file ?? ""), mtime: num(d?.mtime) ?? 0, all, open };
  });
}

// The document of a T#: the only one that has it; with several, the ones where it is still open come first, then the most recently
// modified one (a tie, or no modification time, is not a choice); none -> `?` (SIN_DOC).
export function pickDoc(ref, index) {
  const id = String(ref ?? "").toLowerCase();
  const has = (index ?? []).filter((d) => d.all.has(id));
  if (!has.length) return SIN_DOC;
  const open = has.filter((d) => d.open.has(id));
  const pool = open.length ? open : has;
  if (pool.length === 1) return pool[0].file;
  const best = Math.max(...pool.map((d) => d.mtime));
  const top = pool.filter((d) => d.mtime === best);
  return best > 0 && top.length === 1 ? top[0].file : SIN_DOC;
}

// While one T# stays in progress its document does not change (a newer document appearing must not split the task in two keys).
export const stickyDoc = (prev, ref, resolved) => (prev && prev.ref === ref && typeof prev.doc === "string" ? prev.doc : resolved);

// ---- the line ----------------------------------------------------------------------------------------------------------------------

// obs: obsOf(); doc: the T#'s document (SIN_DOC when unknown); returns the sample object (prepareSample / appendSample validate it).
export function buildSample({ obs, root, doc = SIN_DOC, now }) {
  const { ref, ...rest } = obs;
  return {
    v: 2,
    at: new Date(now).toISOString(),
    root,
    mode: rest.mode,
    session: rest.session,
    role: rest.role,
    task: ref ? taskKey(doc, ref) : null,
    todo: rest.todo,
    state: rest.state,
    blockedKind: rest.blockedKind,
    costUsd: rest.costUsd,
    tokensIn: rest.tokensIn,
    tokensOut: rest.tokensOut,
    cacheHitPct: rest.cacheHitPct,
    toolCalls: rest.toolCalls,
    toolFailed: rest.toolFailed,
    subagentsRunning: rest.subagentsRunning,
    changesFiles: rest.changesFiles,
    msgPendingAck: 0, // always 0 (no messages between terminals); the field stays in the sample format for the history already written
  };
}
