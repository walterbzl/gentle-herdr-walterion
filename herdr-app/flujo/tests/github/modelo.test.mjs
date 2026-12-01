// gentle-unico T26 / S26: the pure part of the PRs and Issues sub-tabs of Cambios (mods/es-inspector/github/modelo.js).
// Run:  node --test flujo/tests/github/
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const gh = path.join(here, "..", "..", "..", "mods", "es-inspector", "github");
const M = await import(pathToFileURL(path.join(gh, "modelo.js")).href);

test("parseRemote: https (credentials dropped), ssh forms and an ssh alias are GitHub; other hosts and malformed urls are not", () => {
  const want = { owner: "acme", repo: "api", slug: "acme/api" };
  for (const u of ["https://github.com/acme/api.git", "https://github.com/acme/api", "https://user@github.com/acme/api.git", "git@github.com:acme/api.git", "ssh://git@github.com/acme/api.git", "git@github.com-work:acme/api.git", "https://github.com/acme/api/"]) {
    assert.deepEqual(M.parseRemote(u), want, u);
  }
  for (const u of ["https://gitlab.com/acme/api.git", "git@bitbucket.org:acme/api.git", "https://dev.azure.com/org/proj/_git/api", "", null, "C:/local/repo", "https://github.com/acme"]) assert.equal(M.parseRemote(u), null, String(u));
});

test("remoteReason: says why a remote is not usable", () => {
  assert.equal(M.remoteReason(""), "sin remoto origin");
  assert.equal(M.remoteReason("https://gitlab.com/a/b.git"), "el remoto gitlab.com no es GitHub");
});

test("uniqueRepos: worktrees of one repo (and a bare repo) collapse to one owner/repo; non-GitHub remotes are listed as unavailable", () => {
  const r = M.uniqueRepos([
    { root: "C:/p/main", name: "main", url: "https://github.com/acme/api.git" },
    { root: "C:/p/qa", name: "qa", url: "git@github.com:Acme/API.git" },
    { root: "C:/p/web", name: "web", url: "https://github.com/acme/web.git" },
    { root: "C:/p/old", name: "old", url: "https://gitlab.com/acme/old.git" },
    { root: "C:/p/none", name: "none", url: null },
  ]);
  assert.deepEqual(r.repos.map((x) => x.slug), ["acme/api", "acme/web"]);
  assert.deepEqual(r.repos[0].roots, ["C:/p/main", "C:/p/qa"]);
  assert.deepEqual(r.unavailable, [{ name: "old", reason: "el remoto gitlab.com no es GitHub" }, { name: "none", reason: "sin remoto origin" }]);
});

test("gh argument lists: exactly the documented read-only calls (active account: no --hostname / token / auth)", () => {
  assert.deepEqual(M.prArgs("o/r"), ["pr", "list", "--repo", "o/r", "--state", "open", "--json", "number,title,author,headRefName,baseRefName,isDraft,reviewDecision,statusCheckRollup,updatedAt,url,labels", "--limit", "50"]);
  assert.deepEqual(M.issueArgs("o/r"), ["issue", "list", "--repo", "o/r", "--state", "open", "--json", "number,title,author,labels,assignees,updatedAt,url,comments", "--limit", "50"]);
  assert.deepEqual(M.meArgs(), ["api", "user", "--jq", ".login"]);
  assert.deepEqual(M.viewArgs("pr", 12, "o/r"), ["pr", "view", "12", "--repo", "o/r"]);
  assert.deepEqual(M.viewArgs("issue", "7", "o/r"), ["issue", "view", "7", "--repo", "o/r", "--comments"]);
  assert.equal(M.viewArgs("pr", "12; rm", "o/r"), null);
  assert.equal(M.viewArgs("pr", 12, "o/r --web"), null);
});

test("ghReason: calm one-line reasons", () => {
  assert.equal(M.ghReason({ code: null, error: "ENOENT" }), "gh no está instalado");
  assert.match(M.ghReason({ code: 1, stderr: "To get started with GitHub CLI, please run:  gh auth login" }), /gh sin sesión/);
  assert.match(M.ghReason({ code: 1, stderr: "GraphQL: Could not resolve to a Repository with the name 'a/b'." }), /sin acceso o no existe/);
  assert.match(M.ghReason({ code: 1, stderr: "HTTP 403: Resource protected by organization SAML enforcement" }), /sin permiso/);
  assert.match(M.ghReason({ code: 1, stderr: "the 'o/r' repository has disabled issues" }), /issues desactivados/);
  assert.ok(M.ghReason({ code: 1, stderr: "boom\nsecond line" }).length <= 90);
});

test("review chip and checks state", () => {
  assert.deepEqual(M.reviewChip("APPROVED"), { id: "approved", text: "Aprobado", tone: "ok" });
  assert.deepEqual(M.reviewChip("CHANGES_REQUESTED"), { id: "changes", text: "Cambios pedidos", tone: "err" });
  assert.equal(M.reviewChip("REVIEW_REQUIRED").text, "Pendiente");
  assert.equal(M.reviewChip("").text, "Pendiente");
  assert.equal(M.checksState([]), "none");
  assert.equal(M.checksState([{ status: "COMPLETED", conclusion: "SUCCESS" }, { status: "COMPLETED", conclusion: "SKIPPED" }, { state: "SUCCESS" }]), "ok");
  assert.equal(M.checksState([{ status: "COMPLETED", conclusion: "SUCCESS" }, { status: "IN_PROGRESS", conclusion: "" }]), "pending");
  assert.equal(M.checksState([{ state: "PENDING" }]), "pending");
  assert.equal(M.checksState([{ status: "IN_PROGRESS" }, { status: "COMPLETED", conclusion: "FAILURE" }]), "fail");
  assert.equal(M.checksState([{ state: "ERROR" }]), "fail");
});

const repo = { slug: "o/r", name: "r" };
const pr = (n, o = {}) => M.normPr({ number: n, title: `t${n}`, author: { login: "ana" }, headRefName: "feat/x", baseRefName: "main", isDraft: false, reviewDecision: "", statusCheckRollup: [], updatedAt: `2026-01-0${n}T10:00:00Z`, url: `https://github.com/o/r/pull/${n}`, labels: [], ...o }, repo);

test("normPr / normIssue: the fields the rows draw; a record without a number is dropped", () => {
  const p = pr(3, { isDraft: true, reviewDecision: "APPROVED", statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }] });
  assert.deepEqual({ n: p.number, a: p.author, h: p.head, b: p.base, d: p.draft, r: p.review.text, c: p.checks, repo: p.repo }, { n: 3, a: "ana", h: "feat/x", b: "main", d: true, r: "Aprobado", c: "ok", repo: "o/r" });
  assert.equal(M.normPr({ title: "x" }, repo), null);
  const i = M.normIssue({ number: 9, title: "bug", author: { login: "bo" }, labels: [{ name: "a" }, { name: "b" }], assignees: [{ login: "ana" }], comments: [{}, {}], updatedAt: "2026-01-02T00:00:00Z", url: "u" }, repo);
  assert.deepEqual({ n: i.number, l: i.labels, a: i.assignees, c: i.comments }, { n: 9, l: ["a", "b"], a: ["ana"], c: 2 });
  assert.equal(M.normIssue({}, repo), null);
});

test("sections: PRs Míos (author = me, case-insensitive) then Abiertos (mine not repeated), newest first; issues Asignados a mí then Abiertos", () => {
  const prs = [pr(1, { author: { login: "bo" } }), pr(2, { author: { login: "Ana" } }), pr(3, { author: { login: "bo" } })];
  const s = M.sections("pr", prs, "ana");
  assert.deepEqual(s.map((x) => x.title), ["Míos", "Abiertos"]);
  assert.deepEqual(s[0].items.map((x) => x.number), [2]);
  assert.deepEqual(s[1].items.map((x) => x.number), [3, 1]);
  const iss = [1, 2, 3].map((n) => M.normIssue({ number: n, title: `i${n}`, assignees: n === 1 ? [{ login: "ana" }] : [], updatedAt: `2026-01-0${n}T00:00:00Z` }, repo));
  const t = M.sections("issue", iss, "ana");
  assert.deepEqual(t.map((x) => x.title), ["Asignados a mí", "Abiertos"]);
  assert.deepEqual(t[0].items.map((x) => x.number), [1]);
  assert.deepEqual(t[1].items.map((x) => x.number), [3, 2]);
  assert.deepEqual(M.sections("pr", prs, "").map((x) => x.items.length), [0, 3], "unknown account: nothing is mine");
});

test("matchesFilter: title (any case), number with or without #, number prefix", () => {
  const p = pr(12, { title: "Fix Login" });
  for (const q of ["", "login", "FIX", "12", "#12", "1"]) assert.equal(M.matchesFilter(p, q), true, q);
  for (const q of ["logout", "#13", "2x"]) assert.equal(M.matchesFilter(p, q), false, q);
  assert.deepEqual(M.sections("pr", [p, pr(5)], "x", "#12")[1].items.map((x) => x.number), [12]);
});
