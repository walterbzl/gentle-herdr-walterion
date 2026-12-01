// S15 (session-first tracking): what the focused session points at: the files it edited / read and the ODD documents it names.
// Run:  node --test flujo/tests/trabajo/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const mod = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "mods", "es-inspector", "trabajo");
const R = await import(pathToFileURL(path.join(mod, "sesionrefs.js")).href);

const call = (name, args) => ({ message: { role: "assistant", content: [{ type: "toolCall", id: `${name}1`, name, arguments: args }] } });
const HOME = "C:/Users/W";

test("resolvePath: ~ is the home folder, relative is under the session's folder, .. and . are resolved, backslashes become slashes", () => {
  assert.equal(R.resolvePath("~/.config/herdr-app/odd", "C:/Users/W", HOME), "C:/Users/W/.config/herdr-app/odd");
  assert.equal(R.resolvePath("odd/tasks/x.md", "C:/Users/W", HOME), "C:/Users/W/odd/tasks/x.md");
  assert.equal(R.resolvePath("C:\\Users\\W\\Desktop\\a\\..\\b\\.\\c.txt", "", HOME), "C:/Users/W/Desktop/b/c.txt");
  assert.equal(R.resolvePath("rel.txt", "", HOME), "", "no folder to resolve against");
  assert.equal(R.resolvePath("", "C:/x", HOME), "");
});

test("oddRefs: absolute, ~ and relative references, with and without the document; a command that only enters the folder", () => {
  assert.deepEqual(R.oddRefs("Spec: odd/tasks/gentle-unico.md, T1 + T2"), [{ prefix: "", file: "gentle-unico.md" }]);
  assert.deepEqual(R.oddRefs("cd ~/.config/herdr-app/odd/tasks && echo hi"), [{ prefix: "~/.config/herdr-app/", file: "" }]);
  assert.deepEqual(R.oddRefs("C:\\Users\\W\\.config\\herdr-app\\odd\\tasks\\gentle-unico.md"), [{ prefix: "C:\\Users\\W\\.config\\herdr-app\\", file: "gentle-unico.md" }]);
  assert.deepEqual(R.oddRefs("nothing here"), []);
});

test("sessionRefs: edited and read paths (resolved), the newest edit last; ODD documents from commands, edits and launch prompts", () => {
  const entries = [
    call("Read", { path: "src/a.js" }),
    call("Edit", { path: "~/.config/herdr-app/odd/tasks/gentle-unico.md", edits: [] }),
    call("Write", { file_path: "C:\\Users\\W\\Desktop\\repo\\x.md", content: "hi" }),
    call("Edit", { path: "~/.config/herdr-app/odd/tasks/gentle-unico.md" }),
    call("Bash", { command: "cd ~/.config/herdr-app/odd/tasks && ls" }),
    { message: { role: "user", content: "ignored" } },
  ];
  const r = R.sessionRefs({ entries, texts: ["Spec: odd/tasks/revision-bugs.md, T13"], cwd: "C:/Users/W", home: HOME });
  assert.deepEqual(r.edited, ["C:/Users/W/Desktop/repo/x.md", "C:/Users/W/.config/herdr-app/odd/tasks/gentle-unico.md"]);
  assert.deepEqual(r.read, ["C:/Users/W/src/a.js"]);
  assert.ok(r.odd.some((o) => o.dir === "C:/Users/W/.config/herdr-app" && o.file === "gentle-unico.md"));
  assert.ok(r.odd.some((o) => o.dir === "" && o.file === "revision-bugs.md"), "a launch prompt names it relative");
  assert.equal(R.preferredDoc({ ...r, launches: [], counts: { "gentle-unico.md": 5, "revision-bugs.md": 1 } }), "gentle-unico.md", "the document named most often wins over the last one");
  assert.equal(R.preferredDoc({ ...r, launches: [], counts: {} }), "revision-bugs.md", "a tie goes to the last one named");
  assert.equal(R.preferredDoc(r), "revision-bugs.md", "S15b: the document of the most recent subagent launch (here the live prompt) wins over mention counts");
  assert.equal(r.counts["gentle-unico.md"], 2, "the two edits");
  assert.equal(R.preferredDoc({ odd: [] }), "");
});

test("oddCandidates: absolute prefixes first; for relative references the session's folder, then the folders of the touched files (nearest first)", () => {
  const refs = { odd: [{ dir: "C:/Users/W/.config/herdr-app", file: "g.md" }, { dir: "", file: "r.md" }], edited: ["C:/Users/W/Desktop/repo/src/x.js"], read: [] };
  const c = R.oddCandidates(refs, { cwd: "C:/Users/W" });
  assert.equal(c[0], "C:/Users/W/.config/herdr-app");
  assert.equal(c[1], "C:/Users/W");
  assert.ok(c.indexOf("C:/Users/W/Desktop/repo/src") < c.indexOf("C:/Users/W/Desktop/repo"));
  assert.equal(c.filter((x) => x.toLowerCase() === "c:/users/w").length, 1, "no repeats");
  assert.deepEqual(R.oddCandidates({ odd: [{ dir: "C:/a", file: "x.md" }], edited: [], read: [] }, { cwd: "C:/Users/W" }), ["C:/a"], "only absolute: no guessing");
});

test("ancestors / dirname: nearest first, bounded, the drive root is not a candidate", () => {
  assert.deepEqual(R.ancestors("C:/a/b/c", 10), ["C:/a/b/c", "C:/a/b", "C:/a"]);
  assert.deepEqual(R.ancestors("C:/a/b/c", 2), ["C:/a/b/c", "C:/a/b"]);
  assert.equal(R.dirname("C:\\a\\b\\f.txt"), "C:/a/b");
});

test("preferredDoc (S15b): the document of the session's most recent subagent launch; edits and reads do not count as launches; without launches the most-named document", () => {
  const launch = (spec) => call("subagent", { agent: "worker", task: `Spec: odd/tasks/${spec}, T3
## Allowed edit surfaces
- a/**` });
  const entries = [launch("flujo-agentes.md"), call("Edit", { path: "~/.config/herdr-app/odd/tasks/flujo-agentes.md" }), launch("gentle-unico.md"), call("Edit", { path: "~/.config/herdr-app/odd/tasks/flujo-agentes.md" }), call("Edit", { path: "~/.config/herdr-app/odd/tasks/flujo-agentes.md" })];
  const r = R.sessionRefs({ entries, cwd: "C:/Users/W", home: HOME });
  assert.deepEqual(r.launches, ["flujo-agentes.md", "gentle-unico.md"]);
  assert.equal(R.preferredDoc(r), "gentle-unico.md", "launched last, though flujo-agentes was edited and named more");
  const relaunch = R.sessionRefs({ entries: [...entries, launch("flujo-agentes.md")], cwd: "C:/Users/W", home: HOME });
  assert.equal(R.preferredDoc(relaunch), "flujo-agentes.md", "a repeated launch moves it to the end");
  const edits = R.sessionRefs({ entries: [call("Edit", { path: "~/.config/herdr-app/odd/tasks/a.md" }), call("Edit", { path: "~/.config/herdr-app/odd/tasks/a.md" }), call("Edit", { path: "~/.config/herdr-app/odd/tasks/b.md" })], cwd: "C:/Users/W", home: HOME });
  assert.deepEqual(edits.launches, []);
  assert.equal(R.preferredDoc(edits), "a.md", "no launches: the most named, as before");
});

test("oddCandidates (S15b): for a relative reference the session's worktree roots and the sub-folders of its cwd (a `main/` worktree layout) are candidates too, right after the cwd", () => {
  const refs = { odd: [{ dir: "", file: "r.md" }], edited: [], read: [] };
  const c = R.oddCandidates(refs, { cwd: "C:/P/Proj", extra: ["C:/P/Proj/main", "C:/P/Proj/wt/feat", "C:/P/Proj"] });
  assert.deepEqual(c, ["C:/P/Proj", "C:/P/Proj/main", "C:/P/Proj/wt/feat"]);
  assert.deepEqual(R.oddCandidates({ odd: [{ dir: "C:/a", file: "x.md" }], edited: [], read: [] }, { cwd: "C:/P/Proj", extra: ["C:/P/Proj/main"] }), ["C:/a"], "absolute references never guess");
});
