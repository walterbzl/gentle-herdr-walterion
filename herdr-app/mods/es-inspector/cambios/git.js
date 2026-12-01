// es-inspector/cambios/git.js: the git side of the Cambios tab (gentle-unico T5 / S5). It imports only ./modelo.js: every command goes
// through an injected `exec(command, args, { cwd, timeout })` (Herdr's exec in the tab, a fake in flujo/tests/cambios), so it runs under node.
//
// Read-only by construction: every git call carries `--no-optional-locks -c core.fsmonitor=false` (no index refresh, no lock, nothing the
// folder watchers would see) and only status / diff / rev-parse / for-each-ref / log / worktree / `stash list` are used.
//
// Cost: the FAST path (one `status`, one `diff --numstat`, `rev-parse HEAD`, `for-each-ref`; four processes in parallel) runs on every read.
// The SLOW path (`git log --graph` of the last 30 commits, the review records, `gentle-ai review status`) runs only when HEAD or a ref moved,
// on demand (↻) or after SLOW_MS, and the graph itself only when HEAD / refs moved or on demand: it is cached per repository.

import { MAX_FILES, GRAPH_ARGS, parseStatus, parseBranch, parseNumstat, withCounts, totals, parseGraph, rddMarks, parseReviewStatus, parseConsumptions, parseWorktrees, resolveLazygit, parseStashCount } from "./modelo.js";

export const SLOW_MS = 60000;
const TIMEOUT = 15000;
const MAX_CACHED = 16;
export const READ_ONLY = ["--no-optional-locks", "-c", "core.fsmonitor=false"];

const NOT_REPO = "No es un repositorio git.";
const noReview = () => ({ open: 0, status: "", entries: [] });

async function run(exec, cmd, args, cwd) {
  try {
    const r = await exec(cmd, args, { cwd, timeout: TIMEOUT });
    return { code: r?.code ?? -1, stdout: String(r?.stdout ?? ""), stderr: String(r?.stderr ?? "") };
  } catch (e) {
    return { code: -1, stdout: "", stderr: String(e?.message ?? e) };
  }
}

const git = (exec, cwd, ...args) => run(exec, "git", [...READ_ONLY, ...args], cwd);

export class RepoReader {
  constructor({ exec, script, now = Date.now }) {
    this.exec = exec;
    this.script = script; // consumos.mjs
    this.now = now;
    this.cache = new Map(); // repo root -> { key, graph, consumptions, review, slowAt }
  }

  forget(root) { this.cache.delete(root); }

  async read(root, { force = false } = {}) {
    const exec = this.exec;
    const [st, nums, rev, refs, stash] = await Promise.all([
      git(exec, root, "status", "--porcelain=v1", "-z", "-b", "-uall"),
      git(exec, root, "diff", "--numstat", "-z", "HEAD"),
      git(exec, root, "rev-parse", "HEAD"),
      git(exec, root, "for-each-ref", "--format=%(objectname)", "refs/heads", "refs/remotes", "refs/tags"),
      git(exec, root, "stash", "list"),
    ]);
    if (st.code !== 0) {
      return { root, error: NOT_REPO, branch: "", ahead: 0, behind: 0, head: "", files: [], stashes: 0, totals: totals([]), truncated: false, graph: [], marks: new Map(), review: noReview(), consumed: 0, graphFresh: false };
    }
    const all = parseStatus(st.stdout, MAX_FILES + 1);
    const truncated = all.length > MAX_FILES;
    const files = withCounts(all.slice(0, MAX_FILES), nums.code === 0 ? parseNumstat(nums.stdout) : new Map());
    const head = rev.code === 0 ? rev.stdout.trim() : "";
    const key = `${head}|${refs.code === 0 ? refs.stdout.replace(/\s+/g, ",") : ""}`;
    const prev = this.cache.get(root);
    const moved = force || !prev || prev.key !== key;
    const stale = !prev || this.now() - prev.slowAt > SLOW_MS;
    let entry = prev;
    let graphFresh = false;
    if (moved || stale) {
      const [graph, slow] = await Promise.all([
        moved ? this.graph(root, head) : Promise.resolve(prev.graph),
        this.slow(root),
      ]);
      graphFresh = moved;
      entry = { key, graph, consumptions: slow.consumptions, review: slow.review, slowAt: this.now() };
      this.cache.delete(root);
      this.cache.set(root, entry);
      while (this.cache.size > MAX_CACHED) this.cache.delete(this.cache.keys().next().value);
    }
    return {
      root, error: null, ...parseBranch(st.stdout), head, files, stashes: stash.code === 0 ? parseStashCount(stash.stdout) : 0, totals: totals(files), truncated,
      graph: entry.graph, marks: rddMarks(entry.graph, entry.consumptions), review: entry.review, consumed: entry.consumptions.length, graphFresh,
    };
  }

  async graph(root, head) {
    if (!head) return [];
    const r = await git(this.exec, root, ...GRAPH_ARGS.slice(READ_ONLY.length));
    return r.code === 0 ? parseGraph(r.stdout) : [];
  }

  // The review records of the repo and its open lineages. Both are optional: a missing node / gentle-ai means no marks, never an error.
  async slow(root) {
    const [common, review] = await Promise.all([
      git(this.exec, root, "rev-parse", "--git-common-dir"),
      run(this.exec, "gentle-ai", ["review", "status", "--cwd", root], root),
    ]);
    let consumptions = [];
    const dir = common.code === 0 ? common.stdout.trim().split(/\r?\n/)[0] : "";
    if (dir && this.script) {
      const r = await run(this.exec, "node", [this.script, dir], root);
      if (r.code === 0) consumptions = parseConsumptions(r.stdout);
    }
    return { consumptions, review: review.code === 0 ? parseReviewStatus(review.stdout) : noReview() };
  }
}

// The checked-out trees of a repository (the main one first); a failure gives just the repository itself.
export async function worktreesOf(root, exec) {
  const r = await git(exec, root, "worktree", "list", "--porcelain");
  const list = r.code === 0 ? parseWorktrees(r.stdout) : [];
  return list.length ? list : [{ root, branch: "" }];
}

// `where lazygit` once; the answer is kept (find(true) asks again).
export class LazygitFinder {
  constructor({ exec, platform }) {
    this.exec = exec;
    this.cmd = platform === "win32" ? "where.exe" : "which";
    this.done = false;
    this.exe = null;
  }

  async find(again = false) {
    if (this.done && !again) return this.exe;
    const r = await run(this.exec, this.cmd, ["lazygit"], undefined);
    this.exe = r.code === 0 ? resolveLazygit(r.stdout) : null;
    this.done = true;
    return this.exe;
  }
}
