// gentle-unico T4 / T6 (S7, S10): minimum tests per component (1 use-case unit, 2 repository integration, 3 API acceptance), Vitest objective
// checks and the «Auditar pruebas» prompt, over fixture trees (in memory, fictitious projects). Heuristics follow the skill auditar-pruebas v1.1.
// Run:  node --test flujo/tests/trabajo/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = path.join(here, "..", "..", "..", "mods", "es-inspector");
const P = await import(pathToFileURL(path.join(mod, "auditor", "pruebas.js")).href);

// A fixture tree: { "rel/path": "text" } -> the io of scanComponent ({ list, readText }) rooted at /c.
const treeIo = (files) => ({
  list: async (p) => {
    const base = p.replace(/\/+$/, "") + "/";
    const out = new Map();
    for (const f of Object.keys(files)) {
      const abs = "/c/" + f;
      if (!abs.startsWith(base)) continue;
      const rest = abs.slice(base.length);
      out.set(rest.split("/")[0], rest.includes("/"));
    }
    if (!out.size && p.replace(/\/+$/, "") !== "/c") throw new Error("ENOENT");
    return [...out].map(([name, dir]) => ({ name, dir }));
  },
  readText: async (p) => files[p.replace(/^\/c\//, "")] ?? null,
});
const scan = (files, opts = {}) => P.scanComponent({ root: "/c", io: treeIo(files), ...opts });
const find = (items, suffix) => items.find((i) => i.key.endsWith(suffix));

const USECASE = 'import { describe, it, expect } from "vitest";\nimport { CreateCourse } from "../../src/courses/application/CreateCourse";\nimport { InMemoryCourseRepository } from "./InMemoryCourseRepository";\ndescribe("CreateCourse", () => { it("saves", async () => { expect(1).toBe(1); }); });\n';
const REPO = 'import { Pool } from "pg";\nimport { PgCourseRepository } from "../../src/courses/infrastructure/PgCourseRepository";\nconst pool = new Pool({ connectionString: process.env.DATABASE_URL });\nit("persists", async () => {});\n';
const REPO_MOCKED = 'import { vi } from "vitest";\nvi.mock("pg");\nimport { PgCourseRepository } from "../../src/courses/infrastructure/PgCourseRepository";\nit("persists", () => {});\n';
const API_REAL = 'import request from "supertest";\nimport { app } from "../../src/app";\nit("GET /courses", async () => { await request(app).get("/courses").expect(200); });\n';
const API_MOCKED = 'import request from "supertest";\nimport { vi } from "vitest";\nvi.mock("../../src/courses/infrastructure/CourseController");\nimport { app } from "../../src/app";\nit("GET /courses", async () => { await request(app).get("/courses").expect(200); });\n';

test("isTestPath: *.test / *.spec files, __tests__, Python test_*, .NET *Tests.cs, Go *_test.go; not sources or configs", () => {
  for (const ok of ["src/a.test.ts", "src/a.spec.js", "tests/x/a.test.tsx", "__tests__/a.ts", "tests/test_courses.py", "pkg/x_test.go", "Api.Tests/CourseTests.cs", "src/test/java/CourseIT.java", "tests/CourseTest.php"]) assert.equal(P.isTestPath(ok), true, ok);
  for (const no of ["src/a.ts", "vitest.config.ts", "package.json", "src/testing-utils.ts", "docs/test.md", "node_modules/x/a.test.js"]) assert.equal(P.isTestPath(no), false, no);
});

test("scanComponent: reads test files and the runner config; skips node_modules, dist, other components' folders; reports the cut", async () => {
  const s = await scan({
    "package.json": '{"devDependencies":{"vitest":"^2"}}', "vitest.config.ts": "export default {}", "tsconfig.json": "{}",
    "tests/unit/CreateCourse.test.ts": USECASE, "src/a.ts": "x", "node_modules/z/a.test.js": "x", "dist/a.test.js": "x", "other/tests/b.test.ts": "x",
  }, { exclude: ["/c/other"] });
  assert.deepEqual(s.files.map((f) => f.rel), ["tests/unit/CreateCourse.test.ts"]);
  assert.equal(s.config.file, "vitest.config.ts");
  assert.equal(s.hasVitest, true);
  assert.equal(s.typescript, true);
  assert.equal(s.truncated, false);
  const cut = await scan({ "a.test.ts": "x", "b.test.ts": "x", "c.test.ts": "x" }, { maxFiles: 2 });
  assert.equal(cut.files.length, 2);
  assert.equal(cut.truncated, true);
});

test("minimos: a backend with all three present reports the path of each; every row has n, title, state, path", async () => {
  const s = await scan({ "tests/unit/CreateCourse.test.ts": USECASE, "tests/integration/PgCourseRepository.test.ts": REPO, "tests/api/courses.test.ts": API_REAL });
  const rows = P.minimos({ files: s.files, role: "backend", eco: "npm" });
  assert.deepEqual(rows.map((r) => [r.n, r.state, r.path]), [[1, "presente", "tests/unit/CreateCourse.test.ts"], [2, "presente", "tests/integration/PgCourseRepository.test.ts"], [3, "presente", "tests/api/courses.test.ts"]]);
  assert.deepEqual(rows.map((r) => r.title), ["Unitaria de caso de uso", "Integración de repositorio", "Aceptación de la API"]);
});

test("minimos: nothing there = falta x3 with the proposed file; the repository test that mocks the DB client does not count; HTTP with mocked controllers is parcial", async () => {
  const none = P.minimos({ files: [], role: "backend", eco: "npm", prefix: "backend", typescript: true });
  assert.deepEqual(none.map((r) => r.state), ["falta", "falta", "falta"]);
  assert.deepEqual(none.map((r) => r.propose), ["backend/tests/unit/CasoDeUso.test.ts", "backend/tests/integration/Repositorio.test.ts", "backend/tests/api/Api.test.ts"]);
  const s = await scan({ "tests/PgCourseRepository.test.ts": REPO_MOCKED, "tests/courses.test.ts": API_MOCKED });
  const rows = P.minimos({ files: s.files, role: "backend", eco: "npm" });
  assert.equal(rows[1].state, "falta");
  assert.match(rows[1].detail, /mockea el cliente DB/);
  assert.equal(rows[2].state, "parcial");
  assert.equal(rows[2].path, "tests/courses.test.ts");
  assert.match(rows[2].detail, /mock/);
});

test("minimos: «servicio con SQL» (a service test against the real DB) is accepted as the repository integration; a use-case test that touches the DB is not a unit test", async () => {
  const svc = 'import { Pool } from "pg";\nimport { CourseService } from "../src/CourseService";\nconst p = new Pool({});\nit("lists", () => {});\n';
  const s = await scan({ "tests/CourseService.test.ts": svc, "tests/application/Listar.test.ts": REPO });
  const rows = P.minimos({ files: s.files, role: "backend", eco: "npm" });
  assert.equal(rows[1].state, "presente");
  assert.equal(rows[1].path, "tests/CourseService.test.ts");
  assert.equal(rows[0].state, "falta", "tests/application/Listar uses the DB: not a use-case unit test");
});

test("minimos: a frontend has no API: 3 is `na`; 1 accepts composables and stores; 2 is a gateway test at the HTTP edge (msw); `otro` without evidence is na for 2 and 3", async () => {
  const fe = await scan({
    "src/composables/useCourses.test.ts": 'import { useCourses } from "./useCourses";\nit("x", () => {});\n',
    "src/gateway/CourseGateway.test.ts": 'import { setupServer } from "msw/node";\nimport { CourseGateway } from "./CourseGateway";\nit("x", () => {});\n',
  });
  const rows = P.minimos({ files: fe.files, role: "frontend", eco: "npm" });
  assert.deepEqual(rows.map((r) => r.state), ["presente", "presente", "na"]);
  assert.match(rows[2].detail, /frontend/);
  const lib = P.minimos({ files: [], role: "otro", eco: "npm" });
  assert.deepEqual(lib.map((r) => r.state), ["falta", "na", "na"]);
});

test("minimos: proposals follow the stack (dotnet, python, go, java) and an existing tests folder", () => {
  assert.equal(P.minimos({ files: [], role: "backend", eco: "dotnet", prefix: "Api" })[0].propose, "Api.Tests/UseCases/CasoDeUsoTests.cs");
  assert.equal(P.minimos({ files: [], role: "backend", eco: "python", prefix: "" })[1].propose, "tests/integration/test_repositorio.py");
  assert.equal(P.minimos({ files: [], role: "backend", eco: "go", prefix: "svc" })[2].propose, "svc/api_test.go");
  assert.equal(P.minimos({ files: [], role: "backend", eco: "java", prefix: "" })[0].propose, "src/test/java/CasoDeUsoTest.java");
  const existing = P.minimos({ files: [{ rel: "test/x.test.js", text: "" }], role: "backend", eco: "npm", prefix: "" });
  assert.equal(existing[0].propose, "test/unit/CasoDeUso.test.js");
});

test("componentItems: failing minimums are fail (parcial warn, present ok, na not counted), each with the exact copyable action; keys are unique per component", async () => {
  const s = await scan({ "package.json": '{"devDependencies":{"vitest":"1"}}', "tests/courses.test.ts": API_MOCKED });
  const items = P.componentItems({ key: "0:|backend", label: "backend", role: "backend", eco: "npm", scan: s });
  const min = items.filter((i) => i.group === "Pruebas mínimas");
  assert.deepEqual(min.map((i) => i.status), ["fail", "fail", "warn"]);
  assert.match(min[0].action, /^crea backend\/tests\/unit\/CasoDeUso\.test\.js: /);
  assert.match(min[0].action, /repositorio en memoria/);
  assert.match(min[2].action, /controllers/);
  assert.equal(new Set(items.map((i) => i.key)).size, items.length);
  assert.ok(items.every((i) => i.key.startsWith("0:|backend:")));
  const fe = P.componentItems({ key: "0:|", label: "(raíz)", role: "frontend", eco: "npm", scan: await scan({}) });
  assert.equal(find(fe, ":min:3").status, "info", "na is not counted");
});

test("Vitest checks: pure-logic tests under a global jsdom environment, and integration tests that skipIf (false green), are warnings with the exact fix", async () => {
  const s = await scan({
    "package.json": '{"devDependencies":{"vitest":"2","jsdom":"1"}}',
    "vitest.config.ts": 'export default { test: { environment: "jsdom" } }',
    "src/domain/Money.test.ts": 'import { Money } from "./Money";\nit("adds", () => {});\n',
    "tests/repo/PgRepo.test.ts": 'import { Pool } from "pg";\ndescribe.skipIf(!process.env.DATABASE_URL)("repo", () => { it("x", () => {}); });\n',
  });
  const items = P.componentItems({ key: "0:|", label: "(raíz)", role: "backend", eco: "npm", scan: s });
  const jsdom = find(items, ":vitest:jsdom");
  assert.equal(jsdom.status, "warn");
  assert.match(jsdom.label, /1 test.* de lógica pura .*jsdom/);
  assert.match(jsdom.action, /environment: 'node'.*jsdom solo para componentes.*(environmentMatchGlobs|projects)/);
  const skip = find(items, ":vitest:skipif");
  assert.equal(skip.status, "warn");
  assert.match(skip.label, /falso verde/);
  assert.match(skip.action, /tests\/repo\/PgRepo\.test\.ts: sustituye skipIf .* test:integracion .*falle si falta la variable/);
});

test("Vitest checks: a clean config says so once; without Vitest (no dependency, no config) there is no Vitest item", async () => {
  const ok = await scan({ "package.json": '{"devDependencies":{"vitest":"2"}}', "vitest.config.ts": 'export default { test: { environment: "node" } }', "tests/a.test.ts": USECASE });
  const items = P.componentItems({ key: "k", label: "x", role: "backend", eco: "npm", scan: ok });
  assert.deepEqual(items.filter((i) => i.group === "Vitest").map((i) => i.status), ["ok"]);
  const none = await scan({ "package.json": '{"dependencies":{"express":"4"}}', "tests/a.test.ts": USECASE });
  assert.equal(P.componentItems({ key: "k", label: "x", role: "backend", eco: "npm", scan: none }).some((i) => i.group === "Vitest"), false);
});

test("auditarPrompt: `Usa la skill auditar-pruebas sobre <component path>` (quoted only when the path has spaces)", () => {
  assert.equal(P.auditarPrompt("C:/work/cursos-backend"), "Usa la skill auditar-pruebas sobre C:/work/cursos-backend");
  assert.equal(P.auditarPrompt("C:/my work/app"), 'Usa la skill auditar-pruebas sobre "C:/my work/app"');
});

test("the module is pure: no host import, nothing written or run", () => {
  const text = fs.readFileSync(path.join(mod, "auditor", "pruebas.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/^\s*import\b/m.test(text));
  assert.ok(!/writeFile|writeTextFile|(?<![.\w])exec\(|\bfetch\(|\bfs\./.test(text));
});
