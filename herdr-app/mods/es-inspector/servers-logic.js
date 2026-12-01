// es-servers/logic.js: the pure part of the server monitor (no host imports, so node can test it:
// flujo/tests/panel/logic.test.mjs). ANSI stripping, log level detection, level filtering,
// server matching by project root and the hint texts. The project itself comes from project.js (C30).

// C36 item 17: one level vocabulary, full words (the same names the log viewers use; OTRO = no level found).
export const LEVELS = ["ERROR", "WARN", "INFO", "DEBUG", "TRACE", "FATAL", "OTRO"];
export const ROLES = ["BE", "FE"];
export const MAX_LINES = 200; // lines shown per server
export const READ_LINES = 300; // lines `hc read` takes per server (only while a consumer shows, T12b / A-L2)
export const PUBLISH_LINES = 50; // C36 item 13 / T12b (B-M5): the bounded tail of each server published in `flujo.logs` (it is persisted)
export const LINE_MAX_CHARS = 1000; // a published line is cut here

// Escape sequences: CSI (colours, cursor), OSC (titles, hyperlinks; ends with BEL or ST), the two-
// character ones (ESC =, ESC 7 ...) and character-set selects (ESC ( B).
const CSI = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g;
const CHARSET = /\u001b[()*+][0-9A-Za-z]/g;
const ESC2 = /\u001b[@-Z\\-_0-9=>]/g;
const C1_CSI = /\u009b[0-?]*[ -/]*[@-~]/g;
// Other control characters except tab and newline (a lone carriage return is a redraw: dropped).
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

export function stripAnsi(text) {
  return String(text ?? "")
    .replace(OSC, "")
    .replace(CSI, "")
    .replace(C1_CSI, "")
    .replace(CHARSET, "")
    .replace(ESC2, "")
    .replace(CONTROL, "");
}

// Level of one (already stripped) line. The first match wins, from the most to the least severe.
const RULES = [
  ["FATAL", /\b(?:fatal|panic|critical|crit)\b|\[ftl\]/i],
  ["ERROR", /\b(?:error|errors|severe|exception|unhandled|uncaught|traceback|econnrefused|eaddrinuse|enoent)\b|\berr!|✖|\[err\]/i],
  ["WARN", /\b(?:warn|warning|warnings|deprecated|deprecation)\b|⚠|\[wrn\]/i],
  ["DEBUG", /\b(?:debug|verbose|dbg)\b/i],
  ["TRACE", /\btrace\b|\[trc\]/i],
  ["INFO", /\b(?:info|information|notice)\b|✔|✓/i],
];
export function levelOf(line) {
  const s = String(line ?? "").replace(/\b(?:0|no|zero) errors?\b/gi, ""); // "Found 0 errors" is not an error
  for (const [level, re] of RULES) if (re.test(s)) return level;
  return "OTRO";
}

// `hc read` text -> [{ text, level }], the last `max` lines, no trailing blank lines.
export function parseLog(text, max = MAX_LINES) {
  const lines = stripAnsi(text).split(/\r?\n/).map((l) => l.replace(/\s+$/, ""));
  let end = lines.length;
  while (end > 0 && lines[end - 1] === "") end--;
  return lines.slice(Math.max(0, end - max), end).map((t) => ({ text: t, level: levelOf(t) }));
}

// The lines whose level is on. `on`: a Set (or array) of level names; null/undefined shows all.
export function filterLines(lines, on) {
  if (!on) return lines;
  const set = on instanceof Set ? on : new Set(on);
  return lines.filter((l) => set.has(l.level));
}

export function countLevels(lines) {
  const n = Object.fromEntries(LEVELS.map((l) => [l, 0]));
  for (const l of lines) n[l.level] = (n[l.level] ?? 0) + 1;
  return n;
}

// Slashes forward, no trailing slash, lower case: how two folders are compared.
export const normPath = (p) => {
  const s = String(p ?? "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/+$/, "").toLowerCase();
  return s;
};

// One folder contains the other (or they are the same).
export function rootsRelate(a, b) {
  const x = normPath(a);
  const y = normPath(b);
  if (!x || !y) return false;
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}

export const roleOf = (t) => {
  const r = String(t?.labels?.["flujo.role"] ?? "").toUpperCase();
  return ROLES.includes(r) ? r : null;
};

// Last folder name of a path ("C:\\x\\Proj\\" -> "Proj").
export const leaf = (p) => String(p ?? "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";

const isHome = (p, home) => { const n = normPath(p); return !n || n === normPath(home); };

const byRoleThenName = (a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || String(a.term.name).localeCompare(String(b.term.name));
const serversOf = (terms) => (terms ?? []).map((term) => ({ role: roleOf(term), term })).filter((s) => s.role);

// C17: the `flujo.root` that is the current project's: among the roots related to ANY candidate cwd, the
// one related to the earliest candidate (the focused pane's comes first); a tie goes to a root with a
// live server, then to the name. `candidates`: cwd list (or one cwd). "" when none relates.
export function pickRoot(terms, candidates) {
  const cands = [].concat(candidates ?? []).filter((c) => normPath(c));
  const roots = new Map();
  for (const s of serversOf(terms)) {
    const root = s.term.labels?.["flujo.root"];
    const key = normPath(root);
    if (!key) continue;
    const rank = cands.findIndex((c) => rootsRelate(root, c));
    if (rank < 0) continue;
    const r = roots.get(key) ?? { root: String(root), rank, live: false };
    r.rank = Math.min(r.rank, rank);
    r.live ||= s.term.state === "live";
    roots.set(key, r);
  }
  const best = [...roots.entries()].sort(([ka, a], [kb, b]) => a.rank - b.rank || Number(b.live) - Number(a.live) || ka.localeCompare(kb))[0];
  return best ? best[1].root : "";
}

// C17: the flujo servers (any state) of the current project's root, from `terms` (terminals()). Nothing
// related to any candidate: an empty list, never "all of them". -> [{ role, term }] in BE, FE order.
export function pickServers(terms, candidates) {
  const root = pickRoot(terms, candidates);
  if (!root) return [];
  return serversOf(terms).filter((s) => normPath(s.term.labels?.["flujo.root"]) === normPath(root)).sort(byRoleThenName);
}

// C17: the other projects with live flujo servers (those `pickServers` leaves out), one entry per
// flujo.root: [{ project: <leaf of flujo.root>, roles: ["BE", "FE"] }] ordered by project name.
export function otherProjects(terms, project) {
  const groups = new Map();
  for (const s of serversOf(terms)) {
    const root = s.term.labels?.["flujo.root"];
    if (!normPath(root) || s.term.state !== "live") continue;
    if (normPath(project) && rootsRelate(root, project)) continue;
    const key = normPath(root);
    if (!groups.has(key)) groups.set(key, { project: leaf(root), roles: new Set() });
    groups.get(key).roles.add(s.role);
  }
  return [...groups.values()]
    .map((g) => ({ project: g.project, roles: ROLES.filter((r) => g.roles.has(r)) }))
    .sort((a, b) => a.project.toLowerCase().localeCompare(b.project.toLowerCase()) || a.project.localeCompare(b.project));
}

// "También corriendo: A (BE, FE), B (FE)"; "" when no other project (the line is omitted).
export function othersText(others) {
  if (!others?.length) return "";
  return `También corriendo: ${others.map((o) => `${o.project} (${o.roles.join(", ")})`).join(", ")}`;
}

// Panel title: "Servidores <leaf of the current project>" (just "Servidores" with no project).
export const titleText = (project) => (leaf(project) ? `Servidores ${leaf(project)}` : "Servidores");

// State word and the state() kind (es-inspector/tokens.js) of a server terminal.
export function stateInfo(term) {
  if (term?.state === "live") return { kind: "work", word: "Corriendo" };
  const code = term?.exit_code;
  if (code === 0) return { kind: "done", word: "Terminado" };
  return { kind: "fail", word: code != null ? `Terminado · salida ${code}` : "Terminado" };
}

// ---- C18 / S12: servers running outside the flujo ------------------------------------------------
// `flujo-server.ps1 start -Port <n>` records a role whose port was already taken by a process the flujo
// did not start in `flujo/sesiones/<slug>-externos.json` (<slug> = project identity): { BE: {role, port, pid, process, cwd, detectedAt,
// root}, FE: {...} }. The panel shows such a role (only for the chosen project, only when it has no flujo
// server and the pid is still alive).

export const EXTERNAL_NOTE = "Sus logs están en la ventana que lo lanzó.";
export const externalTitle = (e) => `Corriendo fuera del flujo · puerto ${e.port}`;
export const externalDetail = (e) => `pid ${e.pid} · ${e.process}`;
export const EXTERNAL_RECHECK_MS = 5000; // a pid is looked at most this often

// B-M2 project identity: `<leaf slug>-<hash8>` of the whole root (project.js, the same rule as flujo-server.ps1 Get-ProjectSlug);
// `legacySlugOf` is the old leaf-only slug (the `-externos.json` files written before B-M2).
import { slugOf, legacySlugOf } from "./project.js";
export { slugOf, legacySlugOf };

// C30: the folder whose `<slug>-externos.json` may belong to the current project: its root (the project resolved by
// project.js), never home, a folder above home or a drive root. `slug` is the identity name, `legacySlug` the file name
// before B-M2 (read too, until flujo-server.ps1 moves it; pickExternals only keeps entries of this root).
// -> [{ slug, legacySlug, folder }] (empty with no project).
export function externalFolders(root, home) {
  const n = normPath(root);
  if (!n || isHome(root, home) || normPath(home).startsWith(`${n}/`) || n.split("/").length < 2) return [];
  return [{ slug: slugOf(root), legacySlug: legacySlugOf(root), folder: String(root) }];
}

// Text of an externos file -> { BE?: entry, FE?: entry } with only well-formed entries (port and pid are
// positive integers, process a non-empty string); {} for anything unreadable. A UTF-8 BOM is ignored.
export function parseExternos(text) {
  let j;
  try { j = JSON.parse(String(text ?? "").replace(/^\uFEFF/, "")); } catch { return {}; }
  const out = {};
  if (!j || typeof j !== "object") return out;
  for (const role of ROLES) {
    const e = j[role];
    if (!e || typeof e !== "object") continue;
    const port = Number(e.port);
    const pid = Number(e.pid);
    const proc = String(e.process ?? "").trim();
    if (!Number.isInteger(port) || port < 1 || !Number.isInteger(pid) || pid < 1 || !proc) continue;
    out[role] = { role, port, pid, process: proc, cwd: String(e.cwd ?? ""), detectedAt: String(e.detectedAt ?? ""), root: e.root ? String(e.root) : "" };
  }
  return out;
}

// C18: the external entries of the chosen project. `files`: [{ folder, data }] (data = parseExternos(...), folder =
// the path whose slug named the file; an entry without `root` belongs to that folder). The project is the flujo
// `root` when it has servers; else the file whose root relates to the earliest candidate cwd. Only that
// project's file counts; roles with a flujo server are the caller's business.
// -> { root, byRole: { BE?, FE? } } or null.
export function pickExternals(files, candidates, root) {
  const cands = [].concat(candidates ?? []).filter((c) => normPath(c));
  const hasRoot = Boolean(normPath(root));
  let best = null;
  for (const f of files ?? []) {
    const byRole = {};
    let fileRoot = "";
    for (const role of ROLES) {
      const e = f.data?.[role];
      if (!e) continue;
      const eRoot = e.root || f.folder;
      byRole[role] = { ...e, root: eRoot };
      fileRoot ||= eRoot;
    }
    if (!fileRoot) continue;
    if (hasRoot ? !rootsRelate(fileRoot, root) : false) continue;
    const rank = hasRoot ? 0 : cands.findIndex((c) => rootsRelate(fileRoot, c));
    if (rank < 0) continue;
    const cand = { root: fileRoot, byRole, rank, n: Object.keys(byRole).length };
    if (!best || cand.rank < best.rank || (cand.rank === best.rank && (cand.n > best.n || (cand.n === best.n && normPath(cand.root) < normPath(best.root))))) best = cand;
  }
  return best ? { root: best.root, byRole: best.byRole } : null;
}

// `tasklist /FI "PID eq <pid>" /NH /FO CSV` output -> is the pid alive under that process name? An absent pid
// prints a notice instead of a row; a reused pid runs another program. Names compare without ".exe", case-insensitive.
export function pidAlive(tasklistOutput, pid, processName) {
  const bare = (n) => String(n ?? "").trim().toLowerCase().replace(/\.exe$/, "");
  for (const line of String(tasklistOutput ?? "").split(/\r?\n/)) {
    const m = /^"([^"]*)","(\d+)"/.exec(line.trim());
    if (m && Number(m[2]) === Number(pid)) return bare(m[1]) === bare(processName);
  }
  return false;
}

// ---- C36 item 6: how tall the `servers` block wants to be, and whether its log bodies show -------------------
// The layout block no longer has a fixed 380 px: the mod sizes it by what it shows (layout.resize), within [MIN, MAX].
export const BLOCK_MIN_PX = 72;
export const BLOCK_MAX_PX = 520;
const BLOCK = { base: 96, empty: 124, section: 150, headerOnly: 52, others: 18, origen: 120, error: 24 };

// What the panel shows decides its height.
//   noProject: the `Sin proyecto` state; none: a project with no server at all (one compact line + the button);
//   sections: how many role sections hold a server box (BE / FE); bodies: whether their logs show (false: header + buttons only);
//   others: the "También corriendo" line; origen: the note is expanded; error: an error line.
export function blockPx({ noProject = false, none = false, sections = 0, bodies = true, others = false, origen = false, error = false } = {}) {
  let px;
  if (noProject) px = BLOCK.empty - 4;
  else if (none) px = BLOCK.empty;
  else px = BLOCK.base + Math.max(1, sections) * (bodies ? BLOCK.section : BLOCK.headerOnly);
  if (!noProject) {
    if (others) px += BLOCK.others;
    if (error) px += BLOCK.error;
  }
  if (origen) px += BLOCK.origen;
  return Math.min(BLOCK_MAX_PX, Math.max(BLOCK_MIN_PX, px));
}

// Log bodies hide when the inspector shows its Logs tab (it publishes `es-inspector.tab`, if it does) or when the
// person collapsed them for this project. -> { hide, auto }: `auto` = hidden because of the inspector's tab.
export function logsHidden(inspectorTab, collapsed) {
  const auto = inspectorTab === "logs";
  return { hide: auto || Boolean(collapsed), auto };
}

export const NO_PROJECT_HINT = "Entra con una terminal a la carpeta de un proyecto clonado (con .git o package.json) y aparecerá aquí.";

// ---- C36 item 13: `flujo.logs` shared state -------------------------------------------------------------------
// setShared("flujo.logs", { [flujo.root]: { BE: { name, state, lines, ts }, FE: {...} } }): the lines of each flujo server
// terminal for the rest of the mods (inspector Logs, flujo-logs), so they do not run their own `hc read`.

// Raw `hc read` text -> its last `max` lines as published: not ANSI-stripped (the readers' parsers strip), trailing
// blank lines dropped, each cut to LINE_MAX_CHARS.
export function boundLines(raw, max = PUBLISH_LINES) {
  const lines = String(raw ?? "").split(/\r?\n/).map((l) => l.replace(/\s+$/, ""));
  let end = lines.length;
  while (end > 0 && lines[end - 1] === "") end--;
  return lines.slice(Math.max(0, end - max), end).map((l) => (l.length > LINE_MAX_CHARS ? l.slice(0, LINE_MAX_CHARS) : l));
}

const sameLines = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// The next `flujo.logs` value. `prev`: the value last published (or null); `terms`: terminals() (a server that is gone drops
// out, and so does its root); `raws`: Map terminal address -> raw `hc read` text of the servers read so far. An entry whose
// name, state and lines did not change is reused as is (same object, same ts); `ts` is the time it last changed. A server
// not read this time keeps its previous lines (state is refreshed). -> { value, changed }: when nothing changed `value` is `prev`.
export function mergeLogs(prev, terms, raws, now = Date.now()) {
  const value = {};
  let changed = !prev;
  for (const s of serversOf(terms)) {
    const root = s.term.labels?.["flujo.root"];
    if (!root) continue;
    const name = String(s.term.name ?? s.term.address);
    const state = s.term.state === "live" ? "live" : "exited";
    const old = prev?.[root]?.[s.role];
    const raw = raws?.get?.(s.term.address);
    let entry;
    if (raw !== undefined) {
      const lines = boundLines(raw);
      // T12b: the url is worked out from everything that was read (300 lines), because the line that says it may be older than the
      // 50 published; kept while the server stays the same one.
      const url = serverUrl(s.term, raw) ?? (old && old.name === name ? old.url : undefined);
      entry = old && old.name === name && old.state === state && old.url === url && sameLines(old.lines, lines) ? old : { name, state, lines, ts: now, ...(url ? { url } : {}) };
    } else if (old && old.name === name) {
      entry = old.state === state ? old : { ...old, state, ts: now };
    } else continue; // never read yet: nothing to publish
    (value[root] ??= {})[s.role] = entry;
    if (entry !== old) changed = true;
  }
  if (prev) {
    const keys = Object.keys(value);
    if (keys.length !== Object.keys(prev).length) changed = true;
    else for (const k of keys) if (Object.keys(value[k]).length !== Object.keys(prev[k] ?? {}).length) changed = true;
  }
  return { value: changed ? value : prev, changed };
}

// ---- T38e: `flujo.logs.readAt` heartbeat ------------------------------------------------------------------------
// setShared("flujo.logs.readAt", { [flujo.root]: ts of the last poll that read that project's servers }). The lines key is
// only set when a line changes, so a quiet server's `ts` ages; consumers use this instead (fresh when < 10 s old, T40).
// `prev`: the value last published (or null); `terms`: terminals(); `readRoots`: the roots whose servers were read this
// poll (-> now). Other roots keep their previous time while one of their servers exists; a root with no server left drops.
// -> { value, changed }: nothing to publish (no roots now and none before) -> changed false.
export function mergeReadAt(prev, terms, readRoots, now = Date.now()) {
  const alive = new Set();
  for (const s of serversOf(terms)) { const root = s.term.labels?.["flujo.root"]; if (root) alive.add(root); }
  const fresh = new Set(readRoots ?? []);
  const value = {};
  for (const root of alive) {
    if (fresh.has(root)) value[root] = now;
    else if (prev && Number.isFinite(prev[root])) value[root] = prev[root];
  }
  if (!Object.keys(value).length && !Object.keys(prev ?? {}).length) return { value: prev ?? {}, changed: false };
  return { value, changed: true };
}

// ---- T40: the heartbeat only goes out while a consumer is showing ------------------------------------------------
// Every setShared re-renders every mod, so the heartbeat is published only while something reads it: the inspector on its
// Servidores tab (shared("es-inspector.tab") === "servidores"; T36 fix: the tab id is `servidores` since T10, `logs` is kept for an
// older stored value) or a shown flujo-logs window / tab (shared("flujo-logs.shown") = ts, published by
// flujo-logs every ~3 s while its own tab is shown and it has flujo server sources). At most once per BEAT_MS.
export const INSPECTOR_TAB_KEY = "es-inspector.tab";
export const SHOWN_KEY = "flujo-logs.shown";
export const BEAT_MS = 5000; // minimum time between two heartbeats (consumers trust one for 10 s: shared.js READ_AT_FRESH_MS)
export const SHOWN_FRESH_MS = 6000; // a `flujo-logs.shown` stamp younger than this counts as a consumer showing

export function consumerShowing({ inspectorTab = null, shownAt = null, now = Date.now() } = {}) {
  if (inspectorTab === "servidores" || inspectorTab === "logs") return true;
  const at = Number(shownAt);
  return shownAt !== null && shownAt !== undefined && Number.isFinite(at) && now - at < SHOWN_FRESH_MS && at - now <= 2000;
}

// One heartbeat decision. `lastBeat`: when the last one went out (null: none yet). -> { value, changed, beat }: without a
// consumer showing, or less than BEAT_MS after the last one, nothing is published (`value` is `prev`, changed false); else
// it is mergeReadAt's answer (beat = it changed, so the caller stamps `lastBeat`).
export function readAtStep({ prev, terms, readRoots, now = Date.now(), lastBeat = null, inspectorTab = null, shownAt = null } = {}) {
  const idle = { value: prev ?? {}, changed: false, beat: false };
  if (!consumerShowing({ inspectorTab, shownAt, now })) return idle;
  if (lastBeat !== null && lastBeat !== undefined && now >= lastBeat && now - lastBeat < BEAT_MS) return idle;
  const r = mergeReadAt(prev, terms, readRoots, now);
  return { ...r, beat: r.changed };
}

// ---- C36 item 11: the Detener confirmation (es-confirm) ----------------------------------------------------
export const stopTitle = (role) => `Detener servidor ${role}`;
export const stopDetail = (role, term) => {
  const root = term?.labels?.["flujo.root"] ?? term?.cwd ?? "";
  return [`Servidor: ${role} · ${term?.name ?? term?.address ?? ""}`, `Proyecto: ${leaf(root) || "(sin proyecto)"}`, "", "Se detiene con flujo-server stop. La sesión puede volver a levantarlo."].join("\n");
};

// ---- T44 (S39): the port of a flujo server, for the box shown in the inspector's Logs tab -------------------------
// Neither `flujo-server.ps1` nor the terminal records the port, so it is read from what is there: the command line
// (`flujo.cmd` label: --port N, -p N, --listen N, PORT=N) first, else the last "listening" line of the server's own output
// (localhost:N, `escuchando en :N`, `listening on N`, `puerto: N`, `port N`). null when neither says. Pure; the
// SAME text is in mods/es-inspector/servers-logic.js (flujo/tests/panel/t44.test.mjs asserts the copy).
const validPort = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null; };
const lastGroup = (text, re) => { let out = null; for (const m of String(text ?? "").matchAll(re)) out = validPort(m[1]) ?? out; return out; };
// In this order (T12b): a `listening` phrase says the port the server bound; any other localhost address (a CORS origin, a proxy
// target, the Vite Local/Network lines) only when no such phrase is there.
const PORT_IN_LOG = [
  /\b(?:escuchando|listening|listen)\b[^\n\d]{0,30}(\d{2,5})\b/gi,
  /(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})\b/gi,
  /\b(?:puerto|port)\b:?[ \t]+(\d{2,5})\b/gi,
];
export function serverPort(term, raw) {
  const cmd = String(term?.labels?.["flujo.cmd"] ?? "");
  const c = /(?:--port|--listen|(?:^|\s)-p)[=\s]+(\d{2,5})\b/i.exec(cmd) ?? /\bPORT=(\d{2,5})\b/.exec(cmd);
  if (c && validPort(c[1])) return validPort(c[1]);
  const text = stripAnsi(raw);
  for (const re of PORT_IN_LOG) { const p = lastGroup(text, re); if (p) return p; }
  return null;
}

// ---- T12b (S5 e): the URL a flujo server answers on, for the Servidores bar's `Copiar URL` --------------------------------
// http://localhost:<port> (the port rule of serverPort) unless the command line names a host (`--host <h>` / `--host=<h>`) or
// the server's own output shows its address (`https://host:port`, the line for that very port). Host: the command's, else the
// log's localhost-like address if any, else the log's other non-wildcard host, else localhost; a wildcard bind (0.0.0.0, [::])
// or an odd-looking host is reached on localhost. Scheme: the log's for that port, else http. null when the port is unknown.
const HOST_OK = /^(?:[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?|\[[0-9A-Fa-f:.]+\])$/;
const isLocalHost = (h) => /^(?:localhost|127\.0\.0\.1|\[::1\])$/i.test(h);
const cleanHost = (h) => {
  let s = String(h ?? "").trim().replace(/^["']|["']$/g, "");
  if (/^[0-9A-Fa-f:]*:[0-9A-Fa-f:]*$/.test(s)) s = `[${s}]`; // a bare IPv6 address
  if (!HOST_OK.test(s) || /^(?:0\.0\.0\.0|\[::\])$/.test(s)) return "";
  return s;
};
const URL_IN_LOG = /\b(https?):\/\/(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?):(\d{2,5})\b/gi;
export function serverUrl(term, raw) {
  const port = serverPort(term, raw);
  if (!port) return null;
  const cmd = String(term?.labels?.["flujo.cmd"] ?? "");
  const cmdHost = cleanHost(/(?:^|\s)--host(?:=|\s+)("[^"]*"|'[^']*'|[^\s=-]\S*)/i.exec(cmd)?.[1]);
  const seen = [];
  for (const m of stripAnsi(raw).matchAll(URL_IN_LOG)) if (validPort(m[3]) === port) seen.push({ scheme: m[1].toLowerCase(), host: m[2] });
  const local = seen.filter((m) => isLocalHost(m.host)).pop();
  const other = seen.filter((m) => cleanHost(m.host)).pop();
  const pick = local ?? other ?? seen.at(-1);
  return `${pick?.scheme ?? "http"}://${cmdHost || (pick && cleanHost(pick.host)) || "localhost"}:${port}`;
}

// The `url` es-servers published in `flujo.logs` for the server of `role` of project `root` (same root matching as the lines), when
// it is that terminal (`name`, if given) and an http(s) address; else null.
export function publishedUrl(value, root, role, name = "") {
  if (!value || typeof value !== "object" || Array.isArray(value) || !normPath(root)) return null;
  const keys = Object.keys(value);
  const key = keys.find((k) => normPath(k) === normPath(root)) ?? keys.find((k) => rootsRelate(k, root));
  const e = key === undefined ? null : value[key]?.[String(role).toUpperCase()];
  if (!e || typeof e !== "object" || typeof e.url !== "string" || !/^https?:\/\/\S+$/.test(e.url)) return null;
  if (name && e.name && String(e.name).toLowerCase() !== String(name).toLowerCase()) return null;
  return e.url;
}

// ---- T12b (A-L6): the one server per role the Logs tab reads --------------------------------------------------------------
// Out of pickServers (the same pool the bar's rows are drawn from): live first, then the newest address. -> { BE: term|null, FE: term|null }
export function pickByRole(terms, candidates) {
  const out = { BE: null, FE: null };
  for (const s of pickServers(terms, candidates)) {
    const cur = out[s.role];
    if (!cur || (s.term.state === "live" && cur.state !== "live") || (s.term.state === cur.state && String(s.term.address) > String(cur.address))) out[s.role] = s.term;
  }
  return out;
}

// ---- T12b (B-M5): dead keys of the persisted shared store ------------------------------------------------------------------
// Debug probes of old builds left `dbg.BE`, `dbg.FE`, `dbg.head.<pane id>` and `t38d.*` in shared.json; nothing writes or reads
// them any more. `deadSharedKeys(paneIds, get)` -> the ones that still hold a value (es-servers sets them to null once).
// The two pane ids are the ones found persisted on this machine; the others come from the panes that exist now.
export const DEAD_SHARED_KEYS = ["dbg.BE", "dbg.FE", "t38d.reads.flujo-logs", "t38d.deps"];
const LEGACY_DBG_PANES = ["p2cc78db8a6de3320b77312a6774c2cc3", "pbc0ad6424aa2d88d20606ef0ea9f521c"];
export function deadSharedKeys(paneIds, get) {
  const keys = new Set([...DEAD_SHARED_KEYS, ...[...LEGACY_DBG_PANES, ...(paneIds ?? [])].filter(Boolean).map((p) => `dbg.head.${p}`)]);
  return [...keys].filter((k) => { const v = get(k); return v !== null && v !== undefined; });
}
