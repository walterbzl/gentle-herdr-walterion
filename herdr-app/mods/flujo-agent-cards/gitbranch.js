// flujo-agent-cards: the git branch (or worktree) each terminal works on (gentle-unico T37, S32). Pure: no Herdr imports; the
// file system is injected (`io`, projectio.js in the mod), so `node --test flujo/tests/cards/` tests it.
//
// No git process: the folders from the terminal's cwd upward (project.js foldersUp: below home, never a drive root) are probed
// for `.git`. A folder `.git` is a normal checkout; a FILE `.git` ("gitdir: <path>") is a linked worktree (or a submodule) and
// its own HEAD lives in that gitdir. HEAD "ref: refs/heads/<b>" names the branch; a bare sha is a detached HEAD.
// Rendering is synchronous and probing is not: `labelOf` answers from a cache (null while the first answer is pending) and
// `request` refreshes in the background at most once per `ttl` (20 s) for each cwd, calling `notify` only when a label changed.

import { foldersUp, normPath, leaf } from "./project.js";

const joinPath = (folder, name) => `${String(folder).replace(/[\\/]+$/, "")}${String(folder).includes("\\") ? "\\" : "/"}${name}`;
const isAbsolute = (p) => /^(?:[A-Za-z]:[\\/]|[\\/])/.test(String(p));

// "a/b/../c/./d" -> "a/c/d" (keeps the drive / leading slash and the separator style of `p`).
function tidy(p) {
  const sep = String(p).includes("\\") ? "\\" : "/";
  const out = [];
  for (const part of String(p).split(/[\\/]+/)) {
    if (part === "." || part === "") { if (!out.length) out.push(part); continue; }
    if (part === ".." && out.length > 1 && out[out.length - 1] !== "..") out.pop();
    else out.push(part);
  }
  return out.join(sep);
}

/**
 * The branch HEAD names: "ref: refs/heads/feat/x" -> { branch: "feat/x" }; a sha -> { sha }; anything else -> {}.
 * @param {string | null | undefined} text
 * @returns {{ branch?: string; sha?: string }}
 */
export function parseHead(text) {
  const s = String(text ?? "").trim();
  const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(s);
  if (ref) return { branch: ref[1].trim() };
  if (/^[0-9a-f]{7,64}$/i.test(s)) return { sha: s.toLowerCase() };
  return {};
}

/**
 * The git place of a folder: its branch (or detached sha), whether it is a LINKED worktree, and the checkout folder.
 * null when no folder from cwd up to (not including) home holds a `.git`.
 * @param {{ cwd: string | null | undefined; home?: string; io: { exists(p: string): Promise<boolean>; readText(p: string): Promise<string | null> } }} o
 * @returns {Promise<{ branch: string; sha: string; linked: boolean; top: string } | null>}
 */
export async function gitPlace({ cwd, home = "", io }) {
  if (!cwd) return null;
  for (const folder of foldersUp(String(cwd), home)) {
    const dotGit = joinPath(folder, ".git");
    let text = null;
    try { text = await io.readText(dotGit); } catch { text = null; }
    let gitdir = "";
    let linked = false;
    const pointer = /^gitdir:\s*(.+)$/m.exec(String(text ?? ""));
    if (pointer) {
      const target = pointer[1].trim();
      gitdir = tidy(isAbsolute(target) ? target : joinPath(folder, target));
      linked = /[\\/]worktrees[\\/][^\\/]+$/.test(gitdir.replace(/[\\/]+$/, ""));
    } else {
      let there = false;
      try { there = Boolean(await io.exists(dotGit)); } catch { there = false; }
      if (!there) continue;
      gitdir = dotGit;
    }
    let head = null;
    try { head = await io.readText(joinPath(gitdir, "HEAD")); } catch { head = null; }
    const h = parseHead(head);
    return { branch: h.branch ?? "", sha: h.sha ?? "", linked, top: folder };
  }
  return null;
}

/**
 * The text of the ⎇ column: the branch; a linked worktree whose folder is not named like its branch adds the folder
 * ("feat/x · rdd-revision"); a detached HEAD shows the worktree folder (linked) or the short sha. "" for no repo.
 * @param {{ branch?: string; sha?: string; linked?: boolean; top?: string } | null | undefined} place
 * @returns {string}
 */
export function branchLabel(place) {
  if (!place) return "";
  const wt = place.linked ? leaf(place.top) : "";
  const branch = String(place.branch ?? "");
  if (!branch) return wt || String(place.sha ?? "").slice(0, 7);
  if (wt && wt.toLowerCase() !== branch.toLowerCase() && wt.toLowerCase() !== leaf(branch).toLowerCase()) return `${branch} · ${wt}`;
  return branch;
}

export class BranchCache {
  /** @param {{ io: any; home?: string; now?: () => number; ttl?: number }} o */
  constructor({ io, home = "", now = () => Date.now(), ttl = 20000 }) {
    this.io = io;
    this.home = String(home ?? "");
    this.now = now;
    this.ttl = ttl;
    /** @type {Map<string, { at: number; label: string }>} */
    this.cache = new Map();
    /** @type {Promise<boolean> | null} */
    this.flying = null;
  }

  /** The cached label of a cwd: "" for no repo, null while the first answer is pending. @param {string | null | undefined} cwd */
  labelOf(cwd) {
    const key = normPath(cwd);
    if (!key) return "";
    const hit = this.cache.get(key);
    return hit ? hit.label : null;
  }

  /**
   * Probe the cwds (awaited). -> true when a label changed.
   * @param {(string | null | undefined)[]} cwds
   */
  async refresh(cwds) {
    let changed = false;
    const done = new Set();
    for (const cwd of cwds) {
      const key = normPath(cwd);
      if (!key || done.has(key)) continue;
      done.add(key);
      let label = "";
      try { label = branchLabel(await gitPlace({ cwd: String(cwd), home: this.home, io: this.io })); } catch { label = ""; }
      const before = this.cache.get(key);
      this.cache.set(key, { at: this.now(), label });
      if (!before || before.label !== label) changed = true;
    }
    for (const key of [...this.cache.keys()]) if (!done.has(key) && this.now() - (this.cache.get(key)?.at ?? 0) > this.ttl * 6) this.cache.delete(key);
    return changed;
  }

  /**
   * Ask from render or a timer: nothing runs while every cwd is fresher than `ttl` or a refresh is in flight.
   * @param {(string | null | undefined)[]} cwds
   * @param {() => void} notify
   */
  request(cwds, notify) {
    if (this.flying) return;
    const stale = cwds.some((cwd) => { const key = normPath(cwd); const hit = key ? this.cache.get(key) : null; return Boolean(key) && (!hit || this.now() - hit.at >= this.ttl); });
    if (!stale) return;
    this.flying = this.refresh(cwds).then(
      (changed) => { this.flying = null; if (changed) try { notify(); } catch { /* the view is gone */ } return changed; },
      () => { this.flying = null; return false; },
    );
  }
}
