// es-inspector/auditorias/parser.js: reads one audit report of `agentes/auditorias/` (gentle-unico T10d / S13, S14). Pure: no host imports (tests: flujo/tests/auditorias).
// The reports are written by the team skills `auditor` (Estado table: ID | Hallazgo | Severidad | Estado | Commit) and `revisor`
// (it rewrites the Estado column and adds a `## Revisión <fecha>` section). A report that does not follow the format is still listed:
// no Estado table -> `status: "unknown"` and the first lines of its Resumen; nothing here ever throws on odd input.

const fold = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const clean = (s) => String(s ?? "").replace(/\*\*|__/g, "").replace(/`/g, "").trim();

export const REPORT_NAME = /^(.+)_(\d{3})_(\d{8})\.md$/i;

// `movil_001_20261116.md` -> { name: "movil", number: 1, date: ms (local midnight) } ; a name that does not follow the pattern (or a date that is
// not a calendar date) -> the fields that do hold, `date: null`.
export function parseFileName(file) {
  const base = String(file ?? "").replace(/\\/g, "/").split("/").pop();
  const m = REPORT_NAME.exec(base);
  if (!m) return { file: base, name: base.replace(/\.md$/i, ""), number: null, date: null };
  const y = +m[3].slice(0, 4), mo = +m[3].slice(4, 6), d = +m[3].slice(6, 8);
  const at = new Date(y, mo - 1, d);
  const valid = at.getFullYear() === y && at.getMonth() === mo - 1 && at.getDate() === d;
  return { file: base, name: m[1], number: +m[2], date: valid ? at.getTime() : null };
}

// ---- severities and states ----

export const SEVERITIES = ["critical", "high", "medium", "low", "other"];
export const SEVERITY_LABEL = { critical: "Crítico", high: "Alto", medium: "Medio", low: "Bajo", other: "—" };

// "🔴 Crítico" · "CRÍTICO" · "alta" · "C" · "high" -> critical | high | medium | low | other (unknown text stays `other`).
export function severityOf(text) {
  const raw = String(text ?? "");
  const t = fold(raw.replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF\uFE0F]/gu, (e) => ({ "\u{1F534}": " critico ", "\u{1F7E0}": " alto ", "\u{1F7E1}": " medio ", "\u{1F7E2}": " bajo " }[e] ?? " "))).replace(/[*_`]/g, "").trim();
  if (/^(critic|crit\b|blocker|bloqueante|c$)/.test(t)) return "critical";
  if (/^(alt|high|mayor|a$)/.test(t)) return "high";
  if (/^(medi|moder|m$)/.test(t)) return "medium";
  if (/^(baj|low|menor|minor|b$|l$)/.test(t)) return "low";
  return "other";
}

const PENDING = /^(pendiente|pending|reabiert|reopen|abiert|open|en curso|en progreso|en revision)/;
const CLOSED = /^(corregid|resuelt|resolved|fixed|cerrad|closed|aplicad|descartad|no aplica|n\/a|wontfix|aceptad|mitigad)/;

// "PENDIENTE" -> { kind: "pending" | "reopened" | "closed" | "other", label }. Pending, reopened and anything that is not recognised as
// closed keep the report amber (an unknown state never hides work): `other` counts as pending.
export function estadoOf(text) {
  const label = clean(text);
  const t = fold(label);
  if (/^(reabiert|reopen)/.test(t)) return { kind: "reopened", label };
  if (PENDING.test(t)) return { kind: "pending", label };
  if (CLOSED.test(t)) return { kind: "closed", label };
  return { kind: "other", label };
}

export const isOpen = (estado) => estado.kind !== "closed";

// ---- markdown table ----

function splitRow(line) {
  const s = String(line).trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells = [];
  let cur = "";
  let code = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && s[i + 1] === "|") { cur += "|"; i++; continue; }
    if (ch === "`") code = !code;
    if (ch === "|" && !code) { cells.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

const isSeparator = (line) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
const isRow = (line) => /^\s*\|/.test(line);

// The first table whose header has an `ID` and an `Estado` column (any order, accents and case ignored; the title column may be called
// Hallazgo / Riesgo / Título). -> rows [{ id, title, severity, severityText, estado, commit }] or null when there is no such table.
export function parseEstadoTable(lines) {
  for (let i = 0; i < lines.length; i++) {
    if (!isRow(lines[i])) continue;
    const head = splitRow(lines[i]).map(fold);
    const col = (re) => head.findIndex((h) => re.test(h));
    const id = col(/^id\b/), estado = col(/^estado\b|^status\b/);
    if (id < 0 || estado < 0) continue;
    const sev = col(/^sev/);
    const commit = col(/^commit/);
    const found = col(/^(hallazgo|riesgo|titulo|descripcion|finding)/);
    const title = found >= 0 ? found : [...head.keys()].find((k) => k !== id && k !== estado && k !== sev && k !== commit) ?? -1;
    const rows = [];
    for (let j = i + 1; j < lines.length && isRow(lines[j]); j++) {
      if (isSeparator(lines[j])) continue;
      const cells = splitRow(lines[j]);
      const at = (k) => (k >= 0 ? clean(cells[k]) : "");
      if (!cells.some((c) => clean(c))) continue;
      rows.push({ id: at(id), title: at(title), severity: severityOf(at(sev)), severityText: at(sev), estado: estadoOf(cells[estado]), commit: at(commit).replace(/^[—–-]+$/, "") });
    }
    return rows;
  }
  return null;
}

// ---- header and Resumen ----

const SCOPE_KEYS = [["rama", "branch"], ["rama base", "branch"], ["branch", "branch"], ["pr", "pr"], ["pull request", "pr"], ["modulo", "module"], ["alcance", "module"]];

// The scope chip from the header lines (the first 40 lines): branch -> `feat/T18`, PR -> `PR #14`, módulo -> `módulo api`; "" when none.
// A branch takes the first backticked token or the first word (`main @ 937ed0b` -> `main`); `Rama base` only when there is no `Rama`.
export function scopeOf(lines) {
  const found = {};
  for (const raw of lines.slice(0, 40)) {
    const line = raw.replace(/^\s*[-*+]\s+/, "").replace(/\*\*|__/g, "");
    const m = /^\s*([^:：]{1,24}?)\s*[:：]\s*(.+)$/.exec(line);
    if (!m) continue;
    const key = fold(m[1]).trim();
    const hit = SCOPE_KEYS.find(([k]) => k === key);
    if (!hit) continue;
    const slot = key === "rama base" ? "branchBase" : hit[1];
    if (found[slot]) continue;
    const value = m[2].trim();
    if (hit[1] === "branch") {
      const tick = /`([^`]+)`/.exec(value);
      const word = (tick ? tick[1] : value).trim().split(/[\s@(]/)[0];
      if (word) found[slot] = word;
    } else if (hit[1] === "pr") {
      const n = /#\s*(\d+)/.exec(value);
      found[slot] = n ? `PR #${n[1]}` : `PR ${clean(value).split(/\s/)[0]}`;
    } else {
      const text = clean(value).split(/\s+[—–(]|\s-\s/)[0].trim();
      if (text) found[slot] = `módulo ${text}`;
    }
  }
  return found.branch || found.branchBase || found.pr || found.module || "";
}

// The text under the `Resumen` heading (up to the next heading), trimmed; "" when the report has none.
export function resumenOf(lines) {
  const at = lines.findIndex((l) => /^#{1,6}\s*(?:\d+[.)]\s*)?resumen\b/i.test(fold(l)));
  if (at < 0) return "";
  const out = [];
  for (let i = at + 1; i < lines.length && !/^#{1,6}\s/.test(lines[i]); i++) out.push(lines[i]);
  return out.join("\n").trim();
}

// ---- the report ----

const countBy = (rows, f) => rows.filter(f).length;

// text of the file + { file, mtimeMs } -> { file, name, number, date, ageAt, scope, kind, status, rows, stats, resumen, title }.
//   kind: "revisor" for a file named revisor_* or one that has a `Revisión` section (a reviewer already ran), else "auditor".
//   status: "pending" (some row is PENDIENTE / REABIERTO / not recognised) | "closed" (every row closed) | "unknown" (no Estado table).
//   ageAt: the date of the file name, else the modification time, else null.
export function parseReport(text, { file = "", mtimeMs = null } = {}) {
  const lines = String(text ?? "").replace(/^\uFEFF/, "").split(/\r?\n/);
  const name = parseFileName(file);
  const rows = parseEstadoTable(lines);
  const list = rows ?? [];
  const open = list.filter((r) => isOpen(r.estado));
  const stats = {
    total: list.length,
    pending: open.length,
    closed: list.length - open.length,
    reopened: countBy(list, (r) => r.estado.kind === "reopened"),
    critical: countBy(open, (r) => r.severity === "critical"),
    high: countBy(open, (r) => r.severity === "high"),
    bySeverity: Object.fromEntries(SEVERITIES.map((s) => [s, countBy(list, (r) => r.severity === s)])),
  };
  // T16b: the other reports named in the header / title / Resumen (a revisor report points at the audit it validates).
  const head = [...lines.slice(0, 40), resumenOf(lines)].join("\n");
  const refs = [...new Set([...head.matchAll(/[\w.-]+_\d{3}_\d{8}\.md/gi)].map((m) => m[0]))].filter((f) => f.toLowerCase() !== name.file.toLowerCase());
  const hasReview = lines.some((l) => /^#{1,6}\s*revision\b/.test(fold(l)));
  const title = (lines.find((l) => /^#{1,6}\s+\S/.test(l)) ?? "").replace(/^#+\s*/, "").trim();
  return {
    ...name,
    ageAt: name.date ?? (Number.isFinite(mtimeMs) && mtimeMs > 0 ? mtimeMs : null),
    scope: scopeOf(lines),
    kind: /^revisor[_-]/i.test(name.file) || hasReview ? "revisor" : "auditor",
    status: rows === null || !list.length ? "unknown" : open.length ? "pending" : "closed",
    rows: list,
    stats,
    resumen: resumenOf(lines),
    title,
    refs,
  };
}

// The one-line summary of a row of the tab: auditor `críticos x · altos y · pendientes z` (open ones), revisor `cerrados a/b · regresiones r`;
// a report without an Estado table shows the first line of its Resumen (or says there is none).
export function summaryLine(report) {
  if (report.status === "unknown") {
    const first = report.resumen.split(/\r?\n/).map((l) => clean(l.replace(/^[-*+]\s+/, ""))).find(Boolean);
    return first ? first.slice(0, 140) : "sin tabla Estado";
  }
  const s = report.stats;
  return report.kind === "revisor"
    ? `cerrados ${s.closed}/${s.total} · regresiones ${s.reopened}`
    : `críticos ${s.critical} · altos ${s.high} · pendientes ${s.pending}`;
}
