// gentle-unico T26 / S26: Cambios with its PRs and Issues sub-tabs (cambios-tab.js + github-tab.js) under node with the host stubbed and a fake GitHub client:
// the sub-tab row, counts, which project's repos are read, the cache-friendly refresh, read-only drawing, and the strip / keys staying as they were.
// Run:  node --test flujo/tests/github/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..", "..", "..");
const mod = path.join(root, "mods", "es-inspector");
installHostStubs();
const Z = "\0";
const exec = async (cmd, args) => {
  if (cmd === "git" && args.includes("status")) return { code: 0, stdout: ["## main", " M a.js", ""].join(Z), stderr: "" };
  if (cmd === "git" && args.includes("diff")) return { code: 0, stdout: "1\t0\ta.js" + Z, stderr: "" };
  if (cmd === "git" && args.includes("worktree")) return { code: 0, stdout: "worktree C:/p/api\nHEAD a\nbranch refs/heads/main\n\n", stderr: "" };
  if (cmd === "git" && args.includes("--git-common-dir")) return { code: 0, stdout: ".git\n", stderr: "" };
  return { code: 1, stdout: "", stderr: "x" };
};
const runs = [];
globalThis.__host = { checking: () => false, appHome: () => "C:/home/herdr", home: () => "C:/Users/u", theme: () => ({}), fonts: () => [], agents: () => [], terminals: () => [], panes: () => [], spaces: () => [], focused: () => null, layout: () => null, shared: () => undefined, exec, run: (n, a) => runs.push([n, a]), openOverlay: (s) => { runs.push(["overlay", s]); return "ov1"; } };
globalThis.localStorage = { getItem: () => null, setItem: () => {} };

const { CambiosTab, SUBS } = await import(pathToFileURL(path.join(mod, "cambios-tab.js")).href);
const { tokens } = await import(pathToFileURL(path.join(mod, "tokens.js")).href);
const M = await import(pathToFileURL(path.join(mod, "github", "modelo.js")).href);

const pending = [];
const mkcx = () => ({ notified: 0, notify() { this.notified++; }, spawn(f) { pending.push(f(this)); }, timer: { after() {} } });
const settle = async () => { while (pending.length) await pending.shift(); };

const repoA = { slug: "acme/api", owner: "acme", repo: "api", name: "api", roots: ["C:/p/api"] };
const item = (kind, n, o = {}) => (kind === "pr" ? M.normPr({ number: n, title: `pr ${n}`, author: { login: "ana" }, headRefName: "f", baseRefName: "main", updatedAt: "2026-01-01T00:00:00Z", url: `u${n}` }, repoA) : M.normIssue({ number: n, title: `is ${n}`, author: { login: "bo" }, updatedAt: "2026-01-01T00:00:00Z", url: `u${n}`, ...o }, repoA));
const fakeClient = (log, data = {}) => ({
  reposOf: async (roots) => { log.push(["reposOf", roots.map((r) => r.root)]); return { repos: data.repos ?? [repoA], unavailable: data.unavailable ?? [] }; },
  me: async () => "ana",
  listAll: async (kind, repos, opts) => { log.push(["listAll", kind, repos.map((r) => r.slug), Boolean(opts?.force)]); return repos.map((repo) => ({ repo, result: data[kind] ?? { ok: true, items: kind === "pr" ? [item("pr", 1), item("pr", 2)] : [item("issue", 7)], at: 1 } })); },
});

test("the sub-tabs are Cambios | PRs | Issues; Cambios is the default and keeps its own count (the strip's badge)", async () => {
  assert.deepEqual(SUBS.map((s) => s.id), ["changes", "prs", "issues"]);
  const log = [];
  const t = new CambiosTab({ client: fakeClient(log) });
  assert.equal(t.sub, "changes");
  assert.equal(t.count(), 0, "the badge is the changed files, not PRs or issues");
  t.root = "C:/p/api";
  const cx = mkcx();
  assert.ok(t.panel(tokens(), cx, t.hostView()));
  await settle();
  assert.equal(t.prs.count(), 2);
  assert.equal(t.issues.count(), 1);
  assert.equal(t.count(), 0, "still the changes count after PRs / Issues loaded");
});

test("a sub-tab draws without throwing in every state: reading, loaded, filtered to nothing, unavailable repo, empty", async () => {
  const log = [];
  const data = { unavailable: [{ name: "old", reason: "el remoto gitlab.com no es GitHub" }], issue: { ok: false, reason: "gh sin sesión (gh auth login)", at: 1 } };
  const t = new CambiosTab({ client: fakeClient(log, data) });
  t.root = "C:/p/api";
  const cx = mkcx();
  for (const sub of SUBS.map((s) => s.id)) { t.setSub(sub, cx); assert.ok(t.panel(tokens(), cx, t.hostView()), `reading ${sub}`); }
  await settle();
  for (const sub of SUBS.map((s) => s.id)) { t.setSub(sub, cx); assert.ok(t.panel(tokens(), cx, t.hostView()), `loaded ${sub}`); }
  assert.deepEqual(t.issues.gd.failed, [{ name: "acme/api", reason: "gh sin sesión (gh auth login)" }], "a failure is one calm entry, not a throw");
  assert.equal(t.issues.count(), 0);
  t.prs.filter = { value: () => "zzz" };
  t.setSub("prs", cx);
  assert.ok(t.panel(tokens(), cx, t.hostView()));
  assert.deepEqual(t.prs.model().secs.map((s) => s.items.length), [0, 0]);
});

test("PRs sections: the active account's PRs are «Míos», the rest «Abiertos»; Issues: «Asignados a mí» / «Abiertos»", async () => {
  const t = new CambiosTab({ client: fakeClient([], { issue: { ok: true, items: [item("issue", 7, { assignees: [{ login: "ana" }] }), item("issue", 8)], at: 1 } }) });
  t.root = "C:/p/api";
  t.panel(tokens(), mkcx(), t.hostView());
  await settle();
  const p = t.prs.model();
  assert.deepEqual(p.secs.map((s) => [s.title, s.items.map((i) => i.number)]), [["Míos", [2, 1]], ["Abiertos", []]]);
  const i = t.issues.model();
  assert.deepEqual(i.secs.map((s) => [s.title, s.items.map((x) => x.number)]), [["Asignados a mí", [7]], ["Abiertos", [8]]]);
});

test("only the focused project's repos are read; another project starts clean (never another project's rows); without a project the session's touched repos are used", async () => {
  const log = [];
  const t = new CambiosTab({ client: fakeClient(log) });
  const cx = mkcx();
  t.root = "C:/p/api";
  t.panel(tokens(), cx, t.hostView());
  await settle();
  assert.equal(t.prs.count(), 2);
  assert.deepEqual(log.filter((l) => l[0] === "reposOf").map((l) => l[1]), [["C:/p/api"], ["C:/p/api"]], "PRs and Issues each read this project's repository");
  t.root = "C:/q/other";
  t.prs.follow(cx, "C:/q/other", []);
  assert.equal(t.prs.count(), "", "the other project's panel starts empty until its own read ends");
  assert.equal(t.prs.gd.items.length, 0);
  await settle();
  assert.deepEqual(log.filter((l) => l[0] === "reposOf").at(-1)[1], ["C:/q/other"]);
  t.root = "";
  t.feedRoots = ["C:/s/touched"];
  t.panel(tokens(), cx, t.hostView());
  await settle();
  assert.deepEqual(log.filter((l) => l[0] === "reposOf").at(-1)[1], ["C:/s/touched"]);
  t.feedRoots = [];
  t.prs.follow(cx, "", []);
  assert.equal(t.prs.count(), "", "no project and nothing touched: nothing is shown");
});

test("commands: cambios-sub-<id> shows a sub-tab; the refresh of the header (and `refresh`) forces only the shown sub-tab; open-first opens the floating window", async () => {
  const log = [];
  const t = new CambiosTab({ client: fakeClient(log) });
  t.root = "C:/p/api";
  const cx = mkcx();
  t.panel(tokens(), cx, t.hostView());
  await settle();
  log.length = 0;
  t.command("sub-prs", cx);
  assert.equal(t.sub, "prs");
  t.command("refresh", cx);
  await settle();
  assert.deepEqual(log.filter((l) => l[0] === "listAll"), [["listAll", "pr", ["acme/api"], true]], "↻ on PRs asks gh again for PRs only");
  t.command("sub-nope", cx);
  assert.equal(t.sub, "prs", "unknown sub-tab ids are ignored");
  runs.length = 0;
  t.command("prs-open-first", cx);
  const ov = runs.find((r) => r[0] === "overlay")[1];
  assert.equal(ov.mod, "es-inspector");
  assert.equal(ov.kind, "window");
  assert.deepEqual(ov.props.peek.gh, { kind: "pr", number: 2, slug: "acme/api", url: "u2", title: "pr 2" });
  assert.equal(ov.props.peek.title, "PR #2");
});

test("leaving Cambios (or choosing another sub-tab) stops the 120 s refresh; the timer is armed only while a gh sub-tab shows", async () => {
  const timers = [];
  const cx = { notify() {}, spawn(f) { pending.push(f(cx)); }, timer: { after: (ms, f) => timers.push([ms, f]) } };
  const t = new CambiosTab({ client: fakeClient([]) });
  t.root = "C:/p/api";
  t.setSub("prs", cx);
  t.panel(tokens(), cx, t.hostView());
  await settle();
  assert.deepEqual(timers.map((x) => x[0]), [120000]);
  t.leave();
  assert.equal(t.prs.shown, false);
  timers[0][1](cx);
  await settle();
  assert.equal(t.prs.armed, false, "the timer ends itself once the sub-tab is not shown");
});

test("the strip and the keys are unchanged: no PRs / Issues strip tabs, ctrl-shift-1..8 as before, no ctrl-shift-0; Cambios has no lazygit button and the new footer", () => {
  const main = fs.readFileSync(path.join(mod, "main.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/id: "prs"|id: "issues"/.test(main), "no strip tab for them");
  const keys = JSON.parse(fs.readFileSync(path.join(root, "keys.json"), "utf8"))["layout:herdr-funky-es"];
  const order = ["changes", "workers", "todos", "auditorias", "servidores", "proyecto", "notas", "core"];
  order.forEach((id, i) => { assert.equal(keys[`ctrl-shift-${i + 1}`], `es-inspector.tab-${id}`); assert.equal(keys[`cmd-alt-${i + 1}`], `es-inspector.tab-${id}`); });
  assert.equal(keys["ctrl-shift-0"], undefined);
  assert.equal(keys["cmd-alt-0"], undefined);
  const tab = fs.readFileSync(path.join(mod, "cambios-tab.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/lazygit/i.test(tab));
  assert.ok(tab.includes('"Solo lectura · ✓ revisión consumida"'));
});

test("main.js draws the gh window when the overlay's props carry peek.gh, and the window spec is the terminal-look floating window of one item", async () => {
  const main = fs.readFileSync(path.join(mod, "main.js"), "utf8");
  assert.match(main, /peek\.gh \? new GhWindow\(peek\) : makePeek\(peek\)/);
  const { ghWindowSpec, GhWindow } = await import(pathToFileURL(path.join(mod, "github", "ventana.js")).href);
  const spec = ghWindowSpec({ kind: "issue", number: 7, slug: "acme/api", url: "u", title: "t" });
  assert.equal(spec.kind, "window");
  assert.equal(spec.key, "es-gh-acme-api-issue-7");
  assert.equal(spec.props.peek.gh.kind, "issue");
  const w = new GhWindow(spec.props.peek);
  assert.equal(w.number, 7);
  assert.ok(w.render());
  const src = fs.readFileSync(path.join(mod, "github", "ventana.js"), "utf8");
  assert.ok(src.includes('"Copiar URL"') && src.includes('"Copiar número"'));
});
