// logs.js: the pure log parser shared by the two log views (flujo-agentes S23 / C29): the `Logs` tab of
// es-inspector and the full view `flujo-logs`. Mods cannot import across mods, so the SAME file lives in
// both mods/flujo-logs/ and mods/es-inspector/; flujo/tests/logs/copies.test.mjs asserts they are identical.
// No host imports: node tests load it directly (flujo/tests/logs/).
//
// What it does (all on text, never on files):
//   stripAnsi            colours / OSC / control characters out
//   parseText            lines -> entries. Per-line head detection among: `canonical` (the standard server line of
//                        S28: `YYYY-MM-DD HH:mm:ss.SSS [reqId|-] LEVEL logger.name - message`, preferred when it
//                        matches; reqId -> thread, `-` -> empty, 2-space-indented lines continue the entry), `logger` ([HH:MM:SS] LEVEL: msg, the
//                        projects' LOGGER), `iso` (YYYY-MM-DD HH:MM:SS[.mmm] + level + [thread] + logger +
//                        message, LogScope / logback / a custom LOGGER class with icons), `json` (pino / bunyan /
//                        winston lines), `generic` ([LEVEL] / LEVEL: / level=info), `plain` (Vite, npm, node: level
//                        UNKNOWN, upgraded to WARN / ERROR by keywords). Lines that are not a head (stack traces,
//                        indented continuations, JSON blocks) join the previous entry.
//   entry fields         n (line of the head), format, date, time, level, thread, logger, message, text, lines,
//                        ts (instant, ms; time-only lines are anchored to today, a source without any time takes
//                        `fallbackTs`) and the original `tod` for time-only lines.
//   mergeSources         several sources -> one list ordered by instant, with a source column.
//   compileFilter / filterEntries / countLevels   text (plain or /regex/) + level chips.
//   lastWindow / sliceTail                        the last N entries of a source / of the rows drawn.

export const LEVELS = ["TRACE", "DEBUG", "INFO", "WARN", "ERROR", "FATAL", "UNKNOWN"];
export const LEVEL_SHORT = { TRACE: "TRC", DEBUG: "DBG", INFO: "INF", WARN: "WRN", ERROR: "ERR", FATAL: "FTL", UNKNOWN: "UNK" };
// T38d / C36 item 17: ONE level vocabulary for every view: full words, `UNKNOWN` is shown as OTRO, chips in this order.
export const LEVEL_LABEL = { TRACE: "TRACE", DEBUG: "DEBUG", INFO: "INFO", WARN: "WARN", ERROR: "ERROR", FATAL: "FATAL", UNKNOWN: "OTRO" };
export const LEVEL_CHIPS = ["ERROR", "WARN", "INFO", "DEBUG", "TRACE", "FATAL", "UNKNOWN"]; // level ids; their words are LEVEL_LABEL
export const levelLabel = (level) => LEVEL_LABEL[level] ?? LEVEL_LABEL.UNKNOWN;
export const FORMATS = ["canonical", "logger", "iso", "json", "generic", "plain"]; // order = tie-break of detectFormat
export const WINDOW_ENTRIES = 5000; // last entries kept per source (C29)
const DAY = 86400000;

// ---- ANSI ----------------------------------------------------------------------------------------------------

const CSI = /\u001b\[[0-?]*[ -/]*[@-~]/g;
const OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g;
const CHARSET = /\u001b[()*+][0-9A-Za-z]/g;
const ESC2 = /\u001b[@-Z\\-_0-9=>]/g;
const C1_CSI = /\u009b[0-?]*[ -/]*[@-~]/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g; // all but tab and newline (a lone CR is a redraw)

export function stripAnsi(text) {
  return String(text ?? "").replace(OSC, "").replace(CSI, "").replace(C1_CSI, "").replace(CHARSET, "").replace(ESC2, "").replace(CONTROL, "");
}

// ---- levels --------------------------------------------------------------------------------------------------

const WORD_LEVEL = {
  trace: "TRACE", verbose: "TRACE", silly: "TRACE", finest: "TRACE", finer: "TRACE",
  debug: "DEBUG", dbg: "DEBUG", fine: "DEBUG", query: "DEBUG",
  info: "INFO", information: "INFO", notice: "INFO", success: "INFO", log: "INFO", ok: "INFO",
  warn: "WARN", warning: "WARN", wrn: "WARN", deprecated: "WARN",
  error: "ERROR", err: "ERROR", "err!": "ERROR", severe: "ERROR", exception: "ERROR", fail: "ERROR", failure: "ERROR",
  fatal: "FATAL", critical: "FATAL", crit: "FATAL", panic: "FATAL", emerg: "FATAL", emergency: "FATAL", alert: "FATAL",
};

// A level word or number -> one of LEVELS. Numbers are pino / bunyan levels (10 trace, 20 debug, 30 info, 40 warn,
// 50 error, 60 fatal), ranges rounded up; anything else is UNKNOWN.
export function levelFrom(raw) {
  if (raw === null || raw === undefined || raw === "") return "UNKNOWN";
  const s = String(raw).trim().toLowerCase();
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (n <= 10) return "TRACE";
    if (n <= 20) return "DEBUG";
    if (n <= 30) return "INFO";
    if (n <= 40) return "WARN";
    if (n <= 50) return "ERROR";
    return "FATAL";
  }
  return WORD_LEVEL[s] ?? "UNKNOWN";
}

// Plain lines (Vite, npm, node): UNKNOWN, upgraded by keywords. "Found 0 errors" is not an error.
export function keywordLevel(line) {
  const s = String(line ?? "").replace(/\b(?:0|no|zero) errors?\b/gi, "");
  if (/\b(?:error|errors|fatal|exception|unhandled|uncaught|panic|failed|failure|eaddrinuse|econnrefused|enoent|traceback)\b|\berr!|✖|\[err\]/i.test(s)) return "ERROR";
  if (/\b(?:warn|warning|warnings|deprecated|deprecation|deprecationwarning)\b|⚠/i.test(s)) return "WARN";
  return "UNKNOWN";
}

// ---- time ----------------------------------------------------------------------------------------------------

const pad2 = (n) => String(n).padStart(2, "0");
const fracMs = (f) => (f ? Number(String(f).padEnd(3, "0").slice(0, 3)) : 0);

function tzOffsetMs(tz) {
  if (!tz) return null;
  if (tz === "Z" || tz === "z") return 0;
  const m = /^([+-])(\d\d):?(\d\d)?$/.exec(tz);
  if (!m) return null;
  return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) * 60000;
}

// Calendar parts -> instant. With a zone: that zone; without: this computer's local time.
function instant(y, mo, d, h, mi, s, ms, tz) {
  const off = tzOffsetMs(tz);
  if (off !== null) return Date.UTC(y, mo - 1, d, h, mi, s, ms) - off;
  return new Date(y, mo - 1, d, h, mi, s, ms).getTime();
}

const dateText = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const timeText = (t, withMs) => { const d = new Date(t); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}${withMs ? `.${String(d.getMilliseconds()).padStart(3, "0")}` : ""}`; };

// A JSON `time` value: epoch ms, epoch seconds, or an ISO-ish string -> { ts, date, time } or null.
function jsonTime(v) {
  if (v === null || v === undefined || v === "") return null;
  let ts = null;
  if (typeof v === "number" || /^\d+(?:\.\d+)?$/.test(String(v))) {
    const n = Number(v);
    ts = n >= 1e11 ? n : n >= 1e8 ? n * 1000 : null;
  } else {
    const m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d):(\d\d)(?:[.,](\d{1,9}))?\s*(Z|[+-]\d\d(?::?\d\d)?)?$/.exec(String(v).trim());
    if (m) ts = instant(+m[1], +m[2], +m[3], +m[4], +m[5], +m[6], fracMs(m[7]), m[8]);
    else { const p = Date.parse(String(v)); ts = Number.isNaN(p) ? null : p; }
  }
  if (ts === null || !Number.isFinite(ts)) return null;
  return { ts, date: dateText(ts), time: timeText(ts, true) };
}

// ---- heads (the first line of an entry) ---------------------------------------------------------------------

const W = "trace|verbose|silly|debug|dbg|info|information|notice|success|query|warn|warning|wrn|error|err|severe|critical|crit|fatal|panic|emerg|emergency";
// optional date, HH:MM:SS, optional fraction and zone; the whole thing may sit in [brackets].
const TS_RE = /^\[?(?:(\d{4})-(\d\d)-(\d\d)[T ])?(\d\d):(\d\d):(\d\d)(?:[.,](\d{1,9}))?(?:[ \t]?(Z|[+-]\d\d(?::?\d\d)?))?\]?(?=[\s:]|$)\s*(.*)$/;
// after the timestamp: [icon] [thread] LEVEL | [LEVEL]
const LV_RE = new RegExp(`^(?:[^\\s\\w\\[]{1,4}\\s+)?(?:\\[([^\\]]{1,60})\\]\\s*)?(?:\\[(${W})\\]|(${W})(?![\\w]))(?:\\s*:\\s*|\\s+[-–]\\s+|\\s+|$)(.*)$`, "i");
const THREAD_RE = /^\[([^\]]{1,60})\]\s*(.*)$/;
const LOGGER_DOTTED = /^([A-Za-z_$][\w$-]*(?:[./][\w$-]+)+)\s*(?:[-:–›]\s+|:\s*)(.*)$/;
const LOGGER_DASH = /^([A-Za-z_$][\w$-]{0,40})\s+[-–]\s+(.+)$/;

// thread/logger/message out of what follows the level.
function tailFields(rest, thread) {
  let t = String(rest ?? "").trim();
  let th = thread ?? "";
  if (!th) {
    const m = THREAD_RE.exec(t);
    if (m) { th = m[1]; t = m[2]; }
  }
  let logger = "";
  const d = LOGGER_DOTTED.exec(t) ?? ((th || /^[\w$-]+\s+-\s+/.test(t)) ? LOGGER_DASH.exec(t) : null);
  if (d) { logger = d[1]; t = d[2]; }
  return { thread: th, logger, message: t };
}

function timestampHead(line) {
  const m = TS_RE.exec(line);
  if (!m) return null;
  const lv = LV_RE.exec(m[9]);
  if (!lv) return null;
  const levelWord = lv[2] ?? lv[3];
  const { thread, logger, message } = tailFields(lv[4], lv[1]);
  const [, Y, M, D, h, mi, s, f, tz] = m;
  const hh = +h, mm = +mi, ss = +s;
  if (hh > 23 || mm > 59 || ss > 60) return null;
  const withMs = Boolean(f);
  const out = { level: levelFrom(levelWord), thread, logger, message, tz: tz ?? null };
  if (Y) {
    out.ts = instant(+Y, +M, +D, hh, mm, ss, fracMs(f), tz);
    out.date = `${Y}-${M}-${D}`;
    out.time = `${h}:${mi}:${s}${withMs ? `.${String(fracMs(f)).padStart(3, "0")}` : ""}`;
  } else {
    out.ts = null;
    out.date = "";
    out.time = `${h}:${mi}:${s}${withMs ? `.${String(fracMs(f)).padStart(3, "0")}` : ""}`;
    out.tod = ((hh * 60 + mm) * 60 + ss) * 1000 + fracMs(f);
  }
  // `[HH:MM:SS] LEVEL: msg` (time only, in brackets, a colon after the level) is the projects' LOGGER.
  out.format = !Y && line.startsWith("[") && new RegExp(`^\\[[^\\]]+\\]\\s+(?:${W})\\s*:`, "i").test(line) ? "logger" : "iso";
  return out;
}

// The canonical server line (S28). Strict on purpose: upper-case level, lower-case dotted logger, `[reqId|-]`, ` - `.
const CANON_RE = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d\.\d{3}) \[([^\]]*)\] (TRACE|DEBUG|INFO|WARN|ERROR|FATAL) +([a-z_][a-z0-9_.]*) - (.*)$/;
function canonicalHead(line) {
  const m = CANON_RE.exec(line);
  if (!m) return null;
  const [, date, time, req, level, logger, message] = m;
  const [Y, M, D] = date.split("-").map(Number);
  const [h, mi, s] = time.slice(0, 8).split(":").map(Number);
  if (M < 1 || M > 12 || D < 1 || D > 31 || h > 23 || mi > 59 || s > 60) return null;
  return { format: "canonical", level, date, time, thread: req === "-" ? "" : req, logger, message, ts: instant(Y, M, D, h, mi, s, Number(time.slice(9)), null) };
}

const JSON_LEVEL_KEYS = ["level", "lvl", "severity", "levelname", "loglevel"];
const JSON_MSG_KEYS = ["msg", "message", "log", "event", "text"];
function jsonHead(line) {
  const t = line.trim();
  if (t[0] !== "{" || t[t.length - 1] !== "}") return null;
  let j;
  try { j = JSON.parse(t); } catch { return null; }
  if (!j || typeof j !== "object" || Array.isArray(j)) return null;
  const pick = (keys) => keys.map((k) => j[k]).find((v) => v !== undefined && v !== null && v !== "");
  const level = pick(JSON_LEVEL_KEYS);
  const msg = pick(JSON_MSG_KEYS);
  const time = jsonTime(pick(["time", "timestamp", "@timestamp", "ts", "t", "date", "datetime"]));
  if (level === undefined && msg === undefined && !time) return null; // data, not a log record
  const str = (v) => (v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v));
  return {
    format: "json",
    level: levelFrom(level),
    message: msg !== undefined ? str(msg) : t,
    thread: str(pick(["thread", "threadName", "thread_name"])),
    logger: str(pick(["name", "logger", "module", "component", "context", "category"])),
    ts: time ? time.ts : null,
    date: time ? time.date : "",
    time: time ? time.time : "",
  };
}

const GEN_BRACKET = new RegExp(`^\\s*\\[(${W})\\]\\s*[:\\-]?\\s*(.*)$`, "i");
const GEN_UPPER = /^\s*(?:npm\s+)?(TRACE|DEBUG|INFO|NOTICE|SUCCESS|WARN|WARNING|ERROR|ERR!?|FATAL|CRITICAL|PANIC)(?:\s*[:|]\s*|\s+-\s+|\s*!\s+)(.*)$/i;
const GEN_NPM = /^\s*npm\s+(warn|notice|info|http|verb|error|err!)\s+(.*)$/i;
const GEN_LOGFMT = new RegExp(`(?:^|\\s)(?:level|lvl)=["']?(${W})["']?(?:\\s|$)`, "i");
const GEN_PY = /^(DEBUG|INFO|WARNING|ERROR|CRITICAL):([\w.-]+):(.*)$/;
// T43 (S30): Prisma's own log lines (`prisma:query SELECT …`, `prisma:info …`): a head with logger `prisma` (query -> DEBUG).
const GEN_PRISMA = /^prisma:(query|info|warn|error)\b\s*(.*)$/;
function genericHead(line) {
  let m = GEN_PRISMA.exec(line);
  if (m) return { format: "generic", level: levelFrom(m[1]), thread: "", logger: "prisma", message: m[2].trim() };
  m = GEN_PY.exec(line);
  if (m) return { format: "generic", level: levelFrom(m[1]), logger: m[2], message: m[3].trim(), thread: "" };
  m = GEN_BRACKET.exec(line) ?? GEN_UPPER.exec(line);
  if (m) {
    const { thread, logger, message } = tailFields(m[2], "");
    return { format: "generic", level: levelFrom(m[1]), thread, logger, message };
  }
  m = GEN_NPM.exec(line);
  if (m) return { format: "generic", level: levelFrom(m[1]), thread: "", logger: "npm", message: m[2].trim() };
  m = GEN_LOGFMT.exec(line);
  if (m) {
    const msg = /(?:^|\s)(?:msg|message)=(?:"((?:[^"\\]|\\.)*)"|(\S+))/.exec(line);
    const time = /(?:^|\s)(?:time|ts|timestamp)=["']?([^\s"']+)/.exec(line);
    const jt = time ? jsonTime(time[1]) : null;
    return { format: "generic", level: levelFrom(m[1]), thread: "", logger: "", message: msg ? (msg[1] ?? msg[2]) : line.trim(), ts: jt ? jt.ts : null, date: jt ? jt.date : "", time: jt ? jt.time : "" };
  }
  return null;
}

// The head of an entry in `line` (already stripped of ANSI), or null when the line is not one.
export function parseHead(line) {
  const s = String(line ?? "");
  if (!s.trim()) return null;
  if (/^ {4,}|^\t/.test(s)) return null; // an indented line is never a head
  if (s.trimStart()[0] === "{") return jsonHead(s);
  return canonicalHead(s) ?? timestampHead(s) ?? genericHead(s);
}

// Plain lines that start with a 12-hour time ("3:42:49 a. m. [vite] (client) ...": Vite in a Spanish / English locale).
const AMPM = /^\s*(\d{1,2}):(\d\d):(\d\d)\s*([ap])\.?\s*m\.?\s+(.*)$/i;
function ampmHead(line) {
  const m = AMPM.exec(line);
  if (!m || +m[1] < 1 || +m[1] > 12 || +m[2] > 59 || +m[3] > 59) return null;
  const h24 = (+m[1] % 12) + (m[4].toLowerCase() === "p" ? 12 : 0);
  return { time: `${pad2(h24)}:${m[2]}:${m[3]}`, tod: ((h24 * 60 + +m[2]) * 60 + +m[3]) * 1000, message: m[5].trim() };
}

// Lines that belong to the entry above them: indented text, stack frames, JSON block lines.
const STACK = /^\s*(?:at\s|Caused by\b|\.\.\.\s*\d+\s+more|Traceback\b|File\s+"|\d+\s+\|)/;
const JSON_BLOCK = /^\s*(?:[{[]|[}\]],?|"[^"\n]{1,80}"\s*:.*)$/;
export function isContinuation(line, structured) {
  const s = String(line ?? "");
  if (!s.trim()) return true;
  if (/^\t/.test(s) || /^ {4,}/.test(s)) return true;
  if (structured && /^\s+\S/.test(s)) return true;
  if (STACK.test(s)) return true;
  if (!structured) return false;
  const t = s.trim(); // a whole JSON object that is not a log record (parseHead said no) is data of the entry above
  return JSON_BLOCK.test(s) || (t[0] === "{" && t[t.length - 1] === "}");
}

// T43 (S30): an entry whose head ends opening an object / array (`… [INFO] [http] {`, console.log of an object) keeps every next line that is
// not a head until the line that closes it at column 0 (`}` / `]`), whatever the format of the source.
const OPENS = /[{[]\s*$/;
const CLOSES = /^[}\]]/;
export function blockOpen(e) {
  const lines = e?.lines ?? [];
  if (!lines.length || !OPENS.test(String(e.message ?? ""))) return false;
  for (let i = 1; i < lines.length; i++) if (CLOSES.test(lines[i])) return false;
  return true;
}

// T43 (S30): the DATE column of an entry: its own date, else (a time-only line, Vite's `11:48:48 p. m.`) the day it was anchored to; "" with no time.
export function entryDate(e) {
  if (e?.date) return e.date;
  return e && e.tod !== null && e.tod !== undefined && Number.isFinite(e.eff) ? dateText(e.eff) : "";
}

// ---- parse ---------------------------------------------------------------------------------------------------

// The dominant head format of some lines: the head format most lines have, else "plain".
export function detectFormat(lines) {
  const counts = {};
  let seen = 0;
  for (let i = lines.length - 1; i >= 0 && seen < 300; i--) {
    if (!lines[i].trim()) continue;
    seen++;
    const h = parseHead(lines[i]);
    if (h) counts[h.format] = (counts[h.format] ?? 0) + 1;
  }
  let best = "plain", n = 0;
  for (const f of FORMATS) if ((counts[f] ?? 0) > n) { best = f; n = counts[f]; }
  return n >= 1 && n * 10 >= Math.min(seen, 100) ? best : "plain"; // at least ~10 % of the lines
}

const startOfDay = (t) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };

// Text -> { entries, format }. opts: now (ms), fallbackTs (instant for a source with no time at all), firstLine
// (the number of the text's first line, for a text that starts mid-file), plainLevel (T43: the level of a plain line no
// keyword upgrades, "INFO" for the output of a running server / job; default UNKNOWN = OTRO).
// T43: a plain Vite line (`11:48:48 p. m. [vite] …`) is INFO unless a keyword says WARN / ERROR.
export function parseText(text, opts = {}) {
  const now = opts.now ?? Date.now();
  const firstLine = opts.firstLine ?? 1;
  const lines = stripAnsi(text).split("\n").map((l) => l.replace(/\r+$/, ""));
  let end = lines.length;
  while (end > 0 && !lines[end - 1].trim()) end--;
  lines.length = end;
  const format = opts.format ?? detectFormat(lines);
  const structured = format !== "plain";
  const plainLevel = LEVELS.includes(opts.plainLevel) ? opts.plainLevel : "UNKNOWN";
  const entries = [];
  let cur = null;
  let open = false; // T43: the current entry's head opened an object block
  const flush = () => { if (cur) { cur.text = cur.lines.join("\n"); entries.push(cur); cur = null; } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    // S28: a 2-space-indented line under a canonical entry is its continuation, whatever it looks like.
    if (cur && cur.format === "canonical" && line.startsWith("  ")) { cur.lines.push(line); continue; }
    const head = parseHead(line);
    if (head) {
      flush();
      cur = { n: firstLine + i, format: head.format, date: head.date ?? "", time: head.time ?? "", level: head.level, thread: head.thread ?? "", logger: head.logger ?? "", message: head.message ?? "", lines: [line], ts: head.ts ?? null, tod: head.tod ?? null, text: "" };
      open = OPENS.test(cur.message);
      continue;
    }
    if (cur && open) { cur.lines.push(line); if (CLOSES.test(line)) open = false; continue; }
    if (cur && isContinuation(line, structured)) { cur.lines.push(line); continue; }
    flush();
    open = false;
    const ap = ampmHead(line);
    const kw = keywordLevel(ap ? ap.message : line);
    const level = kw !== "UNKNOWN" ? kw : ap && /\[vite\]/i.test(ap.message) ? "INFO" : plainLevel;
    cur = { n: firstLine + i, format: "plain", date: "", time: ap?.time ?? "", level, thread: "", logger: "", message: ap ? ap.message : line.trim(), lines: [line], ts: null, tod: ap?.tod ?? null, text: "" };
  }
  flush();
  anchor(entries, now, opts.fallbackTs ?? now);
  return { entries, format };
}

// Gives every entry an instant `eff`: its own; a time-only one anchored to today (a time that would be in the
// future is yesterday's, and times going backwards across midnight step a day back); one with no time takes the
// instant of the entry above it (the first, of the first one below), a source with none takes `fallbackTs`.
function anchor(entries, now, fallbackTs) {
  const today = startOfDay(now);
  let ceil = now + 60000;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.ts !== null) { e.eff = e.ts; ceil = Math.min(ceil, e.ts); continue; }
    if (e.tod === null) { e.eff = null; continue; }
    let t = today + e.tod;
    while (t > ceil) t -= DAY;
    e.eff = t;
    ceil = t;
  }
  let last = null;
  for (const e of entries) { if (e.eff !== null) last = e.eff; else e.eff = last; }
  let next = null;
  for (let i = entries.length - 1; i >= 0; i--) { const e = entries[i]; if (e.eff !== null) next = e.eff; else e.eff = next; }
  for (const e of entries) if (e.eff === null) e.eff = fallbackTs;
}

// ---- merge ---------------------------------------------------------------------------------------------------

// sources: [{ id, label, entries }] -> one list ordered by instant (ties: source order, then line), every entry a copy
// with `source` (id), `sourceLabel` and `seq` (1-based row number of the merged list).
export function mergeSources(sources) {
  const rows = [];
  sources.forEach((s, si) => {
    for (const e of s.entries ?? []) rows.push({ ...e, source: s.id, sourceLabel: s.label, _si: si });
  });
  rows.sort((a, b) => a.eff - b.eff || a._si - b._si || a.n - b.n);
  rows.forEach((r, i) => { r.seq = i + 1; delete r._si; });
  return rows;
}

// ---- filter --------------------------------------------------------------------------------------------------

// The text box: plain (case-insensitive substring) or /regex/flags. -> { test(entry) -> bool, error, regex } ; an empty
// box matches everything; a regex that does not compile reports `error` and matches everything.
export function compileFilter(text) {
  const t = String(text ?? "").trim();
  if (!t) return { test: () => true, error: null, regex: false, empty: true };
  const m = /^\/(.+)\/([a-z]*)$/s.exec(t);
  const hay = (e) => e.text;
  if (m) {
    const flags = [...new Set((m[2].replace(/[gy]/g, "") + (m[2].includes("i") ? "" : (m[2] ? "" : "i"))).split(""))].join("");
    try {
      const re = new RegExp(m[1], flags);
      return { test: (e) => re.test(hay(e)) || re.test(e.logger) || re.test(e.thread), error: null, regex: true, empty: false };
    } catch (err) {
      return { test: () => true, error: `Expresión inválida: ${String(err?.message ?? err).replace(/^Invalid regular expression:?\s*/i, "")}`, regex: true, empty: false };
    }
  }
  const q = t.toLowerCase();
  return { test: (e) => (e._lc ??= `${e.text}\n${e.logger}\n${e.thread}`.toLowerCase()).includes(q), error: null, regex: false, empty: false };
}

// Entries that pass the text filter, counted per level (what the chips show: they combine with the text).
export function countLevels(entries, filter) {
  const n = Object.fromEntries(LEVELS.map((l) => [l, 0]));
  const f = filter ?? compileFilter("");
  for (const e of entries) if (f.test(e)) n[e.level] = (n[e.level] ?? 0) + 1;
  return n;
}

// levels: Set | array | null (null = every level). -> the entries that pass both.
export function filterEntries(entries, { levels = null, text = "" } = {}) {
  const f = typeof text === "object" && text ? text : compileFilter(text);
  const on = levels ? (levels instanceof Set ? levels : new Set(levels)) : null;
  if (!on && f.empty) return entries;
  return entries.filter((e) => (!on || on.has(e.level)) && f.test(e));
}

// ---- windows -------------------------------------------------------------------------------------------------

// The last `limit` entries and how many older ones are left out.
export function lastWindow(entries, limit = WINDOW_ENTRIES) {
  const n = Math.max(0, Math.floor(limit));
  if (entries.length <= n) return { entries, hidden: 0 };
  return { entries: entries.slice(entries.length - n), hidden: entries.length - n };
}

// The rows drawn: the last `cap`, and how many older ones are not drawn.
export function sliceTail(rows, cap) {
  const n = Math.max(1, Math.floor(cap));
  if (rows.length <= n) return { rows, older: 0 };
  return { rows: rows.slice(rows.length - n), older: rows.length - n };
}

// Plain text of an entry (what Copiar puts on the clipboard).
export const entryText = (e) => String(e?.text ?? "");

// The most urgent level count line for a tab badge: "3 err" when there are errors, else the number of entries.
export function badge(entries) {
  let err = 0;
  for (const e of entries) if (e.level === "ERROR" || e.level === "FATAL") err++;
  return err ? `${err} err` : String(entries.length);
}
