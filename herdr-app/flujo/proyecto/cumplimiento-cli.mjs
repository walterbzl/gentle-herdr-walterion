#!/usr/bin/env node
// flujo/proyecto/cumplimiento-cli.mjs <raiz> [okfRoot]  (flujo-agentes S27 / C35b). Sin okfRoot usa el de flujo.json (vacío = sin nivel 2).
// Imprime UNA linea: el bloque de cumplimiento que se puede anadir al mensaje inicial de la sesion de Gentle Shell
//   Cumplimiento del proyecto: <nivel>; faltan: <items>; acciones sugeridas: <textos>. Solo informa y propón al usuario; no crees archivos sin su aprobación.
// (o "... <nivel>; cumple todo." cuando no falta nada). Solo lectura: importa el modulo de la pestana Proyecto del
// inspector (mods/es-inspector/proyecto/cumplimiento.js) y le da un `io` sin escritura. Ante cualquier error no imprime
// nada y sale con codigo 0 (quien lo llama sigue sin el bloque). Nunca lee .env*, nunca crea archivos.
import fs from "node:fs/promises";
import { pathToFileURL, fileURLToPath } from "node:url";

const MODULE = new URL("../../mods/es-inspector/proyecto/cumplimiento.js", import.meta.url);
const CONFIG = new URL("../flujo.json", import.meta.url); // `okfRoot` lives here; empty = level 2 off (C38)
const CIERRE = "Solo informa y propón al usuario; no crees archivos sin su aprobación.";

// La linea viaja como argumento de gentle-shell/claude: sin comillas dobles, ni metacaracteres de cmd, ni saltos.
const limpio = (s) => String(s ?? "").replace(/["&|<>^%\r\n]+/g, " ").replace(/\s+/g, " ").trim();
const corto = (label) => limpio(String(label).replace(/ \(.*\)$/, ""));

// result de checkCumplimiento -> la linea del bloque.
export function bloque(result) {
  const nivel = limpio(result.levelLabel);
  if (!result.missing.length) return `Cumplimiento del proyecto: ${nivel}; cumple todo.`;
  const faltan = result.missing.map((m) => corto(m.label)).join(", ");
  const acciones = result.actions.map(limpio).join("; ");
  return `Cumplimiento del proyecto: ${nivel}; faltan: ${faltan}; acciones sugeridas: ${acciones}. ${CIERRE}`;
}

// io de solo lectura: existencia, texto (null si no se puede leer) y nombres de una carpeta (rechaza si no es carpeta).
export const readOnlyIo = {
  exists: async (p) => { try { await fs.access(p); return true; } catch { return false; } },
  readText: async (p) => { try { return await fs.readFile(p, "utf8"); } catch { return null; } },
  readdir: async (p) => (await fs.readdir(p)).map(String),
};

// -> la linea, o "" cuando algo falla.
export async function lineaDe(root, okfRoot) {
  try {
    if (!root) return "";
    await fs.readdir(root); // una raíz que no es carpeta es un error: sin bloque
    const C = await import(MODULE.href);
    const result = await C.checkCumplimiento({ root, okfRoot: okfRoot ?? C.okfRootOf(await fs.readFile(CONFIG, "utf8").catch(() => "")), io: readOnlyIo });
    return bloque(result);
  } catch {
    return "";
  }
}

const self = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === self || (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase())) {
  const line = await lineaDe(process.argv[2], process.argv[3]);
  if (line) process.stdout.write(line + "\n");
  process.exitCode = 0;
}
