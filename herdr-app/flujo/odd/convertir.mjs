#!/usr/bin/env node
// flujo/odd/convertir.mjs: documento ODD heredado (tablas, viñetas, OpenSpec N.M) -> formato canónico (docs/FORMATO-ODD.md).
//   node convertir.mjs <doc> [--escribir]
//   Sin opción: muestra el documento convertido (no escribe nada); los avisos van a stderr.
//   --escribir: crea <doc>.bak-<AAAAMMDD> (nunca pisa un respaldo) y reescribe <doc>.
// No pierde información: lo que no tiene sitio en la línea de la tarea va a `— nota: …`, y lo largo o suelto va al Log.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseOdd } from "./parser.mjs";

const NOTE_MAX = 100; // una nota más larga que esto pasa al Log
const today = () => { const d = new Date(); const z = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; };
const stamp = () => today().replace(/-/g, "");

// Citas literales ("…" o “…”) de un texto heredado -> { quotes, rest } (rest conserva el texto con «…» en su lugar).
function splitQuotes(text) {
  const quotes = [];
  const rest = String(text).replace(/"([^"\n]{8,}?)"(?=[\s.,;:)\]]|$)|“([^”\n]{8,})”/g, (_, a, b) => { quotes.push(a ?? b); return "«…»"; });
  return { quotes, rest };
}

export function convertir(text, { file = "", fecha = today() } = {}) {
  const doc = parseOdd(text, file);
  const avisos = [];
  const nums = doc.log.map((e) => e.num);
  let next = nums.length ? Math.max(...nums) : 0;
  const extraLog = []; // entradas nuevas del Log (lo que no cabe en una línea)
  const toLog = (msg) => { next += 1; extraLog.push(`- L${next} (${fecha}): Conversión a formato ODD: ${msg}`); return `L${next}`; };

  const out = [];
  const stem = path.basename(file || "documento", ".md");
  out.push(`# ${doc.title || stem}`);
  for (const l of doc.header) out.push(l);
  out.push("");

  // ---- Specs
  out.push("## Specs");
  if (!doc.specs.length) avisos.push("el documento no tiene specs (## Specs)");
  for (const l of doc.specStrays) out.push(l);
  for (const s of doc.specs) {
    out.push(`- **${s.id}** ${s.title}`.trimEnd());
    let quotes = s.quotes;
    let text2 = s.text;
    if (text2) {
      const q = splitQuotes(text2);
      if (q.quotes.length) {
        quotes = [...quotes, ...q.quotes];
        text2 = q.rest.replace(/^\s*(?:user|usuario)[^:«]*:\s*«…»(?:\s*(?:y|and|,)\s*«…»)*[.;,]?\s*/i, ""); // la etiqueta «User: <citas>» queda implícita en las líneas `> «…»`
        const left = text2.replace(/«…»/g, "").replace(/\b(user|usuario)\b/gi, "").replace(/[^\p{L}\p{N}]+/gu, "");
        if (!left) text2 = ""; // solo quedaba «User: <cita>»
      }
    }
    for (const q of quotes) out.push(`  > «${q}»`);
    if (text2) out.push(`  - ${text2}`);
    for (const b of s.bullets) out.push(`  - ${b}`);
  }
  out.push("");

  // ---- secciones que el formato no define (Contract, Notes…): se conservan tal cual, antes de Tasks
  for (const x of doc.extra) {
    avisos.push(`sección «${x.name}» conservada tal cual entre Specs y Tasks`);
    const body = x.lines.slice();
    while (body.length && !body[body.length - 1].trim()) body.pop();
    out.push(`## ${x.name}`, ...body, "");
  }

  // ---- Tasks: una línea por tarea
  out.push("## Tasks");
  if (!doc.tasks.length) avisos.push("el documento no tiene tareas (## Tasks)");
  for (const t of doc.tasks) {
    const notes = [...t.notes];
    if (t.group) notes.unshift(`grupo: ${t.group}`);
    let commit = t.commit;
    if (t.commits.length > 1) { toLog(`${t.id} commits: ${t.commit}`); commit = t.commits[0]; }
    const parts = [`- [${t.done ? "x" : " "}] ${t.id} [${t.specs.length ? t.specs.join(",") : "-"}] ${t.title || "(sin título)"}`];
    parts.push(`route: ${t.route || "n/a"}${t.routeNote ? ` (${t.routeNote})` : ""}`);
    parts.push(`commit: ${commit || "n/a"}`);
    if (t.status === "in_progress" || t.status === "blocked" || t.status === "dropped") parts.push(`status: ${t.status}${t.statusNote ? ` (${t.statusNote})` : ""}`);
    else if (t.statusNote) notes.push(t.statusNote);
    if (notes.length) {
      const joined = notes.join("; ");
      parts.push(`nota: ${joined.length > NOTE_MAX ? `ver ${toLog(`${t.id} nota: ${joined}`)}` : joined}`);
    }
    out.push(parts.join(" — "));
    if (t.body.length) toLog(`${t.id} detalle: ${t.body.join(" ")}`);
  }
  if (doc.strays.length) { toLog(`texto de ## Tasks sin tarea asociada: ${doc.strays.join(" ")}`); avisos.push(`${doc.strays.length} línea(s) sueltas de ## Tasks movidas al Log`); }
  out.push("");

  // ---- Log: L# (fecha): texto
  out.push("## Log");
  for (const l of doc.logPre) toLog(`texto de ## Log sin identificador: ${l}`);
  for (const e of doc.log) {
    out.push(`- ${e.id} (${e.date || "s/f"}): ${e.text}`.trimEnd());
    for (const c of e.cont) out.push(c);
  }
  if (!doc.log.length && !extraLog.length) out.push(`- L1 (${fecha}): Documento convertido al formato ODD; el pedido original no consta en el documento heredado.`);
  out.push(...extraLog);
  while (out[out.length - 1] === "") out.pop();
  return { text: out.join("\n") + "\n", avisos, doc };
}

const USO = "uso: node convertir.mjs <doc> [--escribir]";

export function main(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  const escribir = argv.includes("--escribir");
  const rest = argv.filter((a) => a !== "--escribir");
  if (rest.length !== 1 || rest[0].startsWith("--")) { io.stderr.write(USO + "\n"); return 2; }
  const file = rest[0];
  let src;
  try { src = fs.readFileSync(file, "utf8"); } catch (e) { io.stderr.write(`No se puede leer ${file}: ${e.message}\n`); return 1; }
  const { text, avisos } = convertir(src.replace(/^\uFEFF/, ""), { file });
  for (const a of avisos) io.stderr.write(`aviso: ${a}\n`);
  if (!escribir) { io.stdout.write(text); return 0; }
  if (text === src.replace(/^\uFEFF/, "")) { io.stdout.write(`${file}: ya está en formato ODD; no se cambia nada.\n`); return 0; }
  let bak = `${file}.bak-${stamp()}`;
  for (let n = 2; fs.existsSync(bak); n += 1) bak = `${file}.bak-${stamp()}-${n}`; // nunca se pisa un respaldo
  fs.copyFileSync(file, bak, fs.constants.COPYFILE_EXCL);
  fs.writeFileSync(file, text, "utf8");
  io.stdout.write(`${file} convertido; respaldo en ${bak}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
