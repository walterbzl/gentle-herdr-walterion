// gentle-unico T3 / S6: the Tareas tab as data: every ODD document of every repo with Specs S# and Tasks T#, the live to-dos of the session and the
// subagents mapped to their T#, the Pendientes · En curso · Terminadas filters, owners and the folders a task touches (for the compliance badge).
// Pure (mods/es-inspector/trabajo/pendientes.js). Fixtures are fictitious projects.
// Run:  node --test flujo/tests/trabajo/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector");
const T = await import(pathToFileURL(path.join(mod, "trabajo", "pendientes.js")).href);
const O = await import(pathToFileURL(path.join(mod, "auditor", "odd.js")).href);

const DOC = "# Feature: cursos\n## Specs\n- **S1 Listar.** x\n- **S2 Publicar.** y\n- **S3 Sin tarea.** z\n## Tasks\n- [x] T1 [S1] Listar cursos — route: parent — commit: abc1234\n- [ ] T2 [S2] Publicar curso — route: writer\n- [ ] T3 [S2] Revisión — route: writer\n- [ ] T4 [S2] Notificar — route: writer\n## Log\n- L1\n";
const OLD = "# Feature: viejo\n## Specs\n- **S1 Viejo.** x\n## Tasks\n- [x] T1 [S1] Cerrado — route: writer — commit: deadbee\n## Log\n- L1\n";
const repos = () => [
  { name: "cursos", root: "C:/w/cursos", docs: O.summarizeDocs([{ file: "cursos.md", text: DOC, mtime: 2 }, { file: "viejo.md", text: OLD, mtime: 1 }]) },
  { name: "cursos-front", root: "C:/w/cursos-front", docs: O.summarizeDocs([{ file: "ui.md", text: "# Feature: ui\n## Specs\n- **S1 Ui.** x\n## Tasks\n- [ ] T1 [S1] Pantalla — route: writer\n## Log\n- L1\n", mtime: 3 }]) },
];
const session = { name: "Cursos", feed: { todo: { items: [{ id: 1, title: "T2 Publicar curso", state: "in_progress", note: "en ello" }, { id: 2, title: "T4 Notificar", state: "blocked", note: "falta el SMTP" }, { id: 3, title: "T3 Revisión", state: "pending" }, { id: 4, title: "Preparar demo", state: "pending" }, { id: 5, title: "T1 listo", state: "done" }] } } };
const PROMPT = "Spec: odd/tasks/cursos.md, T3 + T4 (button part), S2 S3. ## Allowed edit surfaces - backend/src/review/** - `docs/api.md` ## Verification - npm test";

const row = (r, doc, id) => r.docs.find((d) => d.file === doc).rows.find((x) => x.id === id);

test("specRef: `Spec: odd/tasks/<doc>.md, T3 + T4 + T6` of a launch prompt; none without the line; editSurfaces: the Allowed edit surfaces, globs and quotes removed", () => {
  assert.deepEqual(T.specRef(PROMPT), { file: "cursos.md", refs: ["T3", "T4"] });
  assert.deepEqual(T.specRef("Spec: C:\\x\\odd\\tasks\\gentle-unico.md, T3 + T4 + T6 (button part), S4"), { file: "gentle-unico.md", refs: ["T3", "T4", "T6"] });
  assert.equal(T.specRef("haz algo"), null);
  assert.deepEqual(T.editSurfaces(PROMPT), ["backend/src/review", "docs/api.md"]);
  assert.deepEqual(T.editSurfaces("sin superficies"), []);
  assert.deepEqual(T.editSurfaces("## Allowed edit surfaces\n- `.config/x/y.js`\n- .config/x/z/**\n\n## Verification\n- npm test"), [".config/x/y.js", ".config/x/z"]);
});

test("buildTareas: every document of every repo with its specs coverage and tasks; done tasks keep their commit; counts per bucket", () => {
  const r = T.buildTareas({ repos: repos() });
  assert.deepEqual(r.docs.map((d) => [d.repo, d.file]), [["cursos", "cursos.md"], ["cursos", "viejo.md"], ["cursos-front", "ui.md"]]);
  const d = r.docs[0];
  assert.deepEqual([d.feature, d.phase, d.active, d.specs.total, d.specs.covered, d.specs.uncovered], ["cursos", "Implementar", true, 3, 2, ["S3"]]);
  assert.equal(row(r, "cursos.md", "T1").commit.hash, "abc1234");
  assert.deepEqual(r.counts, { all: 6, pending: 4, active: 0, done: 2 });
  assert.equal(r.docCount, 3);
});

test("buildTareas: the session's live to-dos are mapped to their T# (owner «sesión»): in progress = en curso, blocked = en curso with the reason, pending stays; a to-do with no T# is listed apart", () => {
  const r = T.buildTareas({ repos: repos(), session });
  const t2 = row(r, "cursos.md", "T2");
  assert.deepEqual([t2.state, t2.bucket, t2.owner], ["active", "active", "sesión"]);
  assert.deepEqual(t2.todos.map((x) => [x.who, x.kind, x.title]), [["sesión", "active", "T2 Publicar curso"]]);
  const t4 = row(r, "cursos.md", "T4");
  assert.deepEqual([t4.state, t4.bucket, t4.why], ["blocked", "active", "falta el SMTP"]);
  assert.equal(row(r, "cursos.md", "T3").state, "pending");
  assert.deepEqual(r.loose.map((x) => [x.title, x.bucket, x.owner]), [["Preparar demo", "pending", "sesión"]]);
  assert.equal(row(r, "ui.md", "T1").state, "pending", "the front repo's own T1 is not the session's done T1 of another document");
  assert.equal(row(r, "cursos.md", "T1").state, "done");
});

test("buildTareas: a live subagent is mapped through its launch prompt (doc and T#): owner = its name, its to-do is the task label, its edit surfaces are what the task touches", () => {
  const agents = [{ id: "a1", role: "worker", label: "Revisión y notificación", prompt: PROMPT, state: "running" }, { id: "a2", role: "explore", label: "esperando", prompt: "Spec: odd/tasks/cursos.md, T2", state: "queued" }];
  const r = T.buildTareas({ repos: repos(), agents });
  const t3 = row(r, "cursos.md", "T3");
  assert.deepEqual([t3.state, t3.owner], ["active", "worker"]);
  assert.deepEqual(t3.todos, [{ glyph: "◐", kind: "active", title: "Revisión y notificación", who: "worker", note: null }]);
  assert.deepEqual(t3.touch, { rel: ["backend/src/review", "docs/api.md"], abs: [] });
  assert.equal(row(r, "cursos.md", "T4").owner, "worker");
  const t2 = row(r, "cursos.md", "T2");
  assert.deepEqual([t2.state, t2.owner], ["pending", "explore"], "a queued subagent owns the task but it is not running yet");
});

test("buildTareas: owner of a task with no live work = `parent` route -> «sesión», else the route word (the subagent kind), else null; the session's changed files belong to its own ACTIVE task only", () => {
  const r = T.buildTareas({ repos: repos(), session, changed: ["C:/w/cursos/backend/a.ts"] });
  assert.equal(row(r, "cursos.md", "T1").owner, "sesión");
  assert.equal(row(r, "ui.md", "T1").owner, "writer", "no live work, the route word is the subagent kind");
  assert.equal(row(r, "cursos.md", "T3").owner, "sesión", "the session has it as a to-do");
  assert.deepEqual(row(r, "cursos.md", "T2").touch.abs, ["C:/w/cursos/backend/a.ts"], "T2 is the session's own in-progress task");
  assert.deepEqual(row(r, "cursos.md", "T3").touch.abs, []);
  assert.deepEqual(row(r, "cursos.md", "T1").touch, { rel: [], abs: [] }, "a done task has no known folder: no badge");
});

test("buildTareas: filters Pendientes · En curso · Terminadas · Todas keep the counts of ALL; documents with no row left disappear", () => {
  const all = T.buildTareas({ repos: repos(), session });
  assert.deepEqual(all.counts, { all: 7, pending: 3, active: 2, done: 2 });
  const f = (filter) => T.buildTareas({ repos: repos(), session, filter });
  const ids = (r) => r.docs.flatMap((d) => d.rows.map((x) => `${d.file}:${x.id}`));
  assert.deepEqual(ids(f("pending")), ["cursos.md:T3", "ui.md:T1"]);
  assert.equal(f("pending").shown, 3, "two documented tasks and the loose to-do");
  assert.deepEqual(ids(f("active")), ["cursos.md:T2", "cursos.md:T4"]);
  assert.deepEqual(ids(f("done")), ["cursos.md:T1", "viejo.md:T1"]);
  assert.equal(ids(f("all")).length, 6);
  assert.deepEqual(f("done").docs.map((d) => d.file), ["cursos.md", "viejo.md"]);
  assert.deepEqual(f("pending").counts, all.counts);
  assert.equal(f("active").shown, 2);
  assert.equal(f("pending").loose.length, 1);
  assert.equal(f("done").loose.length, 0);
  assert.deepEqual(T.FILTERS.map(([k]) => k), ["all", "pending", "active", "done"]);
});

test("openCount (the strip badge): the open tasks of the active document of each repo; no documents = 0", () => {
  assert.equal(T.openCount(repos()), 4);
  assert.equal(T.openCount([]), 0);
  assert.equal(T.activeDoc([]), null);
});

test("the module imports only its siblings and runs nothing", () => {
  const text = fs.readFileSync(path.join(mod, "trabajo", "pendientes.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/^\s*import\b(?!.*from "\.\/[a-z-]+\.js";)/m.test(text));
  assert.ok(!/writeFile|writeTextFile|(?<![.\w])exec\(|\bfetch\(|\bfs\./.test(text));
});

test("buildTareas (T9, S12): `route: parent | sesion | orquestador` means the session; `orq` (the retired 3-terminal role) is just a route name", () => {
  const doc = (route) => `# Feature: r\n## Specs\n- **S1 Uno.** x\n## Tasks\n- [ ] T1 [S1] Tarea — route: ${route}\n## Log\n- L1\n`;
  const owner = (route) => row(T.buildTareas({ repos: [{ name: "r", root: "C:/w/r", docs: O.summarizeDocs([{ file: "r.md", text: doc(route), mtime: 1 }]) }] }), "r.md", "T1").owner;
  for (const w of ["parent", "sesion", "sesión", "orquestador", "orchestrator", "session"]) assert.equal(owner(w), "sesión", w);
  assert.equal(owner("orq"), "orq");
  assert.equal(owner("writer"), "writer");
});

test("buildTareas (S15b): a to-do naming a T# that only a non-active document has still drives that task's row; one with no document stays loose", () => {
  const OTHER = "# Feature: otro\n## Specs\n- **S1 X.** x\n## Tasks\n- [ ] T9 [S1] Rara — route: writer\n- [ ] T10 [S1] Otra — route: writer\n## Log\n- L1\n";
  const rs = [{ name: "r", root: "C:/w/r", docs: O.summarizeDocs([{ file: "a.md", text: DOC, mtime: 5 }, { file: "otro.md", text: OTHER, mtime: 1 }]) }];
  const ses = { name: "s", feed: { todo: { items: [{ id: 1, title: "T9 Rara", state: "in_progress" }, { id: 2, title: "Sin documento", state: "pending" }] } } };
  const r = T.buildTareas({ repos: rs, session: ses, agents: [], changed: [] });
  assert.equal(row(r, "otro.md", "T9").state, "active");
  assert.deepEqual(r.loose.map((x) => x.title), ["Sin documento"]);
});
