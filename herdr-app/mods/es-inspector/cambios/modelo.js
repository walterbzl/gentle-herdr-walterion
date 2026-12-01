// es-inspector/cambios/modelo.js: the pure model of the Cambios tab (gentle-unico T5 / S5, S12). No host imports (tests: flujo/tests/cambios).
//   git status / numstat  ->  files  ->  directory tree rows (folders collapsible, totals per folder)
//   git log --graph       ->  rows with lanes (cells per column) and refs
//   native review records ->  ✓ marks on commits (see rddMarks: the link is by time, the records carry no commit id)
//   lazygit               ->  the Herdr command that opens it on a repo
// Everything here is a function of text the git layer (git.js) read; nothing runs a command.

export const MAX_FILES = 400; // changed files listed per repo (the rest is only counted as truncated)
export const GRAPH_COMMITS = 30;
export const RDD_WINDOW_MS = 10 * 60 * 1000; // a consumption record up to 10 minutes AFTER the commit is linked to it
export const RDD_BEFORE_MS = 60 * 1000; // ... and one up to 60 s BEFORE it (the record time and the commit time come from two clocks and two steps)
export const MAX_LANES = 6; // columns drawn per graph row (a wider history is cut, never wrapped)

// `git log` for the graph: read-only (no optional locks, no fsmonitor), the last 30 commits of HEAD, one unit separator between the fields.
export const GRAPH_ARGS = ["--no-optional-locks", "-c", "core.fsmonitor=false", "log", "--graph", "--decorate", "--color=never", "-n", String(GRAPH_COMMITS), "--format=%x1f%h%x1f%ct%x1f%D%x1f%s"];

const SEP = "\x1f";
const num = (n) => (Number.isFinite(n) ? n : 0);

// ---- git status -> files ----

// `git status --porcelain=v1 -z -b`: `XY path\0` per file (a rename adds `old\0`), a `## branch` header first.
export function parseStatus(out, max = MAX_FILES) {
  const parts = String(out ?? "").split("\0");
  const files = [];
  for (let i = 0; i < parts.length && files.length < max; i++) {
    const rec = parts[i];
    if (!rec || rec.startsWith("## ") || rec.length < 4) continue;
    const x = rec[0];
    const y = rec[1];
    const path = rec.slice(3);
    if (x === "!" && y === "!") continue;
    let from = null;
    if (x === "R" || x === "C") from = parts[++i] ?? null;
    if (x === "?" && y === "?") { files.push({ path, status: "untracked", staged: false, unstaged: true, x, y }); continue; }
    if ((x === "U" || y === "U") || (x === "A" && y === "A") || (x === "D" && y === "D")) { files.push({ path, status: "conflict", staged: false, unstaged: true, x, y }); continue; }
    const status = x === "R" || x === "C" ? "renamed" : x === "D" || y === "D" ? "deleted" : x === "A" ? "added" : "modified";
    files.push({ path, status, staged: x !== " ", unstaged: y !== " ", x, y, ...(from ? { from } : {}) });
  }
  return files;
}

// The `## ` record: branch, ahead, behind.
export function parseBranch(out) {
  const head = String(out ?? "").split("\0").find((r) => r.startsWith("## "));
  const none = { branch: "", ahead: 0, behind: 0 };
  if (!head) return none;
  const text = head.slice(3).trim();
  const fresh = /^(?:No commits yet on|Initial commit on) (.+)$/.exec(text);
  if (fresh) return { ...none, branch: fresh[1].trim() };
  if (text.startsWith("HEAD (")) return none;
  const branch = text.split(/\.\.\.|\s/)[0];
  const ahead = /ahead (\d+)/.exec(text);
  const behind = /behind (\d+)/.exec(text);
  return { branch, ahead: ahead ? Number(ahead[1]) : 0, behind: behind ? Number(behind[1]) : 0 };
}

// `git diff --numstat -z HEAD`: `added\tdeleted\tpath\0`; a rename is `added\tdeleted\t\0old\0new\0`; binary is `-`.
export function parseNumstat(out) {
  const parts = String(out ?? "").split("\0");
  const map = new Map();
  for (let i = 0; i < parts.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(parts[i]);
    if (!m) continue;
    let path = m[3];
    if (path === "") { path = parts[i + 2] ?? ""; i += 2; }
    if (!path) continue;
    map.set(path, { added: m[1] === "-" ? null : Number(m[1]), deleted: m[2] === "-" ? null : Number(m[2]) });
  }
  return map;
}

// Counts onto the files (a new copy per file). An untracked file has none (the diff window shows its text).
export function withCounts(files, counts) {
  return files.map((f) => {
    const c = f.status === "untracked" ? null : counts.get(f.path) ?? null;
    return { ...f, added: c ? c.added : null, deleted: c ? c.deleted : null };
  });
}

export function totals(files) {
  return files.reduce((t, f) => ({ files: t.files + 1, added: t.added + num(f.added), deleted: t.deleted + num(f.deleted) }), { files: 0, added: 0, deleted: 0 });
}

// ---- tree ----

const LETTER = { modified: "M", added: "A", untracked: "A", deleted: "D", renamed: "R", conflict: "!" };
const markOf = (f) => (f.status === "untracked" ? "untracked" : f.staged && f.unstaged ? "both" : f.staged ? "staged" : "unstaged");

const newDir = (name) => ({ name, dirs: new Map(), files: [] });

export function buildTree(files) {
  const root = newDir("");
  for (const f of files) {
    const segs = String(f.path).split("/").filter(Boolean);
    if (!segs.length) continue;
    let node = root;
    for (const s of segs.slice(0, -1)) {
      if (!node.dirs.has(s)) node.dirs.set(s, newDir(s));
      node = node.dirs.get(s);
    }
    node.files.push({ ...f, name: segs[segs.length - 1] });
  }
  return root;
}

const sum = (node) => {
  let files = node.files.length;
  let added = node.files.reduce((n, f) => n + num(f.added), 0);
  let deleted = node.files.reduce((n, f) => n + num(f.deleted), 0);
  for (const d of node.dirs.values()) { const s = sum(d); files += s.files; added += s.added; deleted += s.deleted; }
  return { files, added, deleted };
};
const byName = (a, b) => a.name.localeCompare(b.name);

// Rows to draw: folders first (a chain of single-child folders is one row `a/b/c`), then files; `collapsed` holds folder ids (their full path).
export function treeRows(root, collapsed = new Set()) {
  const rows = [];
  const walk = (node, depth, prefix) => {
    for (const d of [...node.dirs.values()].sort(byName)) {
      let cur = d;
      let name = d.name;
      while (cur.files.length === 0 && cur.dirs.size === 1) { cur = [...cur.dirs.values()][0]; name += `/${cur.name}`; }
      const id = prefix ? `${prefix}/${name}` : name;
      const open = !collapsed.has(id);
      rows.push({ type: "dir", depth, name, id, open, ...sum(cur) });
      if (open) walk(cur, depth + 1, id);
    }
    for (const f of [...node.files].sort(byName)) {
      rows.push({ type: "file", depth, name: f.name, path: f.path, from: f.from ?? null, status: f.status, letter: LETTER[f.status] ?? "?", mark: markOf(f), staged: f.staged, unstaged: f.unstaged, added: f.added ?? null, deleted: f.deleted ?? null });
    }
  };
  walk(root, 0, "");
  return rows;
}

// ---- graph ----

// `%D`: `HEAD -> main, origin/main, tag: v1`.
function parseRefs(text) {
  const out = [];
  for (const raw of String(text ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    if (/\/HEAD$/.test(raw)) continue;
    if (raw.startsWith("HEAD -> ")) out.push({ name: raw.slice(8), kind: "head" });
    else if (raw === "HEAD") out.push({ name: "HEAD", kind: "head" });
    else if (raw.startsWith("tag: ")) out.push({ name: raw.slice(5), kind: "tag" });
    else if (/^(origin|upstream|fork)\//.test(raw)) out.push({ name: raw, kind: "remote" });
    else out.push({ name: raw, kind: "branch" });
  }
  return out;
}

// A graph prefix (`| * `) -> the glyphs and the column each belongs to (a glyph between two lanes belongs to the right one).
const cellsOf = (graph) => {
  const cells = [];
  [...String(graph)].forEach((ch, p) => { if (ch !== " ") cells.push({ col: Math.ceil(p / 2), ch }); });
  return cells;
};

export function parseGraph(text) {
  const rows = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line.includes(SEP)) {
      const p = line.split(SEP);
      const cells = cellsOf(p[0]);
      const node = cells.find((c) => c.ch === "*");
      rows.push({ type: "commit", hash: p[1] ?? "", time: Number(p[2]) || 0, refs: parseRefs(p[3]), subject: p.slice(4).join(" "), cells, node: node ? node.col : 0 });
    } else rows.push({ type: "link", cells: cellsOf(line) });
  }
  return rows;
}

export const graphWidth = (rows) => rows.reduce((w, r) => Math.max(w, ...r.cells.map((c) => c.col + 1)), 0);

// ---- RDD marks ----

// Which commits passed the native review. What `gentle-ai` leaves on disk is one terminal-consumption record per approved review that a commit
// consumed ({ target: sha256 of the reviewed candidate, lineage }) and carries NO commit id; the record's own time is when the commit gate
// consumed it. So a commit is marked only when a record was written within [commit − RDD_BEFORE_MS, commit + RDD_WINDOW_MS] (the nearest one
// wins, a tie keeps the earlier record): a mark is therefore "linked by time", the tooltip says so, and no record means no mark.
export function rddMarks(graph, records, window = RDD_WINDOW_MS, before = RDD_BEFORE_MS) {
  const recs = (records ?? []).filter((r) => r && typeof r === "object" && Number.isFinite(r.at) && r.lineage);
  const marks = new Map();
  if (!recs.length) return marks;
  for (const row of graph ?? []) {
    if (row.type !== "commit" || !row.hash || !row.time) continue;
    const t = row.time * 1000;
    let best = null;
    for (const r of recs) {
      const d = r.at - t;
      if (d < -before || d > window) continue;
      if (!best || Math.abs(d) < Math.abs(best.at - t) || (Math.abs(d) === Math.abs(best.at - t) && r.at < best.at)) best = r;
    }
    if (best) marks.set(row.hash, { lineage: String(best.lineage), target: String(best.target ?? ""), at: best.at });
  }
  return marks;
}

const two = (n) => String(n).padStart(2, "0");
export function rddTip(mark) {
  const d = new Date(mark.at);
  const when = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
  return `Revisión nativa consumida el ${when} (${mark.lineage}). Vinculada por hora: el registro no trae el id del commit.`;
}

// `gentle-ai review status --cwd <repo>` (JSON on stdout): the open lineages of the repo.
export function parseReviewStatus(text) {
  const none = { open: 0, status: "", entries: [] };
  try {
    const j = JSON.parse(String(text ?? ""));
    if (!j || typeof j !== "object") return none;
    const entries = (Array.isArray(j.entries) ? j.entries : []).filter((e) => e && typeof e === "object")
      .map((e) => ({ lineage: String(e.lineage ?? e.id ?? ""), state: String(e.state ?? e.status ?? "") }));
    return { open: entries.length, status: typeof j.status === "string" ? j.status : "", entries };
  } catch { return none; }
}

// consumos.mjs prints `[{ target, lineage, at }]`.
export function parseConsumptions(text) {
  try {
    const j = JSON.parse(String(text ?? ""));
    return (Array.isArray(j) ? j : []).filter((r) => r && typeof r === "object" && Number.isFinite(r.at) && r.lineage)
      .map((r) => ({ target: String(r.target ?? ""), lineage: String(r.lineage), at: r.at })).sort((a, b) => a.at - b.at);
  } catch { return []; }
}

// `git stash list`: one line per stash.
export const parseStashCount = (out) => String(out ?? "").split(/\r?\n/).filter((l) => l.trim()).length;

// ---- lazygit / worktrees ----

// `where lazygit` (or `which`): the first line that is the executable.
export function resolveLazygit(text) {
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (line && !/^INFO:/i.test(line) && /lazygit(\.exe)?$/i.test(line)) return line;
  }
  return null;
}

const leaf = (p) => String(p ?? "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";

// The Herdr command (`run(name, args)`): a new tab named after the repo, with lazygit pointed at it (-p) and the repo as its folder.
// `panel` (status | branch | log | stash) is lazygit's positional argument: the panel focused on opening.
const PANELS = ["status", "branch", "log", "stash"];
export function lazygitCommand({ repo, exe, panel }) {
  if (!repo) return null;
  const argv = [exe || "lazygit", "-p", repo, ...(PANELS.includes(panel) ? [panel] : [])];
  return { name: "tab.new", args: { name: `lazygit · ${leaf(repo)}`, argv, folder: repo } };
}

// `git worktree list --porcelain`: the checked-out trees (the main one first); bare and prunable entries are left out.
export function parseWorktrees(text) {
  const out = [];
  for (const block of String(text ?? "").split(/\r?\n\s*\r?\n/)) {
    const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const wt = lines.find((l) => l.startsWith("worktree "));
    if (!wt || lines.includes("bare") || lines.some((l) => l.startsWith("prunable"))) continue;
    const br = lines.find((l) => l.startsWith("branch "));
    out.push({ root: wt.slice(9), branch: br ? br.slice(7).replace(/^refs\/heads\//, "") : "" });
  }
  return out;
}
