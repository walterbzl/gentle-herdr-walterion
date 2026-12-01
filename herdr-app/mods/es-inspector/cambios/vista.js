// es-inspector/cambios/vista.js: the view model of the Cambios tab (gentle-unico T10b / S5, S14, decision L15: the panel never writes to git).
// Pure, no host imports (tests: flujo/tests/cambios/vista.test.mjs):
//   files            -> STAGED then UNSTAGED (both always there, 0 allowed), each grouped by folder; untracked is a tag of UNSTAGED, never a state
//   `git stash list` -> the stash count
//   launch records / worktree folder / branch -> the worker that ran in a linked worktree (exact only there)
//   shared "es-inspector.seleccion" {worker, branch, task} -> which worktrees stay listed

export const SELECCION_KEY = "es-inspector.seleccion";

const LETTER_TONE = { M: "warn", A: "ok", D: "err", R: "info", C: "info", "!": "err" };
const text = (v) => (typeof v === "string" ? v.trim() : "");
const slash = (p) => String(p ?? "").replace(/\\/g, "/");
const fwd = (p) => slash(p).replace(/\/+$/, "").toLowerCase();

// ---- STAGED / UNSTAGED ----

const dirOf = (path) => { const i = String(path).lastIndexOf("/"); return i < 0 ? "" : String(path).slice(0, i); };
const nameOf = (path) => String(path).split("/").pop() ?? "";

// One listed file as seen from one side: the index side shows its X letter, the worktree side its Y letter.
function entry(f, side) {
  const untracked = f.status === "untracked";
  const raw = untracked ? "A" : f.status === "conflict" ? "!" : String(side === "staged" ? f.x : f.y).trim() || "M";
  const letter = raw === "?" ? "A" : raw;
  return { path: f.path, name: nameOf(f.path), from: f.from ?? null, letter, tone: LETTER_TONE[letter] ?? "muted", untracked, added: f.added ?? null, deleted: f.deleted ?? null };
}

export function groupByFolder(entries) {
  const by = new Map();
  for (const e of entries) {
    const dir = dirOf(e.path);
    if (!by.has(dir)) by.set(dir, []);
    by.get(dir).push(e);
  }
  return [...by.entries()].sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)))
    .map(([dir, files]) => ({ dir, files: files.sort((a, b) => a.name.localeCompare(b.name)) }));
}

// [{ id: "staged", label: "STAGED", count, groups }, { id: "unstaged", ... }]: the order and the two sections never change.
export function splitChanges(files) {
  const list = Array.isArray(files) ? files : [];
  const staged = list.filter((f) => f.staged && f.status !== "untracked" && f.status !== "conflict").map((f) => entry(f, "staged"));
  const unstaged = list.filter((f) => f.unstaged || f.status === "untracked" || f.status === "conflict").map((f) => entry(f, "unstaged"));
  return [
    { id: "staged", label: "STAGED", count: staged.length, groups: groupByFolder(staged) },
    { id: "unstaged", label: "UNSTAGED", count: unstaged.length, groups: groupByFolder(unstaged) },
  ];
}

export { parseStashCount } from "./modelo.js";

// ---- worker attribution / selection ----

export function normSeleccion(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const worker = text(v.worker);
  if (!worker) return null;
  return { worker, branch: text(v.branch), task: text(v.task) };
}

// <agentDir>/gentle-agents/tasks/<id>.json -> { cwd, label, agent } (a record without a folder says nothing about a tree).
export function parseTaskRecord(raw) {
  try {
    const t = JSON.parse(String(raw ?? ""))?.task;
    if (!t || typeof t !== "object" || !text(t.cwd)) return null;
    return { cwd: t.cwd.trim(), label: text(t.label), agent: text(t.agent) };
  } catch { return null; }
}

const WORKER_N = /\bworker[-_ ]?(\d+)\b/i;
const workerName = (s) => { const m = WORKER_N.exec(String(s ?? "")); return m ? `worker-${m[1]}` : null; };

// The worker that ran in a LINKED worktree, or null: only that case is exact (the main tree is shared by whoever works in it).
// A launch record whose cwd is the worktree names it (`worker-N` in its label, else its agent); else a `worker-N` folder or branch.
export function workerOf({ root, branch, main }, tasks = []) {
  if (main) return null;
  const rec = (tasks ?? []).find((t) => t && fwd(t.cwd) === fwd(root));
  if (rec) return workerName(rec.label) ?? workerName(rec.agent) ?? (rec.agent || rec.label || null);
  return workerName(slash(root).split("/").pop()) ?? workerName(branch);
}

// A section ({ worker, branch }) stays listed when nothing is selected, or it is the selected worker's tree (by name) or branch.
export function sectionMatches(section, sel) {
  if (!sel) return true;
  if (section.worker && section.worker.toLowerCase() === sel.worker.toLowerCase()) return true;
  return Boolean(sel.branch && section.branch && section.branch === sel.branch);
}
