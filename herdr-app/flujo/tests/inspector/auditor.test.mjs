// RB-12d (S5): the pure modules of the Auditor tab (mods/es-inspector/auditor/): ODD parser and coverage, the local rule pack,
// the Gentle Shell standard, the semáforo. Fixtures use fictitious projects.
// Run:  node --test flujo/tests/inspector/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, "..", "..", "..", "mods", "es-inspector", "auditor");
const load = (f) => import(pathToFileURL(path.join(dir, f)).href);
const O = await load("odd.js");
const R = await load("rules.js");
const G = await load("gentle.js");
const V = await load("verdict.js");

const DOC = `# Feature: demo-flujo (Demo app)

Intro.

## Specs
- **S1 Login.** Users sign in.
- **S2 Informe (borrador).** A report.
- **S3 Sin tarea.** Nobody works on it.

## Contract
- Not a spec: **S9 ignorada.**

## Tasks
- [x] T1 [S1] login form — route: writer
- [ ] T2 [S1,S2] report endpoint — route: manual
- [ ] T3 [S7] points to nothing — route: writer
- [x] T4 spec-less cleanup
- [ ] T5b [S2] second report task

## Log
- L1 started
`;

test("parseOdd: feature, specs, tasks with specs, route and done flag; other sections are not specs", () => {
  const d = O.parseOdd(DOC, "odd/tasks/demo-flujo.md");
  assert.equal(d.feature, "demo-flujo");
  assert.deepEqual(d.specs.map((s) => [s.id, s.title]), [["S1", "Login"], ["S2", "Informe (borrador)"], ["S3", "Sin tarea"]]);
  assert.deepEqual(d.tasks.map((t) => [t.id, t.done, t.specs, t.route]), [
    ["T1", true, ["S1"], "writer"], ["T2", false, ["S1", "S2"], "manual"], ["T3", false, ["S7"], "writer"], ["T4", true, [], ""], ["T5b", false, ["S2"], ""],
  ]);
  assert.equal(d.tasks[0].title, "login form");
  assert.deepEqual(d.sections, { specs: true, tasks: true, log: true });
});

test("parseOdd: no heading uses the file name; CRLF and a BOM are fine; garbage gives an empty document", () => {
  const d = O.parseOdd("\uFEFF## Specs\r\n- **S1 A.** x\r\n## Tasks\r\n- [ ] T1 [S1] t — route: writer\r\n", "C:\\p\\odd\\tasks\\mi-cosa.md");
  assert.equal(d.feature, "mi-cosa");
  assert.equal(d.specs.length, 1);
  assert.equal(d.tasks.length, 1);
  const e = O.parseOdd("\u0000\u0001 not markdown", "x.md");
  assert.deepEqual([e.specs.length, e.tasks.length], [0, 0]);
  assert.deepEqual(e.sections, { specs: false, tasks: false, log: false });
});

test("summarize: S#→T# coverage, open/done, tasks without spec or route, references to unknown specs, phase", () => {
  const s = O.summarize(O.parseOdd(DOC, "odd/tasks/demo-flujo.md"));
  assert.deepEqual(s.specs.map((x) => [x.id, x.state, x.tasks]), [["S1", "abierta", ["T1", "T2"]], ["S2", "abierta", ["T2", "T5b"]], ["S3", "sin-tarea", []]]);
  assert.deepEqual(s.uncovered, ["S3"]);
  assert.deepEqual(s.noSpec, ["T4"]);
  assert.deepEqual(s.noRoute, ["T4", "T5b"]);
  assert.deepEqual(s.badRef, ["S7"]);
  assert.deepEqual(s.tasks, { total: 5, done: 2, open: 3 });
  assert.equal(s.phase, "build");
  assert.deepEqual(s.missingSections, []);
});

test("phase: spec → plan → build → close", () => {
  const phase = (t) => O.summarize(O.parseOdd(t, "a.md")).phase;
  assert.equal(phase("# x\n## Tasks\n"), "spec");
  assert.equal(phase("## Specs\n- **S1 A.** x\n"), "plan");
  assert.equal(phase("## Specs\n- **S1 A.** x\n## Tasks\n- [ ] T1 [S1] a — route: writer\n"), "build");
  assert.equal(phase("## Specs\n- **S1 A.** x\n## Tasks\n- [x] T1 [S1] a — route: writer\n"), "close");
  assert.equal(O.PHASE_WORD.close, "Cerrar");
});

test("summarizeDocs / activeDoc: newest first; the active one is the newest with open tasks", () => {
  const docs = [
    { file: "old-done.md", text: "## Specs\n- **S1 A.** x\n## Tasks\n- [x] T1 [S1] a — route: writer\n## Log\n", mtime: 3 },
    { file: "work.md", text: DOC, mtime: 2 },
    { file: "older.md", text: DOC, mtime: 1 },
  ];
  const list = O.summarizeDocs(docs);
  assert.deepEqual(list.map((s) => s.file), ["old-done.md", "work.md", "older.md"]);
  assert.equal(O.activeDoc(list).file, "work.md");
  assert.equal(O.activeDoc([list[0]]).file, "old-done.md");
  assert.equal(O.activeDoc([]), null);
  assert.equal(O.summarizeDocs(Array.from({ length: 30 }, (_, i) => ({ file: `d${i}.md`, text: "", mtime: i }))).length, 12);
});

test("oddItems: one item per kind of problem per document, each with its exact action text; a clean document is one ok line", () => {
  const items = O.oddItems(O.summarizeDocs([{ file: "demo-flujo.md", text: DOC, mtime: 1 }]));
  const by = Object.fromEntries(items.map((i) => [i.key.split(":").pop(), i]));
  assert.equal(by.uncovered.status, "warn");
  assert.equal(by.uncovered.label, "demo-flujo: 1 specs sin tarea (S3)");
  assert.equal(by.uncovered.action, "añade en odd/tasks/demo-flujo.md una tarea con [S3] (p. ej. «- [ ] T# [S3] … — route: writer»)");
  assert.equal(by.nospec.action, "enlaza a una spec las tareas T4 de odd/tasks/demo-flujo.md (p. ej. «[S1]» tras el id)");
  assert.equal(by.noroute.action, "añade «— route: writer» (o la ruta que corresponda) a las tareas T4, T5b de odd/tasks/demo-flujo.md");
  assert.equal(by.badref.action, "corrige en odd/tasks/demo-flujo.md las referencias S7 o añade esas specs a ## Specs");
  const clean = O.oddItems(O.summarizeDocs([{ file: "ok.md", text: "# ok\n## Specs\n- **S1 A.** x\n## Tasks\n- [x] T1 [S1] a — route: writer\n## Log\n", mtime: 1 }]));
  assert.deepEqual(clean.map((i) => [i.status, i.label]), [["ok", "ok: 1/1 tareas · 1 specs cubiertas"]]);
  const broken = O.oddItems(O.summarizeDocs([{ file: "b.md", text: "# b\nnothing", mtime: 1 }]));
  assert.equal(broken[0].status, "fail");
  assert.equal(broken[0].action, "añade a odd/tasks/b.md las secciones «## Specs», «## Tasks», «## Log»");
});

test("oddItems: no document at all is one warning with the action to create it", () => {
  const [one, ...rest] = O.oddItems([]);
  assert.equal(rest.length, 0);
  assert.deepEqual([one.status, one.action], ["warn", "crea odd/tasks/<feature>.md con las secciones ## Specs, ## Tasks y ## Log"]);
});

test("long id lists are cut with an ellipsis", () => {
  const tasks = Array.from({ length: 9 }, (_, i) => `- [ ] T${i + 1} [S1] a — route: writer`).join("\n");
  const s = O.summarize(O.parseOdd(`## Specs\n- **S1 A.** x\n- ${Array.from({ length: 9 }, (_, i) => `**S${i + 2} B.** y`).join("\n- ")}\n## Tasks\n${tasks}\n## Log\n`, "a.md"));
  assert.match(O.oddItems([s]).find((i) => i.key.endsWith(":uncovered")).label, /\(S2, S3, S4, S5, S6, S7…\)/);
});

// ---- rule pack -------------------------------------------------------------------------------------------------------
const PACK = JSON.stringify({ nombre: "Estándar Demo", version: 3, reglas: [
  { id: "docker", titulo: "Dockerfile", tipo: "existe", ruta: "Dockerfile", gravedad: "fail", accion: "crea un Dockerfile" },
  { id: "nolog", titulo: "Sin log.txt", tipo: "no-existe", ruta: "log.txt" },
  { id: "lic", titulo: "README menciona licencia", tipo: "contiene", ruta: "README.md", patron: "[Ll]icen[cs]e" },
  { id: "nopass", titulo: "Sin password en config", tipo: "no-contiene", ruta: "config.yml", patron: "password:\\s*\\S+" },
  { id: "bad1", tipo: "existe", ruta: "../fuera" },
  { id: "bad2", tipo: "existe", ruta: "C:/Windows" },
  { id: "bad3", tipo: "contiene", ruta: ".env.local", patron: "x" },
  { id: "bad4", tipo: "contiene", ruta: "a.md", patron: "(" },
  { id: "bad5", tipo: "vuela", ruta: "a" },
  { id: "docker", tipo: "existe", ruta: "dup" },
] });

test("parseRulePack: valid rules are kept, unsafe or malformed ones are skipped with the reason, defaults filled", () => {
  const p = R.parseRulePack(PACK);
  assert.equal(p.ok, true);
  assert.deepEqual([p.name, p.version], ["Estándar Demo", "3"]);
  assert.deepEqual(p.rules.map((r) => [r.id, r.gravedad]), [["docker", "fail"], ["nolog", "warn"], ["lic", "warn"], ["nopass", "warn"]]);
  assert.equal(p.rules[1].accion, "elimina log.txt (la regla pide que no exista)");
  assert.equal(p.rules[2].accion, "haz que README.md contenga «[Ll]icen[cs]e»");
  assert.deepEqual(p.skipped.map((s) => [s.id, s.why]), [["bad1", "ruta con «..»"], ["bad2", "ruta absoluta"], ["bad3", "archivo de entorno"], ["bad4", "patrón inválido"], ["bad5", "tipo «vuela» desconocido"], ["docker", "id repetido"]]);
});

test("parseRulePack: not JSON / no list is an error, never a throw", () => {
  assert.deepEqual(R.parseRulePack("{oops"), { ok: false, error: "no es JSON válido" });
  assert.deepEqual(R.parseRulePack("{}"), { ok: false, error: "falta la lista «reglas»" });
  assert.deepEqual(R.parseRulePack("[1]"), { ok: false, error: "falta la lista «reglas»" });
  assert.equal(R.parseRulePack("\uFEFF" + PACK).ok, true);
});

test("evaluateRules: exists / not exists / contains / not contains read only through io; failing items carry the rule's action", async () => {
  const files = { "C:/p/README.md": "MIT License", "C:/p/log.txt": "x", "C:/p/config.yml": "password: hunter2" };
  const reads = [];
  const io = { exists: async (p) => p in files, readText: async (p) => { reads.push(p); return files[p] ?? null; } };
  const items = await R.evaluateRules(R.parseRulePack(PACK), { root: "C:\\p", io });
  assert.deepEqual(items.map((i) => [i.key, i.status, i.action]), [
    ["reglas:docker", "fail", "crea un Dockerfile"],
    ["reglas:nolog", "warn", "elimina log.txt (la regla pide que no exista)"],
    ["reglas:lic", "ok", null],
    ["reglas:nopass", "warn", "quita de config.yml lo que coincide con «password:\\s*\\S+»"],
  ]);
  assert.ok(reads.every((p) => p.startsWith("C:/p/")), "only under the project root");
  const failing = await R.evaluateRules(R.parseRulePack(PACK), { root: "C:/p", io: { exists: async () => { throw new Error("denied"); }, readText: async () => { throw new Error("denied"); } } });
  assert.ok(failing.every((i) => i.status !== "ok" && i.detail === "no se pudo leer"));
});

test("the rule pack lives under the Herdr home, is never shipped and no company rule is in the repository", () => {
  assert.equal(R.RULES_FILE, "flujo/auditor-reglas.local.json");
  assert.equal(R.NO_PACK, "sin paquete local");
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".js"))) {
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    assert.ok(!new RegExp(["ran" + "co", "ran" + "cagua", "exporta" + "dora"].join("|"), "i").test(text), `${f} names no organisation`);
  }
});

// ---- Gentle Shell standard -------------------------------------------------------------------------------------------
const feed = (mode, profile = { name: "Flujo", tier: "premium" }) => ({ model: { profile }, permission: { mode }, profiles: { active: profile?.name } });

test("gentleItems: profile, permission mode (yolo and super-yolo are flagged as warnings), RDD, AGENTS.md and the pin, with exact actions", () => {
  const items = [...G.gentleItems({
    members: [{ short: "s1", feed: feed("normal") }, { short: "s2", feed: feed("super-yolo") }, { short: "s3", feed: feed("yolo", null) }],
    files: { agents: "", pin: null },
  }), ...G.rddItems({ members: [], rdd: { effective: "off" } })]; // RB-12g: the RDD switch is its own group
  const by = Object.fromEntries(items.map((i) => [i.key, i]));
  assert.deepEqual([by["gentle:perfil:s1"].status, by["gentle:perfil:s1"].label], ["ok", "s1 · perfil «Flujo» · premium"]);
  assert.deepEqual([by["gentle:modo:s1"].status, by["gentle:modo:s1"].label], ["ok", "s1 · modo de permisos normal"]);
  assert.deepEqual([by["gentle:modo:s2"].status, by["gentle:modo:s2"].action], ["warn", "vuelve al modo normal de permisos con /gentle:mode normal"]);
  assert.equal(by["gentle:modo:s3"].status, "warn");
  assert.deepEqual([by["gentle:perfil:s3"].status, by["gentle:perfil:s3"].action], ["warn", "elige el perfil de esta sesión con /gentle:profiles"]);
  assert.deepEqual([by["gentle:rdd"].status, by["gentle:rdd"].action], ["warn", "gentle-ai review mode enable --scope global"]);
  assert.deepEqual([by["file:AGENTS.md"].status, by["file:AGENTS.md"].action], ["warn", "escribe las reglas para los agentes en AGENTS.md"]);
  assert.deepEqual([by["gentle:pin"].status, by["gentle:pin"].action], ["warn", "fija el perfil del proyecto con /gentle:profiles publish Flujo (crea .pi/gentle-ai/profile.json)"]);
});

test("gentleItems: everything fine is all ok; no session is an uncounted note; a missing AGENTS.md fails; a broken pin warns", () => {
  const ok = [...G.gentleItems({ members: [{ short: null, feed: feed("auto") }], files: { agents: "# reglas", pin: '{"profile":"Flujo"}' } }), ...G.rddItems({ members: [], rdd: { effective: "on" } })];
  assert.ok(ok.every((i) => i.status === "ok"), JSON.stringify(ok.filter((i) => i.status !== "ok")));
  assert.equal(ok.find((i) => i.key === "gentle:pin").label, "Perfil fijado «Flujo» en .pi/gentle-ai/profile.json");
  const none = [...G.gentleItems({ members: [], files: { agents: null, pin: "{oops" } }), ...G.rddItems({ members: [], rdd: null })];
  const by = Object.fromEntries(none.map((i) => [i.key, i]));
  assert.equal(by["gentle:sesion"].status, "info");
  assert.equal(by["gentle:rdd"].status, "info");
  assert.deepEqual([by["file:AGENTS.md"].status, by["file:AGENTS.md"].action], ["fail", "crea AGENTS.md en la raíz del proyecto (reglas para los agentes)"]);
  assert.equal(by["gentle:pin"].status, "warn");
  assert.match(by["gentle:pin"].action, /^repara \.pi\/gentle-ai\/profile\.json /);
  assert.deepEqual(G.parsePin('{"name":" X "}'), { ok: true, name: "X" });
  assert.deepEqual(G.parsePin("[]"), { ok: false, name: "" });
});

// ---- verdict -----------------------------------------------------------------------------------------------------------
const it = (key, status, extra = {}) => ({ key, section: "cumplimiento", label: key, status, ...extra });

test("verdict: the worst status wins, failing items come first, info is not counted, duplicates (same key) show once", () => {
  const v = V.verdict([it("a", "ok"), it("b", "warn"), it("c", "fail"), it("d", "info"), it("b", "fail"), it("e", "warn")]);
  assert.equal(v.level, "fail");
  assert.equal(v.word, "No cumple");
  assert.deepEqual(v.items.map((i) => i.key), ["c", "b", "e", "a", "d"]);
  assert.deepEqual([v.fails, v.warns, v.oks, v.total], [1, 2, 1, 4]);
  assert.deepEqual(v.failing.map((i) => i.key), ["c", "b", "e"]);
  assert.equal(V.verdict([it("a", "ok"), it("b", "warn")]).level, "warn");
  assert.equal(V.verdict([it("a", "ok")]).word, "Cumple");
  assert.equal(V.verdict([it("a", "info")]).word, "Sin datos");
  assert.equal(V.verdict([]).level, "none");
});

test("verdict badge: the strip shows `N fallan` / `N avisos` / `Cumple` and nothing without data", () => {
  assert.deepEqual(V.badge(V.verdict([it("a", "fail"), it("b", "fail")])), ["2 fallan", "err"]);
  assert.deepEqual(V.badge(V.verdict([it("a", "warn")])), ["1 avisos", "warn"]);
  assert.deepEqual(V.badge(V.verdict([it("a", "ok")])), ["Cumple", "ok"]);
  assert.deepEqual(V.badge(V.verdict([])), ["", null]);
});

test("openspecItems: level 0 fails, higher levels warn, an OKF repository that cannot be found is not counted; AGENTS.md shares its key with the Gentle Shell standard", async () => {
  const C = await import(pathToFileURL(path.join(dir, "..", "proyecto", "cumplimiento.js")).href);
  const files = new Set(["C:/p/README.md"]);
  const r = await C.checkCumplimiento({ root: "C:/p", okfRoot: "C:/okf", io: { exists: async (p) => files.has(p), readText: async () => null, readdir: async () => { throw new Error("no"); } } });
  const items = V.openspecItems(r);
  const by = Object.fromEntries(items.map((i) => [i.key, i]));
  assert.equal(by["file:README.md"].status, "ok");
  assert.deepEqual([by["file:AGENTS.md"].status, by["file:AGENTS.md"].action], ["fail", C.ACTIONS.agents]);
  assert.equal(by["openspec:1:config"].status, "warn");
  assert.equal(by["openspec:2:okf"].status, "info");
  assert.equal(C.ACTIONS.agents, G.AGENTS_ACTION, "one text, so the two sources dedupe to one finding");
  const merged = V.verdict([...items, ...G.gentleItems({ members: [], files: { agents: null, pin: null } })]);
  assert.equal(merged.items.filter((i) => i.key === "file:AGENTS.md").length, 1);
  assert.deepEqual(V.openspecItems(null), []);
});

test("the pure modules import nothing from the host and write or run nothing", () => {
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".js"))) {
    const text = fs.readFileSync(path.join(dir, f), "utf8").replace(/\/\/.*$/gm, "");
    assert.ok(!/^\s*import\b/m.test(text), f);
    assert.ok(!/writeFile|writeTextFile|(?<![.\w])exec\(|\bfetch\(|\bfs\./.test(text), f);
  }
});

test("gentleItems: while the project files are not read yet (files null) AGENTS.md and the pin are left out, not reported as missing", () => {
  const items = G.gentleItems({ members: [{ short: null, feed: feed("normal") }], files: null });
  assert.deepEqual(items.map((it) => it.key), ["gentle:perfil:sesion", "gentle:modo:sesion"]);
});
