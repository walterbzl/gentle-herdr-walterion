// gentle-unico T10b (S5, S14): the pure view model of the Cambios tab (mods/es-inspector/cambios/vista.js): staged before unstaged (both always
// there, 0 allowed), files grouped by folder, untracked apart from unstaged, stash count, worker attribution and the worker filter.
// Run:  node --test flujo/tests/cambios/
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const V = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "es-inspector", "cambios", "vista.js")).href);
const M = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "es-inspector", "cambios", "modelo.js")).href);

const f = (path, x, y, extra = {}) => ({ path, x, y, staged: x !== " " && x !== "?", unstaged: y !== " ", status: x === "?" ? "untracked" : "modified", added: 1, deleted: 0, ...extra });

test("splitChanges: STAGED comes first and UNSTAGED second, both always present (0 allowed)", () => {
  const empty = V.splitChanges([]);
  assert.deepEqual(empty.map((s) => [s.id, s.label, s.count]), [["staged", "STAGED", 0], ["unstaged", "UNSTAGED", 0]]);
  const s = V.splitChanges([f("a/x.js", " ", "M"), f("b/y.js", "A", " ", { status: "added" })]);
  assert.deepEqual(s.map((g) => [g.id, g.count]), [["staged", 1], ["unstaged", 1]]);
  assert.equal(s[0].groups[0].files[0].path, "b/y.js");
  assert.equal(s[1].groups[0].files[0].path, "a/x.js");
});

test("splitChanges: a file with index and worktree changes is in both sections; the letter is the one of that side", () => {
  const s = V.splitChanges([f("a/x.js", "A", "M", { status: "added" })]);
  assert.equal(s[0].groups[0].files[0].letter, "A");
  assert.equal(s[0].groups[0].files[0].tone, "ok");
  assert.equal(s[1].groups[0].files[0].letter, "M");
  assert.equal(s[1].groups[0].files[0].tone, "warn");
});

test("splitChanges: an untracked file is listed under UNSTAGED with its own `untracked` tag, an unstaged one has none; D is red", () => {
  const s = V.splitChanges([f("n.txt", "?", "?", { staged: false, status: "untracked", added: null, deleted: null }), f("m.js", " ", "M"), f("gone.js", " ", "D", { status: "deleted" })]);
  const un = s[1].groups.flatMap((g) => g.files);
  assert.equal(s[0].count, 0);
  assert.equal(s[1].count, 3);
  assert.equal(un.find((x) => x.path === "n.txt").untracked, true);
  assert.equal(un.find((x) => x.path === "m.js").untracked, false);
  assert.equal(un.find((x) => x.path === "gone.js").tone, "err");
  assert.equal(un.find((x) => x.path === "gone.js").letter, "D");
});

test("groupByFolder: one group per folder (root files first as '' ), files by name, group count", () => {
  const s = V.splitChanges([f("src/b.js", " ", "M"), f("README.md", " ", "M"), f("src/a.js", " ", "M"), f("docs/x/y.md", " ", "M")]);
  const g = s[1].groups;
  assert.deepEqual(g.map((x) => x.dir), ["", "docs/x", "src"]);
  assert.deepEqual(g[2].files.map((x) => x.name), ["a.js", "b.js"]);
  assert.equal(g[2].files[0].added, 1);
});

test("parseStashCount: one line per stash; blank or error output is 0", () => {
  assert.equal(V.parseStashCount("stash@{0}: WIP on main: abc one\nstash@{1}: On x: two\n"), 2);
  assert.equal(V.parseStashCount(""), 0);
  assert.equal(V.parseStashCount(undefined), 0);
  assert.equal(V.parseStashCount("\r\n\r\n"), 0);
});

test("normSeleccion: only a selection with a worker counts; fields are trimmed strings", () => {
  assert.deepEqual(V.normSeleccion({ worker: " worker-3 ", branch: "feat/T18", task: "T18" }), { worker: "worker-3", branch: "feat/T18", task: "T18" });
  assert.deepEqual(V.normSeleccion({ worker: "worker-3" }), { worker: "worker-3", branch: "", task: "" });
  assert.equal(V.normSeleccion(null), null);
  assert.equal(V.normSeleccion({ branch: "x" }), null);
  assert.equal(V.normSeleccion("worker-3"), null);
});

test("parseTaskRecord: cwd, label and agent of a launch record; garbage is null", () => {
  assert.deepEqual(V.parseTaskRecord(JSON.stringify({ task: { cwd: String.raw`C:\p\wt`, label: "worker-3 · T18", agent: "worker" } })), { cwd: String.raw`C:\p\wt`, label: "worker-3 · T18", agent: "worker" });
  assert.equal(V.parseTaskRecord("{"), null);
  assert.equal(V.parseTaskRecord(JSON.stringify({ task: { label: "x" } })), null, "no cwd, no attribution");
});

test("workerOf: exact only for a linked worktree: a launch record whose cwd is that worktree, or a worker-N folder / branch; the main tree and unrelated ones have no name", () => {
  const tasks = [{ cwd: String.raw`C:\p\api\.worktrees\t18`, label: "worker-3 · pedidos", agent: "worker" }, { cwd: "C:/p/api", label: "worker-9", agent: "worker" }];
  assert.equal(V.workerOf({ root: "C:/p/api/.worktrees/t18", branch: "feat/T18", main: false }, tasks), "worker-3");
  assert.equal(V.workerOf({ root: "C:/p/api", branch: "main", main: true }, tasks), null, "the main tree is shared: no name even if a record ran there");
  assert.equal(V.workerOf({ root: "C:/p/api/.worktrees/worker-5", branch: "feat/x", main: false }, []), "worker-5", "worker-N folder");
  assert.equal(V.workerOf({ root: "C:/p/api/.worktrees/qa", branch: "wip/worker-7", main: false }, []), "worker-7", "worker-N branch");
  assert.equal(V.workerOf({ root: "C:/p/api/.worktrees/qa", branch: "qa", main: false }, tasks), null);
  assert.equal(V.workerOf({ root: "C:/p/api/.worktrees/t18", branch: "x", main: false }, [{ cwd: "C:/p/api/.worktrees/t18", label: "refactor del servicio", agent: "worker" }]), "worker", "no worker-N in the label: the agent name");
});

test("sectionMatches: no selection shows everything; a selection shows the worker's tree (by name, case-insensitive) or its branch", () => {
  const s = { worker: "worker-3", branch: "feat/T18" };
  assert.equal(V.sectionMatches(s, null), true);
  assert.equal(V.sectionMatches(s, { worker: "Worker-3", branch: "", task: "" }), true);
  assert.equal(V.sectionMatches({ worker: null, branch: "feat/T18" }, { worker: "worker-3", branch: "feat/T18", task: "" }), true);
  assert.equal(V.sectionMatches({ worker: "worker-5", branch: "feat/T19" }, { worker: "worker-3", branch: "feat/T18", task: "" }), false);
  assert.equal(V.sectionMatches({ worker: null, branch: "main" }, { worker: "worker-3", branch: "", task: "" }), false);
});

test("lazygitCommand: the stash panel is a positional argument after the flags; without a panel nothing changes", () => {
  assert.deepEqual(M.lazygitCommand({ repo: "C:/p/api", exe: "lazygit", panel: "stash" }).args.argv, ["lazygit", "-p", "C:/p/api", "stash"]);
  assert.deepEqual(M.lazygitCommand({ repo: "C:/p/api", exe: "lazygit" }).args.argv, ["lazygit", "-p", "C:/p/api"]);
  assert.deepEqual(M.lazygitCommand({ repo: "C:/p/api", exe: "lazygit", panel: "rm -rf" }).args.argv, ["lazygit", "-p", "C:/p/api"], "unknown panel ignored");
});
