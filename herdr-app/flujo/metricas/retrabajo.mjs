// Retrabajo (S6): commits `fix` en los 7 dias siguientes al commit de una tarea que tocan los mismos archivos.
// git se inyecta: `run(args: string[], { cwd }) -> string | Promise<string>` (lanza si git falla). `gitRunner` es el real.
import { execFile } from "node:child_process";
import { normPath, taskKey } from "./agregar.mjs";

export const DIAS = 7;
const DAY = 86400000;

export const gitRunner = (args, { cwd }) => new Promise((resolve, reject) => {
  execFile("git", args, { cwd, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (e, out, err) => {
    if (e) reject(new Error(String(err || e.message).trim() || "git fallo"));
    else resolve(out);
  });
});

// Documentos ODD -> { "doc.md#T13a": "<hash>" } con las lineas de lista `- [x] T# ... commit: <hash>`. Cada elemento es { doc, text }
// (el nombre del archivo y su texto) o un texto suelto (documento `?`). La clave es documento + T# (RB-13b: todos los documentos numeran
// desde T1). Lo que no es un hash (`commit: (perfil, parent)`) se ignora. Si una tarea sale varias veces en UN documento gana la primera.
export function parseOddCommits(docs) {
  const out = {};
  for (const item of [].concat(docs ?? [])) {
    const doc = item && typeof item === "object" ? item.doc : null;
    const text = item && typeof item === "object" ? item.text : item;
    for (const line of String(text ?? "").split(/\r?\n/)) {
      const m = /^\s*[-*]\s*\[[^\]]?\]\s*(T\d+[a-z]?)\b(.*)$/.exec(line);
      if (!m) continue;
      const c = /\bcommit:\s*`?([0-9a-f]{7,40})\b/i.exec(m[2]);
      const key = taskKey(doc, m[1]);
      if (c && !(key in out)) out[key] = c[1];
    }
  }
  return out;
}

export const esFix = (subject) => /^(fix|bugfix|hotfix)(\([^)]*\))?!?(:|\s|$)/i.test(String(subject ?? "").trim());

// Hora de un commit (ISO UTC) y archivos que toco.
export async function commitInfo({ repo, hash, run }) {
  const t = String(await run(["show", "-s", "--format=%cI", hash], { cwd: repo })).trim();
  const ms = Date.parse(t);
  if (!Number.isFinite(ms)) throw new Error(`fecha de commit no valida para ${hash}: ${t}`);
  const files = String(await run(["diff-tree", "--root", "-r", "--no-commit-id", "--name-only", hash], { cwd: repo }))
    .split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map(normPath);
  return { at: new Date(ms).toISOString(), files };
}

// git no entiende bien los milisegundos de toISOString: segundos y Z.
const gitDate = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

// -> { fixes: n | null, commits: [{ hash, subject, at, archivos }], error? }
// `desde`: inicio de la ventana (ISO o ms); `archivos`: los de la tarea; `excluir`: hash del propio commit.
export async function retrabajo({ repo, desde, archivos, excluir = "", run, dias = DIAS }) {
  try {
    const since = typeof desde === "number" ? desde : Date.parse(desde);
    if (!Number.isFinite(since)) return { fixes: null, commits: [], error: "fecha de inicio no valida" };
    const mine = new Set((archivos ?? []).map(normPath).filter(Boolean));
    if (!mine.size) return { fixes: null, commits: [], error: "sin archivos de la tarea para comparar" };
    const until = since + dias * DAY;
    const text = String(await run(["log", `--since=${gitDate(since)}`, `--until=${gitDate(until)}`, "--no-merges", "--name-only", "--format=@@%H%x09%cI%x09%s"], { cwd: repo }));
    const all = [];
    let cur = null;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trimEnd();
      if (line.startsWith("@@")) {
        const [hash, at, ...rest] = line.slice(2).split("\t");
        cur = { hash, at, subject: rest.join("\t"), files: [] };
        all.push(cur);
      } else if (line.trim() && cur) cur.files.push(normPath(line.trim()));
    }
    const ex = String(excluir ?? "").toLowerCase();
    const commits = [];
    for (const c of all) {
      const t = Date.parse(c.at);
      if (!esFix(c.subject) || !Number.isFinite(t) || t < since || t > until) continue;
      if (ex && (c.hash.toLowerCase().startsWith(ex) || ex.startsWith(c.hash.toLowerCase()))) continue;
      const shared = c.files.filter((f) => mine.has(f));
      if (shared.length) commits.push({ hash: c.hash, subject: c.subject, at: c.at, archivos: shared });
    }
    return { fixes: commits.length, commits };
  } catch (e) {
    return { fixes: null, commits: [], error: String(e?.message ?? e) };
  }
}
