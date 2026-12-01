// gentle-unico T5: behaviour of the Cambios tab (mods/es-inspector/cambios-tab.js) under node with the host stubbed: when it reads (never while
// hidden, paced by the session's feed, no timer), what it lists (repos and worktrees), no lazygit button (S25), folding and drawing every state.
// Run:  node --test flujo/tests/cambios/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector");
installHostStubs();

const Z = "\0";
const calls = [];
const runs = [];
const world = { worktrees: (root) => `worktree ${root}\nHEAD a\nbranch refs/heads/main\n\n`, where: { code: 0, stdout: "C:\\w\\lazygit.exe\r\n", stderr: "" } };
const exec = async (cmd, args, o = {}) => {
  calls.push({ cmd, args, cwd: o.cwd });
  if (cmd === "git") {
    if (args.includes("status")) return { code: 0, stdout: ["## main...origin/main [ahead 1]", " M src/a.js", "?? n.txt", ""].join(Z), stderr: "" };
    if (args.includes("diff")) return { code: 0, stdout: ["2\t1\tsrc/a.js", ""].join(Z), stderr: "" };
    if (args.includes("--git-common-dir")) return { code: 0, stdout: ".git\n", stderr: "" };
    if (args.includes("rev-parse")) return { code: 0, stdout: "abc1234\n", stderr: "" };
    if (args.includes("for-each-ref")) return { code: 0, stdout: "abc1234\n", stderr: "" };
    if (args.includes("worktree")) return { code: 0, stdout: world.worktrees(o.cwd), stderr: "" };
    if (args.includes("log")) return { code: 0, stdout: "* \x1fabc1234\x1f1700000000\x1fHEAD -> main\x1fone", stderr: "" };
  }
  if (cmd === "where.exe" || cmd === "which") return world.where;
  if (cmd === "node") return { code: 0, stdout: JSON.stringify([{ target: "t", lineage: "review-1", at: 1700000000 * 1000 + 1000 }]), stderr: "" };
  if (cmd === "gentle-ai") return { code: 0, stdout: JSON.stringify({ status: "clean", entries: [] }), stderr: "" };
  return { code: 1, stdout: "", stderr: "x" };
};
globalThis.__host = { checking: () => false, appHome: () => "C:/home/herdr", home: () => "C:/Users/u", theme: () => ({}), fonts: () => [], agents: () => [], terminals: () => [], panes: () => [], spaces: () => [], focused: () => null, layout: () => null, shared: () => undefined, exec, run: (name, args) => runs.push([name, args]) };
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

const { CambiosTab, MIN_GAP, IDLE_MS } = await import(pathToFileURL(path.join(mod, "cambios-tab.js")).href);
const { tokens } = await import(pathToFileURL(path.join(mod, "tokens.js")).href);

const pending = [];
const mkcx = () => {
  const cx = { notified: 0, timers: [], notify() { cx.notified++; }, spawn(f) { pending.push(f(cx)); }, timer: { after(ms, f) { cx.timers.push([ms, f]); } } };
  return cx;
};
const settle = async () => { while (pending.length) await pending.shift(); };
const statusCalls = () => calls.filter((c) => c.cmd === "git" && c.args.includes("status")).length;
const feed = (root, updatedAt) => ({ updatedAt, changes: { worktrees: [{ root }], summary: { files: 2 } } });

test("without a project it lists the worktrees of the session's own snapshot; the first update reads once, the load is quiet (no notify while drawing)", async () => {
  calls.length = 0;
  const t = new CambiosTab();
  const cx = mkcx();
  assert.equal(t.badge(), null, "nothing read yet: main.js shows the session's own count");
  t.update(cx, feed("C:/p/api", "u1"));
  await settle();
  assert.equal(statusCalls(), 1);
  assert.deepEqual(t.cd.sections.map((s) => [s.title, s.root]), [["api", "C:/p/api"]]);
  const r = t.cd.data.get("C:/p/api");
  assert.deepEqual(r.files.map((f) => f.path), ["src/a.js", "n.txt"]);
  assert.deepEqual(t.badge(), ["2", null]);
  assert.ok(calls.every((c) => ["git", "where.exe", "which", "node", "gentle-ai"].includes(c.cmd)));
  assert.deepEqual(cx.timers, [], "no timer: nothing polls");
});

test("pacing: the same feed update, or a newer one inside MIN_GAP, reads nothing; a newer one after MIN_GAP reads again; ↻ always", async () => {
  calls.length = 0;
  const t = new CambiosTab();
  const cx = mkcx();
  t.update(cx, feed("C:/p/api", "u1"));
  await settle();
  const base = statusCalls();
  t.update(cx, feed("C:/p/api", "u1")); await settle();
  t.update(cx, feed("C:/p/api", "u2")); await settle();
  assert.equal(statusCalls(), base, "same signature / too soon: no read");
  t.cd.at -= MIN_GAP + 1;
  t.update(cx, feed("C:/p/api", "u2")); await settle();
  assert.equal(statusCalls(), base + 1, "newer feed after MIN_GAP: one read");
  t.update(cx, feed("C:/p/api", "u2")); await settle();
  assert.equal(statusCalls(), base + 1, "and the signature is remembered");
  t.command("refresh", cx); await settle();
  assert.equal(statusCalls(), base + 2, "the refresh command reads again");
});

test("a feed-less session reloads only after IDLE_MS; hiding the tab and showing it again after MIN_GAP reloads once", async () => {
  calls.length = 0;
  const t = new CambiosTab();
  const cx = mkcx();
  const nofeed = { changes: { worktrees: [{ root: "C:/p/api" }] } };
  t.update(cx, nofeed); await settle();
  const base = statusCalls();
  t.update(cx, nofeed); await settle();
  assert.equal(statusCalls(), base);
  t.cd.at -= IDLE_MS + 1;
  t.update(cx, nofeed); await settle();
  assert.equal(statusCalls(), base + 1);
  t.leave();
  t.cd.at -= MIN_GAP + 1;
  t.update(cx, nofeed); await settle();
  assert.equal(statusCalls(), base + 2, "shown again after a while: look again");
  t.update(cx, nofeed); await settle();
  assert.equal(statusCalls(), base + 2, "…once");
});

test("a project with several repos lists each one, and each linked worktree under its repo (capped); duplicates are one section", async () => {
  calls.length = 0;
  world.worktrees = (root) => (root === "C:/p/backend"
    ? `worktree ${root}\nHEAD a\nbranch refs/heads/main\n\nworktree ${root}/.worktrees/feat\nHEAD b\nbranch refs/heads/feat\n\nworktree ${root}\nHEAD a\n\n`
    : `worktree ${root}\nHEAD a\nbranch refs/heads/main\n\n`);
  try {
    const t = new CambiosTab();
    t.root = "";
    t.feedRoots = ["C:/p/backend", "C:/p/frontend"];
    t.feedKey = "x";
    const cx = mkcx();
    t.update(cx, { updatedAt: "u", changes: { worktrees: [{ root: "C:/p/backend" }, { root: "C:/p/frontend" }] } });
    await settle();
    assert.deepEqual(t.cd.sections.map((s) => [s.title, s.root, s.branch]), [["backend", "C:/p/backend", "main"], ["backend · feat", "C:/p/backend/.worktrees/feat", "feat"], ["frontend", "C:/p/frontend", "main"]]);
    assert.equal(statusCalls(), 3);
  } finally { world.worktrees = (root) => `worktree ${root}\nHEAD a\nbranch refs/heads/main\n\n`; }
});

test("S25: no lazygit anywhere in Cambios: no button, no handler, no executable lookup; the footer reads «Solo lectura · ✓ revisión consumida»", async () => {
  runs.length = 0;
  calls.length = 0;
  const t = new CambiosTab();
  const cx = mkcx();
  t.update(cx, feed("C:/p/api", "u1"));
  await settle();
  assert.equal(typeof t.openLazygit, "undefined");
  assert.equal(t.lazygit, undefined, "nothing resolves the executable while loading");
  assert.ok(!calls.some((c) => c.cmd === "where.exe" || c.cmd === "which"), "no `where lazygit`");
  t.command("lazygit", cx);
  assert.deepEqual(runs, [], "the old command does nothing");
  assert.ok(t.render(cx));
  const src = fs.readFileSync(path.join(mod, "cambios-tab.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/lazygit/i.test(src), "no lazygit in the tab's code");
  assert.ok(src.includes('"Solo lectura · ✓ revisión consumida"'));
  assert.ok(!src.includes("stage y commit en lazygit"));
  assert.match(src, /"Ver diferencias"/, "Ver diferencias stays");
});

test("folding: a folder, a section and the graph fold per repository; folded state survives a reload", async () => {
  const t = new CambiosTab();
  const cx = mkcx();
  assert.equal(t.folded("C:/p/api", "src"), false);
  t.toggle("C:/p/api", "src", cx);
  assert.equal(t.folded("C:/p/api", "src"), true);
  assert.equal(t.folded("C:/p/web", "src"), false, "per repository");
  t.toggle("C:/p/api", "~graph", cx);
  t.toggle("C:/p/api", "src", cx);
  assert.equal(t.folded("C:/p/api", "src"), false);
  assert.equal(t.folded("C:/p/api", "~graph"), true);
  t.update(cx, feed("C:/p/api", "u")); await settle();
  assert.equal(t.folded("C:/p/api", "~graph"), true);
  assert.ok(cx.notified >= 3);
});

test("the panel draws every state under the stubbed host: no project, loading, loaded (tree + graph + marks), clean, error, no repos", async () => {
  const c = tokens();
  const view = { openDiff() {}, reveal: null };
  const t = new CambiosTab();
  assert.ok(t.panel(c, mkcx(), view), "no project, nothing loaded");
  t.cd = { loading: t.gen, at: 0, sections: [], data: new Map(), warnings: [], error: null };
  assert.ok(t.panel(c, mkcx(), view), "loading");
  const cx = mkcx();
  t.update(cx, feed("C:/p/api", "u")); await settle();
  assert.ok(t.panel(c, cx, view), "loaded");
  const r = t.cd.data.get("C:/p/api");
  assert.equal(r.marks.size, 1, "the commit made 1 s before the review record is marked");
  t.toggle("C:/p/api", "src", cx);
  assert.ok(t.panel(c, cx, view), "a folder folded");
  t.toggle("C:/p/api", "~sec", cx);
  assert.ok(t.panel(c, cx, view), "the section folded");
  t.cd.data.set("C:/p/api", { ...r, files: [], totals: { files: 0, added: 0, deleted: 0 } });
  assert.ok(t.panel(c, cx, view), "clean");
  t.cd.data.set("C:/p/api", { ...r, error: "No es un repositorio git.", files: [], graph: [] });
  assert.ok(t.panel(c, cx, view), "error");
  t.cd = { ...t.cd, sections: [] };
  assert.ok(t.panel(c, cx, view), "no repos");
  t.cd = { ...t.cd, error: "boom" };
  assert.ok(t.panel(c, cx, view), "load error");
});

test("static: Cambios imports no flow code, has no timer or watcher, launches nothing (no run()), and writes nothing", () => {
  const src = fs.readFileSync(path.join(mod, "cambios-tab.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/flow\.js|ORQ|AGENTE_/.test(src));
  assert.ok(!/timer\.every|setInterval|watchFolder/.test(src));
  assert.equal((src.match(/\brun\(/g) ?? []).length, 0, "no run(): the tab launches nothing");
  assert.ok(!/writeFile|unlink|rmdir|mkdir/.test(src));
  const git = fs.readFileSync(path.join(mod, "cambios", "git.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/^\s*import .* from "(?!\.\/modelo\.js)/m.test(git), "git.js imports only modelo.js (it runs under node)");
});
