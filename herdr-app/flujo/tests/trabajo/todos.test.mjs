// gentle-unico T10c (S6, S14): the Todos tab as data: the plan progress, the rows (status, `OpenSpec: <stage>` / `ODD: <state>` chip, `N workers →`),
// the expanded DESCRIPCIÓN and the CODELY MÍNIMO x/4 checklist, the filters and the selection filter. Pure (mods/es-inspector/trabajo/todos.js).
// Run:  node --test flujo/tests/trabajo/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector");
const T = await import(pathToFileURL(path.join(mod, "trabajo", "todos.js")).href);
const O = await import(pathToFileURL(path.join(mod, "auditor", "odd.js")).href);

const DOC = "# Feature: pedidos\n## Specs\n- **S1 Listar.** Mostrar las pedidos del cuartel.\n- **S2 Publicar.** Publicar una estimación validada.\n## Tasks\n- [x] T1 [S1] Listar pedidos — route: parent — commit: abc1234\n- [ ] T2 [S2] Publicar estimación — route: writer\n- [ ] T3 [S2] Notificar — route: writer\n## Log\n- L1\n";
const OTHER = "# Feature: otro\n## Specs\n- **S1 X.** y\n## Tasks\n- [ ] T1 [S1] Otra cosa — route: writer\n## Log\n- L1\n";
const repos = () => [{ name: "est", root: "C:/w/est", docs: O.summarizeDocs([{ file: "pedidos.md", text: DOC, mtime: 2 }, { file: "otro.md", text: OTHER, mtime: 1 }]) }];
const session = { name: "s", feed: { todo: { items: [{ id: 1, title: "T2 Publicar estimación", state: "in_progress" }] } } };
const agents = [
  { id: "a1", role: "worker", label: "Pub", prompt: "Spec: odd/tasks/pedidos.md, T2 + T3. ## Allowed edit surfaces - backend/src/**", state: "running" },
  { id: "a2", role: "explore", label: "Exp", prompt: "Spec: odd/tasks/pedidos.md, T3", state: "queued" },
];
const rowOf = (r, id) => r.rows.find((x) => x.id === id);

test("openspecStage: archived -> archive; tasks.md -> apply; design.md -> design; proposal only -> propose", () => {
  assert.equal(T.openspecStage({ name: "a", archived: true, files: ["proposal.md"] }), "archive");
  assert.equal(T.openspecStage({ name: "a", archived: false, files: ["proposal.md", "design.md", "tasks.md"] }), "apply");
  assert.equal(T.openspecStage({ name: "a", archived: false, files: ["proposal.md", "design.md"] }), "design");
  assert.equal(T.openspecStage({ name: "a", archived: false, files: ["proposal.md"] }), "propose");
});

test("changeFor: a change maps to a task by the T# in its folder name or by `odd/tasks/<doc>.md, T#` in its text; none otherwise", () => {
  const changes = [{ name: "t2-publicar", archived: false, files: ["tasks.md"], text: "" }, { name: "x", archived: true, files: [], text: "Spec: odd/tasks/pedidos.md, T1 + T4" }];
  assert.equal(T.changeFor(changes, "pedidos.md", "T2").name, "t2-publicar");
  assert.equal(T.changeFor(changes, "pedidos.md", "T1").name, "x");
  assert.equal(T.changeFor(changes, "pedidos.md", "T12"), null, "T1 is not T12");
  assert.equal(T.changeFor(changes, "pedidos.md", "T3"), null);
  assert.equal(T.changeFor([], "pedidos.md", "T3"), null);
});

test("buildTodos: header doc, Plan d/t, rows with status, ODD chip, workers count and the filters", () => {
  const r = T.buildTodos({ repos: repos(), session, agents, changed: [] });
  assert.deepEqual([r.doc.file, r.doc.feature], ["pedidos.md", "pedidos"]);
  assert.deepEqual(r.progress, { done: 1, total: 3 });
  assert.deepEqual(r.counts, { all: 3, pending: 0, active: 2, done: 1 });
  assert.deepEqual(r.rows.map((x) => [x.id, x.state, x.done]), [["T1", "done", true], ["T2", "active", false], ["T3", "active", false]]);
  assert.deepEqual(rowOf(r, "T1").chip, { kind: "odd", text: "ODD: hecha" });
  assert.deepEqual(rowOf(r, "T2").chip, { kind: "odd", text: "ODD: en curso" });
  assert.equal(rowOf(r, "T2").workers.length, 1);
  assert.equal(rowOf(r, "T3").workers.length, 2);
  assert.equal(rowOf(r, "T1").workers.length, 0);
  assert.equal(r.docs.length, 2, "doc selector lists every document");
  const pend = T.buildTodos({ repos: repos(), session: null, agents: [], changed: [], filter: "pending" });
  assert.deepEqual(pend.rows.map((x) => x.id), ["T2", "T3"]);
  assert.deepEqual(pend.rows.map((x) => x.chip.text), ["ODD: pendiente", "ODD: pendiente"]);
  assert.deepEqual(T.buildTodos({ repos: repos(), session, agents, changed: [], filter: "active" }).rows.map((x) => x.id), ["T2", "T3"]);
  assert.deepEqual(T.buildTodos({ repos: repos(), session, agents, changed: [], filter: "done" }).rows.map((x) => x.id), ["T1"]);
  assert.equal(pend.progress.total, 3, "the progress is the whole plan, not the filtered rows");
  assert.deepEqual(pend.counts, { all: 3, pending: 2, active: 0, done: 1 }, "the filter counts are those of the whole plan");
});

test("buildTodos: a doc can be chosen; `OpenSpec: <stage>` replaces the ODD chip when the task maps to a change", () => {
  const alt = T.buildTodos({ repos: repos(), session: null, agents: [], changed: [], docFile: "otro.md" });
  assert.deepEqual([alt.doc.feature, alt.progress], ["otro", { done: 0, total: 1 }]);
  const changes = { "C:/w/est": [{ name: "t1-listar", archived: true, files: [], text: "" }, { name: "t2-publicar", archived: false, files: ["proposal.md", "design.md"], text: "" }] };
  const r = T.buildTodos({ repos: repos(), session, agents, changed: [], changes });
  assert.deepEqual(rowOf(r, "T1").chip, { kind: "openspec", text: "OpenSpec: archive" });
  assert.deepEqual(rowOf(r, "T2").chip, { kind: "openspec", text: "OpenSpec: design" });
  assert.deepEqual(rowOf(r, "T3").chip, { kind: "odd", text: "ODD: en curso" });
});

test("buildTodos: DESCRIPCIÓN = the task title once + the linked spec S# text (never the raw line)", () => {
  const r = T.buildTodos({ repos: repos(), session: null, agents: [], changed: [] });
  const d = rowOf(r, "T2").description;
  assert.match(d.task, /^Publicar estimación/);
  assert.doesNotMatch(d.task, /\[S2\]| · /);
  assert.deepEqual(d.specs, [{ id: "S2", title: "Publicar", text: "Publicar una estimación validada." }]);
});

test("buildTodos: the selection filter: task wins, else the worker (by id, label or role); an empty selection filters nothing", () => {
  const base = { repos: repos(), session, agents, changed: [] };
  assert.deepEqual(T.buildTodos({ ...base, selection: { worker: "Pub", branch: null, task: "T2" } }).rows.map((x) => x.id), ["T2"]);
  assert.deepEqual(T.buildTodos({ ...base, selection: { worker: "Exp", branch: null, task: null } }).rows.map((x) => x.id), ["T3"]);
  assert.deepEqual(T.buildTodos({ ...base, selection: { worker: "worker", branch: null, task: null } }).rows.map((x) => x.id), ["T2", "T3"]);
  assert.equal(T.buildTodos({ ...base, selection: null }).rows.length, 3);
  assert.equal(T.buildTodos({ ...base, selection: { worker: null, branch: null, task: null } }).rows.length, 3);
  assert.equal(T.buildTodos({ ...base, selection: { worker: "Pub", branch: null, task: "T2" } }).selected, true);
  assert.equal(T.buildTodos({ ...base, selection: null }).selected, false);
});

test("buildTodos: no documents -> no doc, progress 0/0; the count label is done/total", () => {
  const r = T.buildTodos({ repos: [{ name: "x", root: "C:/x", docs: [] }], session: null, agents: [], changed: [] });
  assert.deepEqual([r.doc, r.progress, r.rows], [null, { done: 0, total: 0 }, []]);
  assert.equal(T.countLabel(r.progress), "0/0");
  assert.equal(T.countLabel({ done: 1, total: 3 }), "1/3");
});

test("codelyChecklist: four items; acceptance from the tests of the touched folders; names, controller logic and validation from the files; unknown stays unchecked with «no verificable»", () => {
  const unknown = T.codelyChecklist({ files: null, pruebas: null });
  assert.deepEqual(unknown.items.map((i) => [i.id, i.label, i.ok, i.known]), [
    ["acceptance", "Tests de aceptación", false, false], ["names", "Nombres expresivos", false, false],
    ["controller", "Sin lógica en el controlador", false, false], ["validation", "Validación de inputs", false, false]]);
  assert.ok(unknown.items.every((i) => i.tip === "no verificable"));
  assert.deepEqual([unknown.score, unknown.total], [0, 4]);
  const good = T.codelyChecklist({
    pruebas: "ok",
    files: [{ path: "src/EstimacionController.cs", text: "public IActionResult Post(Dto d) { if (!ModelState.IsValid) return BadRequest(); return Ok(service.Run(d)); }" }, { path: "src/PublicarEstimacion.cs", text: "class PublicarEstimacion {}" }],
  });
  assert.deepEqual(good.items.map((i) => i.ok), [true, true, true, true]);
  assert.equal(good.score, 4);
});

test("codelyChecklist: failing checks are known-false with a reason: controller with logic, generic names, no validation, missing acceptance test", () => {
  const logic = "class C { void A(){ if (a) {} for (;;) {} foreach (var x in y) {} while (z) {} } }";
  const r = T.codelyChecklist({ pruebas: "fail", files: [{ path: "src/utils.ts", text: "x" }, { path: "src/CursoController.ts", text: logic }] });
  const by = Object.fromEntries(r.items.map((i) => [i.id, i]));
  assert.deepEqual([by.acceptance.ok, by.acceptance.known], [false, true]);
  assert.deepEqual([by.names.ok, by.names.known], [false, true]);
  assert.match(by.names.tip, /utils\.ts/);
  assert.deepEqual([by.controller.ok, by.controller.known], [false, true]);
  assert.match(by.controller.tip, /CursoController\.ts/);
  assert.deepEqual([by.validation.ok, by.validation.known], [false, true]);
  assert.equal(r.score, 0);
});

test("codelyChecklist: files known but none is a controller -> controller stays unknown; unreadable files (text null) stay unknown", () => {
  const r = T.codelyChecklist({ pruebas: "ok", files: [{ path: "src/PublicarEstimacion.cs", text: "class P {}" }] });
  const by = Object.fromEntries(r.items.map((i) => [i.id, i]));
  assert.equal(by.controller.known, false);
  assert.match(by.controller.tip, /no verificable/);
  const unread = T.codelyChecklist({ pruebas: null, files: [{ path: "src/AController.cs", text: null }] });
  assert.equal(unread.items.find((i) => i.id === "controller").known, false);
  assert.equal(unread.items.find((i) => i.id === "validation").known, false);
  assert.equal(unread.items.find((i) => i.id === "names").ok, true, "names only need the path");
});

test("pruebasOf: the acceptance item of the touched components' «Pruebas mínimas» (n = 3): ok / fail / null", () => {
  const items = [{ group: "Pruebas mínimas", n: 1, status: "ok" }, { group: "Pruebas mínimas", n: 3, status: "fail" }];
  assert.equal(T.pruebasOf([{ items }]), "fail");
  assert.equal(T.pruebasOf([{ items: [{ group: "Pruebas mínimas", n: 3, status: "ok" }] }, { items }]), "fail", "any touched folder lacking it fails");
  assert.equal(T.pruebasOf([{ items: [{ group: "Pruebas mínimas", n: 3, status: "ok" }] }]), "ok");
  assert.equal(T.pruebasOf([{ items: [] }]), null);
  assert.equal(T.pruebasOf([]), null);
});

// ---- S15b: the default document is the one the session works on now; CODELY only where it applies ----
const mk = (file, tasks, mtime) => O.summarizeDocs([{ file, mtime, text: `# Feature: ${file.replace(/\.md$/, "")}\n## Specs\n- **S1 X.** y\n## Tasks\n${tasks}\n## Log\n- L1\n` }])[0];
const OPEN = "- [x] T1 [S1] Hecha — route: parent\n- [ ] T2 [S1] Abierta — route: writer";
const DONE = "- [x] T1 [S1] Hecha — route: parent";
const picked = (reposArg, extra = {}) => T.buildTodos({ repos: reposArg, session: null, agents: [], changed: [], ...extra }).doc?.file;
const two = () => [
  { name: "proyecto", root: "C:/w/proyecto", docs: [mk("flujo-agentes.md", OPEN, 5)] },
  { name: "herdr", root: "C:/h", docs: [mk("gentle-unico.md", OPEN, 9), mk("viejo.md", DONE, 20)] },
];

test("buildTodos default doc: the session's own document, else the newest with open tasks across ALL repos, else the newest; a manual choice wins", () => {
  assert.equal(picked(two(), { preferred: "flujo-agentes.md" }), "flujo-agentes.md", "the session names it");
  assert.equal(picked(two()), "gentle-unico.md", "no hint: open tasks beat a newer finished doc, and the newest open one wins across repos (not the first repo's)");
  assert.equal(picked(two(), { preferred: "no-existe.md" }), "gentle-unico.md", "a hint that matches nothing falls back");
  assert.equal(picked(two(), { preferred: "flujo-agentes.md", docFile: "viejo.md" }), "viejo.md", "the manual choice wins over the session's");
  const finished = [{ name: "a", root: "C:/a", docs: [mk("a.md", DONE, 1)] }, { name: "b", root: "C:/b", docs: [mk("b.md", DONE, 7)] }];
  assert.equal(picked(finished), "b.md", "all finished: the most recently modified");
  const r = T.buildTodos({ repos: two(), session: null, agents: [], changed: [], preferred: "gentle-unico.md" });
  assert.equal(r.doc.repoRoot, "C:/h");
  assert.equal(r.docs.length, 3, "the selector keeps listing every document");
});

test("codelyFor: only a task touching a code component (backend / frontend, or one with minimum tests) gets the checklist; Herdr mods and docs get applies:false", () => {
  const files = [{ path: "C:/h/mods/x.js", text: "x" }];
  const none = T.codelyFor({ touched: [], files });
  assert.deepEqual([none.applies, none.items, none.score, none.total], [false, [], 0, 4]);
  assert.equal(T.codelyFor({ touched: [{ role: "otro", items: [] }], files }).applies, false, "a component with no role and no minimum tests is not a code component");
  const be = T.codelyFor({ touched: [{ role: "backend", items: [{ group: "Pruebas mínimas", n: 3, status: "ok" }] }], files });
  assert.equal(be.applies, true);
  assert.equal(be.total, 4);
  assert.equal(be.items.length, 4);
  assert.equal(be.items.find((i) => i.id === "acceptance").ok, true);
  assert.equal(T.codelyFor({ touched: [{ role: "frontend", items: [] }], files: null }).applies, true);
  assert.equal(T.codelyFor({ touched: [{ role: "otro", items: [{ group: "Pruebas mínimas", n: 1, status: "fail" }] }], files }).applies, true, "minimum tests apply to it");
});

// ---- S15b (2): task documents in the formats real projects use (fixtures: the shapes found in a real project, names anonymized) ----
const TABLE_COMMITS = `# Feature X: algo
## Specs
- **S1 · Alcance.** Texto uno.
- **S2 · Listado.** Texto dos.
## Tasks

| ID | Specs | Ruta | Commits |
|---|---|---|---|
| T1 Especificación y diseño | S1–S2 | openspec, design | 8ded701, 9644aaf |
| T2 Migración y validador | S2 | BE | 40f355a |
| T3 \`GET /\` y \`POST /operaciones\` | S1, S2 | BE (gentle-ai-worker) | — |
| T4 Concurrencia FE | S2 | FE (gentle-ai-worker) | — |

## Log
- L1 algo
`;
const TABLE_ESTADO = `# Feature Y
## Specs
- **S1 Uno.** a
## Tasks

| ID | Specs | Ruta | Estado | Evidencia |
|---|---|---|---|---|
| T0 | S0 | inline | hecha | \`foto.mjs\`: 13 pantallas |
| T1 | S1 | worker (BE: \`x.ts\`) | pendiente | — |
| T2 | — | Fase 1: proyectos móviles | hecho | \`4d81ffa\` |

## Log
`;
const TABLE_AUDIT = `# Auditoría
## Tasks

| ID | Specs | Route | Findings | Commit |
|---|---|---|---|---|
| T1 | S1-S3 | W1 gentle-ai-worker (backend) | B-05, B-16 | — |
| T2 | S4 | W2 | F-06 | abc1234 |
`;
const BULLETS = `# Feature Z
## Specs
- **S1 Uno.** a
## Tasks
- R1. S1, S2 · migración E1 (estimacion.tipo) · worker · commit: 7fb679e
- R2. S1, S3 · backend tolerante · worker · commits: a384343 (lógica), 7f243c7 (snapshots)
- T3. S4 frontend (modal) · worker + parent · commit: 248a21c
- T4. S5 · pendiente sin commit · worker
`;
const OPENSPEC = `# Tasks: cambio
## 1. Backend
- [x] 1.1 Crear migración
- [ ] 1.2 Endpoint de listado
## 2. Frontend
- [ ] 2.1 Vista del listado
`;
const HEADINGS = `# Feature H
## Tasks
### T1 Primera ✓
### T2 Segunda
- [x] T3 Con checkbox [S1] — route: parent
`;
const idsOf = (text) => O.parseOdd(text, "x.md").tasks;

test("parseOdd: a table with ID / Specs / Ruta / Commits (the id cell carries the title): done = it has commits, `—` = open; spec ranges expand", () => {
  const t = idsOf(TABLE_COMMITS);
  assert.deepEqual(t.map((x) => [x.id, x.done]), [["T1", true], ["T2", true], ["T3", false], ["T4", false]]);
  assert.equal(t[0].title, "Especificación y diseño");
  assert.deepEqual(t[0].specs, ["S1", "S2"]);
  assert.deepEqual(t[2].specs, ["S1", "S2"]);
  assert.equal(t[2].title, "`GET /` y `POST /operaciones`");
  assert.equal(t[1].route, "BE");
  assert.equal(t[0].commit, "8ded701, 9644aaf");
  assert.equal(t[2].commit, "");
  const s = O.summarize(O.parseOdd(TABLE_COMMITS, "x.md"));
  assert.deepEqual(s.tasks, { total: 4, done: 2, open: 2 });
  assert.deepEqual(O.parseOdd(TABLE_COMMITS, "x.md").specs.map((x) => x.title), ["Alcance", "Listado"], "a `S1 · Title.` spec has no leading dot in its title");
});

test("parseOdd: a table with an Estado column (hecha / hecho = done) and one with Findings + Commit; the title falls back to the evidence, then to the route", () => {
  const t = idsOf(TABLE_ESTADO);
  assert.deepEqual(t.map((x) => [x.id, x.done]), [["T0", true], ["T1", false], ["T2", true]]);
  assert.equal(t[0].title, "`foto.mjs`: 13 pantallas");
  assert.equal(t[2].title, "Fase 1: proyectos móviles", "evidence that is only a hash gives way to the route");
  assert.equal(t[2].commit, "4d81ffa");
  assert.deepEqual(t[2].specs, []);
  const a = idsOf(TABLE_AUDIT);
  assert.deepEqual(a.map((x) => [x.id, x.done, x.specs.join("+")]), [["T1", false, "S1+S2+S3"], ["T2", true, "S4"]]);
});

test("parseOdd: checkbox-less bullets (`- R1. S1, S2 · title · route · commit: hash`), OpenSpec numbered tasks under `## 1. Backend`, and `### T1 title ✓` headings", () => {
  const b = idsOf(BULLETS);
  assert.deepEqual(b.map((x) => [x.id, x.done]), [["R1", true], ["R2", true], ["T3", true], ["T4", false]]);
  assert.deepEqual(b[0].specs, ["S1", "S2"]);
  assert.equal(b[0].title, "migración E1 (estimacion.tipo)");
  assert.equal(b[2].title, "frontend (modal)");
  assert.deepEqual(b[2].specs, ["S4"]);
  assert.equal(b[0].route, "worker");
  const o = idsOf(OPENSPEC);
  assert.deepEqual(o.map((x) => [x.id, x.done, x.title]), [["1.1", true, "Crear migración"], ["1.2", false, "Endpoint de listado"], ["2.1", false, "Vista del listado"]]);
  const h = idsOf(HEADINGS);
  assert.deepEqual(h.map((x) => [x.id, x.done, x.title]), [["T1", true, "Primera"], ["T2", false, "Segunda"], ["T3", true, "Con checkbox"]]);
});

test("parseOdd (preserve): the checkbox format still parses as before", () => {
  const t = idsOf(DOC);
  assert.deepEqual(t.map((x) => [x.id, x.done, x.route, x.specs.join(","), x.title]), [["T1", true, "parent", "S1", "Listar pedidos"], ["T2", false, "writer", "S2", "Publicar estimación"], ["T3", false, "writer", "S2", "Notificar"]]);
  assert.equal(t[0].commit, "abc1234");
});

// ---- S15b (2): the session's own to-dos are ALWAYS listed ----
const todoItems = [
  { id: 1, title: "T1 Especificación y diseño", state: "done" },
  { id: 2, title: "T20 BE concurrencia: correcciones", state: "in_progress" },
  { id: 3, title: "Nivel 2: bundle OKF", state: "blocked", note: "falta acceso" },
  { id: 4, title: "Replicar 067 local", state: "pending" },
  { id: 5, title: "Terminada suelta", state: "done" },
];
const docRepos = () => [{ name: "p", root: "C:/p", docs: O.summarizeDocs([{ file: "x.md", text: TABLE_COMMITS.replace("T4 Concurrencia FE", "T20 Concurrencia BE"), mtime: 3 }]) }];

test("buildTodos: with no document the session's to-dos are the plan (d/t from the feed), every one listed with its state", () => {
  const r = T.buildTodos({ repos: [], session: { name: "s", feed: { todo: { items: todoItems, progress: { done: 2, total: 5 } } } }, agents: [], changed: [] });
  assert.equal(r.doc, null);
  assert.deepEqual(r.progress, { done: 2, total: 5 });
  assert.deepEqual(r.session.rows.map((x) => [x.title, x.state, x.bucket]), [
    ["T1 Especificación y diseño", "done", "done"], ["T20 BE concurrencia: correcciones", "active", "active"], ["Nivel 2: bundle OKF", "blocked", "active"], ["Replicar 067 local", "pending", "pending"], ["Terminada suelta", "done", "done"]]);
  assert.equal(r.session.rows[2].note, "falta acceso");
  assert.deepEqual(r.counts, { all: 5, pending: 1, active: 2, done: 2 });
  assert.deepEqual(T.buildTodos({ repos: [], session: { name: "s", feed: { todo: { items: todoItems } } }, agents: [], changed: [], filter: "active" }).session.rows.map((x) => x.state), ["active", "blocked"], "filters apply; the plan falls back to the count of the items");
  assert.deepEqual(T.buildTodos({ repos: [], session: { name: "s", feed: { todo: { items: todoItems } } }, agents: [], changed: [] }).progress, { done: 2, total: 5 });
});

test("buildTodos: with a document the to-dos that map to its T# mark its rows; the others stay under `Sesión`; the Plan stays the document's", () => {
  const r = T.buildTodos({ repos: docRepos(), session: { name: "s", feed: { todo: { items: todoItems } } }, agents: [], changed: [] });
  assert.equal(r.doc.file, "x.md");
  assert.deepEqual(r.progress, { done: 2, total: 4 });
  assert.equal(r.rows.find((x) => x.id === "T20").state, "active", "the live to-do drives its row");
  assert.deepEqual(r.session.rows.map((x) => x.title), ["Nivel 2: bundle OKF", "Replicar 067 local", "Terminada suelta"], "matched to-dos are not repeated");
  assert.deepEqual(r.session.progress, { done: 1, total: 3 });
  assert.equal(r.session.rows.every((x) => typeof x.key === "string"), true);
  const none = T.buildTodos({ repos: docRepos(), session: null, agents: [], changed: [] });
  assert.deepEqual(none.session.rows, []);
});

test("pickDoc: the document whose task ids match the session's to-dos wins when nothing names one", () => {
  const docs = [{ repoRoot: "a", file: "nuevo.md", open: 3, mtime: 9, ids: ["T1", "T2"] }, { repoRoot: "a", file: "estim.md", open: 3, mtime: 1, ids: ["T20", "T21", "T22"] }];
  assert.equal(T.pickDoc(docs, { matchIds: ["T20", "T21"] }).file, "estim.md");
  assert.equal(T.pickDoc(docs, { matchIds: [] }).file, "nuevo.md", "no to-do ids: the newest with open tasks");
  assert.equal(T.pickDoc(docs, { matchIds: ["T20"], preferred: "nuevo.md" }).file, "nuevo.md", "the session's launch still wins");
  assert.equal(T.pickDoc(docs, { matchIds: ["T20"], docFile: "estim.md" }).file, "estim.md");
});
