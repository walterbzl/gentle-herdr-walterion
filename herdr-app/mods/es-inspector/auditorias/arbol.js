// es-inspector/auditorias/arbol.js: the tree of ONE agent in the Auditorías tab (gentle-unico T16b / S17): run → reporte → VAL (validation by the revisor) → VALIDADO,
// the events of each run and the pending corrections. Pure (tests: flujo/tests/auditorias): it only joins what the other modules already read.
//   views: the runs of the project as the tab sees them ([{ run, state, elapsed, report }], newest first: tab.viewRun); reports: carga.js reports.
// Item = { key, run | null, view | null, external, report | null, vals: [Val], events: [{ label, at?, live? }] }.
//   Auditor / Tester: one item per run of that agent (its report = reportOf) + one `externa` item per report of that agent nobody launched.
//   Revisor: one item per revisor run (its `report` = the report it validated = the target recorded at launch) + one `externa` item per report that carries a
//   review (a `Revisión` section / revisor_* name) and no revisor run.
// Val = { key, run | null, state | null, report (the one whose Estado table is the result), source: "run" | "informe" | "revisión", result: { closed, total, reopened, pending }, validated, at }.

import { agentOfFile } from "./ejecuciones.js";
import { summaryLine } from "./parser.js";

const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const SEV_RANK = { critical: 0, high: 1, medium: 2, low: 3, other: 4 };
export const MAX_CORRECTIONS = 30;

export const resultOf = (report) => {
  const s = report?.stats ?? {};
  return { closed: s.closed ?? 0, total: s.total ?? 0, reopened: s.reopened ?? 0, pending: s.pending ?? 0 };
};
export const isValidated = (result) => result.total > 0 && result.pending === 0;
export const resultLine = (result) => `cerrados ${result.closed}/${result.total} · regresiones ${result.reopened}`;

// The one-line summary of a report of `agent`: auditor `críticos x · altos y · pendientes z`; tester `pasadas p · falladas f` from its Resumen (else the open
// failures); a report without Estado table shows the first line of its Resumen (parser.summaryLine).
export function reportSummary(report, agent) {
  if (!report) return "";
  if (report.status === "unknown") return summaryLine(report);
  const s = report.stats;
  if (agent === "tester") {
    const pass = /(\d+)\s*(?:pasad|pass|ok\b)/i.exec(report.resumen ?? "");
    const fail = /(\d+)\s*(?:fallad|fail)/i.exec(report.resumen ?? "");
    if (pass || fail) return `pasadas ${pass ? pass[1] : "—"} · falladas ${fail ? fail[1] : s.pending}`;
    return `fallos abiertos ${s.pending} · corregidos ${s.closed}`;
  }
  return `críticos ${s.critical} · altos ${s.high} · pendientes ${s.pending}`;
}

const timeOf = (item) => item.view?.run.startedAt ?? item.report?.ageAt ?? item.report?.mtimeMs ?? 0;

// The validations of a report: the revisor runs that targeted it, else the revisor reports that name it, else its own review (the revisor edits the report in place).
export function valsFor(report, views, reports) {
  if (!report) return [];
  const key = fwd(report.path);
  const out = [];
  for (const v of views) {
    if (v.run.agent !== "revisor" || !v.run.target || fwd(v.run.target) !== key) continue;
    const result = resultOf(report);
    out.push({ key: `run:${v.run.id}`, run: v.run, state: v.state, report, source: "run", result, validated: isValidated(result), at: v.run.end?.at ?? (isValidated(result) ? report.mtimeMs ?? null : null) });
  }
  for (const r of reports ?? []) {
    if (fwd(r.path) === key || r.kind !== "revisor" || !(r.refs ?? []).some((f) => f.toLowerCase() === report.file.toLowerCase())) continue;
    const result = resultOf(r);
    out.push({ key: `informe:${r.path}`, run: null, state: null, report: r, source: "informe", result, validated: isValidated(result), at: r.mtimeMs ?? r.ageAt ?? null });
  }
  if (!out.length && report.kind === "revisor") {
    const result = resultOf(report);
    out.push({ key: `revision:${report.path}`, run: null, state: null, report, source: "revisión", result, validated: isValidated(result), at: report.mtimeMs ?? null });
  }
  return out;
}

// The events of an item (a collapsed `eventos` line): launched hh:mm · en curso · report created hh:mm · validated hh:mm.
export function eventsOf(item) {
  const out = [];
  const v = item.view;
  if (v) {
    out.push({ label: "lanzada", at: v.run.startedAt });
    if (v.state === "en curso" || v.state === "esperando") out.push({ label: v.state, live: true });
  }
  if (item.report && item.run?.agent !== "revisor") {
    const at = v ? v.run.end?.at ?? item.report.mtimeMs ?? null : item.report.ageAt ?? item.report.mtimeMs ?? null;
    out.push({ label: "reporte creado", at });
  }
  for (const val of item.vals) if (val.validated) out.push({ label: "validado", at: val.at });
  if (v?.state === "cerrada") out.push({ label: "pestaña cerrada", at: v.run.end?.at ?? null });
  return out;
}

// -> { items (newest first), corrections }.
export function buildTree({ agent, views = [], reports = [] }) {
  const mine = views.filter((v) => v.run.agent === agent);
  const items = [];
  if (agent === "revisor") {
    const targeted = new Set(mine.map((v) => fwd(v.run.target)).filter(Boolean));
    for (const v of mine) {
      const report = v.report ?? null;
      const vals = report ? valsFor(report, [v], []).filter((x) => x.source === "run") : [];
      items.push({ key: `run:${v.run.id}`, run: v.run, view: v, external: false, report, vals });
    }
    for (const r of reports) {
      if (r.kind !== "revisor" || targeted.has(fwd(r.path))) continue;
      // an external revisor report: it validated the report it names (else itself); its own Estado table is the result
      const named = (r.refs ?? []).map((f) => reports.find((x) => x.file.toLowerCase() === f.toLowerCase())).find(Boolean) ?? null;
      const result = resultOf(r);
      const vals = [{ key: `informe:${r.path}`, run: null, state: null, report: r, source: named ? "informe" : "revisión", result, validated: isValidated(result), at: r.mtimeMs ?? r.ageAt ?? null }];
      items.push({ key: `ext:${r.path}`, run: null, view: null, external: true, report: named ?? r, vals });
    }
  } else {
    const claimed = new Set(mine.map((v) => fwd(v.report?.path)).filter(Boolean));
    for (const v of mine) items.push({ key: `run:${v.run.id}`, run: v.run, view: v, external: false, report: v.report ?? null, vals: valsFor(v.report, views, reports) });
    for (const r of reports) {
      if (agentOfFile(r.file) !== agent || claimed.has(fwd(r.path))) continue;
      items.push({ key: `ext:${r.path}`, run: null, view: null, external: true, report: r, vals: valsFor(r, views, reports) });
    }
  }
  items.sort((a, b) => timeOf(b) - timeOf(a));
  for (const it of items) it.events = eventsOf(it);
  return { items, corrections: correctionsOf(agent, items) };
}

// The open findings (PENDIENTE / REABIERTO / not recognised as closed) of the reports of this agent's tree, worst first then newest report first.
export function correctionsOf(agent, items) {
  const seen = new Set();
  const list = [];
  for (const it of items) {
    const r = it.report;
    if (!r || seen.has(r.path)) continue;
    seen.add(r.path);
    for (const row of r.rows ?? []) if (row.estado.kind !== "closed") list.push({ key: `${r.path}#${row.id}`, finding: row, report: r, reopened: row.estado.kind === "reopened" });
  }
  return list.sort((a, b) => (SEV_RANK[a.finding.severity] ?? 4) - (SEV_RANK[b.finding.severity] ?? 4) || (b.report.ageAt ?? 0) - (a.report.ageAt ?? 0) || a.finding.id.localeCompare(b.finding.id));
}

// "10:02" (local time).
export function hhmm(ms) {
  if (!Number.isFinite(ms)) return "—";
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
