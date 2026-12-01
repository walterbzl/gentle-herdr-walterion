// es-inspector/auditorias/agentes.js: the three agents of the Auditorías tab and what a launch sends (gentle-unico T16 / S17). Pure (tests: flujo/tests/auditorias).
// `Lanzar` opens a NEW Gentle Shell tab whose first message is the skill prompt plus the scope; `Copiar prompt` copies the same text for a session that already exists.

import { auditorPrompt, revisorPrompt, testerPrompt } from "./prompts.js";

export const AGENTES = [
  { id: "auditor", label: "Auditor", skill: "auditor", desc: "Audita el código (solo lectura) y guarda el informe en agentes/auditorias/." },
  { id: "revisor", label: "Revisor", skill: "revisor", desc: "Verifica cada ID de un informe: RESUELTO, REABIERTO o NO APLICA." },
  { id: "tester", label: "Tester", skill: "tester", desc: "Ejecuta las pruebas de la app y reporta los fallos que reproduce." },
];

export const agenteOf = (id) => AGENTES.find((a) => a.id === id) ?? null;

// The multi-line prompt of an agent (what `Copiar prompt` copies). The Revisor needs a report (`report`: { file, root? }).
export function agentPrompt(id, { scope = null, report = null } = {}) {
  if (id === "auditor") return auditorPrompt(scope);
  if (id === "revisor") return revisorPrompt({ scope, report });
  if (id === "tester") return testerPrompt(scope);
  throw new Error(`unknown agent: ${id}`);
}

// A message that travels as ONE command-line argument through gentle-shell.cmd (cmd.exe / PowerShell): one line, none of the characters
// either shell reads (quotes, % ^ & | < > ; $ and the backtick). `<name>` loses its brackets, `|` becomes `/`, the rest become a space (the quote '
// becomes ’), so the text cannot run anything.
export function oneLine(text) {
  return String(text ?? "").replace(/'/g, "\u2019").replace(/[<>]/g, "").replace(/\|/g, "/").replace(/[\r\n"%^&;$`]+/g, " ").replace(/\s{2,}/g, " ").trim();
}

// The first message of a launched session.
export const launchMessage = (id, ctx) => oneLine(agentPrompt(id, ctx));

// `Auditor · ProyectoAlfa`: the tab's name and the Gentle Shell session name (-n).
export const tabNameOf = (id, projectName) => `${agenteOf(id)?.label ?? id} · ${String(projectName || "Proyecto").trim() || "Proyecto"}`;
