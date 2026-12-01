// gentle-unico T5: the git side of the Cambios tab (mods/es-inspector/cambios/git.js, consumos.mjs) with an injected exec: only read-only git
// commands, a fast path (status + numstat + HEAD + refs) and a slow path (graph, native review records) that runs only when HEAD / refs changed
// or on demand; plus the real node script that lists the review consumption records.
// Run:  node --test flujo/tests/cambios/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector", "cambios");
const G = await import(pathToFileURL(path.join(mod, "git.js")).href);
const M = await import(pathToFileURL(path.join(mod, "modelo.js")).href);
const U = "\x1f";
const Z = "\0";

// A fake `exec` for one repo: answers by git subcommand; records every call.
function fakeRepo({ head = "aaa111", refs = "aaa111\nbbb222\n", status = ["## main...origin/main [ahead 2]", " M src/a.js", "?? n.txt", ""].join(Z), numstat = ["3\t1\tsrc/a.js", ""].join(Z), log, consume = "[]", review = JSON.stringify({ status: "clean", entries: [] }), repo = true } = {}) {
  const calls = [];
  const exec = async (cmd, args, opts = {}) => {
    calls.push({ cmd, args, cwd: opts.cwd });
    if (cmd === "git") {
      const sub = args.find((a) => ["status", "diff", "rev-parse", "for-each-ref", "log", "worktree"].includes(a));
      if (!repo) return { code: 128, stdout: "", stderr: "fatal: not a git repository" };
      if (sub === "status") return { code: 0, stdout: status, stderr: "" };
      if (sub === "diff") return { code: 0, stdout: numstat, stderr: "" };
      if (sub === "rev-parse" && args.includes("--git-common-dir")) return { code: 0, stdout: ".git\n", stderr: "" };
      if (sub === "rev-parse") return { code: 0, stdout: `${head}\n`, stderr: "" };
      if (sub === "for-each-ref") return { code: 0, stdout: refs, stderr: "" };
      if (sub === "log") return { code: 0, stdout: log ?? [`* ${U}${head.slice(0, 7)}${U}1700000000${U}HEAD -> main${U}subject`].join("\n"), stderr: "" };
    }
    if (cmd === "node") return { code: 0, stdout: consume, stderr: "" };
    if (cmd === "gentle-ai") return { code: 0, stdout: review, stderr: "" };
    return { code: 1, stdout: "", stderr: "unexpected" };
  };
  return { exec, calls, by: (name) => calls.filter((c) => (c.cmd === "git" ? c.args.includes(name) : c.cmd === name)) };
}

test("read: files with counts as a tree-ready list, branch and totals, from one status + one numstat", async () => {
  const r = fakeRepo();
  const rd = new G.RepoReader({ exec: r.exec, script: "S/consumos.mjs" });
  const out = await rd.read("C:/p/api");
  assert.equal(out.error, null);
  assert.equal(out.root, "C:/p/api");
  assert.deepEqual(out.files.map((f) => [f.path, f.added, f.deleted, f.status]), [["src/a.js", 3, 1, "modified"], ["n.txt", null, null, "untracked"]]);
  assert.deepEqual(out.totals, { files: 2, added: 3, deleted: 1 });
  assert.deepEqual([out.branch, out.ahead, out.behind], ["main", 2, 0]);
  assert.equal(out.head, "aaa111");
  assert.equal(r.by("status").length, 1);
  assert.equal(r.by("diff").length, 1);
});

test("read: every git call is read-only (no optional locks, no fsmonitor, no index refresh) and runs in the repo folder; nothing writes", async () => {
  const r = fakeRepo();
  const rd = new G.RepoReader({ exec: r.exec, script: "S/consumos.mjs" });
  await rd.read("C:/p/api");
  const git = r.calls.filter((c) => c.cmd === "git");
  assert.ok(git.length >= 4);
  const allowed = new Set(["status", "diff", "rev-parse", "for-each-ref", "log", "worktree", "stash"]);
  for (const c of git) {
    assert.ok(c.args.includes("--no-optional-locks"), c.args.join(" "));
    assert.ok(c.args.includes("core.fsmonitor=false"), c.args.join(" "));
    assert.equal(c.cwd, "C:/p/api");
    assert.ok(c.args.some((a) => allowed.has(a)), c.args.join(" "));
    assert.ok(!c.args.some((a) => ["add", "commit", "checkout", "reset", "clean", "restore", "push", "fetch", "gc"].includes(a)), c.args.join(" "));
    if (c.args.includes("stash")) assert.deepEqual(c.args.slice(c.args.indexOf("stash")), ["stash", "list"], "stash is read only as `stash list`");
  }
  assert.ok(r.calls.every((c) => ["git", "node", "gentle-ai"].includes(c.cmd)));
  const ga = r.by("gentle-ai")[0];
  assert.deepEqual(ga.args.slice(0, 2), ["review", "status"], "the read-only review inventory");
  assert.ok(ga.args.includes("--cwd") && ga.args.includes("C:/p/api"));
  assert.ok(!ga.args.some((a) => /^(start|repair|invalidate|abandon|recover|reclaim|store-reset|acknowledge-approved|capture-)/.test(a)));
});

test("graph is cached per HEAD + refs: a second read with the same HEAD runs no log, no node script, no review status", async () => {
  const r = fakeRepo();
  const rd = new G.RepoReader({ exec: r.exec, script: "S/consumos.mjs", now: () => 1000 });
  const a = await rd.read("C:/p/api");
  assert.equal(r.by("log").length, 1);
  assert.equal(r.by("node").length, 1);
  assert.equal(r.by("gentle-ai").length, 1);
  const b = await rd.read("C:/p/api");
  assert.equal(r.by("log").length, 1, "no second log");
  assert.equal(r.by("node").length, 1);
  assert.equal(r.by("gentle-ai").length, 1);
  assert.deepEqual(b.graph, a.graph, "the cached graph is still returned");
  assert.equal(b.graphFresh, false);
  assert.equal(a.graphFresh, true);
});

test("graph is read again when HEAD or the refs change, on force (↻), and the slow data after SLOW_MS", async () => {
  let t = 1000;
  const r = fakeRepo();
  const rd = new G.RepoReader({ exec: r.exec, script: "S/consumos.mjs", now: () => t });
  await rd.read("C:/p/api");
  await rd.read("C:/p/api", { force: true });
  assert.equal(r.by("log").length, 2, "force");
  t += G.SLOW_MS + 1;
  await rd.read("C:/p/api");
  assert.equal(r.by("gentle-ai").length, 3, "the review inventory is re-read after SLOW_MS even with the same HEAD");
  assert.equal(r.by("log").length, 2, "…but the graph itself only when HEAD / refs moved");
  const r2 = fakeRepo({ head: "ccc333" });
  const rd2 = new G.RepoReader({ exec: r2.exec, script: "S/c.mjs" });
  await rd2.read("C:/p/x");
  const r3 = fakeRepo({ head: "ddd444" });
  rd2.exec = r3.exec;
  await rd2.read("C:/p/x");
  assert.equal(r3.by("log").length, 1, "HEAD moved: a new graph");
  const r4 = fakeRepo({ head: "ddd444", refs: "ddd444\neee555\n" });
  rd2.exec = r4.exec;
  await rd2.read("C:/p/x");
  assert.equal(r4.by("log").length, 1, "a ref moved with the same HEAD: a new graph");
});

test("the caches are per repository", async () => {
  const r = fakeRepo();
  const rd = new G.RepoReader({ exec: r.exec, script: "S/c.mjs" });
  await rd.read("C:/p/a");
  await rd.read("C:/p/b");
  assert.equal(r.by("log").length, 2);
  await rd.read("C:/p/a");
  assert.equal(r.by("log").length, 2);
});

test("RDD marks come from the consumption records and the graph; the review inventory is parsed; a failing script or gentle-ai means no marks, not an error", async () => {
  const at = 1700000000 * 1000 + 30_000;
  const r = fakeRepo({ consume: JSON.stringify([{ target: "sha256:t", lineage: "review-7", at }]), review: JSON.stringify({ status: "active", entries: [{ lineage: "review-9", state: "reviewing" }] }) });
  const out = await new G.RepoReader({ exec: r.exec, script: "S/c.mjs" }).read("C:/p/api");
  assert.equal(out.marks.get("aaa111".slice(0, 7))?.lineage, "review-7");
  assert.equal(out.review.open, 1);
  assert.equal(out.consumed, 1);
  const broken = async (cmd, args, o) => (cmd === "node" || cmd === "gentle-ai" ? (() => { throw new Error("spawn ENOENT"); })() : fakeRepo().exec(cmd, args, o));
  const out2 = await new G.RepoReader({ exec: broken, script: "S/c.mjs" }).read("C:/p/api");
  assert.equal(out2.error, null);
  assert.equal(out2.marks.size, 0);
  assert.deepEqual(out2.review, { open: 0, status: "", entries: [] });
  assert.equal(out2.consumed, 0);
});

test("a folder that is not a repository gives a calm error and no rows; an empty repository (no commits) still lists its changes", async () => {
  const none = fakeRepo({ repo: false });
  const out = await new G.RepoReader({ exec: none.exec, script: "S/c.mjs" }).read("C:/nope");
  assert.match(out.error, /repositorio/i);
  assert.deepEqual(out.files, []);
  assert.deepEqual(out.graph, []);
  const exec = async (cmd, args, o) => {
    if (cmd === "git" && args.includes("rev-parse") && !args.includes("--git-common-dir")) return { code: 128, stdout: "", stderr: "fatal: ambiguous argument 'HEAD'" };
    if (cmd === "git" && args.includes("diff")) return { code: 128, stdout: "", stderr: "fatal: bad revision 'HEAD'" };
    if (cmd === "git" && args.includes("log")) return { code: 128, stdout: "", stderr: "fatal: your current branch 'main' does not have any commits yet" };
    return fakeRepo({ status: ["## No commits yet on main", "?? a.txt", ""].join(Z) }).exec(cmd, args, o);
  };
  const fresh = await new G.RepoReader({ exec, script: "S/c.mjs" }).read("C:/p/new");
  assert.equal(fresh.error, null);
  assert.deepEqual(fresh.files.map((f) => f.path), ["a.txt"]);
  assert.equal(fresh.head, "");
  assert.equal(fresh.branch, "main");
  assert.deepEqual(fresh.graph, []);
});

test("files are capped (MAX_FILES) and the truncation is reported", async () => {
  const many = ["## main", ...Array.from({ length: M.MAX_FILES + 3 }, (_, i) => `?? f${i}.txt`), ""].join(Z);
  const r = fakeRepo({ status: many });
  const out = await new G.RepoReader({ exec: r.exec, script: "S/c.mjs" }).read("C:/p/big");
  assert.equal(out.files.length, M.MAX_FILES);
  assert.equal(out.truncated, true);
});

test("worktreesOf: `git worktree list --porcelain` of the repo; a failure gives just the repo itself", async () => {
  const text = ["worktree C:/p/main", "HEAD a", "branch refs/heads/main", "", "worktree C:/p/.worktrees/f", "HEAD b", "branch refs/heads/f", "", ""].join("\n");
  const exec = async () => ({ code: 0, stdout: text, stderr: "" });
  assert.deepEqual((await G.worktreesOf("C:/p/main", exec)).map((w) => w.root), ["C:/p/main", "C:/p/.worktrees/f"]);
  const bad = async () => { throw new Error("no git"); };
  assert.deepEqual(await G.worktreesOf("C:/p/main", bad), [{ root: "C:/p/main", branch: "" }]);
  assert.deepEqual(await G.worktreesOf("C:/p/main", async () => ({ code: 128, stdout: "", stderr: "x" })), [{ root: "C:/p/main", branch: "" }]);
});

test("findLazygit: runs `where lazygit` (where.exe on Windows) once and keeps the answer; no lazygit -> null", async () => {
  const seen = [];
  const exec = async (cmd, args) => { seen.push([cmd, ...args]); return { code: 0, stdout: "C:\\w\\lazygit.exe\r\n", stderr: "" }; };
  const f = new G.LazygitFinder({ exec, platform: "win32" });
  assert.equal(await f.find(), "C:\\w\\lazygit.exe");
  assert.equal(await f.find(), "C:\\w\\lazygit.exe");
  assert.deepEqual(seen, [["where.exe", "lazygit"]]);
  const none = new G.LazygitFinder({ exec: async () => ({ code: 1, stdout: "", stderr: "INFO: Could not find files" }), platform: "win32" });
  assert.equal(await none.find(), null);
  const throws = new G.LazygitFinder({ exec: async () => { throw new Error("x"); }, platform: "linux" });
  assert.equal(await throws.find(), null);
});

// ---- the real script: consumos.mjs -------------------------------------------------------------------------------
test("consumos.mjs: lists the terminal-consumption records of the git common dir with their time (mtime); no folder or bad files -> []", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gu5-"));
  try {
    const v1 = path.join(dir, ".git", "gentle-ai", "review-transactions", "terminal-consumption", "v1");
    fs.mkdirSync(v1, { recursive: true });
    fs.writeFileSync(path.join(v1, "a.json"), JSON.stringify({ schema: "gentle-ai.review-terminal-consumption/v1", target: "sha256:aa", lineage: "review-a" }));
    fs.writeFileSync(path.join(v1, "b.json"), JSON.stringify({ schema: "gentle-ai.review-terminal-consumption/v1", target: "sha256:bb", lineage: "review-b" }));
    fs.writeFileSync(path.join(v1, "bad.json"), "not json");
    fs.writeFileSync(path.join(v1, "note.txt"), "x");
    const old = new Date(Date.UTC(2026, 0, 1, 0, 0, 0));
    fs.utimesSync(path.join(v1, "a.json"), old, old);
    const run = (arg) => JSON.parse(execFileSync(process.execPath, [path.join(mod, "consumos.mjs"), arg], { cwd: dir, encoding: "utf8" }));
    const out = run(".git");
    assert.deepEqual(out.map((x) => [x.target, x.lineage]), [["sha256:aa", "review-a"], ["sha256:bb", "review-b"]], "oldest first");
    assert.equal(out[0].at, old.getTime());
    assert.ok(out[1].at > out[0].at);
    assert.deepEqual(run(path.join(dir, ".git")).length, 2, "an absolute common dir works too");
    assert.deepEqual(run("no-such-dir"), []);
    assert.deepEqual(JSON.parse(execFileSync(process.execPath, [path.join(mod, "consumos.mjs")], { cwd: dir, encoding: "utf8" })), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("consumos.mjs only reads: no write call in the script", () => {
  const src = fs.readFileSync(path.join(mod, "consumos.mjs"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/writeFile|appendFile|unlink|rmSync|rmdir|mkdir|rename|copyFile|createWriteStream/.test(src));
});
