// Muestras de metricas (S6): registro append-only en JSONL, una linea por muestra. Formato en FORMATO.md.
// Sin dependencias (solo node:fs / node:path). Lo que se mide se calcula DESPUES (agregar.mjs): cambiar de idea
// sobre que medir nunca pierde historia, porque las muestras crudas no se reescriben ni se borran.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { slugOf } from "./identidad.mjs";

export const VERSION = 2; // v:2 (RB-13b): task = `doc#T#`; las v:1 se siguen leyendo (agregar.mjs)
export const MAX_BYTES = 5 * 1024 * 1024;
export const MAX_ARCHIVOS = 200;
export const MODOS = ["una-terminal", "flujo-gentle", "flujo-claude"];
export const ESTADOS = ["working", "blocked", "waiting", "idle", "done"];
export const ROLES = ["ORQ", "BE", "FE"];
export const DATOS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "datos");

// El archivo de un proyecto: <base>/<identidad>.jsonl
export const dataFile = (root, base = DATOS_DIR) => path.join(base, `${slugOf(root)}.jsonl`);

const parseAt = (s) => (typeof s === "string" || typeof s === "number" ? Date.parse(s) : NaN);

// Una muestra lista para escribir (copia; `v` por omision 1; changesFiles acotada). Lanza si no es una muestra.
export function prepareSample(sample) {
  if (!sample || typeof sample !== "object" || Array.isArray(sample)) throw new TypeError("la muestra debe ser un objeto");
  if (!Number.isFinite(parseAt(sample.at))) throw new TypeError("la muestra necesita `at` (fecha ISO valida)");
  if (typeof sample.root !== "string" || !sample.root.trim()) throw new TypeError("la muestra necesita `root` (carpeta del proyecto)");
  const out = { ...sample, v: Number.isInteger(sample.v) && sample.v > 0 ? sample.v : VERSION };
  if (Array.isArray(out.changesFiles) && out.changesFiles.length > MAX_ARCHIVOS) {
    out.changesFilesTotal = out.changesFiles.length;
    out.changesFiles = out.changesFiles.slice(0, MAX_ARCHIVOS);
  }
  return out;
}

// Archivos rotados de `file` (`file.1` es el MAS RECIENTE de los rotados), del mas viejo al mas nuevo, y al final `file`.
export function sampleFiles(file) {
  const dir = path.dirname(file);
  const base = path.basename(file);
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const found = [];
  for (const n of names) {
    if (!n.startsWith(`${base}.`)) continue;
    const suffix = n.slice(base.length + 1);
    if (/^[1-9]\d*$/.test(suffix)) found.push({ n, i: Number(suffix) });
  }
  const rot = found.sort((a, b) => b.i - a.i).map((x) => path.join(dir, x.n));
  return fs.existsSync(file) ? [...rot, file] : rot;
}

// file -> file.1, y los rotados anteriores se desplazan (.1 -> .2 ...). Nunca se borra nada.
function rotate(file) {
  const rot = sampleFiles(file).filter((f) => f !== file); // el numero mas alto primero
  for (const f of rot) {
    const n = Number(f.slice(file.length + 1));
    try { fs.renameSync(f, `${file}.${n + 1}`); } catch { /* otro proceso ya lo movio */ }
  }
  try { fs.renameSync(file, `${file}.1`); } catch { /* otro proceso ya roto */ }
}

// Anade una muestra: UNA escritura O_APPEND de `linea\n` (una linea no se entremezcla con otra). Si el archivo termina sin
// salto de linea (escritura cortada) se antepone uno para que la linea nueva no se pegue a la rota. Si el archivo ya
// supera `maxBytes` se rota antes. Devuelve la muestra escrita.
export function appendSample(file, sample, { maxBytes = MAX_BYTES } = {}) {
  const s = prepareSample(sample);
  const line = `${JSON.stringify(s)}\n`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let size = 0;
  try { size = fs.statSync(file).size; } catch { size = 0; }
  if (size > 0 && size + Buffer.byteLength(line) > maxBytes) { rotate(file); size = 0; }
  let prefix = "";
  if (size > 0) {
    const fd = fs.openSync(file, "r");
    try {
      const b = Buffer.alloc(1);
      fs.readSync(fd, b, 0, 1, size - 1);
      if (b[0] !== 0x0a) prefix = "\n";
    } finally { fs.closeSync(fd); }
  }
  fs.appendFileSync(file, prefix + line, "utf8");
  return s;
}

// Texto JSONL -> muestras validas. Las lineas rotas o sin `at` / `root` se saltan (se cuentan en `descartadas`).
export function parseSamples(text) {
  const samples = [];
  let descartadas = 0;
  for (const raw of String(text ?? "").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (!raw.trim()) continue;
    let j;
    try { j = JSON.parse(raw); } catch { descartadas++; continue; }
    if (!j || typeof j !== "object" || Array.isArray(j) || !Number.isFinite(parseAt(j.at)) || typeof j.root !== "string") { descartadas++; continue; }
    samples.push(j);
  }
  return { samples, descartadas };
}

// Todas las muestras de `file` (y sus rotados) ordenadas por `at` (estable). -> { samples, descartadas }
export function readSamples(file) {
  const all = [];
  let descartadas = 0;
  for (const f of sampleFiles(file)) {
    let text = "";
    try { text = fs.readFileSync(f, "utf8"); } catch { continue; }
    const r = parseSamples(text);
    descartadas += r.descartadas;
    all.push(...r.samples);
  }
  const samples = all.map((s, i) => [s, i]).sort((a, b) => parseAt(a[0].at) - parseAt(b[0].at) || a[1] - b[1]).map((x) => x[0]);
  return { samples, descartadas };
}
