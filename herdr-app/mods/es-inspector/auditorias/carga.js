// es-inspector/auditorias/carga.js: reads the `agentes/auditorias/` folder of every repo of a project (gentle-unico T10d / S13). Pure over an injected `io`
// (tests: flujo/tests/auditorias): io.list(dir) -> [{ name, dir }] | null (no folder), io.readText(path) -> string | null, io.stat?(path) -> { mtimeMs }.
// Never throws: an unreadable report is listed in `errors`, a missing folder is just `folders[i].exists === false`.

import { parseReport } from "./parser.js";

export const AUDIT_DIR = "agentes/auditorias";
export const MAX_REPORTS = 60;

const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const keyOf = (p) => fwd(p).toLowerCase();

// repos [{ name, root }] -> { reports (newest first), folders: [{ repo, root, dir, exists, count }], errors: [string] }.
// A report carries `repo`, `root` and `path` (the file); the order is the date of the file name (else the modification time), newest first.
export async function loadReports({ repos, io }) {
  const seen = new Set();
  const list = (repos ?? []).filter((r) => r?.root && !seen.has(keyOf(r.root)) && seen.add(keyOf(r.root)));
  const folders = [];
  const errors = [];
  const reports = [];
  await Promise.all(list.map(async (repo, order) => {
    const dir = `${fwd(repo.root)}/${AUDIT_DIR}`;
    let entries = null;
    try { entries = await io.list(dir); } catch { entries = null; }
    const files = (entries ?? []).filter((e) => !e.dir && /\.md$/i.test(e.name)).map((e) => e.name);
    folders[order] = { repo: repo.name, root: repo.root, dir, exists: entries !== null, count: files.length };
    const parsed = await Promise.all(files.map(async (file) => {
      const path = `${dir}/${file}`;
      try {
        const text = await io.readText(path);
        if (text === null || text === undefined) { errors.push(`No se pudo leer ${file}`); return null; }
        let mtimeMs = null;
        try { mtimeMs = (await io.stat?.(path))?.mtimeMs ?? null; } catch { mtimeMs = null; }
        return { ...parseReport(text, { file, mtimeMs }), mtimeMs, repo: repo.name, root: repo.root, path };
      } catch (e) { errors.push(`${file}: ${String(e?.message ?? e)}`); return null; }
    }));
    reports.push(...parsed.filter(Boolean));
  }));
  reports.sort((a, b) => (b.ageAt ?? 0) - (a.ageAt ?? 0) || b.file.localeCompare(a.file));
  return { reports: reports.slice(0, MAX_REPORTS), folders: folders.filter(Boolean), errors, truncated: reports.length > MAX_REPORTS };
}

// How many reports have pending findings (the tab's badge).
export const pendingCount = (reports) => (reports ?? []).filter((r) => r.status === "pending").length;
