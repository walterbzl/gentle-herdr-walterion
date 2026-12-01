// abrir.js: the ONE way a document, folder or diff is opened from a mod (gentle-unico S18): inside Herdr, never in another program (no VS Code, no Explorer).
// It starts a terminal viewer with `hc run --bg` and peeks it with `terminal.peek`: the same floating window Servidores «Ver» opens (title bar with the program icon
// and the name, ↗ keep, ✕; q closes the viewer and the window goes with it).
//   · .md            -> node <Herdr home>/flujo/ver/md.mjs <file> --color --paginador <less>   (headings, lists, quotes, code, tables, links; odd/tasks/*.md -> flujo/odd/ver.mjs)
//   · code / text    -> less -N -R <file>                                                         (less resolved with where.exe, then Git for Windows' usr/bin; else more)
//   · folder         -> lazygit -p <folder> when it is inside a git repo, else a PowerShell at that folder
//   · diff of a file -> git -c color.ui=always -c "core.pager=less -R" diff -- <file>
// Pure parts (kindOf, termName, planDocument, planFolder, planDiff, parseAddress) are tested in node (flujo/tests/ver/abrir.test.mjs); the host is injected:
// openDocument(path, cx, { title, host: { exec, hc, run, appHome }, onDone }). This file is a byte-identical copy in every mod that opens documents (copy test).
import * as fs from "fs/promises";

const GIT_LESS = ["C:/Program Files/Git/usr/bin/less.exe", "C:/Program Files (x86)/Git/usr/bin/less.exe"];
const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const leaf = (p) => fwd(p).split("/").pop() ?? "";
const dirOf = (p) => { const f = fwd(p); const i = f.lastIndexOf("/"); return i > 0 ? f.slice(0, i) : f; };
const isOddDoc = (p) => /(^|\/)odd\/tasks\/[^/]+\.md$/i.test(fwd(p));

export const MARKDOWN = /\.(md|markdown|mdx)$/i;

// "md" for Markdown (rendered), "text" for everything else (shown as it is, numbered).
export const kindOf = (path) => (MARKDOWN.test(String(path ?? "")) ? "md" : "text");

// A terminal name `hc` accepts (1-32 of a-z 0-9 - _), readable in the peek title bar: the file's name slugged, plus a short suffix so two openings never collide.
export function termName(path, stamp = Date.now()) {
  const base = leaf(path).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 26) || "documento";
  return `${base}-${(Math.floor(stamp) % 1679616).toString(36).padStart(4, "0")}`.slice(0, 32);
}

// `hc run --bg --json` prints {"address":"t7",...}; the address, or null.
export function parseAddress(stdout) {
  try { const a = JSON.parse(String(stdout ?? "").trim()).address; return typeof a === "string" && a ? a : null; } catch { return null; }
}

// What to run for a file. less: the resolved pager executable, or null (more). Returns { argv, cwd, name }.
export function planDocument({ path, appHome, less, stamp }) {
  const file = fwd(path);
  const name = termName(file, stamp);
  const cwd = dirOf(file);
  if (kindOf(file) === "md") {
    const pager = less ?? "more.com";
    return { argv: ["node", `${fwd(appHome)}/flujo/ver/md.mjs`, file, "--color", "--paginador", pager], cwd, name, kind: isOddDoc(file) ? "odd" : "md" };
  }
  return { argv: less ? [less, "-N", "-R", file] : ["cmd.exe", "/d", "/c", "more", file], cwd, name, kind: "text" };
}

// A folder: lazygit when it is in a git repo (lazygit: its executable or null), else a PowerShell there.
export function planFolder({ path, isRepo, lazygit, stamp }) {
  const dir = fwd(path);
  const name = termName(dir, stamp);
  if (isRepo && lazygit) return { argv: [lazygit, "-p", dir], cwd: dir, name, kind: "lazygit" };
  return { argv: ["powershell.exe", "-NoLogo"], cwd: dir, name, kind: "shell" };
}

// The diff of one file against HEAD in the pager (colour forced, `less -R`). `root`: the repo (or any folder in it).
export function planDiff({ path, root, stamp }) {
  const file = fwd(path);
  return { argv: ["git", "-c", "color.ui=always", "-c", "core.pager=less -R", "diff", "--", file], cwd: fwd(root) || dirOf(file), name: termName(`diff-${leaf(file)}`, stamp), kind: "diff" };
}

let lessCache; // undefined: not asked yet; null: none found; string: the executable
let lazygitCache;

async function which(exec, program) {
  try {
    const r = await exec("where.exe", [program], { timeout: 5000 });
    if (r?.code === 0) return fwd(String(r.stdout).split(/\r?\n/).map((l) => l.trim()).find((l) => /\.exe$/i.test(l)) ?? "") || null;
  } catch { /* not on PATH */ }
  return null;
}
const exists = async (p) => { try { await fs.stat(p); return true; } catch { return false; } };

export async function resolveLess(exec) {
  if (lessCache !== undefined) return lessCache;
  let found = await which(exec, "less");
  if (!found) for (const p of GIT_LESS) if (await exists(p)) { found = p; break; }
  lessCache = found;
  return found;
}

export async function resolveLazygit(exec) {
  if (lazygitCache !== undefined) return lazygitCache;
  lazygitCache = await which(exec, "lazygit");
  return lazygitCache;
}

// The folder itself or one of its parents holds `.git` (a folder, or a file for a worktree).
export async function isGitRepo(dir) {
  let cur = fwd(dir);
  for (let i = 0; i < 12 && cur; i++) {
    if (await exists(`${cur}/.git`)) return true;
    const up = dirOf(cur);
    if (up === cur || !up || /^[A-Za-z]:$/.test(up)) return false;
    cur = up;
  }
  return false;
}

// Starts the plan in a terminal without a pane and peeks it. Resolves { ok, kind, address } or { ok: false, error }.
export async function launch(plan, host) {
  try {
    const r = await host.hc(["run", "--bg", "--json", "--no-parent", "--rm", "--name", plan.name, "--cwd", plan.cwd, "--", ...plan.argv]);
    const address = parseAddress(r?.stdout);
    if (r?.code !== 0 || !address) return { ok: false, error: String(r?.stderr || r?.stdout || `código ${r?.code}`).trim().split(/\r?\n/)[0] };
    host.run("terminal.peek", { terminal: address });
    return { ok: true, kind: plan.kind, address, name: plan.name };
  } catch (e) { return { ok: false, error: String(e?.message ?? e).split(/\r?\n/)[0] }; }
}

// A file or a folder (decided by stat): the viewer for it in a Herdr window.
export async function openDocumentNow(path, { host, title } = {}) {
  const target = fwd(path);
  if (!target) return { ok: false, error: "sin ruta" };
  let st;
  try { st = await fs.stat(target); } catch { return { ok: false, error: `no existe ${leaf(target) || target}` }; }
  const stamp = Date.now();
  if (st.isDirectory()) {
    const repo = await isGitRepo(target);
    const lazygit = repo ? await resolveLazygit(host.exec) : null;
    return launch({ ...planFolder({ path: target, isRepo: repo, lazygit, stamp }), ...(title ? { name: termName(title, stamp) } : {}) }, host);
  }
  const less = await resolveLess(host.exec);
  return launch({ ...planDocument({ path: target, appHome: host.appHome(), less, stamp }), ...(title ? { name: termName(title, stamp) } : {}) }, host);
}

export async function openDiffNow(path, { host, root } = {}) {
  return launch(planDiff({ path, root, stamp: Date.now() }), host);
}

// cx.spawn wrapper the mods call from a click: onDone(result, cx2) runs when the window is up (or failed).
export function openDocument(path, cx, opts = {}) {
  const work = async (cx2) => { const result = await openDocumentNow(path, opts); try { opts.onDone?.(result, cx2); } catch { /* the caller's toast must not break the opener */ } };
  if (typeof cx?.spawn === "function") cx.spawn(work); else work(cx);
}

export function openDiff(path, cx, opts = {}) {
  const work = async (cx2) => { const result = await openDiffNow(path, opts); try { opts.onDone?.(result, cx2); } catch { /* same */ } };
  if (typeof cx?.spawn === "function") cx.spawn(work); else work(cx);
}
