#!/usr/bin/env node
// Informe de metricas (S6):  node flujo/metricas/informe.mjs [--root <dir>] [--desde YYYY-MM-DD] [--json]
//   --root <dir>    carpeta del proyecto (por omision la actual); decide el archivo datos/<identidad>.jsonl
//   --desde <fecha> solo tareas que empiezan ese dia (UTC) o despues
//   --json          salida JSON en vez de tablas
//   --datos <dir>   carpeta de muestras (por omision flujo/metricas/datos)
//   --odd <ruta>    documento ODD o carpeta con *.md (por omision <root>/odd/tasks)
//   --repo <dir>    repositorio git para el retrabajo (por omision --root)
//   --sin-git       no calcular retrabajo
// Salida: 0 bien (aunque no haya datos), 2 argumentos invalidos.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dataFile, readSamples, DATOS_DIR } from "./muestras.mjs";
import { slugOf } from "./identidad.mjs";
import { generarInforme } from "./generar.mjs";
import { renderInforme } from "./reporte.mjs";
import { REGLA } from "./decision.mjs";

const USO = `Uso: node flujo/metricas/informe.mjs [--root <dir>] [--desde YYYY-MM-DD] [--json] [--datos <dir>] [--odd <ruta>] [--repo <dir>] [--sin-git]`;

export function parseArgs(argv) {
  const o = { root: null, desde: null, json: false, datos: null, odd: null, repo: null, sinGit: false, help: false };
  const valor = (i, flag) => {
    if (i + 1 >= argv.length || String(argv[i + 1]).startsWith("--")) throw new Error(`${flag} necesita un valor`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case "--root": o.root = valor(i++, a); break;
      case "--desde": o.desde = valor(i++, a); break;
      case "--datos": o.datos = valor(i++, a); break;
      case "--odd": o.odd = valor(i++, a); break;
      case "--repo": o.repo = valor(i++, a); break;
      case "--json": o.json = true; break;
      case "--sin-git": o.sinGit = true; break;
      case "--help": case "-h": o.help = true; break;
      default: throw new Error(`argumento desconocido: ${a}`);
    }
  }
  if (o.desde !== null) {
    const ok = /^\d{4}-\d{2}-\d{2}$/.test(o.desde) && new Date(`${o.desde}T00:00:00Z`).toISOString().startsWith(o.desde);
    if (!ok) throw new Error(`--desde debe ser una fecha YYYY-MM-DD valida (recibido: ${o.desde})`);
  }
  return o;
}

// Los documentos ODD como { doc, text }: un archivo, o los *.md de una carpeta (sin copias .bak). `doc` es el nombre del archivo: con el
// T# forma la identidad de la tarea (`doc#T#`).
export function leerOdd(ruta) {
  try {
    const st = fs.statSync(ruta);
    if (st.isFile()) return [{ doc: path.basename(ruta), text: fs.readFileSync(ruta, "utf8") }];
    return fs.readdirSync(ruta).filter((n) => /\.md$/i.test(n)).sort().map((n) => ({ doc: n, text: fs.readFileSync(path.join(ruta, n), "utf8") }));
  } catch { return []; }
}

export async function main(argv, { out = (s) => process.stdout.write(`${s}\n`), err = (s) => process.stderr.write(`${s}\n`) } = {}) {
  let a;
  try { a = parseArgs(argv); } catch (e) { err(`informe.mjs: ${e.message}`); err(USO); return 2; }
  if (a.help) { out(USO); return 0; }
  const root = path.resolve(a.root ?? process.cwd());
  const identidad = slugOf(root);
  const file = dataFile(root, a.datos ? path.resolve(a.datos) : DATOS_DIR);
  const { samples, descartadas } = readSamples(file);
  const oddTexts = leerOdd(a.odd ? path.resolve(a.odd) : path.join(root, "odd", "tasks"));
  const r = await generarInforme({ samples, oddTexts, repo: a.sinGit ? null : path.resolve(a.repo ?? root), desde: a.desde });
  const res = { root, identidad, muestras: samples.length, descartadas, ...r };
  if (a.json) { out(JSON.stringify(res, null, 2)); return 0; }
  if (!samples.length) { out(`Sin muestras para ${root} en ${file}\n\nRegla: ${REGLA}.\nDecisión: datos insuficientes.`); return 0; }
  out(renderInforme(res));
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { process.stderr.write(`informe.mjs: ${e?.stack ?? e}\n`); process.exitCode = 1; });
}
