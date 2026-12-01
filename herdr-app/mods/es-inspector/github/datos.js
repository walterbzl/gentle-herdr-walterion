// es-inspector/github/datos.js: the reads of the PRs and Issues tabs (gentle-unico T26 / S26). Every `gh` / `git` call goes through the injected `exec` (herdr's), runs off the render
// path (the tabs call it from cx.spawn) and is READ-ONLY: `git remote get-url origin`, `gh pr list`, `gh issue list`, `gh api user --jq .login`. It uses the ACTIVE gh account only:
// no account is switched, no token is read or passed. A list is cached per repository for CACHE_MS (a failure too: no retry storm, no error spam); `force` (↻) skips the cache.
// Result of a list: { ok: true, items, at } | { ok: false, reason, at }. Tests: flujo/tests/github.
import { CACHE_MS, parseRemote, uniqueRepos, prArgs, issueArgs, meArgs, ghReason, normPr, normIssue } from "./modelo.js";

const ME_RETRY_MS = 60000; // a failed `gh api user` is asked again after this long

export class GhClient {
  constructor({ exec, now = () => Date.now(), cacheMs = CACHE_MS } = {}) {
    this.exec = exec;
    this.now = now;
    this.cacheMs = cacheMs;
    this.lists = new Map(); // `${kind}|${slug}` -> { at, value } | { promise }
    this.remotes = new Map(); // root -> { at, url }
    this.meCache = null; // { at, login }
    this.meBusy = null;
  }

  async run(cmd, args, opts = {}) {
    try {
      const r = await this.exec(cmd, args, { timeout: 30000, ...opts });
      return { code: r?.code ?? null, stdout: String(r?.stdout ?? ""), stderr: String(r?.stderr ?? "") };
    } catch (e) {
      return { code: null, stdout: "", stderr: "", error: String(e?.code ?? e?.message ?? e) };
    }
  }

  // `git remote get-url origin` of a repository or worktree (a bare repo: its .bare folder when the root itself is not a work tree). null: no remote.
  async originOf(root, { force = false } = {}) {
    const hit = this.remotes.get(root);
    if (hit && !force && this.now() - hit.at < 600000) return hit.url;
    let r = await this.run("git", ["remote", "get-url", "origin"], { cwd: root, timeout: 10000 });
    if (r.code !== 0) r = await this.run("git", ["--git-dir", `${String(root).replace(/[\\/]+$/, "")}/.bare`, "remote", "get-url", "origin"], { timeout: 10000 });
    const url = r.code === 0 ? r.stdout.trim().split(/\r?\n/)[0] || null : null;
    this.remotes.set(root, { at: this.now(), url });
    return url;
  }

  // The project's repositories by GitHub repo: roots = [{ root, name }] -> { repos, unavailable } (modelo.uniqueRepos).
  async reposOf(roots, opts) {
    const list = await Promise.all((roots ?? []).map(async (r) => ({ root: r.root, name: r.name, url: await this.originOf(r.root, opts) })));
    return uniqueRepos(list);
  }

  // The login of the active gh account (asked once; a failure is asked again after ME_RETRY_MS). "" when unknown.
  async me({ force = false } = {}) {
    if (this.meCache?.login && !force) return this.meCache.login;
    if (this.meCache && !this.meCache.login && !force && this.now() - this.meCache.at < ME_RETRY_MS) return "";
    if (this.meBusy) return this.meBusy;
    this.meBusy = (async () => {
      const r = await this.run("gh", meArgs(), { timeout: 20000 });
      const login = r.code === 0 ? r.stdout.trim().split(/\r?\n/)[0] : "";
      this.meCache = { at: this.now(), login };
      this.meBusy = null;
      return login;
    })();
    return this.meBusy;
  }

  async list(kind, repo, { force = false } = {}) {
    const key = `${kind}|${repo.slug}`;
    const hit = this.lists.get(key);
    if (hit?.promise) return hit.promise;
    if (hit && !force && this.now() - hit.at < this.cacheMs) return hit.value;
    const promise = (async () => {
      const r = await this.run("gh", kind === "issue" ? issueArgs(repo.slug) : prArgs(repo.slug));
      let value;
      if (r.code === 0) {
        try {
          const raw = JSON.parse(r.stdout || "[]");
          const norm = kind === "issue" ? normIssue : normPr;
          value = { ok: true, items: (Array.isArray(raw) ? raw : []).map((x) => norm(x, repo)).filter(Boolean), at: this.now() };
        } catch { value = { ok: false, reason: "respuesta de gh ilegible", at: this.now() }; }
      } else value = { ok: false, reason: ghReason(r), at: this.now() };
      this.lists.set(key, { at: value.at, value });
      return value;
    })();
    this.lists.set(key, { at: hit?.at ?? 0, value: hit?.value, promise });
    return promise;
  }

  // Every repo of the project for one kind: [{ repo, result }] (read in parallel; each repo's own cache applies).
  async listAll(kind, repos, opts) {
    return Promise.all(repos.map(async (repo) => ({ repo, result: await this.list(kind, repo, opts) })));
  }
}

export { parseRemote };
