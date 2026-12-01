// Unit tests for mods/flujo-skills/scan.js (pure logic of the skills window, S15 / C21).
// Run:  node --test flujo/tests/skills/        (from the Herdr home; exit code 0 = all pass)
// Fixture trees live in fresh temp directories (os.tmpdir) that each test removes in its own teardown.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const S = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "flujo-skills", "scan.js")).href);
const P = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "flujo-skills", "project.js")).href);
const REAL_CONFIG = JSON.parse(await fs.readFile(path.join(here, "..", "..", "skills.json"), "utf8"));

// ---- helpers --------------------------------------------------------------------------------------

const fwd = (p) => p.replace(/\\/g, "/");

// C30: the project root of a folder through project.js (the window's only rule), on a real fixture tree.
const projectFor = async (cwd, home, io) => (await P.projectOfCwd({ cwd, home, known: [], io: { exists: io.exists, readdir: async (p) => (await io.readdir(p)).map((d) => d.name) } })).root || null;

// A node-backed io; `reads` records every file path it was asked to read.
function nodeIo(reads = []) {
  return {
    async readdir(p) {
      const items = await fs.readdir(p, { withFileTypes: true });
      return items.map((d) => ({ name: d.name, isDirectory: d.isDirectory() }));
    },
    async readFile(p) { reads.push(fwd(p)); return fs.readFile(p, "utf8"); },
    async exists(p) { try { await fs.access(p); return true; } catch { return false; } },
  };
}

async function fixture(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "flujo-skills-"));
  for (const [rel, text] of Object.entries(files)) {
    const full = path.join(root, rel);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, text);
  }
  return { root: fwd(root), done: () => fs.rm(root, { recursive: true, force: true }) };
}

const skill = (name, desc = "", extra = "") => `---\nname: ${name}\ndescription: ${desc}\n${extra}---\n\n# ${name}\n`;

// ---- frontmatter ----------------------------------------------------------------------------------

test("parseFrontmatter: plain, quoted (colon, escapes, doubled quotes), license and nested metadata", () => {
  const { data, body, has } = S.parseFrontmatter(
    '---\nname: skill-creator\ndescription: "Create skills: with a colon. Trigger: when asked \\"to create\\" one"\nlicense: Apache-2.0\nmetadata:\n  author: gentleman-programming\n  version: "2.0"\nother: \'it\'\'s\'\n---\n# Body\n',
  );
  assert.equal(has, true);
  assert.equal(data.name, "skill-creator");
  assert.equal(data.description, 'Create skills: with a colon. Trigger: when asked "to create" one');
  assert.equal(data.license, "Apache-2.0");
  assert.deepEqual(data.metadata, { author: "gentleman-programming", version: "2.0" });
  assert.equal(data.other, "it's");
  assert.equal(body, "# Body\n");
});

test("parseFrontmatter: multiline > folded, |, >- , plain continuation, lists and flow lists", () => {
  const { data } = S.parseFrontmatter(
    [
      "---",
      "name: multi",
      "description: >",
      "  First line of text",
      "  second line.",
      "",
      "  Trigger: when the user says so,",
      "  or otherwise.",
      "literal: |",
      "  line one",
      "    indented",
      "  line three",
      "stripped: >-",
      "  folded and",
      "  stripped",
      "plain: starts here",
      "  and continues here",
      "tools: Read, Grep, Bash",
      "list:",
      "  - alpha",
      "  - 'beta'",
      "flow: [one, \"two, still two\", three]",
      "after: ok",
      "---",
      "body",
    ].join("\n"),
  );
  assert.equal(data.description, "First line of text second line.\nTrigger: when the user says so, or otherwise.\n");
  assert.equal(data.literal, "line one\n  indented\nline three\n");
  assert.equal(data.stripped, "folded and stripped");
  assert.equal(data.plain, "starts here and continues here");
  assert.equal(data.tools, "Read, Grep, Bash");
  assert.deepEqual(data.list, ["alpha", "beta"]);
  assert.deepEqual(data.flow, ["one", "two, still two", "three"]);
  assert.equal(data.after, "ok");
});

test("parseFrontmatter: CRLF, BOM, quoted scalar over two lines, no frontmatter, empty frontmatter", () => {
  const crlf = S.parseFrontmatter("\uFEFF---\r\nname: win\r\ndescription: \"one\r\n  two\"\r\n---\r\nbody");
  assert.equal(crlf.data.name, "win");
  assert.equal(crlf.data.description, "one two");
  assert.equal(crlf.body, "body");
  const none = S.parseFrontmatter("# Just a doc\n\nname: not frontmatter\n");
  assert.deepEqual(none.data, {});
  assert.equal(none.has, false);
  const empty = S.parseFrontmatter("---\n---\ntext");
  assert.deepEqual(empty.data, {});
  assert.equal(empty.has, true);
  assert.equal(empty.body, "text");
});

test("a description with ' #' or a URL colon is kept whole (no comment stripping, no key split)", () => {
  const { data } = S.parseFrontmatter("---\nname: x\ndescription: Fix issue #12 at http://localhost:3000/a\n---\n");
  assert.equal(data.description, "Fix issue #12 at http://localhost:3000/a");
});

// ---- trigger, description, hash -------------------------------------------------------------------

test("extractTrigger takes the text after Trigger: and shortDescription the text before it", () => {
  const d = "Creates new AI skills.\nTrigger: When user asks to create a skill,\n add instructions.";
  assert.equal(S.extractTrigger(d), "When user asks to create a skill, add instructions.");
  assert.equal(S.shortDescription(d), "Creates new AI skills.");
  assert.equal(S.extractTrigger("No trigger here."), "");
  assert.equal(S.shortDescription("No trigger here."), "No trigger here.");
  assert.equal(S.extractTrigger("a. TRIGGERS: lower or upper"), "lower or upper");
  assert.equal(S.shortDescription("Trigger: only a trigger"), "only a trigger");
  assert.equal(S.shortDescription(""), "");
});

test("hashText ignores CRLF and edge whitespace, but not content", () => {
  assert.equal(S.hashText("a\r\nb\r\n"), S.hashText("a\nb"));
  assert.equal(S.hashText("\uFEFFa\nb\n\n"), S.hashText("a\nb"));
  assert.notEqual(S.hashText("a\nb"), S.hashText("a\nc"));
  assert.match(S.hashText("x"), /^[0-9a-f]{14}$/);
});

// ---- scanning -------------------------------------------------------------------------------------

const cfgOf = (roots, extra = {}) => ({ exclude: [".trash", "respaldos", "marketplaces", "node_modules", ".git", ".staging"], sources: [], roots, ...extra });

test("scanRoot skill root: SKILL.md folders only, name from frontmatter else folder, excluded names skipped", async () => {
  const fx = await fixture({
    "skills/alpha/SKILL.md": skill("alpha", "Alpha does A. Trigger: when A"),
    "skills/beta/SKILL.md": "# no frontmatter\n",
    "skills/_shared/README.md": "# shared",
    "skills/.trash/old/SKILL.md": skill("old"),
    "skills/respaldos/bk/SKILL.md": skill("bk"),
    "skills/synced/uuid/inner/SKILL.md": skill("inner"),
    "skills/gamma/notes.md": "x",
  });
  try {
    const root = { id: "claude", label: "Claude", source: "claude", kind: "skill", path: `${fx.root}/skills`, exclude: ["synced"] };
    const res = await S.scanRoot(root, { home: fx.root }, nodeIo(), cfgOf([root]));
    assert.deepEqual(res.entries.map((e) => e.name), ["alpha", "beta"]);
    const alpha = res.entries[0];
    assert.equal(alpha.description, "Alpha does A. Trigger: when A");
    assert.equal(alpha.short, "Alpha does A.");
    assert.equal(alpha.trigger, "when A");
    assert.equal(alpha.kind, "skill");
    assert.equal(alpha.source, "claude");
    assert.ok(alpha.path.endsWith("skills/alpha/SKILL.md"));
    assert.ok(alpha.content.includes("# alpha"));
  } finally { await fx.done(); }
});

test("scanRoot: a `*` path segment expands to subfolders and hints with the folder name", async () => {
  const fx = await fixture({
    "sync/11111111-aaaa/one/SKILL.md": skill("one"),
    "sync/22222222-bbbb/two/SKILL.md": skill("two"),
    "sync/.hidden/three/SKILL.md": skill("three"),
    "sync/loose.txt": "x",
  });
  try {
    const root = { id: "cs", label: "Claude sync", source: "claude-sync", kind: "skill", path: `${fx.root}/sync/*` };
    const res = await S.scanRoot(root, { home: fx.root }, nodeIo(), cfgOf([root]));
    assert.deepEqual(res.entries.map((e) => [e.name, e.hint]), [["one", "11111111"], ["two", "22222222"]]);
  } finally { await fx.done(); }
});

test("scanRoot agent root: .md files become entries with model and tools; README and subfolders skipped", async () => {
  const fx = await fixture({
    "agents/reviewer.md": "---\nname: review-risk\ndescription: Reviews risk\nmodel: sonnet\ntools: Read, Grep\n---\nYou review.",
    "agents/plain.md": "No frontmatter, name from file",
    "agents/README.md": "# readme",
    "agents/sub/hidden.md": "---\nname: hidden\n---\n",
    "agents/notes.txt": "x",
  });
  try {
    const root = { id: "ag", label: "Agente Claude", source: "agente", kind: "agent", path: `${fx.root}/agents` };
    const res = await S.scanRoot(root, { home: fx.root }, nodeIo(), cfgOf([root]));
    assert.deepEqual(res.entries.map((e) => e.name).sort(), ["plain", "review-risk"]);
    const r = res.entries.find((e) => e.name === "review-risk");
    assert.equal(r.kind, "agent");
    assert.equal(r.model, "sonnet");
    assert.equal(r.tools, "Read, Grep");
  } finally { await fx.done(); }
});

test("scanRoot recursive: finds SKILL.md at any depth under parentName, does not descend into a skill, honors excludes", async () => {
  const fx = await fixture({
    "cache/official/postman/2.5.0/skills/api-a/SKILL.md": skill("api-a"),
    "cache/official/postman/2.5.0/skills/api-a/examples/SKILL.md": skill("nested-inside-skill"),
    "cache/official/postman/2.5.0/.claude/skills/api-a/SKILL.md": skill("api-a", "same name other copy"),
    "cache/official/postman/2.5.0/docs/templates/SKILL.md": skill("template-not-a-skill"),
    "cache/official/engram/0.1/skills/memory/SKILL.md": skill("memory"),
    "cache/official/postman/node_modules/x/skills/bad/SKILL.md": skill("bad"),
    "cache/.staging/1/skills/stg/SKILL.md": skill("stg"),
  });
  try {
    const root = { id: "plugin", label: "Plugin", source: "plugin", kind: "skill", path: `${fx.root}/cache`, recursive: true, maxDepth: 9, parentName: "skills" };
    const res = await S.scanRoot(root, { home: fx.root }, nodeIo(), cfgOf([root]));
    assert.deepEqual(res.entries.map((e) => `${e.name}@${e.hint}`).sort(), ["api-a@postman/2.5.0/.claude/skills", "api-a@postman/2.5.0/skills", "memory@engram/0.1/skills"].sort());
    assert.equal(res.entries.some((e) => e.name === "nested-inside-skill" || e.name === "template-not-a-skill" || e.name === "bad" || e.name === "stg"), false);
  } finally { await fx.done(); }
});

test("scanRoot recursive respects maxDepth", async () => {
  const fx = await fixture({ "r/a/b/c/skills/deep/SKILL.md": skill("deep") });
  try {
    const root = { id: "p", label: "P", source: "plugin", kind: "skill", path: `${fx.root}/r`, recursive: true, maxDepth: 3, parentName: "skills" };
    const shallow = await S.scanRoot(root, { home: fx.root }, nodeIo(), cfgOf([root]));
    assert.equal(shallow.entries.length, 0);
    const deep = await S.scanRoot({ ...root, maxDepth: 5 }, { home: fx.root }, nodeIo(), cfgOf([root]));
    assert.deepEqual(deep.entries.map((e) => e.name), ["deep"]);
  } finally { await fx.done(); }
});

test("scanRoot: <project> without a project gives nothing and says why; with a project it reads the project skills", async () => {
  const fx = await fixture({ "proj/.claude/skills/local/SKILL.md": skill("local") });
  try {
    const root = { id: "pc", label: "Proyecto .claude", source: "proyecto", kind: "skill", path: "<project>/.claude/skills" };
    const none = await S.scanRoot(root, { home: fx.root, project: null }, nodeIo(), cfgOf([root]));
    assert.equal(none.entries.length, 0);
    assert.equal(none.skipped, "sin proyecto");
    const some = await S.scanRoot(root, { home: fx.root, project: `${fx.root}/proj` }, nodeIo(), cfgOf([root]));
    assert.deepEqual(some.entries.map((e) => e.name), ["local"]);
  } finally { await fx.done(); }
});

test("scanRoot: a missing folder is not an error, and secrets next to skills are never read", async () => {
  const fx = await fixture({
    "skills/ok/SKILL.md": skill("ok"),
    "skills/ok/.env": "SECRET=1",
    "skills/ok/auth.json": "{}",
    "skills/.env": "TOKEN=2",
  });
  try {
    const reads = [];
    const root = { id: "c", label: "C", source: "claude", kind: "skill", path: `${fx.root}/skills` };
    const gone = { id: "g", label: "G", source: "claude", kind: "skill", path: `${fx.root}/does-not-exist` };
    const res = await S.scanAll(cfgOf([root, gone]), { home: fx.root }, nodeIo(reads));
    assert.deepEqual(res.entries.map((e) => e.name), ["ok"]);
    assert.equal(res.byRoot.g.count, 0);
    assert.equal(reads.some((p) => /\.env|auth\.json/i.test(p)), false);
    assert.equal(S.isSensitive("/x/.env.local"), true);
    assert.equal(S.isSensitive("/x/credentials.json"), true);
    assert.equal(S.isSensitive("/x/SKILL.md"), false);
  } finally { await fx.done(); }
});

// ---- active Gentle version, project root ----------------------------------------------------------

test("resolveActiveGentle reads the `current` file; <active-gentle> roots resolve through it", async () => {
  const fx = await fixture({
    "AppData/Local/gentle-shell/current": "9.9.9-1\r\n",
    "AppData/Local/gentle-shell/versions/9.9.9-1/node_modules/gentle-pi/skills/judgment/SKILL.md": skill("judgment"),
    "AppData/Local/gentle-shell/versions/1.0.0-1/node_modules/gentle-pi/skills/old/SKILL.md": skill("old"),
  });
  try {
    const cfg = cfgOf([{ id: "gentle", label: "Gentle", source: "gentle", kind: "skill", path: "<active-gentle>/node_modules/gentle-pi/skills" }], { activeGentle: { home: "~/AppData/Local/gentle-shell", currentFile: "current", versionsDir: "versions" } });
    const active = await S.resolveActiveGentle(cfg, fx.root, nodeIo());
    assert.equal(active, `${fx.root}/AppData/Local/gentle-shell/versions/9.9.9-1`);
    const res = await S.scanAll(cfg, { home: fx.root, activeGentle: active }, nodeIo());
    assert.deepEqual(res.entries.map((e) => e.name), ["judgment"]);
    // no current file / unsafe content -> null, and the root is skipped with a reason
    assert.equal(await S.resolveActiveGentle(cfg, `${fx.root}/nowhere`, nodeIo()), null);
    const nope = await S.scanAll(cfg, { home: fx.root, activeGentle: null }, nodeIo());
    assert.equal(nope.entries.length, 0);
    assert.match(nope.byRoot.gentle.skipped, /versión activa/);
  } finally { await fx.done(); }
  const bad = await fixture({ "AppData/Local/gentle-shell/current": "../../etc" });
  try {
    const cfg = { activeGentle: { home: "~/AppData/Local/gentle-shell" } };
    assert.equal(await S.resolveActiveGentle(cfg, bad.root, nodeIo()), null);
  } finally { await bad.done(); }
});

// CHANGED (C30 / S24): findProjectRoot (nearest .git upward, else the cwd itself) is gone. The window's project is the
// one project.js resolves: outermost marker folder below home, else the nearest package.json, else none (it used to
// fall back to the cwd itself, which showed a project for any folder).
test("project of a folder (C30): outermost marker folder (.git dir or file); nested repos give the outer; no marker -> none", async () => {
  assert.equal(S.findProjectRoot, undefined);
  const fx = await fixture({
    "repo/.git/HEAD": "ref",
    "repo/packages/web/.git": "gitdir: ../../.git",
    "repo/packages/web/src/index.js": "x",
    "worktree/.git": "gitdir: ../repo/.git",
    "worktree/sub/f.txt": "x",
    "plain/inner/f.txt": "x",
    "pkg/app/package.json": "{}",
    "pkg/app/src/a.js": "x",
  });
  try {
    const io = nodeIo();
    assert.equal(await projectFor(`${fx.root}/repo/packages/web/src`, fx.root, io), `${fx.root}/repo`);
    assert.equal(await projectFor(`${fx.root}/worktree/sub`, fx.root, io), `${fx.root}/worktree`);
    assert.equal(await projectFor(`${fx.root}/plain/inner`, fx.root, io), null);
    assert.equal(await projectFor(`${fx.root}/pkg/app/src`, fx.root, io), `${fx.root}/pkg/app`);
    assert.equal(await projectFor(fx.root, fx.root, io), null);
    assert.equal(await projectFor("", fx.root, io), null);
    assert.equal(await projectFor(null, fx.root, io), null);
  } finally { await fx.done(); }
});

// ---- grouping and search --------------------------------------------------------------------------

const E = (name, source, rootId, content, extra = {}) => ({
  name, description: extra.description ?? `${name} description`, short: extra.description ?? `${name} description`, trigger: extra.trigger ?? "",
  kind: extra.kind ?? "skill", source, rootId, rootLabel: rootId, path: `/p/${rootId}/${name}/SKILL.md`, dir: `/p/${rootId}/${name}`, hint: "",
  content, hash: S.hashText(content), truncated: false, model: "", tools: "", license: "",
});

test("groupEntries: one row per name (case-insensitive), copies in config order, ≠ only when contents differ", () => {
  const cfg = { roots: [{ id: "claude" }, { id: "agents" }, { id: "gentle" }], sources: [] };
  const entries = [
    E("skill-creator", "gentle", "gentle", "v2"),
    E("skill-creator", "claude", "claude", "v1"),
    E("Skill-Creator", "agents", "agents", "v1\r\n"),
    E("same", "claude", "claude", "# same\n"),
    E("same", "agents", "agents", "# same\r\n"),
    E("solo", "agents", "agents", "x", { description: "" }),
  ];
  const groups = S.groupEntries(entries, cfg);
  assert.deepEqual(groups.map((g) => g.name), ["same", "skill-creator", "solo"]);
  const sc = groups.find((g) => g.key === "skill-creator");
  assert.equal(sc.dup, 3);
  assert.equal(sc.differs, true);
  assert.deepEqual(sc.copies.map((c) => c.rootId), ["claude", "agents", "gentle"]);
  assert.deepEqual(sc.sources, ["claude", "agents", "gentle"]);
  const same = groups.find((g) => g.key === "same");
  assert.equal(same.dup, 2);
  assert.equal(same.differs, false); // only line endings differ
  assert.equal(groups.find((g) => g.key === "solo").dup, 1);
  assert.equal(groups.find((g) => g.key === "solo").differs, false);
});

test("groupEntries takes the description and trigger from the first copy that has one", () => {
  const cfg = { roots: [{ id: "a" }, { id: "b" }] };
  const groups = S.groupEntries([E("x", "claude", "a", "1", { description: "" }), E("x", "agents", "b", "2", { description: "Real desc", trigger: "when x" })], cfg);
  assert.equal(groups[0].description, "Real desc");
  assert.equal(groups[0].trigger, "when x");
});

test("filterGroups: every word in name, description, trigger or source; exact name, prefix, contains, rest", () => {
  const cfg = { sources: [{ id: "gentle", label: "Gentle", badge: "Gentle" }, { id: "plugin", label: "Plugin", badge: "Plugin" }], roots: [] };
  const groups = S.groupEntries([
    E("review", "gentle", "g", "1", { description: "Reviews code carefully" }),
    E("code-review", "gentle", "g", "2", { description: "Another" }),
    E("api", "plugin", "p", "3", { description: "Does REST things", trigger: "when testing endpoints" }),
    E("zzz-code", "gentle", "g", "4", { description: "nothing" }),
  ], cfg);
  assert.equal(S.filterGroups(groups, "", cfg).length, 4);
  assert.deepEqual(S.filterGroups(groups, "review", cfg).map((g) => g.name), ["review", "code-review"]);
  assert.deepEqual(S.filterGroups(groups, "code", cfg).map((g) => g.name), ["code-review", "zzz-code", "review"]); // prefix, contains, description only
  assert.deepEqual(S.filterGroups(groups, "endpoints", cfg).map((g) => g.name), ["api"]); // trigger
  assert.deepEqual(S.filterGroups(groups, "plugin", cfg).map((g) => g.name), ["api"]); // source
  assert.deepEqual(S.filterGroups(groups, "rest things", cfg).map((g) => g.name), ["api"]); // two words
  assert.deepEqual(S.filterGroups(groups, "nothing nomatch", cfg), []);
  assert.deepEqual(S.filterGroups(groups, "API", cfg).map((g) => g.name), ["api"]); // case-insensitive
});

test("copyLabel and countBySource", () => {
  const cfg = { sources: [{ id: "plugin", label: "Plugin", badge: "Plugin" }, { id: "agente", label: "Agente", badge: "Agente" }] };
  assert.equal(S.copyLabel({ source: "plugin", hint: "postman/2.5.0/skills", rootLabel: "x" }, cfg), "Plugin · postman/2.5.0/skills");
  assert.equal(S.copyLabel({ source: "agente", hint: "", rootLabel: "Agente Gentle" }, cfg), "Agente · Gentle");
  assert.equal(S.copyLabel({ source: "plugin", hint: "", rootLabel: "x" }, cfg), "Plugin");
  assert.deepEqual(S.countBySource([{ source: "a" }, { source: "a" }, { source: "b" }]), { a: 2, b: 1 });
});

// ---- the shipped config ---------------------------------------------------------------------------

test("flujo/skills.json is valid, has the C21 sources, and only plugin-sync starts off", () => {
  const { cfg, error } = S.checkConfig(structuredClone(REAL_CONFIG));
  assert.equal(error, "");
  const roots = Object.fromEntries(cfg.roots.map((r) => [r.id, r]));
  assert.equal(roots["claude"].path, "~/.claude/skills");
  assert.equal(roots["claude-sync"].path, "~/.claude/skills/synced/*");
  assert.equal(roots["agents"].path, "~/.agents/skills");
  assert.match(roots["gentle"].path, /^<active-gentle>.*gentle-pi\/skills$/);
  assert.equal(roots["plugin"].path, "~/.claude/plugins/cache");
  assert.equal(roots["agente-claude"].kind, "agent");
  assert.equal(roots["agente-gentle"].path, "~/.gentle-shell/agent/agents");
  assert.equal(roots["proyecto-claude"].path, "<project>/.claude/skills");
  assert.equal(roots["proyecto-agents"].path, "<project>/.agents/skills");
  assert.equal(roots["plugin-sync"].enabled, false);
  assert.deepEqual(cfg.roots.filter((r) => r.enabled === false).map((r) => r.id), ["plugin-sync"]);
  for (const bad of [".trash", "respaldos", "marketplaces"]) assert.ok(cfg.exclude.includes(bad));
  const on = S.defaultSources(cfg);
  assert.equal(on.has("plugin-sync"), false);
  for (const s of ["claude", "claude-sync", "agents", "gentle", "plugin", "agente", "proyecto"]) assert.equal(on.has(s), true, s);
  assert.equal(cfg.sources.find((s) => s.id === "plugin-sync").label, "Plugins sincronizados");
});

test("checkConfig rejects broken configs with a Spanish message", () => {
  assert.match(S.checkConfig("{nope").error, /no es JSON válido/);
  assert.match(S.checkConfig({}).error, /roots/);
  assert.match(S.checkConfig({ roots: [{ id: "a", path: "x", source: "s", kind: "other" }] }).error, /kind/);
  assert.match(S.checkConfig({ roots: [{ id: "a", path: "x", source: "s", kind: "skill" }, { id: "a", path: "y", source: "s", kind: "skill" }] }).error, /repetido/);
  const ok = S.checkConfig({ roots: [{ id: "a", path: "x", source: "weird", kind: "skill" }] });
  assert.equal(ok.error, "");
  assert.deepEqual(ok.cfg.sources.map((s) => s.id), ["weird"]); // an undeclared source still gets a chip
});

test("end to end with the shipped config over a fake home: dedupe across roots, ≠ and the off-by-default root", async () => {
  const fx = await fixture({
    ".claude/skills/skill-creator/SKILL.md": skill("skill-creator", "Creates skills. Trigger: create skill"),
    ".claude/skills/synced/uuid1/cloud/SKILL.md": skill("cloud"),
    ".claude/skills/only-claude/SKILL.md": skill("only-claude"),
    ".agents/skills/skill-creator/SKILL.md": skill("skill-creator", "Creates skills. Trigger: create skill"),
    ".claude/agents/jd-judge-a.md": "---\nname: jd-judge-a\ndescription: judge\nmodel: opus\n---\nA",
    ".gentle-shell/agent/agents/jd-judge-a.md": "---\nname: jd-judge-a\ndescription: judge\nmodel: opus\n---\nB",
    "AppData/Local/gentle-shell/current": "2.0.0",
    "AppData/Local/gentle-shell/versions/2.0.0/node_modules/gentle-pi/skills/skill-creator/SKILL.md": skill("skill-creator", "Creates skills. Trigger: create skill", "license: MIT\n"),
    ".claude/plugins/cache/mk/pm/1.0/skills/api/SKILL.md": skill("api"),
    ".claude/plugins/synced/u/p/skills/sync-only/SKILL.md": skill("sync-only"),
    "work/app/.git/HEAD": "ref",
    "work/app/.claude/skills/skill-creator/SKILL.md": skill("skill-creator", "Project copy"),
    "work/app/src/x.js": "x",
  });
  try {
    const { cfg } = S.checkConfig(structuredClone(REAL_CONFIG));
    const io = nodeIo();
    const home = fx.root;
    const activeGentle = await S.resolveActiveGentle(cfg, home, io);
    const project = await projectFor(`${home}/work/app/src`, home, io);
    assert.equal(project, `${home}/work/app`);
    const active = new Set(cfg.roots.filter((r) => r.enabled !== false).map((r) => r.id));
    const res = await S.scanAll(cfg, { home, activeGentle, project }, io, [...active]);
    const groups = S.groupEntries(res.entries, cfg);
    assert.deepEqual(groups.map((g) => g.name), ["api", "cloud", "jd-judge-a", "only-claude", "skill-creator"]);
    const sc = groups.find((g) => g.name === "skill-creator");
    assert.deepEqual(sc.sources, ["claude", "agents", "gentle", "proyecto"]);
    assert.equal(sc.dup, 4);
    assert.equal(sc.differs, true); // gentle has a license line, project copy another description
    assert.equal(sc.trigger, "create skill");
    const judge = groups.find((g) => g.name === "jd-judge-a");
    assert.deepEqual(judge.kinds, ["agent"]);
    assert.equal(judge.dup, 2);
    assert.equal(judge.differs, true);
    assert.equal(groups.some((g) => g.name === "sync-only"), false); // plugin-sync is off
    // turning it on scans it
    const more = await S.scanAll(cfg, { home, activeGentle, project }, io, ["plugin-sync"]);
    assert.deepEqual(more.entries.map((e) => e.name), ["sync-only"]);
    assert.equal(more.entries[0].source, "plugin-sync");
    // claude root excluded `synced`: cloud shows once, from claude-sync
    assert.deepEqual(groups.find((g) => g.name === "cloud").sources, ["claude-sync"]);
    assert.deepEqual(S.countBySource(res.entries), { claude: 2, "claude-sync": 1, agents: 1, gentle: 1, plugin: 1, agente: 2, proyecto: 1 });
  } finally { await fx.done(); }
});

// ---- sections: Globales / Proyecto (S22 / C26) ----------------------------------------------------

const SEC_CFG = { roots: [{ id: "claude" }, { id: "agents" }, { id: "gentle" }, { id: "proyecto-claude" }, { id: "proyecto-agents" }], sources: [{ id: "claude", label: "Claude", badge: "Claude" }, { id: "agents", label: "Agents", badge: "Agents" }, { id: "gentle", label: "Gentle", badge: "Gentle" }, { id: "proyecto", label: "Proyecto", badge: "Proyecto" }] };
const ent = (name, source, rootId, text = name, description = "") => ({ name, description, short: description, trigger: "", kind: "skill", source, rootId, rootLabel: rootId, path: `/x/${rootId}/${name}/SKILL.md`, content: text, hash: S.hashText(text) });
const names = (s) => s.groups.map((g) => g.name);

test("sections: global vs project split, headers and counts", () => {
  const entries = [
    ent("alpha", "claude", "claude"), ent("beta", "agents", "agents"), ent("beta", "gentle", "gentle"),
    ent("local-one", "proyecto", "proyecto-claude"), ent("local-two", "proyecto", "proyecto-agents"),
  ];
  const [g, p] = S.groupSections(entries, SEC_CFG, "", { project: "/w/app", projectOn: true });
  assert.deepEqual([g.id, p.id], ["global", "project"]);
  assert.equal(g.title, "Globales");
  assert.equal(p.title, "Proyecto · app");
  assert.deepEqual(names(g), ["alpha", "beta"]);
  assert.deepEqual(names(p), ["local-one", "local-two"]);
  assert.deepEqual([g.names, g.copies, p.names, p.copies], [2, 3, 2, 2]);
  assert.deepEqual(g.groups.find((x) => x.name === "beta").sources, ["agents", "gentle"]);
  assert.equal(g.hint, "");
  assert.equal(p.hint, "");
  assert.deepEqual(p.groups.map((x) => x.sources), [["proyecto"], ["proyecto"]]);
});

test("sections: same name in both appears in both with its own badges, copies and ≠", () => {
  const entries = [
    ent("skill-creator", "claude", "claude", "v1"), ent("skill-creator", "agents", "agents", "v1"),
    ent("skill-creator", "proyecto", "proyecto-claude", "v2 project"),
  ];
  const [g, p] = S.groupSections(entries, SEC_CFG, "", { project: "/w/app", projectOn: true });
  assert.deepEqual(names(g), ["skill-creator"]);
  assert.deepEqual(names(p), ["skill-creator"]);
  assert.deepEqual(g.groups[0].sources, ["claude", "agents"]);
  assert.equal(g.groups[0].dup, 2);
  assert.equal(g.groups[0].differs, false);
  assert.deepEqual(p.groups[0].sources, ["proyecto"]);
  assert.equal(p.groups[0].dup, 1);
  // each row has a distinct id although the name is the same (selection must not collide)
  assert.notEqual(g.groups[0].id, p.groups[0].id);
  assert.equal(g.groups[0].section, "global");
  assert.equal(p.groups[0].section, "project");
  // duplicates inside the project section still raise ≠
  const two = S.groupSections([ent("z", "proyecto", "proyecto-claude", "a"), ent("z", "proyecto", "proyecto-agents", "b")], SEC_CFG, "", { project: "/w/app", projectOn: true });
  assert.equal(two[1].groups[0].differs, true);
  assert.equal(two[1].groups[0].dup, 2);
});

test("sections: empty project shows 0 and the hint (project / no project / chip off / filter)", () => {
  const entries = [ent("alpha", "claude", "claude")];
  const withProject = S.groupSections(entries, SEC_CFG, "", { project: "/w/app", projectOn: true })[1];
  assert.equal(withProject.title, "Proyecto · app");
  assert.deepEqual([withProject.names, withProject.copies, withProject.groups.length], [0, 0, 0]);
  assert.equal(withProject.hint, "Este proyecto no tiene skills propias");
  const none = S.groupSections(entries, SEC_CFG, "", { project: null, projectOn: true })[1];
  assert.equal(none.title, "Proyecto");
  assert.equal(none.names, 0);
  assert.equal(none.hint, "Sin proyecto: abre una terminal dentro de un proyecto");
  const off = S.groupSections(entries, SEC_CFG, "", { project: "/w/app", projectOn: false })[1];
  assert.equal(off.names, 0);
  assert.match(off.hint, /chip Proyecto/);
  // the project has skills but the search hides them: the hint says it is the filter, not an empty project
  const filtered = S.groupSections([ent("alpha", "claude", "claude"), ent("local", "proyecto", "proyecto-claude")], SEC_CFG, "alpha", { project: "/w/app", projectOn: true });
  assert.equal(filtered[1].names, 0);
  assert.match(filtered[1].hint, /alpha/);
});

test("sections: search filters both sections and counts follow the filter", () => {
  const entries = [
    ent("deploy-aws", "claude", "claude", "x", "Deploy to AWS"), ent("testing", "agents", "agents", "x", "Unit tests"),
    ent("deploy-local", "proyecto", "proyecto-claude", "x", "Deploy locally"), ent("lint", "proyecto", "proyecto-agents", "x", "Lint rules"),
  ];
  const [g, p] = S.groupSections(entries, SEC_CFG, "deploy", { project: "/w/app", projectOn: true });
  assert.deepEqual(names(g), ["deploy-aws"]);
  assert.deepEqual(names(p), ["deploy-local"]);
  assert.deepEqual([g.names, g.copies, p.names, p.copies], [1, 1, 1, 1]);
  const [g2, p2] = S.groupSections(entries, SEC_CFG, "nada-que-coincida", { project: "/w/app", projectOn: true });
  assert.deepEqual([g2.names, p2.names], [0, 0]);
  assert.match(g2.hint, /nada-que-coincida/);
  assert.match(p2.hint, /nada-que-coincida/);
  // a query on the source label (chip name) filters both too
  const bySource = S.groupSections(entries, SEC_CFG, "proyecto", { project: "/w/app", projectOn: true });
  assert.deepEqual([bySource[0].names, bySource[1].names], [0, 2]);
});

test("sections: source chips filter both sections (inactive sources are not passed)", () => {
  const entries = [
    ent("a", "claude", "claude"), ent("b", "agents", "agents"), ent("c", "proyecto", "proyecto-claude"),
  ];
  const active = new Set(["claude"]); // chips Agents and Proyecto off
  const [g, p] = S.groupSections(S.onlySources(entries, active), SEC_CFG, "", { project: "/w/app", projectOn: active.has("proyecto") });
  assert.deepEqual(names(g), ["a"]);
  assert.equal(p.names, 0);
  const all = S.groupSections(S.onlySources(entries, new Set(["claude", "agents", "proyecto"])), SEC_CFG, "", { project: "/w/app", projectOn: true });
  assert.deepEqual([all[0].names, all[1].names], [2, 1]);
});

test("sections: real scan splits Globales from Proyecto and keeps the 22 pre-existing behaviors (groupEntries unchanged)", async () => {
  const fx = await fixture({
    ".claude/skills/shared/SKILL.md": skill("shared", "global copy"),
    ".claude/skills/only-global/SKILL.md": skill("only-global"),
    "work/app/.git/HEAD": "ref",
    "work/app/.claude/skills/shared/SKILL.md": skill("shared", "project copy"),
    "work/app/.agents/skills/local/SKILL.md": skill("local"),
  });
  try {
    const { cfg } = S.checkConfig(structuredClone(REAL_CONFIG));
    const io = nodeIo();
    const home = fx.root;
    const project = await projectFor(`${home}/work/app/src`, home, io);
    const res = await S.scanAll(cfg, { home, activeGentle: null, project }, io, ["claude", "proyecto-claude", "proyecto-agents"]);
    const [g, p] = S.groupSections(res.entries, cfg, "", { project, projectOn: true });
    assert.deepEqual(names(g), ["only-global", "shared"]);
    assert.deepEqual(names(p), ["local", "shared"]);
    assert.equal(p.title, "Proyecto · app");
    assert.deepEqual(S.groupEntries(res.entries, cfg).map((x) => x.name), ["local", "only-global", "shared"]);
  } finally { await fx.done(); }
});
