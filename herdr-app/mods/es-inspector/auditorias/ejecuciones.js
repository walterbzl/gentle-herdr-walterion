// es-inspector/auditorias/ejecuciones.js: the EJECUCIONES of the Auditorías tab (gentle-unico T16 / S17): every launch of an agent is a line of an
// append-only JSONL, `<Herdr home>/flujo/auditorias/<identity>.jsonl` (identity = project.js slugOf(root)); the live state and the report link are
// derived when drawing. Pure over an injected `io` (tests: flujo/tests/auditorias): io.read(path) -> string | null, io.write(path, text, expected),
// io.mkdirp(dir) (the host's readTextFile / writeTextFile compare-and-swap, as metricas/muestras.js does: `fs/promises` has no appendFile).
//
// Lines (one JSON object each, `v: 1`):
//   { type: "start", id, agent, scope: { id, label, text }, startedAt (ISO), root, name, target?, dry? }   at the launch
//   { type: "link",  id, at, tabId, terminal?, sessionId? }                                                 when the new tab (and its session) is known
//   { type: "end",   id, at, state: "terminada" | "cerrada" }                                               when the host first saw it finish / close
// A line that does not parse is skipped; the file is never rewritten, only appended to.

export const VERSION = 1;
export const STATES = ["en curso", "esperando", "terminada", "cerrada"];
export const MAX_RUNS = 40;
const STARTING_MS = 90000; // a session younger than this that nothing has worked yet is still starting, not waiting
const WINDOW_BEFORE_MS = 60000; // a report may be written a little before the clock of the launch says (file times)
const WINDOW_AFTER_MS = 24 * 3600 * 1000;

const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const dirName = (p) => { const i = Math.max(String(p).lastIndexOf("/"), String(p).lastIndexOf("\\")); return i < 0 ? "" : String(p).slice(0, i); };

export const runsFile = (base, slug) => `${fwd(base)}/flujo/auditorias/${slug}.jsonl`;
export const newRunId = (now = Date.now()) => `r${now.toString(36)}${Math.floor(Math.random() * 1296).toString(36).padStart(2, "0")}`;

// ---- records ------------------------------------------------------------------------------------------------------

export function startRecord({ id, agent, scope, root, name, target = null, dry = false, now = Date.now() }) {
  const rec = { v: VERSION, type: "start", id, agent, scope: { id: scope?.id ?? "", label: scope?.label ?? "", text: scope?.text ?? "" }, startedAt: new Date(now).toISOString(), root: fwd(root), name };
  if (target) rec.target = fwd(target);
  if (dry) rec.dry = true;
  return rec;
}
export const linkRecord = ({ id, tabId, terminal = null, sessionId = null, now = Date.now() }) => ({ v: VERSION, type: "link", id, at: new Date(now).toISOString(), tabId, ...(terminal ? { terminal } : {}), ...(sessionId ? { sessionId } : {}) });
export const endRecord = ({ id, state, now = Date.now() }) => ({ v: VERSION, type: "end", id, at: new Date(now).toISOString(), state });

// Appends one line (a file that ends without a newline gets one first). A stale compare-and-swap is read and tried once more.
export async function appendRecord(io, file, record) {
  const line = `${JSON.stringify(record)}\n`;
  await io.mkdirp(dirName(file));
  for (let attempt = 0; ; attempt++) {
    const text = await io.read(file);
    const next = `${text ?? ""}${text && !text.endsWith("\n") ? "\n" : ""}${line}`;
    try { await io.write(file, next, text); return record; } catch (e) { if (attempt >= 1) throw e; }
  }
}

// JSONL text -> runs, newest first: { id, agent, scope, root, name, target, dry, startedAt (ms), tabId, terminal, sessionId, end: { at, state } | null }.
// Later `link` lines complete a run (the last one wins); an `end` keeps the FIRST state seen. Lines of unknown runs are dropped.
export function parseRuns(text) {
  const runs = new Map();
  for (const raw of String(text ?? "").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (!raw.trim()) continue;
    let j;
    try { j = JSON.parse(raw); } catch { continue; }
    if (!j || typeof j !== "object" || typeof j.id !== "string") continue;
    if (j.type === "start") {
      const startedAt = Date.parse(j.startedAt);
      if (!Number.isFinite(startedAt) || typeof j.agent !== "string") continue;
      runs.set(j.id, { id: j.id, agent: j.agent, scope: { id: j.scope?.id ?? "", label: j.scope?.label ?? "", text: j.scope?.text ?? "" }, root: j.root ?? "", name: j.name ?? "", target: j.target ?? null, dry: j.dry === true, startedAt, tabId: null, terminal: null, sessionId: null, end: null });
      continue;
    }
    const run = runs.get(j.id);
    if (!run) continue;
    if (j.type === "link") {
      if (typeof j.tabId === "string" && j.tabId) run.tabId = j.tabId;
      if (typeof j.terminal === "string" && j.terminal) run.terminal = j.terminal;
      if (typeof j.sessionId === "string" && j.sessionId) run.sessionId = j.sessionId;
    } else if (j.type === "end" && !run.end && STATES.includes(j.state)) {
      const at = Date.parse(j.at);
      if (Number.isFinite(at)) run.end = { at, state: j.state };
    }
  }
  return [...runs.values()].sort((a, b) => b.startedAt - a.startedAt).slice(0, MAX_RUNS);
}

// ---- live state ---------------------------------------------------------------------------------------------------

// The tab a launch opened: the first tab of `tabs` ([{ id, name }]) that was not there before (`before`: Set of ids) and has the name we gave it;
// else the only new tab. null while it does not show yet.
export function findNewTab(before, tabs, name) {
  const fresh = (tabs ?? []).filter((t) => t?.id && !before.has(t.id));
  return fresh.find((t) => t.name === name) ?? (fresh.length === 1 ? fresh[0] : null);
}

// -> "en curso" | "esperando" | "terminada" | "cerrada".
//   run, now (ms), tabOpen (false: the tab is gone), status (the host's status of its agent: "working" | "blocked" | "done" | "idle" | null),
//   busy (its session still runs subagents or jobs), seenWorking (this window saw it work), hasReport (its report exists).
export function runState({ run, now = Date.now(), tabOpen, status = null, busy = false, seenWorking = false, hasReport = false }) {
  if (!tabOpen) return "cerrada";
  if (status === "blocked") return "esperando";
  if (status === "working" || busy) return "en curso";
  if (seenWorking || hasReport || run?.end?.state === "terminada") return "terminada";
  return now - (run?.startedAt ?? now) < STARTING_MS ? "en curso" : "esperando";
}

// "42 s" · "7 min" · "1 h 05 min" (the elapsed time of a run).
export function formatElapsed(ms) {
  const s = Math.floor(Number(ms) / 1000);
  if (!Number.isFinite(s) || s < 0) return "—";
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

// How long a run took or has taken: running ones count to now; the others to the moment the host saw them end, else to their report; else null.
export function elapsedOf({ run, state, now = Date.now(), report = null }) {
  if (state === "en curso" || state === "esperando") return now - run.startedAt;
  const stop = (run.end && run.end.state === state ? run.end.at : null) ?? (report?.mtimeMs ?? null);
  return stop !== null && stop >= run.startedAt ? stop - run.startedAt : null;
}

// ---- report link --------------------------------------------------------------------------------------------------

// A report belongs to an agent by its file name: `tester_NNN_<date>.md` is the Tester's; the Revisor edits the report it was given (`run.target`) and
// writes none of its own; every other `<name>_NNN_<date>.md` is the Auditor's.
// T16b: a `revisor_NNN_<date>.md` file (a revisor that wrote its own report) belongs to the Revisor.
export const agentOfFile = (file) => (/^tester_/i.test(String(file ?? "")) ? "tester" : /^revisor[_-]/i.test(String(file ?? "")) ? "revisor" : "auditor");

const reportTime = (r) => (Number.isFinite(r?.mtimeMs) ? r.mtimeMs : null);
const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`; };
const orderOf = (r) => (Number.isFinite(r.date) ? r.date : 0) * 1000 + (Number.isFinite(r.number) ? r.number : 0);

// The report of a run: its target (Revisor); else the newest report of its agent written between its launch and the next launch of the same agent
// (at most a day; a report with no file time counts when it is dated the day the run started). `runs`: every run of the project (to find the
// next launch). null while none exists.
export function reportOf(run, reports, runs = []) {
  if (!run) return null;
  const list = reports ?? [];
  if (run.agent === "revisor") return run.target ? list.find((r) => fwd(r.path).toLowerCase() === fwd(run.target).toLowerCase()) ?? null : null;
  const next = runs.filter((r) => r.agent === run.agent && r.startedAt > run.startedAt).reduce((m, r) => Math.min(m, r.startedAt), Infinity);
  const from = run.startedAt - WINDOW_BEFORE_MS;
  const to = Math.min(next, run.startedAt + WINDOW_AFTER_MS);
  const hits = list.filter((r) => {
    if (agentOfFile(r.file) !== run.agent) return false;
    const t = reportTime(r);
    if (t !== null) return t >= from && t < to;
    return Number.isFinite(r.date) && dayKey(r.date) === dayKey(run.startedAt);
  });
  return hits.sort((a, b) => orderOf(b) - orderOf(a))[0] ?? null;
}
