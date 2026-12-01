#!/usr/bin/env node
// flujo/odd/ver.mjs: muestra un documento ODD (canónico o heredado) en la terminal.
//   node ver.mjs <doc> [--todo | --abiertas] [--log] [--sin-color] [--ancho N]
//   (sin opción: cabecera, Specs, Tasks y las últimas 3 entradas del Log)
//   --todo       solo cabecera, progreso y todas las tareas
//   --abiertas   solo cabecera, progreso y las tareas abiertas (pendientes, en curso, bloqueadas)
//   --log        el Log completo (sin plegar ni recortar)
//   --sin-color  sin colores (también sin color si la salida no es una terminal o existe NO_COLOR; --color lo fuerza)
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseOdd } from "./parser.mjs";

const SGR = { bold: "1", dim: "2", strike: "9", accent: "36", amber: "38;5;214", green: "32", red: "31", grey: "90" };
const GLYPH = { pending: "☐", done: "☑", in_progress: "◐", blocked: "⊘", dropped: "✕" };
const STATE_WORD = { in_progress: "en curso", blocked: "bloqueada", dropped: "descartada" };
const LOG_FOLD = 3;
const LOG_CUT = 220;

const vlen = (s) => [...String(s)].length;
const paint = (color) => (text, styles) => (color && styles?.length ? `\x1b[${styles.map((s) => SGR[s]).join(";")}m${text}\x1b[0m` : text);

// segs: [[texto, [estilos]], …] -> líneas con sangría (`first` la primera, `rest` las demás), ajustadas a `width`.
export function wrap(segs, width, first = "", rest = first, color = false) {
  const p = paint(color);
  const lines = [];
  let cur = [];
  let curLen = 0;
  let indent = first;
  let space = false;
  const flush = () => {
    const merged = []; // palabras seguidas con el mismo estilo = un solo tramo (menos códigos de escape)
    for (const [t, st] of cur) {
      const last = merged[merged.length - 1];
      if (last && (last[1] ?? []).join() === (st ?? []).join()) last[0] += t; else merged.push([t, st]);
    }
    lines.push(indent + merged.map(([t, st]) => p(t, st)).join(""));
    cur = []; curLen = 0; indent = rest; space = false;
  };
  const room = () => Math.max(10, width - vlen(indent));
  for (const [text, st] of segs) {
    for (const tok of String(text).split(/(\s+)/)) {
      if (!tok) continue;
      if (/^\s+$/.test(tok)) { if (curLen) space = true; continue; }
      let w = tok;
      while (vlen(w) > room()) { // palabra más larga que la línea: se parte
        if (curLen) flush();
        const chars = [...w];
        const take = room();
        cur.push([chars.slice(0, take).join(""), st]); curLen = take; flush();
        w = chars.slice(take).join("");
      }
      if (curLen && curLen + (space ? 1 : 0) + vlen(w) > room()) flush();
      if (curLen && space) { w = " " + w; curLen += 1; }
      cur.push([w, st]); curLen += vlen(w) - (w.startsWith(" ") && curLen ? 1 : 0); space = false;
    }
  }
  if (cur.length || !lines.length) flush();
  return lines;
}

const shortCommit = (t) => {
  if (t.commits.length) return t.commits[0].slice(0, 7) + (t.commits.length > 1 ? ` +${t.commits.length - 1}` : "");
  return t.commit && vlen(t.commit) <= 24 ? t.commit : "";
};

function taskSegs(t) {
  const tone = { done: ["green", "dim"], in_progress: ["accent"], blocked: ["amber"], dropped: ["dim", "strike"], pending: [] }[t.status];
  const segs = [[GLYPH[t.status], tone], [" ", []], [t.id, ["bold", ...tone]], [" ", []], [t.title || "(sin título)", t.status === "in_progress" ? ["accent", "bold"] : tone]];
  if (t.specs.length) segs.push([" ", []], [`[${t.specs.join(",")}]`, ["accent", "dim"]]);
  const meta = [t.route && t.route, shortCommit(t)].filter(Boolean).join(" · ");
  if (meta) segs.push([" ", []], [`· ${meta}`, ["grey"]]);
  if (t.routeNote) segs.push([" ", []], [`(${t.routeNote})`, ["grey"]]);
  if (STATE_WORD[t.status]) segs.push([" ", []], [`‹${STATE_WORD[t.status]}${t.statusNote ? `: ${t.statusNote}` : ""}›`, [t.status === "blocked" ? "amber" : t.status === "in_progress" ? "accent" : "dim"]]);
  else if (t.statusNote) segs.push([" ", []], [`(${t.statusNote})`, ["grey"]]);
  if (t.notes.length) segs.push([" ", []], [`— ${t.notes.join("; ")}`, ["grey"]]);
  return segs;
}

const bar = (done, total, n = 12) => { const f = total ? Math.round((done / total) * n) : 0; return "█".repeat(f) + "░".repeat(n - f); };

// doc (de parseOdd) -> texto. opts: { color, width, mode: "all" | "todo" | "abiertas", log }
export function render(doc, opts = {}) {
  const color = Boolean(opts.color);
  const width = Math.max(40, opts.width || 100);
  const mode = opts.mode || "all";
  const p = paint(color);
  const out = [];
  const add = (...a) => out.push(...a);
  const rule = (label, extra = "") => add("", p(label, ["bold", "accent"]) + (extra ? p(`  ${extra}`, ["grey"]) : ""));

  const name = doc.title || path.basename(doc.file || "documento", ".md");
  add(...wrap([[name, ["bold"]]], width, "", "", color));
  for (const l of doc.header) add(...wrap([[l.trim(), ["dim"]]], width, "", "", color));
  const pr = doc.progress;
  const extra = [pr.inProgress && `${pr.inProgress} en curso`, pr.blocked && `${pr.blocked} bloqueadas`, pr.dropped && `${pr.dropped} descartadas`].filter(Boolean).join(" · ");
  add(...wrap([["Progreso ", ["grey"]], [bar(pr.done, pr.total), pr.done === pr.total && pr.total ? ["green"] : ["accent"]], [` ${pr.done}/${pr.total} hechas`, ["bold"]], ...(extra ? [[` · ${extra}`, ["grey"]]] : [])], width, "", "  ", color));

  if (mode === "all") {
    rule("SPECS", `${doc.specs.length}`);
    if (!doc.specs.length) add(p("  (sin specs)", ["grey"]));
    for (const s of doc.specs) {
      add(...wrap([[s.id, ["bold", "accent"]], [" ", []], [s.title, ["bold"]]], width, "  ", "      ", color));
      for (const q of s.quotes) add(...wrap([["» " + q, ["dim"]]], width, "      ", "        ", color));
      if (s.text) add(...wrap([[s.text, []]], width, "      ", "      ", color));
      for (const b of s.bullets) add(...wrap([["· ", ["grey"]], [b, []]], width, "      ", "        ", color));
    }
  }

  const shown = mode === "abiertas" ? doc.tasks.filter((t) => !t.done && t.status !== "dropped") : doc.tasks;
  rule(mode === "abiertas" ? "TAREAS ABIERTAS" : "TAREAS", mode === "abiertas" ? `${shown.length} de ${doc.tasks.length}` : `${doc.tasks.length}`);
  if (!shown.length) add(p(mode === "abiertas" ? "  Sin tareas abiertas." : "  (sin tareas)", ["grey"]));
  for (const t of shown) add(...wrap(taskSegs(t), width, "  ", "      ", color));

  if (mode === "all") {
    const log = doc.log;
    const from = opts.log ? 0 : Math.max(0, log.length - LOG_FOLD);
    rule("LOG", log.length ? (opts.log ? `${log.length} entradas` : `últimas ${log.length - from} de ${log.length}`) : "");
    if (!log.length) add(p("  (sin entradas)", ["grey"]));
    if (from > 0) add(p(`  … ${from} entradas anteriores (--log para verlas)`, ["grey"]));
    for (const e of log.slice(from)) {
      let text = [e.text, ...e.cont.map((c) => c.trim())].filter(Boolean).join(" ");
      if (!opts.log && vlen(text) > LOG_CUT) text = [...text].slice(0, LOG_CUT).join("").trimEnd() + "…";
      add(...wrap([[e.id, ["bold"]], [" ", []], ...(e.date ? [[e.date, ["grey"]], [" ", []]] : []), [text, []]], width, "  ", "      ", color));
    }
  }
  return out.join("\n") + "\n";
}

export const renderText = (text, file, opts) => render(parseOdd(text, file), opts);

const USO = "uso: node ver.mjs <doc> [--todo | --abiertas] [--log] [--sin-color] [--ancho N]";

export function main(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  const args = argv.slice();
  const flag = (n) => { const i = args.indexOf(n); if (i < 0) return false; args.splice(i, 1); return true; };
  const todo = flag("--todo");
  const abiertas = flag("--abiertas");
  const log = flag("--log");
  const sinColor = flag("--sin-color");
  const forzar = flag("--color");
  let width = 0;
  const wi = args.indexOf("--ancho");
  if (wi >= 0) { width = Number(args[wi + 1]) || 0; args.splice(wi, 2); }
  const rest = args.filter((a) => !a.startsWith("--"));
  if (rest.length !== 1 || args.some((a) => a.startsWith("--")) || (todo && abiertas)) { io.stderr.write(USO + "\n"); return 2; }
  let text;
  try { text = fs.readFileSync(rest[0], "utf8"); } catch (e) { io.stderr.write(`No se puede leer ${rest[0]}: ${e.message}\n`); return 1; }
  const color = !sinColor && (forzar || (io.stdout.isTTY && !process.env.NO_COLOR));
  io.stdout.write(renderText(text, rest[0], { color, width: width || io.stdout.columns || 100, mode: abiertas ? "abiertas" : todo ? "todo" : "all", log }));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
