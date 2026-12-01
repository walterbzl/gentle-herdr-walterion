// gentle-unico T26 / S26: the reads of the PRs / Issues sub-tabs (github/datos.js, github/ver.mjs) with an injected exec.
// Run:  node --test flujo/tests/github/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const gh = path.join(here, "..", "..", "..", "mods", "es-inspector", "github");
const { GhClient } = await import(pathToFileURL(path.join(gh, "datos.js")).href);
const M = await import(pathToFileURL(path.join(gh, "modelo.js")).href);

const world = (over = {}) => {
  const calls = [];
  const exec = async (cmd, args, o = {}) => {
    calls.push({ cmd, args, cwd: o.cwd });
    if (cmd === "git") return over.git?.(args, o) ?? { code: 0, stdout: "https://github.com/acme/api.git\n", stderr: "" };
    if (cmd === "gh" && args[0] === "api") return over.me ?? { code: 0, stdout: "ana\n", stderr: "" };
    if (cmd === "gh" && args[0] === "pr") return over.pr ?? { code: 0, stdout: JSON.stringify([{ number: 4, title: "x", author: { login: "ana" }, updatedAt: "2026-01-01T00:00:00Z" }]), stderr: "" };
    if (cmd === "gh" && args[0] === "issue") return over.issue ?? { code: 0, stdout: "[]", stderr: "" };
    return { code: 1, stdout: "", stderr: "x" };
  };
  return { calls, exec };
};

test("reposOf: origin of every worktree, one entry per GitHub repo, a bare repo falls back to its .bare folder; non-GitHub is unavailable", async () => {
  const w = world({
    git: (args, o) => {
      if (o.cwd === "C:/p/bare") return { code: 128, stdout: "", stderr: "fatal" };
      if (args.includes("--git-dir")) return { code: 0, stdout: "git@github.com:acme/api.git\n", stderr: "" };
      if (o.cwd === "C:/p/gl") return { code: 0, stdout: "https://gitlab.com/a/b.git\n", stderr: "" };
      return { code: 0, stdout: "https://github.com/acme/api.git\n", stderr: "" };
    },
  });
  const c = new GhClient({ exec: w.exec });
  const r = await c.reposOf([{ root: "C:/p/main", name: "main" }, { root: "C:/p/bare", name: "bare" }, { root: "C:/p/gl", name: "gl" }]);
  assert.deepEqual(r.repos.map((x) => x.slug), ["acme/api"]);
  assert.equal(r.unavailable.length, 1);
  assert.ok(w.calls.some((x) => x.args.includes("--git-dir") && x.args.includes("C:/p/bare/.bare")));
});

test("list: the exact gh call, normalised items, cached 120 s per repo (a second call does not run gh), force skips the cache", async () => {
  let t = 1000;
  const w = world();
  const c = new GhClient({ exec: w.exec, now: () => t });
  const repo = { slug: "acme/api", name: "api" };
  const a = await c.list("pr", repo);
  assert.equal(a.ok, true);
  assert.equal(a.items[0].number, 4);
  const ghCalls = () => w.calls.filter((x) => x.cmd === "gh" && x.args[0] === "pr").length;
  assert.deepEqual(w.calls.find((x) => x.cmd === "gh").args, M.prArgs("acme/api"));
  await c.list("pr", repo);
  assert.equal(ghCalls(), 1);
  t += 119000;
  await c.list("pr", repo);
  assert.equal(ghCalls(), 1);
  t += 2000;
  await c.list("pr", repo);
  assert.equal(ghCalls(), 2, "after 120 s it asks again");
  await c.list("pr", repo, { force: true });
  assert.equal(ghCalls(), 3, "the refresh button skips the cache");
  await Promise.all([c.list("issue", repo, { force: true }), c.list("issue", repo, { force: true })]);
  assert.equal(w.calls.filter((x) => x.args[0] === "issue").length, 1, "concurrent reads share one gh call");
});

test("list failures are calm: gh missing, no access and bad JSON give a reason, never a throw; a failure is cached too (no retry storm)", async () => {
  const repo = { slug: "acme/api", name: "api" };
  const missing = new GhClient({ exec: async () => { const e = new Error("spawn gh ENOENT"); e.code = "ENOENT"; throw e; } });
  assert.deepEqual(await missing.list("pr", repo).then((r) => ({ ok: r.ok, reason: r.reason })), { ok: false, reason: "gh no está instalado" });
  const w = world({ pr: { code: 1, stdout: "", stderr: "GraphQL: Could not resolve to a Repository with the name 'acme/api'." } });
  const c = new GhClient({ exec: w.exec });
  const r = await c.list("pr", repo);
  assert.equal(r.ok, false);
  assert.match(r.reason, /sin acceso o no existe/);
  await c.list("pr", repo);
  assert.equal(w.calls.filter((x) => x.args[0] === "pr").length, 1);
  const bad = new GhClient({ exec: world({ pr: { code: 0, stdout: "not json", stderr: "" } }).exec });
  assert.equal((await bad.list("pr", repo)).ok, false);
});

test("me: the active account's login, asked once; a failure is asked again only after 60 s", async () => {
  let t = 0;
  const w = world();
  const c = new GhClient({ exec: w.exec, now: () => t });
  assert.equal(await c.me(), "ana");
  assert.equal(await c.me(), "ana");
  assert.equal(w.calls.filter((x) => x.args[0] === "api").length, 1);
  const w2 = world({ me: { code: 1, stdout: "", stderr: "no" } });
  const c2 = new GhClient({ exec: w2.exec, now: () => t });
  assert.equal(await c2.me(), "");
  assert.equal(await c2.me(), "");
  assert.equal(w2.calls.filter((x) => x.args[0] === "api").length, 1);
  t += 61000;
  await c2.me();
  assert.equal(w2.calls.filter((x) => x.args[0] === "api").length, 2);
});

test("read-only and active-account-only by construction: no write verb, no account switch, no token anywhere in the new code", () => {
  const src = ["modelo.js", "datos.js", "ver.mjs", "ventana.js", "../github-tab.js"].map((f) => fs.readFileSync(path.join(gh, f), "utf8").replace(/\/\/.*$/gm, "")).join("\n");
  assert.ok(!/auth\s*switch|auth["',\s]+switch|GH_TOKEN|GITHUB_TOKEN|hosts\.yml|--hostname/i.test(src));
  assert.ok(!/"(merge|close|comment|review|edit|create|delete|reopen|ready|checkout)"/.test(src), "no gh write verb");
  assert.ok(!/writeFile|unlink|rmdir|mkdir/.test(src));
});

test("ver.mjs: refuses anything that is not <pr|issue> <number> <owner/repo> (no gh call), exit 2; it strips hyperlinks and colours", () => {
  for (const args of [[], ["merge", "1", "o/r"], ["pr", "x", "o/r"], ["pr", "1", "o/r --web"], ["pr", "-1", "o/r"]]) {
    const r = spawnSync(process.execPath, [path.join(gh, "ver.mjs"), ...args], { encoding: "utf8" });
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stdout, /uso: node ver\.mjs/);
  }
  const src = fs.readFileSync(path.join(gh, "ver.mjs"), "utf8");
  assert.match(src, /u001b\\\]/, "OSC (hyperlink) sequences are removed");
  assert.match(src, /u001b\\\[/, "CSI (colour) sequences are removed");
});
