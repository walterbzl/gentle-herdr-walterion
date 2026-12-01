// es-inspector/github/modelo.js: the pure part of the PRs and Issues tabs (gentle-unico T26 / S26). No I/O, no host: remotes -> `owner/repo`, the `gh` argument lists,
// the normalised shape of a pull request / issue, the review and checks chips, the «Míos» / «Asignados a mí» split, the title / number filter and the calm reasons
// of an unavailable repository. Read-only by construction: the only `gh` verbs built here are `pr list`, `issue list`, `pr view`, `issue view` and `api user`.
// Tests: flujo/tests/github.

export const PR_FIELDS = "number,title,author,headRefName,baseRefName,isDraft,reviewDecision,statusCheckRollup,updatedAt,url,labels";
export const ISSUE_FIELDS = "number,title,author,labels,assignees,updatedAt,url,comments";
export const LIMIT = 50;
export const CACHE_MS = 120000; // per repo: what a list is kept for (↻ and the 120 s refresh while shown ask again)
export const MAX_LABELS = 3;

const SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export const isSlug = (s) => SLUG.test(String(s ?? ""));

// The GitHub remote of a `git remote get-url origin`: https (credentials dropped), `git@github.com:o/r.git`, `ssh://git@github.com/o/r`, `git://`. The host is github.com
// (an ssh alias `github.com-work` is the same host). Anything else -> null (the caller says why with remoteReason).
export function parseRemote(url) {
  const s = String(url ?? "").trim();
  if (!s) return null;
  let host = "";
  let path = "";
  let m = /^(?:https?|ssh|git):\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(s);
  if (m) { host = m[1]; path = m[2]; } else if ((m = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(s))) { host = m[1]; path = m[2]; } else return null;
  if (!/^github\.com(-[A-Za-z0-9_.-]+)?$/i.test(host)) return null;
  const parts = path.replace(/\.git$/i, "").replace(/\/+$/, "").split("/");
  if (parts.length !== 2) return null;
  const slug = `${parts[0]}/${parts[1]}`;
  return isSlug(slug) ? { owner: parts[0], repo: parts[1], slug } : null;
}

// Why a remote is not a GitHub repository (the «no disponible: <motivo>» text).
export function remoteReason(url) {
  const s = String(url ?? "").trim();
  if (!s) return "sin remoto origin";
  const m = /(?:@|\/\/)([^/:@]+)[/:]/.exec(s);
  return m ? `el remoto ${m[1]} no es GitHub` : "el remoto no es de GitHub";
}

// The repositories of the project by GitHub repo: [{ root, name, url }] (url: origin or null) -> { repos: [{ slug, owner, repo, name, roots }], unavailable: [{ name, reason }] }.
// Worktrees of one repo (and a bare repo with its worktrees) share a remote: one entry per owner/repo, in first-seen order. Never more than `max`.
export function uniqueRepos(list, max = 12) {
  const repos = [];
  const unavailable = [];
  const seen = new Map();
  for (const r of list ?? []) {
    const p = parseRemote(r?.url);
    if (!p) {
      const key = `x|${r?.name}`;
      if (!seen.has(key)) { seen.set(key, true); unavailable.push({ name: r?.name ?? "", reason: remoteReason(r?.url) }); }
      continue;
    }
    const k = p.slug.toLowerCase();
    if (seen.has(k)) { seen.get(k).roots.push(r.root); continue; }
    const e = { slug: p.slug, owner: p.owner, repo: p.repo, name: p.repo, roots: [r.root] };
    seen.set(k, e);
    if (repos.length < max) repos.push(e);
  }
  return { repos, unavailable };
}

export const prArgs = (slug) => ["pr", "list", "--repo", slug, "--state", "open", "--json", PR_FIELDS, "--limit", String(LIMIT)];
export const issueArgs = (slug) => ["issue", "list", "--repo", slug, "--state", "open", "--json", ISSUE_FIELDS, "--limit", String(LIMIT)];
export const meArgs = () => ["api", "user", "--jq", ".login"];
// The text of «Ver»: `gh pr view <n> --repo o/r` / `gh issue view <n> --repo o/r --comments`. null when the number or the slug is not what gh gets.
export function viewArgs(kind, number, slug) {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0 || !isSlug(slug)) return null;
  return kind === "issue" ? ["issue", "view", String(n), "--repo", slug, "--comments"] : ["pr", "view", String(n), "--repo", slug];
}

// A calm reason from what `gh` printed / how it failed (never the raw stack, one short line).
export function ghReason(r) {
  const text = `${r?.stderr ?? ""}\n${r?.stdout ?? ""}`;
  const err = String(r?.error ?? "");
  if (/ENOENT|not found|no se encuentra|not recognized|cannot find/i.test(err) || (r?.code === null && !text.trim())) return "gh no está instalado";
  if (/gh auth login|not logged in|authentication required|no oauth token|HTTP 401|bad credentials/i.test(text)) return "gh sin sesión (gh auth login)";
  if (/could not resolve to a repository|HTTP 404|not found/i.test(text)) return "sin acceso o no existe en GitHub";
  if (/HTTP 403|rate limit|SAML|forbidden/i.test(text)) return "sin permiso con la cuenta activa de gh";
  if (/has disabled issues/i.test(text)) return "este repositorio tiene los issues desactivados";
  if (/timed? ?out|timeout|ETIMEDOUT|could not connect|dial tcp|no such host|network/i.test(text + err)) return "sin conexión con GitHub";
  const line = text.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  return line ? line.slice(0, 90) : `gh terminó con código ${r?.code}`;
}

const login = (u) => String(u?.login ?? u?.name ?? "").trim();
const labelsOf = (l) => (Array.isArray(l) ? l.map((x) => String(x?.name ?? x ?? "")).filter(Boolean) : []);
const timeOf = (s) => { const t = Date.parse(String(s ?? "")); return Number.isFinite(t) ? t : 0; };

// APPROVED -> Aprobado (ok), CHANGES_REQUESTED -> Cambios pedidos (err), REVIEW_REQUIRED / none -> Pendiente (warn).
export function reviewChip(decision) {
  const d = String(decision ?? "").toUpperCase();
  if (d === "APPROVED") return { id: "approved", text: "Aprobado", tone: "ok" };
  if (d === "CHANGES_REQUESTED") return { id: "changes", text: "Cambios pedidos", tone: "err" };
  return { id: "pending", text: "Pendiente", tone: "warn" };
}

// statusCheckRollup (CheckRun { status, conclusion } | StatusContext { state }) -> "ok" | "fail" | "pending" | "none" (no checks at all).
export function checksState(rollup) {
  const list = Array.isArray(rollup) ? rollup : [];
  if (!list.length) return "none";
  let pending = false;
  for (const c of list) {
    const state = String(c?.state ?? "").toUpperCase();
    const status = String(c?.status ?? "").toUpperCase();
    const concl = String(c?.conclusion ?? "").toUpperCase();
    if (["FAILURE", "ERROR"].includes(state) || ["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(concl)) return "fail";
    if (["PENDING", "EXPECTED"].includes(state) || (status && status !== "COMPLETED")) pending = true;
  }
  return pending ? "pending" : "ok";
}

export const CHECK_TIP = { ok: "Checks: todos pasan", fail: "Checks: alguno falla", pending: "Checks: en curso", none: "Sin checks" };

export function normPr(raw, repo) {
  const n = Number(raw?.number);
  if (!Number.isInteger(n)) return null;
  return {
    kind: "pr", number: n, title: String(raw?.title ?? ""), author: login(raw?.author), head: String(raw?.headRefName ?? ""), base: String(raw?.baseRefName ?? ""),
    draft: Boolean(raw?.isDraft), review: reviewChip(raw?.reviewDecision), checks: checksState(raw?.statusCheckRollup), at: timeOf(raw?.updatedAt),
    url: String(raw?.url ?? ""), labels: labelsOf(raw?.labels), repo: repo?.slug ?? "", repoName: repo?.name ?? "",
  };
}

export function normIssue(raw, repo) {
  const n = Number(raw?.number);
  if (!Number.isInteger(n)) return null;
  return {
    kind: "issue", number: n, title: String(raw?.title ?? ""), author: login(raw?.author), labels: labelsOf(raw?.labels), assignees: (Array.isArray(raw?.assignees) ? raw.assignees : []).map(login).filter(Boolean),
    comments: Array.isArray(raw?.comments) ? raw.comments.length : Number(raw?.comments?.totalCount ?? raw?.comments) || 0, at: timeOf(raw?.updatedAt), url: String(raw?.url ?? ""),
    repo: repo?.slug ?? "", repoName: repo?.name ?? "",
  };
}

// The text filter: the title (any case) or the number (`12`, `#12`, a prefix of it).
export function matchesFilter(item, query) {
  const q = String(query ?? "").trim().toLowerCase();
  if (!q) return true;
  const num = q.replace(/^#/, "");
  if (/^\d+$/.test(num) && String(item.number).startsWith(num)) return true;
  return String(item.title).toLowerCase().includes(q) || String(item.repo).toLowerCase().includes(q);
}

const newest = (a, b) => b.at - a.at || b.number - a.number;
const sameLogin = (a, b) => Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();

// PRs: «Míos» (author = the active account) then «Abiertos» (the rest, mine are not repeated), newest first. Issues: «Asignados a mí» then «Abiertos».
export function sections(kind, items, me, query = "") {
  const list = (items ?? []).filter((i) => matchesFilter(i, query)).sort(newest);
  const mine = kind === "issue" ? list.filter((i) => i.assignees.some((a) => sameLogin(a, me))) : list.filter((i) => sameLogin(i.author, me));
  const rest = list.filter((i) => !mine.includes(i));
  return [
    { id: "mine", title: kind === "issue" ? "Asignados a mí" : "Míos", items: mine },
    { id: "open", title: "Abiertos", items: rest },
  ];
}

// `OWNER/REPO #n` key of an item (list identity).
export const keyOf = (i) => `${i.repo}#${i.number}`;
