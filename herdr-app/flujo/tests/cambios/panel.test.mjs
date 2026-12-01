// gentle-unico T10b (S5, S14, L15): the Cambios tab as the side panel of the mockup, with the host stubbed: `new CambiosTab(host)`, render(cx),
// count() (the badge), the worker filter chip fed by shared("es-inspector.seleccion") and cleared with ×, the stash count (a plain line since S25), worker attribution through the launch records, and no git writes (no commit box, no Stage all / Unstage all).
// Run:  node --test flujo/tests/cambios/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector");
installHostStubs();

const Z = "\0";
const calls = [];
const runs = [];
const store = {};
const writes = [];
const world = {
  stash: "stash@{0}: WIP on main: abc one\nstash@{1}: On x: two\n",
  worktrees: (root) => `worktree ${root}\nHEAD a\nbranch refs/heads/main\n\nworktree ${root}/.worktrees/worker-3\nHEAD b\nbranch refs/heads/feat/T18-pedidos\n\n`,
};
const exec = async (cmd, args, o = {}) => {
  calls.push({ cmd, args, cwd: o.cwd });
  if (cmd === "git") {
    if (args.includes("status")) return { code: 0, stdout: [/worktrees/.test(String(o.cwd)) ? "## feat/T18-pedidos" : "## main", "M  src/staged.js", " M src/api/ctl.js", "?? notes.txt", ""].join(Z), stderr: "" };
    if (args.includes("diff")) return { code: 0, stdout: ["2\t1\tsrc/staged.js", "4\t0\tsrc/api/ctl.js", ""].join(Z), stderr: "" };
    if (args.includes("--git-common-dir")) return { code: 0, stdout: ".git\n", stderr: "" };
    if (args.includes("rev-parse")) return { code: 0, stdout: "abc1234\n", stderr: "" };
    if (args.includes("for-each-ref")) return { code: 0, stdout: "abc1234\n", stderr: "" };
    if (args.includes("worktree")) return { code: 0, stdout: world.worktrees(o.cwd), stderr: "" };
    if (args.includes("stash")) return { code: 0, stdout: world.stash, stderr: "" };
    if (args.includes("log")) return { code: 0, stdout: "* \x1fabc1234\x1f1700000000\x1fHEAD -> main\x1fone", stderr: "" };
  }
  if (cmd === "where.exe" || cmd === "which") return { code: 0, stdout: "C:\\w\\lazygit.exe\r\n", stderr: "" };
  if (cmd === "node") return { code: 0, stdout: "[]", stderr: "" };
  if (cmd === "gentle-ai") return { code: 0, stdout: JSON.stringify({ status: "clean", entries: [] }), stderr: "" };
  return { code: 1, stdout: "", stderr: "x" };
};
globalThis.__host = {
  checking: () => false, appHome: () => "C:/home/herdr", home: () => "C:/Users/u", theme: () => ({}), fonts: () => [], agents: () => [], terminals: () => [], panes: () => [], spaces: () => [], focused: () => null, layout: () => null,
  shared: (k) => store[k], setShared: (k, v) => { store[k] = v; }, exec, run: (name, args) => runs.push([name, args]),
  writeTextFile: (...a) => writes.push(a),
};
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

const { CambiosTab } = await import(pathToFileURL(path.join(mod, "cambios-tab.js")).href);
const { tokens } = await import(pathToFileURL(path.join(mod, "tokens.js")).href);

const pending = [];
const mkcx = () => {
  const cx = { notified: 0, timers: [], notify() { cx.notified++; }, spawn(f) { pending.push(f(cx)); }, timer: { after(ms, f) { cx.timers.push([ms, f]); } } };
  return cx;
};
const settle = async () => { while (pending.length) await pending.shift(); };
const feed = (root, extra = {}) => ({ updatedAt: "u", changes: { worktrees: [{ root }] }, ...extra });
const loaded = async (host, f = feed("C:/p/api")) => {
  const t = new CambiosTab(host);
  const cx = mkcx();
  t.update(cx, f);
  await settle();
  return { t, cx };
};

test("the host contract: constructor(host), render(cx) draws, count() is the changed files of every listed tree (0 before anything is read)", async () => {
  const host = { view: { openDiff() {} }, feed: () => feed("C:/p/api") };
  const t = new CambiosTab(host);
  assert.equal(t.count(), 0);
  const cx = mkcx();
  assert.ok(t.render(cx), "renders with no data");
  await settle();
  assert.equal(t.count(), 6, "3 files in the main tree + 3 in the worker-3 worktree");
  assert.ok(t.render(cx), "renders loaded");
  assert.deepEqual(t.badge(), ["6", null], "the old badge keeps working");
  assert.ok(new CambiosTab().render, "main.js still builds it without a host");
});

test("model: STAGED then UNSTAGED per tree, empty sections kept; untracked sits in UNSTAGED with its own tag", async () => {
  const { t } = await loaded({});
  const m = t.model();
  const main = m.repos[0].main;
  assert.deepEqual(main.sections.map((s) => [s.id, s.count]), [["staged", 1], ["unstaged", 2]]);
  const un = main.sections[1].groups.flatMap((g) => g.files);
  assert.deepEqual(un.map((f) => [f.path, f.untracked]).sort(), [["notes.txt", true], ["src/api/ctl.js", false]]);
  const wtId = m.repos[0].linked[0];
  assert.equal(wtId.sections.length, 2, "both sections even when a tree has nothing staged");
  t.cd.data.set("C:/p/api", { ...t.cd.data.get("C:/p/api"), files: [] });
  assert.deepEqual(t.model().repos[0].main.sections.map((s) => s.count), [0, 0], "a clean tree still lists STAGED 0 and UNSTAGED 0");
});

test("model: the repo row, the main branch row and each linked worktree with its worker (exact: the worker-N folder)", async () => {
  const { t } = await loaded({});
  const g = t.model().repos[0];
  assert.equal(g.name, "api");
  assert.equal(g.main.branch, "main");
  assert.equal(g.main.worker, null);
  assert.equal(g.main.files, 3);
  assert.deepEqual([g.linked[0].branch, g.linked[0].worker, g.linked[0].files], ["feat/T18-pedidos", "worker-3", 3]);
});

test("worker attribution through the launch records of the session's agent dir: a record whose cwd is the worktree names the worker", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t10b-"));
  const prev = world.worktrees;
  try {
    fs.mkdirSync(path.join(dir, "gentle-agents", "tasks"), { recursive: true });
    fs.writeFileSync(path.join(dir, "gentle-agents", "tasks", "mwvtw7nh-1.json"), JSON.stringify({ task: { cwd: "C:/p/api/.worktrees/qa", label: "worker-8 · QA", agent: "worker" } }));
    world.worktrees = (root) => `worktree ${root}\nHEAD a\nbranch refs/heads/main\n\nworktree ${root}/.worktrees/qa\nHEAD b\nbranch refs/heads/qa\n\n`;
    const { t } = await loaded({}, feed("C:/p/api", { identity: { agentDir: dir.replace(/\\/g, "/") } }));
    const g = t.model().repos[0];
    assert.equal(g.linked[0].worker, "worker-8");
    assert.equal(g.main.worker, null);
  } finally { world.worktrees = prev; fs.rmSync(dir, { recursive: true, force: true }); }
});

test("worker filter: a selection in shared('es-inspector.seleccion') keeps only that worker's tree and shows the chip; × clears the shared key", async () => {
  for (const k of Object.keys(store)) delete store[k];
  const host = { shared: (k) => store[k], setShared: (k, v) => { store[k] = v; } };
  const { t, cx } = await loaded(host);
  assert.equal(t.model().selection, null);
  assert.equal(t.model().repos[0].main.show, true);
  store["es-inspector.seleccion"] = { worker: "worker-3", branch: "feat/T18-pedidos", task: "T18" };
  const m = t.model();
  assert.equal(m.selection.worker, "worker-3");
  assert.equal(m.repos[0].main.show, false, "the shared main tree is not the worker's");
  assert.equal(m.repos[0].linked.length, 1);
  assert.equal(m.repos[0].linked[0].open, true, "the selected worker's tree is shown open");
  assert.ok(t.render(cx));
  t.clearSeleccion(cx);
  assert.equal(store["es-inspector.seleccion"], null);
  assert.equal(t.model().selection, null);
  assert.equal(t.model().repos[0].main.show, true);
  assert.ok(cx.notified > 0);
});

test("worker filter: a selected worker with no attributable tree leaves the chip and an explanatory empty state, never the whole list", async () => {
  const host = { shared: () => ({ worker: "worker-9" }), setShared() {} };
  const { t } = await loaded(host);
  const m = t.model();
  assert.equal(m.selection.worker, "worker-9");
  assert.equal(m.repos.length, 0);
  assert.equal(m.filteredOut, true);
  assert.ok(t.render(mkcx()));
});

test("stash count: `git stash list` read-only per tree; it is a plain line (S25: nothing opens lazygit any more)", async () => {
  runs.length = 0;
  const { t, cx } = await loaded({});
  assert.equal(t.cd.data.get("C:/p/api").stashes, 2);
  assert.equal(t.model().repos[0].main.stashes, 2);
  const stash = calls.filter((c) => c.cmd === "git" && c.args.includes("stash"));
  assert.ok(stash.length >= 1 && stash.every((c) => c.args.at(-1) === "list" && c.args.at(-2) === "stash"));
  assert.equal(typeof t.openLazygit, "undefined", "no lazygit handler");
  assert.ok(t.render(cx), "the stash line draws");
  const src = fs.readFileSync(path.join(mod, "cambios-tab.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(src.includes("Stashes (${n})"));
  assert.ok(!/Ver stashes/.test(src));
  assert.deepEqual(runs, []);
});

test("L15 + S25: the panel never writes to git: no commit box, no Stage all / Unstage all, no write call, and it launches nothing (no lazygit)", async () => {
  const src = fs.readFileSync(path.join(mod, "cambios-tab.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/Write it|Amend|Generate message|Summary|Stage all|Unstage all/.test(src), "no commit box and no stage buttons");
  assert.ok(!/"(add|commit|reset|checkout|restore|push|apply|pop|drop)"/.test(src));
  assert.equal((src.match(/\brun\(/g) ?? []).length, 0, "no run(): the tab launches nothing");
  assert.ok(!/writeFile|writeTextFile|unlink|rmdir|mkdir/.test(src));
  writes.length = 0;
  const { t, cx } = await loaded({});
  t.render(cx);
  assert.deepEqual(writes, []);
  const git = calls.filter((c) => c.cmd === "git");
  assert.ok(git.every((c) => !c.args.some((a) => ["add", "commit", "reset", "checkout", "restore", "push", "apply", "pop", "drop"].includes(a))));
});
