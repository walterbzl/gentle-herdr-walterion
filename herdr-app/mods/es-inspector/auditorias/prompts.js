// es-inspector/auditorias/prompts.js: the scopes of the Auditorías tab and the prompts it COPIES (gentle-unico T10d / S13). Pure (tests: flujo/tests/auditorias).
// The prompts invoke the team skills `auditor` and `revisor` (~/.agents/skills/<skill>/SKILL.md, «Cómo invocarla»: `/skill auditor` or plain text).
// The tab only copies them to the clipboard: nothing is ever typed into a terminal.

const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");

// The worker chosen in the Workers tab, shared as shared("es-inspector.seleccion"): a string (the worker name) or an object
// { worker | name | id, branch?, root | worktree | path? } -> { name, branch, root } | null.
export function selectionOf(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string") return { name: value.trim(), branch: "", root: "" };
  if (typeof value !== "object") return null;
  const pick = (...keys) => keys.map((k) => value[k]).find((v) => typeof v === "string" && v.trim()) ?? "";
  const name = pick("worker", "name", "id", "label").trim();
  if (!name) return null;
  return { name, branch: pick("branch", "rama").trim(), root: pick("root", "worktree", "path", "cwd").trim() };
}

// -> [{ id, label, kind, text, disabled?, hint? }]; `label` completes «Alcance: <label>», `text` is what the prompt says the scope is.
//   projectName, repos [{ name, root }], components [{ name, root? }] (optional), selection (selectionOf), branch (current branch of the first repo).
export function scopeOptions({ projectName = "", repos = [], components = [], selection = null, branch = "" } = {}) {
  const out = [{ id: "project", kind: "project", label: "Proyecto completo", text: `todo el proyecto${projectName ? ` ${projectName}` : ""} (todos sus repositorios y componentes)` }];
  for (const r of repos) out.push({ id: `repo:${fwd(r.root)}`, kind: "repo", label: r.name, text: `el repositorio ${r.name}${r.root ? ` (${fwd(r.root)})` : ""}` });
  for (const c of components) out.push({ id: `comp:${c.root ?? c.name}`, kind: "component", label: c.name, text: `el componente ${c.name}${c.root ? ` (${fwd(c.root)})` : ""}` });
  out.push(selection
    ? { id: "worker", kind: "worker", label: `diff ${selection.name}`, text: `solo el diff del worker ${selection.name}${selection.branch ? ` (rama ${selection.branch})` : ""}${selection.root ? ` en ${fwd(selection.root)}` : ""}` }
    : { id: "worker", kind: "worker", label: "diff del worker", text: "", disabled: true, hint: "Elige un worker en la pestaña Workers" });
  out.push(branch
    ? { id: "branch", kind: "branch", label: `rama ${branch}`, text: `la rama actual (${branch}): solo lo que cambió respecto a su rama base` }
    : { id: "branch", kind: "branch", label: "rama actual", text: "", disabled: true, hint: "No se pudo leer la rama actual" });
  return out;
}

// «Auditar»: invokes the auditor skill on the scope.
export function auditorPrompt(scope) {
  return [
    `Usa la skill auditor (/skill auditor) para auditar ${scope?.text || "el repositorio actual"}.`,
    "Solo lectura: guarda el informe en agentes/auditorias/<nombre>_<NNN>_<AAAAMMDD>.md con su tabla Estado (ID | Hallazgo | Severidad | Estado | Commit) y no corrijas nada hasta que yo lo pida.",
  ].join("\n");
}

// «Revisar» / «Copiar prompt»: invokes the revisor skill on one report (`report`: { file, repo?, root? }); without one it asks for the most recent.
export function revisorPrompt({ scope = null, report = null } = {}) {
  const target = report
    ? `la auditoría agentes/auditorias/${report.file}${report.root ? ` (repositorio ${fwd(report.root)})` : ""}`
    : "el informe más reciente de agentes/auditorias/";
  return [
    `Usa la skill revisor (/skill revisor) para revisar ${target}${scope?.text ? `, alcance: ${scope.text}` : ""}.`,
    "Verifica cada ID de la tabla Estado (RESUELTO / REABIERTO / NO APLICA) con evidencia archivo:línea y las pruebas del módulo; actualiza solo la tabla Estado y añade la sección «Revisión <fecha>». No cambies código ni hagas commit.",
  ].join("\n");
}

// The report «Revisar» should take when no row was chosen: the newest one with pending findings, else the newest.
export const reportToReview = (reports) => (reports ?? []).find((r) => r.status === "pending") ?? (reports ?? [])[0] ?? null;

// T16b «Copiar» of a pending correction: asks the session to fix ONE finding of a report (Conventional Commits, S13) and mark it in the Estado table.
//   finding: { id, title, severity? (label) }, report: { file, root? }.
export function correctionPrompt({ finding, report }) {
  const where = `agentes/auditorias/${report?.file ?? ""}${report?.root ? ` (repositorio ${fwd(report.root)})` : ""}`;
  return [
    `Corrige el hallazgo ${finding.id}${finding.title ? ` «${finding.title}»` : ""}${finding.severity ? ` (severidad ${finding.severity})` : ""} del informe ${where}.`,
    `Cambia solo lo necesario para ese ID, ejecuta las pruebas del módulo, haz un commit convencional \`fix(auditoria): <qué corregiste> [${finding.id}]\` y actualiza su fila de la tabla Estado (Estado CORREGIDO + hash del commit). No toques otros hallazgos.`,
  ].join("\n");
}

// «Tester»: invokes the tester skill on the scope (it runs the project's own tests; the report goes to agentes/auditorias/tester_NNN_AAAAMMDD.md).
export function testerPrompt(scope) {
  return [
    `Usa la skill tester (/skill tester) para probar ${scope?.text || "el repositorio actual"}.`,
    "No cambies código ni pruebas: ejecuta solo las pruebas del propio proyecto, nunca contra producción ni una base compartida sin mi OK, y guarda el informe en agentes/auditorias/tester_<NNN>_<AAAAMMDD>.md con su tabla Estado (ID | Hallazgo | Severidad | Estado | Commit).",
  ].join("\n");
}
