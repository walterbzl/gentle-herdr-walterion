// gentle-unico T5 (S5, S12): the Cambios tab. Pure model (mods/es-inspector/cambios/modelo.js): git status -> directory tree,
// `git log --graph` -> rows with lanes, RDD marks from the native review records, the lazygit command.
// Run:  node --test flujo/tests/cambios/
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector", "cambios");
const M = await import(pathToFileURL(path.join(mod, "modelo.js")).href);
const Z = "\0";

// ---- git status -> files ------------------------------------------------------------------------------------------
test("parseStatus: porcelain -z gives staged, unstaged, untracked, deleted, renamed (new path first, then the old one) and conflicts", () => {
  const out = [
    "M  src/a.js", " M src/b.js", "MM src/c.js", "A  new.txt", "?? docs/x.md", " D gone.txt", "R  src/new.js", "src/old.js", "UU both.js", "",
  ].join(Z);
  const f = M.parseStatus(out);
  const by = Object.fromEntries(f.map((x) => [x.path, x]));
  assert.deepEqual(f.map((x) => x.path), ["src/a.js", "src/b.js", "src/c.js", "new.txt", "docs/x.md", "gone.txt", "src/new.js", "both.js"]);
  assert.deepEqual([by["src/a.js"].staged, by["src/a.js"].unstaged, by["src/a.js"].status], [true, false, "modified"]);
  assert.deepEqual([by["src/b.js"].staged, by["src/b.js"].unstaged], [false, true]);
  assert.deepEqual([by["src/c.js"].staged, by["src/c.js"].unstaged], [true, true]);
  assert.equal(by["new.txt"].status, "added");
  assert.deepEqual([by["docs/x.md"].status, by["docs/x.md"].staged, by["docs/x.md"].unstaged], ["untracked", false, true]);
  assert.equal(by["gone.txt"].status, "deleted");
  assert.deepEqual([by["src/new.js"].status, by["src/new.js"].from], ["renamed", "src/old.js"]);
  assert.equal(by["both.js"].status, "conflict");
});

test("parseStatus: empty output, a bare NUL and ignored lines make no rows; the cap keeps the first MAX_FILES", () => {
  assert.deepEqual(M.parseStatus(""), []);
  assert.deepEqual(M.parseStatus(Z), []);
  assert.deepEqual(M.parseStatus("!! ignored.log" + Z), []);
  const many = Array.from({ length: M.MAX_FILES + 5 }, (_, i) => `?? f${i}.txt`).join(Z);
  assert.equal(M.parseStatus(many).length, M.MAX_FILES);
});

test("parseNumstat: numstat -z -> counts per path; binary is null; a rename is keyed by its new path", () => {
  const out = ["3\t1\tsrc/a.js", "-\t-\timg.png", "5\t0\t", "src/old.js", "src/new.js", ""].join(Z);
  const n = M.parseNumstat(out);
  assert.deepEqual(n.get("src/a.js"), { added: 3, deleted: 1 });
  assert.deepEqual(n.get("img.png"), { added: null, deleted: null });
  assert.deepEqual(n.get("src/new.js"), { added: 5, deleted: 0 });
  assert.equal(M.parseNumstat("").size, 0);
});

test("withCounts: counts are attached; an untracked file has none (null, the diff window shows its text); the input is not mutated", () => {
  const files = M.parseStatus(["MM src/c.js", "?? n.txt", ""].join(Z));
  const out = M.withCounts(files, M.parseNumstat(["4\t2\tsrc/c.js", ""].join(Z)));
  assert.deepEqual([out[0].added, out[0].deleted], [4, 2]);
  assert.deepEqual([out[1].added, out[1].deleted], [null, null]);
  assert.equal(files[0].added, undefined);
});

// ---- tree ---------------------------------------------------------------------------------------------------------
const sample = () => M.withCounts(M.parseStatus([
  "M  src/ui/a.js", " M src/ui/b.js", "?? src/lib/deep/er/c.js", "A  README.md", " M src/z.js", "",
].join(Z)), M.parseNumstat(["10\t2\tsrc/ui/a.js", "1\t1\tsrc/ui/b.js", "7\t0\tREADME.md", "2\t0\tsrc/z.js", ""].join(Z)));

test("buildTree + treeRows: folders first then files (alphabetical), a chain of single-child folders is one row, folders add up their files", () => {
  const rows = M.treeRows(M.buildTree(sample()), new Set());
  assert.deepEqual(rows.map((r) => [r.type, r.depth, r.name]), [
    ["dir", 0, "src"],
    ["dir", 1, "lib/deep/er"], ["file", 2, "c.js"],
    ["dir", 1, "ui"], ["file", 2, "a.js"], ["file", 2, "b.js"],
    ["file", 1, "z.js"],
    ["file", 0, "README.md"],
  ]);
  const src = rows[0];
  assert.deepEqual([src.files, src.added, src.deleted], [4, 13, 3]);
  assert.equal(src.id, "src");
  assert.equal(rows[1].id, "src/lib/deep/er", "the compacted row keeps the whole path as its id");
  assert.equal(rows[2].path, "src/lib/deep/er/c.js");
  assert.equal(rows[2].letter, "A");
  assert.equal(rows[4].mark, "staged", "a staged file shows as staged");
});

test("treeRows: a collapsed folder hides its subtree but keeps its totals; collapsing the parent hides the compacted child too", () => {
  const tree = M.buildTree(sample());
  const rows = M.treeRows(tree, new Set(["src/ui"]));
  assert.deepEqual(rows.map((r) => r.name), ["src", "lib/deep/er", "c.js", "ui", "z.js", "README.md"]);
  assert.equal(rows.find((r) => r.name === "ui").open, false);
  assert.equal(rows.find((r) => r.name === "ui").files, 2);
  assert.deepEqual(M.treeRows(tree, new Set(["src"])).map((r) => r.name), ["src", "README.md"]);
});

test("buildTree: no files -> no rows; a file at the root is a row at depth 0; the same input gives the same rows", () => {
  assert.deepEqual(M.treeRows(M.buildTree([]), new Set()), []);
  const one = M.treeRows(M.buildTree(M.withCounts(M.parseStatus("?? a.txt" + Z), new Map())), new Set());
  assert.deepEqual(one.map((r) => [r.type, r.depth, r.name]), [["file", 0, "a.txt"]]);
  assert.deepEqual(M.treeRows(M.buildTree(sample()), new Set()), M.treeRows(M.buildTree(sample()), new Set()));
});

test("totals: files, added and deleted of a repo (untracked files count as files, not lines)", () => {
  assert.deepEqual(M.totals(sample()), { files: 5, added: 20, deleted: 3 });
  assert.deepEqual(M.totals([]), { files: 0, added: 0, deleted: 0 });
});

// ---- graph --------------------------------------------------------------------------------------------------------
const U = "\x1f";
const L = (graph, h, ct, refs, subj) => `${graph}${U}${h}${U}${ct}${U}${refs}${U}${subj}`;
const GRAPH = [
  L("*   ", "m1", "1700000300", "HEAD -> main, origin/main, tag: v1.0", "merge feature"),
  "|\\  ",
  L("| * ", "f1", "1700000200", "feature", "feat: x"),
  L("* | ", "b1", "1700000100", "", "fix: y"),
  "|/  ",
  L("* ", "r0", "1700000000", "", "root"),
].join("\n");

test("parseGraph: commit rows carry hash, seconds, refs (HEAD, branch, remote, tag) and subject; link rows only draw lanes", () => {
  const g = M.parseGraph(GRAPH);
  assert.deepEqual(g.map((r) => r.type), ["commit", "link", "commit", "commit", "link", "commit"]);
  const m = g[0];
  assert.deepEqual([m.hash, m.time, m.subject], ["m1", 1700000300, "merge feature"]);
  assert.deepEqual(m.refs.map((r) => [r.name, r.kind]), [["main", "head"], ["origin/main", "remote"], ["v1.0", "tag"]]);
  assert.deepEqual(g[2].refs, [{ name: "feature", kind: "branch" }]);
  assert.deepEqual(g[3].refs, []);
});

test("parseGraph: lanes — the node column, the other lanes and the link glyphs per column", () => {
  const g = M.parseGraph(GRAPH);
  assert.equal(g[0].node, 0);
  assert.deepEqual(g[0].cells, [{ col: 0, ch: "*" }]);
  assert.deepEqual(g[1].cells, [{ col: 0, ch: "|" }, { col: 1, ch: "\\" }]);
  assert.equal(g[2].node, 1);
  assert.deepEqual(g[2].cells, [{ col: 0, ch: "|" }, { col: 1, ch: "*" }]);
  assert.equal(g[3].node, 0);
  assert.deepEqual(g[3].cells, [{ col: 0, ch: "*" }, { col: 1, ch: "|" }]);
  assert.deepEqual(g[4].cells, [{ col: 0, ch: "|" }, { col: 1, ch: "/" }]);
  assert.equal(M.graphWidth(g), 2, "the widest row: two columns");
});

test("parseGraph: a linear history is one column; empty text and a subject with the separator character stay safe; CRLF is fine", () => {
  const lin = M.parseGraph([L("* ", "a", "2", "", "one"), L("* ", "b", "1", "", "two")].join("\r\n"));
  assert.deepEqual(lin.map((r) => [r.hash, r.node]), [["a", 0], ["b", 0]]);
  assert.deepEqual(M.parseGraph(""), []);
  assert.deepEqual(M.parseGraph("\n\n"), []);
  const odd = M.parseGraph(L("* ", "c", "3", "", `s${U}t`));
  assert.equal(odd[0].subject, "s t", "the separator inside a subject is replaced by a space (nothing breaks)");
});

test("GRAPH_ARGS: last 30 commits, graph + decorate, no optional locks; the format uses the unit separator", () => {
  assert.equal(M.GRAPH_COMMITS, 30);
  const a = M.GRAPH_ARGS.join(" ");
  assert.match(a, /--no-optional-locks/);
  assert.match(a, /\blog\b.*--graph/);
  assert.match(a, /--decorate/);
  assert.match(a, /-n 30|--max-count=30|-30/);
  assert.match(a, /--format=%x1f%h%x1f%ct%x1f%D%x1f%s/);
  assert.ok(!/--color=always/.test(a));
});

// ---- RDD marks ----------------------------------------------------------------------------------------------------
test("rddMarks: a commit made up to the window BEFORE a consumed review record is marked; one made after it, or long before, is not", () => {
  const T = 1_700_000_000;
  const graph = M.parseGraph([
    L("* ", "late", String(T + 700), "", "after the record"),
    L("* ", "in2", String(T - 5), "", "same batch"),
    L("* ", "in1", String(T - 240), "", "same batch 2"),
    L("* ", "old", String(T - 3 * 3600), "", "hours before"),
  ].join("\n"));
  const marks = M.rddMarks(graph, [{ target: "sha256:t", lineage: "review-1", at: T * 1000 }]);
  assert.deepEqual([...marks.keys()].sort(), ["in1", "in2"]);
  assert.deepEqual(marks.get("in1"), { lineage: "review-1", target: "sha256:t", at: T * 1000 });
  assert.equal(marks.has("late"), false);
  assert.equal(marks.has("old"), false);
});

test("rddMarks: no records / no commits -> no marks; a bad record is ignored; the window is 10 minutes", () => {
  const g = M.parseGraph(L("* ", "a", "1000", "", "s"));
  assert.equal(M.rddMarks(g, []).size, 0);
  assert.equal(M.rddMarks([], [{ lineage: "x", at: 1 }]).size, 0);
  assert.equal(M.rddMarks(g, [{ lineage: "x" }, null, { lineage: "y", at: "nan" }]).size, 0);
  assert.equal(M.RDD_WINDOW_MS, 10 * 60 * 1000);
  assert.equal(M.rddMarks(g, [{ lineage: "x", at: 1000 * 1000 + M.RDD_WINDOW_MS }]).size, 1, "exactly at the end of the window: marked");
  assert.equal(M.rddMarks(g, [{ lineage: "x", at: 1000 * 1000 + M.RDD_WINDOW_MS + 1 }]).size, 0);
});

test("rddMarks (T9, S5): a record up to 60 s BEFORE the commit counts too (the record can be stamped just before the commit exists); 9 s before is marked, past 60 s is not", () => {
  const T = 1_700_000_000;
  const g = M.parseGraph(L("* ", "c", String(T), "", "s"));
  const rec = (dt) => [{ target: "sha256:t", lineage: "review-2", at: (T + dt) * 1000 }];
  assert.equal(M.RDD_BEFORE_MS, 60 * 1000);
  assert.deepEqual(M.rddMarks(g, rec(-9)).get("c"), { lineage: "review-2", target: "sha256:t", at: (T - 9) * 1000 }, "record 9 s before the commit: marked");
  assert.equal(M.rddMarks(g, rec(-60)).has("c"), true, "exactly 60 s before: marked");
  assert.equal(M.rddMarks(g, [{ lineage: "x", at: T * 1000 - M.RDD_BEFORE_MS - 1 }]).has("c"), false, "1 ms past 60 s before: not marked");
  assert.equal(M.rddMarks(g, rec(-600)).has("c"), false, "10 minutes before: not marked");
  assert.equal(M.rddMarks(g, rec(600)).has("c"), true, "10 minutes after: marked");
  assert.equal(M.rddMarks(g, [{ lineage: "x", at: T * 1000 + M.RDD_WINDOW_MS + 1 }]).has("c"), false, "past 10 minutes after: not marked");
});

test("rddMarks (T9, S5): the NEAREST record wins whether it is before or after the commit", () => {
  const T = 1_700_000_000;
  const g = M.parseGraph(L("* ", "c", String(T), "", "s"));
  const at = (dt, lineage) => ({ lineage, at: (T + dt) * 1000 });
  assert.equal(M.rddMarks(g, [at(30, "after"), at(-9, "before")]).get("c").lineage, "before", "9 s before beats 30 s after");
  assert.equal(M.rddMarks(g, [at(-40, "before"), at(5, "after")]).get("c").lineage, "after", "5 s after beats 40 s before");
  assert.equal(M.rddMarks(g, [at(-9, "x"), at(9, "y")]).get("c").lineage, "x", "a tie keeps the earlier record");
});

test("rddMarks: with several records the nearest one after the commit wins; link rows never get marks", () => {
  const g = M.parseGraph([L("* ", "a", "1000", "", "s"), "|/  "].join("\n"));
  const marks = M.rddMarks(g, [{ lineage: "far", at: 1000 * 1000 + 500_000 }, { lineage: "near", at: 1000 * 1000 + 1000 }]);
  assert.equal(marks.get("a").lineage, "near");
  assert.equal(marks.size, 1);
});

test("rddTip: says what the mark is and that the link is by time (the records carry no commit id)", () => {
  const tip = M.rddTip({ lineage: "review-1", at: Date.UTC(2026, 0, 2, 3, 4, 5) });
  assert.match(tip, /Revisión nativa consumida/);
  assert.match(tip, /review-1/);
  assert.match(tip, /por hora/);
});

test("parseReviewStatus: the active lineages of `gentle-ai review status`; clean / bad JSON -> none", () => {
  assert.deepEqual(M.parseReviewStatus(JSON.stringify({ status: "clean", entries: [] })), { open: 0, status: "clean", entries: [] });
  const r = M.parseReviewStatus(JSON.stringify({ status: "active", entries: [{ lineage: "review-9", state: "reviewing" }, { lineage: "review-8" }] }));
  assert.equal(r.open, 2);
  assert.deepEqual(r.entries, [{ lineage: "review-9", state: "reviewing" }, { lineage: "review-8", state: "" }]);
  assert.deepEqual(M.parseReviewStatus("not json"), { open: 0, status: "", entries: [] });
  assert.deepEqual(M.parseReviewStatus(""), { open: 0, status: "", entries: [] });
});

test("parseConsumptions: the node script's JSON -> sorted records; garbage -> []", () => {
  const out = JSON.stringify([{ target: "t2", lineage: "l2", at: 20 }, { target: "t1", lineage: "l1", at: 10 }, { nope: 1 }]);
  assert.deepEqual(M.parseConsumptions(out).map((x) => x.lineage), ["l1", "l2"]);
  assert.deepEqual(M.parseConsumptions("xx"), []);
  assert.deepEqual(M.parseConsumptions(""), []);
});

// ---- lazygit ------------------------------------------------------------------------------------------------------
test("resolveLazygit: first lazygit.exe of `where` (CRLF) else the bare name", () => {
  const where = "C:\\Users\\u\\AppData\\Local\\Microsoft\\WinGet\\Packages\\JesseDuffield.lazygit_x\\lazygit.exe\r\nD:\\other\\lazygit.exe\r\n";
  assert.equal(M.resolveLazygit(where), "C:\\Users\\u\\AppData\\Local\\Microsoft\\WinGet\\Packages\\JesseDuffield.lazygit_x\\lazygit.exe");
  assert.equal(M.resolveLazygit("/usr/bin/lazygit\n"), "/usr/bin/lazygit");
  assert.equal(M.resolveLazygit(""), null);
  assert.equal(M.resolveLazygit("INFO: Could not find files for the given pattern(s).\r\n"), null);
});

test("lazygitCommand: a new Herdr tab named after the repo, running lazygit on that repo (-p) with it as the folder", () => {
  const c = M.lazygitCommand({ repo: "C:/Proyectos/api", exe: "C:\\bin\\lazygit.exe" });
  assert.equal(c.name, "tab.new");
  assert.deepEqual(c.args, { name: "lazygit · api", argv: ["C:\\bin\\lazygit.exe", "-p", "C:/Proyectos/api"], folder: "C:/Proyectos/api" });
  assert.deepEqual(M.lazygitCommand({ repo: "/r/x/", exe: null }).args.argv, ["lazygit", "-p", "/r/x/"], "no resolved exe: the bare name (PATH)");
  assert.equal(M.lazygitCommand({ repo: "", exe: "lazygit" }), null, "no repo, no command");
});

test("parseWorktrees: `git worktree list --porcelain` -> roots, the main one first, bare/prunable ones left out", () => {
  const text = [
    "worktree C:/p/main", "HEAD aaa", "branch refs/heads/main", "",
    "worktree C:/p/.worktrees/feat", "HEAD bbb", "branch refs/heads/feat", "",
    "worktree C:/p/.bare", "bare", "",
    "worktree C:/p/.worktrees/gone", "HEAD ccc", "detached", "prunable gitdir file points to non-existent location", "",
  ].join("\n");
  assert.deepEqual(M.parseWorktrees(text), [{ root: "C:/p/main", branch: "main" }, { root: "C:/p/.worktrees/feat", branch: "feat" }]);
  assert.deepEqual(M.parseWorktrees(""), []);
});

test("parseBranch / parseStatus: the `## ` header of `status -b -z` gives branch, ahead and behind and is never a file row", () => {
  const out = ["## main...origin/main [ahead 2, behind 1]", " M a.js", ""].join(Z);
  assert.deepEqual(M.parseBranch(out), { branch: "main", ahead: 2, behind: 1 });
  assert.deepEqual(M.parseStatus(out).map((f) => f.path), ["a.js"]);
  assert.deepEqual(M.parseBranch("## feat/x" + Z), { branch: "feat/x", ahead: 0, behind: 0 });
  assert.deepEqual(M.parseBranch("## No commits yet on main" + Z), { branch: "main", ahead: 0, behind: 0 });
  assert.deepEqual(M.parseBranch("## HEAD (no branch)" + Z), { branch: "", ahead: 0, behind: 0 });
  assert.deepEqual(M.parseBranch(""), { branch: "", ahead: 0, behind: 0 });
});
