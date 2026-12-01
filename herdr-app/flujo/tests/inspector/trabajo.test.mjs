// RB-12g (S5) / gentle-unico T3: the pure modules of the work tabs (mods/es-inspector/trabajo/): the feed -> block mapping (TODOS, AGENTS, CHANGES, STATS),
// the ODD documents parsed by auditor/odd.js, and the compliance groups. The session node, activity, tasks and repo report have their own tests in
// flujo/tests/trabajo/. Fixtures use fictitious projects.
// Run:  node --test flujo/tests/inspector/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector");
const dir = path.join(mod, "trabajo");
const load = (f) => import(pathToFileURL(path.join(dir, f)).href);
const M = await load("model.js");
const C = await load("cumpl.js");
const O = await import(pathToFileURL(path.join(mod, "auditor", "odd.js")).href);
const G = await import(pathToFileURL(path.join(mod, "auditor", "gentle.js")).href);

// A desktop-feed v1 snapshot (docs/desktop-feed.md) of the BE agent, with what the Gentle Shell panel shows.
const feed = (o = {}) => ({
  identity: { sessionId: "s-be", sessionName: "Gentle · demo-app", agentDir: "C:/a", cwd: "C:/p" },
  project: { cwd: "C:/p", branch: "main", dirty: 3 },
  model: { id: "claude-bridge/claude-sonnet-5-5", provider: "claude-bridge", effort: "high", profile: { name: "Flujo", tier: "standard" } },
  persona: "gentleman",
  context: { percent: 44, tokens: 88000, window: 200000 },
  cost: { total: 8.45, subscription: true },
  permission: { mode: "normal", defaultMode: "normal", yolo: false, detail: null },
  todo: {
    items: [
      { id: 1, title: "T2 Leer esquema", state: "done", note: null },
      { id: 2, title: "T2 Controller GET semanales", state: "in_progress", note: "writer…" },
      { id: 3, title: "T2 Prueba de integración", state: "pending", note: null },
      { id: 4, title: "T3 Confirmar tipo con FE", state: "blocked", note: "espera respuesta del equipo de frontend" },
    ],
    progress: { done: 1, total: 4, open: 3 }, current: "T2 Controller GET semanales", truncated: false,
  },
  changes: {
    files: [
      { path: "Api/Controllers/CuartelesController.cs", status: "modified", added: 64, deleted: 1 },
      { path: "Api/Dtos/CuartelSemanalDto.cs", status: "untracked", added: 18, deleted: null },
      { path: "Api/Old.cs", status: "deleted", added: 0, deleted: 9 },
    ],
    summary: { files: 3, added: 82, deleted: 10 }, worktrees: [{ root: "C:/p", branch: "main", files: 3 }], truncated: false,
  },
  agents: {
    items: [
      { id: "a1", name: "gentle-ai-explore", role: null, state: "running", step: "running", model: "m", thinking: null, spend: { tokens: 28000, cost: 0.4 } },
      { id: "a2", name: "gentle-ai-worker", role: null, state: "done", step: "answered", model: "m", thinking: null, spend: { tokens: 63000, cost: 1.1 } },
    ],
    active: 1, spend: { runs: 9, tokens: 29000000, cost: 2.3 },
  },
  jobs: { running: [], recent: [] },
  review: null,
  stats: { turns: 131, toolCalls: 163, toolErrors: 4, cost: 8.45, input: 540, output: 96000, cacheRead: 52000000, cacheWrite: 100, cacheHitRate: 0.96, durationMs: 6480000, models: [{ model: "claude-sonnet-5-5", turns: 131, tokens: 61000000, cost: 8.45 }] },
  activity: { state: "working", streaming: true, phase: null, phaseLabel: null, blockedLabel: null, agents: 1, jobs: 0, label: "Working · 1 agent" },
  pendingQuestion: null,
  ...o,
});
const NOW = Date.UTC(2026, 4, 10, 12, 0, 0);

// ---- formats -----------------------------------------------------------------------------------------------------------
test("formats: tokens (312, 1.5k, 71k, 41M), cost ($9.80 from a dollar, $0.247 below), elapsed (0m18s, 1m25s, 2h10m); absent is —", () => {
  assert.deepEqual([312, 1500, 71000, 96000, 41000000, 1500000, null, undefined].map(M.fmtTokens), ["312", "1.5k", "71k", "96k", "41M", "1.5M", "—", "—"]);
  assert.deepEqual([9.8, 0.247, 23.5, null].map((n) => M.fmtCost(n)), ["$9.80", "$0.247", "$23.50", "—"]);
  assert.deepEqual([18000, 85000, 7800000, 0, null].map(M.fmtElapsed), ["0m18s", "1m25s", "2h10m", "0m00s", "—"]);
  assert.equal(M.shortModel("claude-bridge/claude-opus-5-5", "high"), "opus-5-5 · high");
  assert.equal(M.shortModel("gpt-5", null), "gpt-5");
  assert.equal(M.shortModel(null, "high"), "—");
});

test("taskRef: the first T# (with its letter suffix) of a title; to-do kinds from the feed's states", () => {
  assert.equal(M.taskRef("T12g implement design"), "T12g");
  assert.equal(M.taskRef("ASIGNACION T2: endpoint"), "T2");
  assert.equal(M.taskRef("sin referencia"), null);
  assert.equal(M.taskRef("Test2 no"), null);
  assert.deepEqual(["done", "dropped", "in_progress", "blocked", "pending", "todo", undefined].map(M.todoKind), ["done", "done", "active", "blocked", "pending", "pending", "pending"]);
  assert.deepEqual([M.GLYPH.done, M.GLYPH.active, M.GLYPH.blocked, M.GLYPH.pending], ["✓", "◐", "⊘", "○"]);
});

// ---- the five blocks ---------------------------------------------------------------------------------------------------
test("TODOS: `done` count, open items with ✓ ◐ ⊘ ○, └ reason, T# on the right; the in-progress one is the current marker", () => {
  const b = M.todosBlock(feed());
  assert.deepEqual([b.done, b.total, b.summary], [1, 4, "1/4"]);
  assert.deepEqual(b.items.map((i) => [i.kind, i.glyph, i.ref, i.title, i.reason]), [
    ["active", "◐", "T2", "T2 Controller GET semanales", "writer…"],
    ["pending", "○", "T2", "T2 Prueba de integración", null],
    ["blocked", "⊘", "T3", "T3 Confirmar tipo con FE", "espera respuesta del equipo de frontend"],
  ]);
  assert.equal(b.items[0].current, true);
  assert.equal(b.items[1].current, false);
  const none = M.todosBlock(feed({ todo: undefined }));
  assert.deepEqual([none.present, none.summary, none.items], [false, "—", []]);
});

test("AGENTS: running subagents with tool and time (from the launch record), tokens from the feed, Detener only while live; idle says the runs", () => {
  const info = (id) => (id === "a1" ? { label: "Localizar controladores", tool: { name: "Grep", arg: '"cuartel" Api' }, since: NOW - 42000 } : null);
  const b = M.agentsBlock(feed(), info, NOW);
  assert.equal(b.summary, "1 running");
  assert.deepEqual(b.rows.map((r) => [r.id, r.kind, r.glyph, r.label, r.role, r.tokens, r.time, r.tool, r.stoppable]), [
    ["a1", "active", "◐", "Localizar controladores", "explore", "28k", "0m42s", 'Grep "cuartel" Api', true],
    ["a2", "done", "✓", "worker", "worker", "63k", "—", null, false],
  ]);
  const idle = M.agentsBlock(feed({ agents: { items: [], active: 0, spend: { runs: 3, tokens: 1, cost: 0 } } }), () => null, NOW);
  assert.equal(idle.summary, "idle · 3 run");
  assert.equal(M.agentsBlock(feed({ agents: null }), () => null, NOW).summary, "—");
  const waiting = M.agentsBlock(feed({ agents: { items: [{ id: "w", name: "gentle-ai-verify", state: "waiting", spend: { tokens: 0, cost: 0 } }, { id: "q", name: "gentle-ai-explore", state: "queued", spend: {} }, { id: "f", name: "gentle-ai-worker", state: "failed", spend: {} }], active: 2, spend: { runs: 3 } } }), () => null, NOW);
  assert.deepEqual(waiting.rows.map((r) => [r.kind, r.glyph, r.stoppable]), [["blocked", "⊘", true], ["pending", "○", true], ["failed", "✕", false]]);
});

test("AGENTS: every live subagent, then at most 3 finished ones (a long session has dozens); the rest is `… N más`", () => {
  const items = [...Array.from({ length: 5 }, (_, i) => ({ id: `d${i}`, name: "gentle-ai-worker", state: "done", spend: { tokens: 1000 } })), { id: "live", name: "gentle-ai-explore", state: "running", spend: { tokens: 10 } }];
  const b = M.agentsBlock(feed({ agents: { items, active: 1, spend: { runs: 6 } } }), () => null, NOW);
  assert.deepEqual(b.rows.map((r) => r.id), ["live", "d0", "d1", "d2"]);
  assert.equal(b.more, 2);
});

test("gentleItems: the profile pin action names the standard's profile, whatever the session runs now (`current` is not a profile to publish)", () => {
  const items = G.gentleItems({ members: [{ short: null, feed: feed({ model: { id: "m", profile: { name: "current", tier: null } }, profiles: { active: "current" } }) }], files: { agents: "x", pin: null } });
  assert.equal(items.find((i) => i.key === "gentle:pin").action, "fija el perfil del proyecto con /gentle:profiles publish Flujo (crea .pi/gentle-ai/profile.json)");
});

test("CHANGES: status letter, +/− (no count when null), the agent's own worktree root for the diff viewer", () => {
  const b = M.changesBlock(feed());
  assert.equal(b.summary, "3 files · +82 −10");
  assert.equal(b.root, "C:/p");
  assert.deepEqual(b.files.map((f) => [f.letter, f.kind, f.name, f.path, f.added, f.deleted]), [
    ["M", "muted", "CuartelesController.cs", "Api/Controllers/CuartelesController.cs", 64, 1],
    ["A", "ok", "CuartelSemanalDto.cs", "Api/Dtos/CuartelSemanalDto.cs", 18, null],
    ["D", "err", "Old.cs", "Api/Old.cs", 0, 9],
  ]);
  assert.equal(M.changesBlock(feed({ changes: null })).summary, "—");
  assert.equal(M.changesBlock(feed({ changes: { files: [], summary: { files: 0, added: 0, deleted: 0 }, worktrees: [] } })).summary, "0 files");
  assert.equal(M.changesBlock(feed({ changes: { files: [{ path: "a", status: "modified", added: 1, deleted: 0 }], summary: { files: 1, added: 1, deleted: 0 }, worktrees: [] } })).summary, "1 file · +1 −0");
});

test("STATS: profile, spent, tokens, cache, tools (failed is the warning), agents, model, context — what the feed has, — for the rest", () => {
  const b = M.statsBlock(feed());
  const row = (k) => b.rows.find((r) => r.key === k);
  assert.deepEqual(b.rows.map((r) => r.key), ["profile", "spent", "tokens", "cache", "tools", "agents", "model", "context"]);
  assert.equal(b.summary, "$8.45 sub · cache 96%");
  assert.equal(b.warn, false);
  const text = (r) => r.segs.map((s) => s.t).join("");
  assert.equal(text(row("profile")), "Flujo · standard");
  assert.equal(text(row("spent")), "$8.45 sub · 131 turns · 1h48m");
  assert.equal(text(row("tokens")), "in 540 · out 96k");
  assert.equal(text(row("cache")), "96% hit · 52M read");
  assert.equal(text(row("tools")), "163 calls · 4 failed");
  assert.equal(row("tools").segs.find((s) => s.t === "4 failed").warn, true);
  assert.equal(text(row("agents")), "9 runs · 29M · $2.30");
  assert.equal(text(row("model")), "claude-sonnet-5-5");
  assert.equal(row("model").sub.map((s) => s.t).join(""), "131 turns · 61M · $8.45");
  assert.equal(text(row("context")), "44% usado · 88k/200k");
  const bare = M.statsBlock({ identity: {} });
  assert.deepEqual(bare.rows.map((r) => text(r)), ["—", "—", "—", "—", "—", "—", "—", "—"]);
  assert.equal(bare.summary, "—");
  const calm = M.statsBlock(feed({ stats: { ...feed().stats, toolErrors: 0, cacheHitRate: null } }));
  assert.equal(text(calm.rows.find((r) => r.key === "tools")), "163 calls · 0 failed");
  assert.equal(calm.rows.find((r) => r.key === "tools").segs.some((s) => s.warn), false);
  assert.equal(text(calm.rows.find((r) => r.key === "cache")), "—");
});

test("STATS: a profile other than «Flujo» is the warning, with the action that fixes it (copyable)", () => {
  const b = M.statsBlock(feed({ model: { id: "m", effort: null, profile: { name: "default", tier: null } } }), {});
  assert.equal(b.warn, true);
  const p = b.rows[0];
  assert.equal(p.segs.map((s) => s.t).join(""), "default · se esperaba Flujo");
  assert.equal(p.segs[0].warn, true);
  assert.equal(p.action, "/gentle:profiles → elige «Flujo» → Use in this session");
  assert.match(b.summary, /profile default$/);
  assert.equal(M.statsBlock(feed({ model: { id: "m", profile: { name: null } }, profiles: { active: "Flujo" } })).warn, false, "profiles.active names it when the model does not");
});

// ---- ODD tasks ----------------------------------------------------------------------------------------------------------------
const DOC_A = `# Feature: cuarteles

## Specs
- **S1 Contrato.** a
- **S2 Endpoint.** b
- **S3 Grilla.** c
- **S4 Accesibilidad.** d

## Tasks
- [x] T1 [S1] DTO del contrato — route: orquestador — commit: a41f9c2
- [ ] T2 [S1,S2] Endpoint semanal — route: be-writer
- [ ] T3 [S3] Grilla semanal — route: writer
- [ ] T4 [S2,S3] Revisión RDD y cierre — route: parent
- [x] T5 [S2] Script sin dueño — commit: (perfil, parent)

## Log
- L1
`;
test("odd.js: every task keeps its state, title, specs, route and commit (hash or the text in parentheses); summaries carry all of them", () => {
  const d = O.parseOdd(DOC_A, "cuarteles.md");
  assert.deepEqual(d.tasks.map((t) => [t.id, t.done, t.commit]), [["T1", true, "a41f9c2"], ["T2", false, ""], ["T3", false, ""], ["T4", false, ""], ["T5", true, "(perfil, parent)"]]);
  const s = O.summarize(d);
  assert.equal(s.allTasks.length, 5);
  assert.deepEqual(s.allTasks.map((t) => t.id), ["T1", "T2", "T3", "T4", "T5"]);
  assert.deepEqual(s.tasks, { total: 5, done: 2, open: 3 });
});

// ---- compliance -------------------------------------------------------------------------------------------------------------
const it = (key, status, extra = {}) => ({ key, section: "cumplimiento", label: key, status, ...extra });

test("gentleItems: profile «Flujo» expected (a wrong profile is a warning, with no role named), RDD moved to its own group, AGENTS.md and the pin in the Gentle Shell group", () => {
  const items = G.gentleItems({
    members: [{ short: "s1", feed: feed() }, { short: "s2", feed: feed({ model: { id: "m", profile: { name: "default", tier: null } } }) }, { short: null, feed: feed({ model: { id: "m", profile: { name: "otro", tier: null } } }) }],
    rdd: { effective: "on" }, files: { agents: "# reglas", pin: null },
  });
  const by = Object.fromEntries(items.map((i) => [i.key, i]));
  assert.deepEqual([by["gentle:perfil:s1"].status, by["gentle:perfil:s1"].label, by["gentle:perfil:s1"].owner], ["ok", "s1 · perfil «Flujo» · standard", "s1"]);
  assert.deepEqual([by["gentle:perfil:s2"].status, by["gentle:perfil:s2"].label], ["warn", "s2 · usa el perfil «default», se esperaba «Flujo»"]);
  assert.equal(by["gentle:perfil:s2"].action, "/gentle:profiles → elige «Flujo» → Use in this session");
  assert.deepEqual([by["gentle:perfil:sesion"].status, by["gentle:perfil:sesion"].action], ["warn", "/gentle:profiles → elige «Flujo» → Use in this session"]);
  assert.equal(by["gentle:rdd"], undefined, "the RDD switch is the RDD group's (rddItems)");
  assert.equal(by["file:AGENTS.md"].group, "Gentle Shell");
});

test("rddItems: the global switch and the review each session waits on; they are their own group `RDD`", () => {
  const items = G.rddItems({ members: [{ short: "s1", feed: feed({ review: { state: "consent", label: "Consent", scope: "T2" } }) }, { short: "s2", feed: feed({ review: { state: "approved", label: "Approved", scope: "T3" } }) }], rdd: { effective: "off" } });
  const by = Object.fromEntries(items.map((i) => [i.key, i]));
  assert.ok(items.every((i) => i.group === "RDD"));
  assert.deepEqual([by["gentle:rdd"].status, by["gentle:rdd"].action], ["warn", G.RDD_ENABLE]);
  assert.deepEqual([by["rdd:review:s1"].status, by["rdd:review:s1"].owner], ["warn", "s1"]);
  assert.match(by["rdd:review:s1"].label, /^s1 · revisión Consent · T2/);
  assert.equal(by["rdd:review:s1"].action, "Responde el consentimiento de la revisión en esta sesión");
  assert.equal(by["rdd:review:s2"].status, "ok");
  assert.equal(G.rddItems({ members: [], rdd: { effective: "on" } })[0].label, "RDD activado");
  assert.equal(G.rddItems({ members: [], rdd: null })[0].status, "info");
});

test("complianceGroups: OpenSpec, Documento ODD, RDD, Estándar Gentle Shell and the local rules in that order; failing first with their action, the rest `N cumplen`", () => {
  const items = [
    it("openspec:1:config", "warn", { group: "OpenSpec", action: "crea openspec/config.yaml" }), it("file:README.md", "ok", { group: "OpenSpec" }),
    it("odd:a.md:uncovered", "warn", { group: "ODD", action: "añade T#" }), it("odd:a.md:ok", "ok", { group: "ODD" }),
    it("gentle:rdd", "ok", { group: "RDD" }), it("rdd:review:BE", "fail", { group: "RDD", owner: "BE", action: "responde" }),
    it("gentle:perfil:FE", "fail", { group: "Gentle Shell", owner: "FE", action: "/gentle:profiles" }), it("gentle:modo:BE", "warn", { group: "Gentle Shell", owner: "BE", action: "/gentle:mode normal" }),
    it("reglas:docker", "fail", { group: "Pack demo", action: "crea Dockerfile" }), it("reglas:lic", "ok", { group: "Pack demo" }),
    it("openspec:2:okf", "info", { group: "OKF" }),
  ];
  const r = C.complianceGroups(items, { levels: { openspec: "Nivel 1 de 2" }, pack: { state: "ok", name: "Pack demo" } });
  assert.deepEqual(r.groups.map((g) => [g.id, g.title]), [["openspec", "OpenSpec"], ["odd", "Documento ODD"], ["rdd", "RDD"], ["gentle", "Estándar Gentle Shell"], ["org", "Reglas de la organización"]]);
  const g = (id) => r.groups.find((x) => x.id === id);
  assert.equal(g("openspec").level, "Nivel 1 de 2");
  assert.deepEqual(g("gentle").bad.map((i) => [i.key, i.mark, i.owner]), [["gentle:perfil:FE", "✕", "FE"], ["gentle:modo:BE", "!", "BE"]]);
  assert.deepEqual([g("openspec").counts, g("odd").counts, g("org").counts], [{ fail: 0, warn: 1, ok: 1 }, { fail: 0, warn: 1, ok: 1 }, { fail: 1, warn: 0, ok: 1 }]);
  assert.equal(g("org").level, "Pack demo");
  assert.equal(g("rdd").good.length, 1);
  assert.deepEqual([r.counts.fail, r.counts.warn, r.counts.ok], [3, 3, 4], "info items are not counted");
  });

test("complianceGroups: no local pack says `sin paquete local`; a broken pack is a failing item of the group; nothing is hidden", () => {
  const items = [it("odd:x", "fail", { group: "ODD", action: "a" }), it("gentle:perfil:sesion", "fail", { group: "Gentle Shell", action: "b" }), it("gentle:modo:sesion", "ok", { group: "Gentle Shell" })];
  const all = C.complianceGroups(items, { pack: { state: "none" } });
  assert.deepEqual(all.groups.map((g) => g.id), ["odd", "gentle", "org"]);
  const org = all.groups.find((x) => x.id === "org");
  assert.deepEqual([org.empty, org.level], ["sin paquete local", ""]);
  assert.deepEqual([all.counts.fail, all.counts.ok], [2, 1]);
  assert.ok(!("hidden" in all));
  const err = C.complianceGroups([it("reglas:paquete", "warn", { group: "Reglas de la organización", action: "corrige" })], { pack: { state: "error", error: "no es JSON válido" } });
  assert.equal(err.groups.find((x) => x.id === "org").bad.length, 1);
});

test("the pure modules of the work tabs import only their siblings, write or run nothing and name no organisation", () => {
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".js") && n !== "ui.js" && n !== "peek.js")) { // ui.js (T10C) draws: it imports gpui, like the tabs
    const text = fs.readFileSync(path.join(dir, f), "utf8").replace(/\/\/.*$/gm, "");
    assert.ok(!/^\s*import\b(?!.*from "\.\/[a-z-]+\.js";)/m.test(text), `${f}: only sibling imports`);
    assert.ok(!/writeFile|writeTextFile|(?<![.\w])exec\(|\bfetch\(|\bfs\./.test(text), f);
    assert.ok(!new RegExp(["ran" + "co", "ran" + "cagua", "exporta" + "dora", "estima" + "ciones"].join("|"), "i").test(text), f);
  }
});
