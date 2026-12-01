// auditor/pruebas.js: the minimum tests of a component and the Vitest objective checks (gentle-unico T4 + T6 / S7, S10). Pure: no host module
// is imported; the file system is `io` = { list(path) -> [{ name, dir }] (throws when the folder is missing), readText(path) -> string|null }
// (the shape proyecto/manifests.js uses). Node tests: flujo/tests/trabajo/pruebas.test.mjs.
//
// The heuristics are the ones of the team skill `auditar-pruebas` v1.1 (§3 «Mínimo de pruebas del equipo»), by file path and content:
//   1 Unitaria de caso de uso        a test under a use-case / application / domain path (a service counts too) with NO HTTP and NO database
//   2 Integración de repositorio     a repository test against a real or test DB without mocking the DB client; «servicio con SQL» (a service
//                                    test against the real DB) is the accepted equivalent. A frontend's equivalent is a gateway test at the HTTP edge (msw)
//   3 Aceptación de la API           a test that calls the real endpoint (supertest / fetch / WebApplicationFactory ...) with no mocked controllers
//                                    or pool = presente; HTTP with mocked controllers / pool = parcial. A frontend has no API: n/a
// A component with another role (`otro`: a shared package, docs) is only asked for 1 unless it shows evidence of 2 or 3.
// Vitest objective checks (skill points 4 and 6): pure-logic tests under a global jsdom / happy-dom environment, and database tests that
// `skipIf` an environment variable (a false green when the variable is missing). Every failing item carries the exact action to copy.
//
// Reading is bounded (depth, files, characters). What cannot be read says so (`truncated`); nothing is invented.

export const SKILL = "auditar-pruebas";
export const SKIP_DIRS = new Set(["node_modules", "dist", "build", "out", "coverage", ".git", ".worktrees", ".next", ".nuxt", ".output", ".turbo", ".cache", "bin", "obj", "target", "vendor", ".venv", "venv", "__pycache__", ".gradle", ".idea", ".vscode"]);
export const MAX_DEPTH = 8;
export const MAX_FILES = 80; // test files read per component
export const MAX_CHARS = 24000; // per test file
const MAX_ENTRIES = 6000; // folder entries looked at per component

const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const lc = (p) => fwd(p).toLowerCase();

// "Usa la skill auditar-pruebas sobre <component path>": the prompt the button copies (T6 / S10).
export const auditarPrompt = (p) => `Usa la skill ${SKILL} sobre ${/\s/.test(String(p)) ? `"${p}"` : p}`;

// ---------- paths ----------

const TEST_RES = [
  /\.(test|spec)\.[cm]?[jt]sx?$/i, /(^|\/)__tests__\/[^/]+\.[cm]?[jt]sx?$/i,
  /(^|\/)test_[^/]+\.py$/i, /_test\.py$/i, /_test\.go$/, /Tests?\.cs$/, /(Test|Tests|IT)\.java$/, /Test\.php$/,
];
// A test file of any supported stack (node_modules and the build folders are never tests).
export function isTestPath(rel) {
  const p = fwd(rel);
  if (p.split("/").some((s) => SKIP_DIRS.has(s))) return false;
  return TEST_RES.some((re) => re.test(p));
}

const CONFIG_RE = /^(vitest|vite)\.config\.[cm]?[jt]s$/i;
const JEST_RE = /^jest\.config\.[cm]?[jt]s$/i;

// ---------- reading a component ----------

// root: the component folder (absolute); exclude: absolute folders to skip (other components inside it).
// -> { files: [{ rel, text }], config: { file, text } | null, pkg: object | null, hasVitest, typescript, truncated, total }
export async function scanComponent({ root, io, exclude = [], maxFiles = MAX_FILES, maxChars = MAX_CHARS }) {
  const base = fwd(root);
  const skip = new Set(exclude.map(lc));
  const tests = [];
  const top = [];
  let entries = 0;
  let truncated = false;
  let level = [""];
  for (let depth = 0; depth <= MAX_DEPTH && level.length; depth++) {
    const next = [];
    const listed = await Promise.all(level.map(async (rel) => {
      try { return [rel, (await io.list(rel ? `${base}/${rel}` : base)) ?? []]; } catch { return [rel, null]; }
    }));
    for (const [rel, list] of listed) {
      if (!list) continue;
      for (const e of [...list].sort((a, b) => String(a.name).localeCompare(String(b.name)))) {
        if (++entries > MAX_ENTRIES) { truncated = true; break; }
        const name = String(e.name);
        const r = rel ? `${rel}/${name}` : name;
        if (e.dir) {
          if (SKIP_DIRS.has(name) || skip.has(lc(`${base}/${r}`))) continue;
          next.push(r);
        } else {
          if (!rel) top.push(name);
          if (isTestPath(r)) tests.push(r);
        }
      }
    }
    level = next;
  }
  if (level.length) truncated = true;
  tests.sort((a, b) => a.length - b.length || a.localeCompare(b));
  const picked = tests.slice(0, maxFiles);
  if (tests.length > picked.length) truncated = true;
  const files = [];
  for (const rel of picked) {
    const text = await io.readText(`${base}/${rel}`);
    if (text !== null) files.push({ rel, text: String(text).slice(0, maxChars) });
  }
  const cfgName = top.find((n) => /^vitest\.config\./i.test(n)) ?? top.find((n) => CONFIG_RE.test(n)) ?? null;
  const config = cfgName ? { file: cfgName, text: String((await io.readText(`${base}/${cfgName}`)) ?? "").slice(0, maxChars) } : null;
  let pkg = null;
  if (top.includes("package.json")) { try { pkg = JSON.parse(String((await io.readText(`${base}/package.json`)) ?? "").replace(/^\uFEFF/, "")); } catch { pkg = null; } }
  const dep = (n) => Boolean(pkg && (pkg.dependencies?.[n] || pkg.devDependencies?.[n]));
  return {
    files, config, pkg, truncated, total: tests.length,
    hasVitest: dep("vitest") || Boolean(config && /^vitest\./i.test(config.file)),
    runner: dep("vitest") ? "vitest" : dep("jest") || top.some((n) => JEST_RE.test(n)) ? "jest" : dep("@playwright/test") ? "playwright" : null,
    typescript: top.includes("tsconfig.json") || dep("typescript"),
  };
}

// ---------- what a test file is ----------
// Cost matters: the host's regex engine is far slower than node's on alternations over tens of KB, so the text is lowercased once, cheap
// substring gates run first, and the regexes only see the few LINES that can matter (mock lines, import lines). Each file is classified once.

const has = (t, words) => words.some((w) => t.includes(w));
const linesWith = (text, words) => text.split("\n").filter((l) => has(l, words)).join("\n");

const MOCK = "(?:vi|jest)\\.mock\\(\\s*['\"`]";
const RE = {
  // a mocked controller / route / handler / service / repository / pool / DB module, or a mocked collaborator in .NET / Python
  mocksCore: new RegExp(`${MOCK}[^'"\`]*(?:controller|handler|route|service|repositor|pool|database|/db\\b|prisma|knex|\\bpg\\b|mysql|mssql)|(?:pool|db)\\.query\\s*=\\s*(?:vi|jest)\\.fn|\\bquery\\s*:\\s*(?:vi|jest)\\.fn|mock<\\s*i?\\w*(?:controller|repository|service|pool|db)\\w*\\s*>|substitute\\.for<|mock\\.patch\\([^)]*(?:pool|repositor|service|connect)`),
  // the DB client replaced by a mock
  mocksDb: new RegExp(`${MOCK}(?:pg|mysql2?|mssql|@prisma/client|prisma|knex|better-sqlite3|sqlite3|postgres|typeorm|mongodb|ioredis|redis)['"\`]|${MOCK}[^'"\`]*/(?:db|pool|database|client|connection)(?:\\.[jt]s)?['"\`]|\\b(?:pool|db|client)\\.query\\s*=\\s*(?:vi|jest)\\.fn|mock<\\s*(?:idb\\w*|idbconnection|dbcontext)\\s*>|mock\\.patch\\([^)]*(?:psycopg|sqlalchemy)`),
  dbImport: /(?:from\s+|require\(\s*)['"](?:pg|mysql2?|mssql|better-sqlite3|sqlite3|knex|@prisma\/client|postgres|typeorm|drizzle-orm|@?testcontainers[^'"]*)['"]/,
  useCaseImport: /(?:from\s+|require\(\s*)['"][^'"\n]*\/(?:use-?cases?|usecases?|application|domain)\/[^'"\n]*['"]/,
  fetchLocal: /fetch\s*\(\s*[`'"]https?:\/\/(?:localhost|127\.0\.0\.1)|axios\.(?:get|post|put|patch|delete)\s*\(\s*[`'"]https?:\/\/(?:localhost|127\.0\.0\.1)/,
  requestApp: /\brequest\s*\(\s*(?:app|server|api)\b/,
  uiCall: /\b(?:shallowmount|mount|render)\s*\(/,
};
const HTTP_WORDS = ["supertest", ".inject(", "webapplicationfactory", "mockmvc", "webtestclient", "testclient(", "httptest.", "http.newrequest", "app.handle", "app.fetch"];
const DB_WORDS = ["new pool(", "database_url", "test_database", "db_host", "db_name", "db_url", "prismaclient", "sqlconnection", "npgsqlconnection", "dbcontextoptionsbuilder", "usesqlserver", "usenpgsql", "usesqlite", "psycopg", "sqlalchemy", "create_engine", "sql.open", "gorm.open", "postgresqlcontainer", "genericcontainer"];
const UI_WORDS = ["@vue/test-utils", "@testing-library", "document.", "window.", ".vue'", ".vue\""];
const PATH = {
  useCase: /(^|\/)(use-?cases?|usecases?|application|casos?(-de-uso)?|commands?|handlers?|interactors?|domain|services?)(\/|\.|$)|(UseCase|Handler|Interactor|Command|Service)[^/]*$/i,
  uiLogic: /(^|\/)(composables?|stores?|utils?|helpers?|lib|models?|validators?|hooks)(\/|\.|$)/i,
  repo: /repositor|(^|\/)repos?(\/|\.|$)|\bdao\b|persistence|infra(structure)?(\/|$)/i,
  gateway: /repositor|gateway|adapter|(^|\/)api(\/|\.|$)|client/i,
  service: /service/i,
};

const cache = new WeakMap();

// A test file -> its traits (the pure part of every rule below); computed once per file object.
export function classify(file) {
  const hit = cache.get(file);
  if (hit) return hit;
  const rel = fwd(file.rel);
  const text = String(file.text ?? "").toLowerCase();
  const mockLines = linesWith(text, ["mock", "substitute", "query"]);
  const importLines = linesWith(text, ["from ", "require("]);
  const out = {
    rel,
    http: has(text, HTTP_WORDS) || (has(text, ["request"]) && RE.requestApp.test(text)) || (has(text, ["fetch", "axios"]) && RE.fetchLocal.test(text)),
    mocksCore: Boolean(mockLines) && RE.mocksCore.test(mockLines),
    mocksDb: Boolean(mockLines) && RE.mocksDb.test(mockLines),
    db: has(text, DB_WORDS) || RE.dbImport.test(importLines),
    ui: has(text, UI_WORDS) || (has(text, ["mount", "render"]) && RE.uiCall.test(text)),
    msw: has(text, ["msw", "setupserver", "nock("]),
    skipIf: text.includes(".skipif("),
    env: has(text, ["process.env", "import.meta.env"]),
    useCase: PATH.useCase.test(rel) || RE.useCaseImport.test(importLines),
    uiLogic: PATH.uiLogic.test(rel), repo: PATH.repo.test(rel), gateway: PATH.gateway.test(rel), service: PATH.service.test(rel),
  };
  cache.set(file, out);
  return out;
}

// ---------- the three minimum tests ----------

const TITLE = { 1: "Unitaria de caso de uso", 2: "Integración de repositorio", 3: "Aceptación de la API" };

// The file a missing test would go to, by stack (the skill: «dar la ruta propuesta del archivo»).
function proposals({ eco, files, prefix, typescript }) {
  const join = (rel) => (prefix ? `${fwd(prefix)}/${rel}` : rel);
  const ext = typescript ? "ts" : "js";
  const dir = ["tests", "test", "__tests__"].find((d) => files.some((f) => fwd(f.rel).startsWith(`${d}/`))) ?? "tests";
  if (eco === "dotnet") { const parts = fwd(prefix).split("/").filter(Boolean); const proj = `${parts.pop() || "Api"}.Tests`; const at = (rel) => [...parts, proj, rel].join("/"); return [at("UseCases/CasoDeUsoTests.cs"), at("Integration/RepositorioTests.cs"), at("Api/ApiTests.cs")]; }
  if (eco === "python") return [join("tests/unit/test_caso_de_uso.py"), join("tests/integration/test_repositorio.py"), join("tests/api/test_api.py")];
  if (eco === "go") return [join("caso_de_uso_test.go"), join("repositorio_test.go"), join("api_test.go")];
  if (eco === "java") return [join("src/test/java/CasoDeUsoTest.java"), join("src/test/java/RepositorioIT.java"), join("src/test/java/ApiIT.java")];
  if (eco === "php") return [join("tests/Unit/CasoDeUsoTest.php"), join("tests/Integration/RepositorioTest.php"), join("tests/Feature/ApiTest.php")];
  return [join(`${dir}/unit/CasoDeUso.test.${ext}`), join(`${dir}/integration/Repositorio.test.${ext}`), join(`${dir}/api/Api.test.${ext}`)];
}

const shortest = (list) => [...list].sort((a, b) => a.rel.length - b.rel.length || a.rel.localeCompare(b.rel))[0] ?? null;

// opts: { files: [{ rel, text }], role: backend | frontend | otro, eco, prefix (the component folder, for the proposed paths), typescript }
// -> [{ n, title, state: presente | parcial | falta | na, path, detail, propose }]
export function minimos({ files = [], role = "backend", eco = "npm", prefix = "", typescript = false }) {
  const cls = files.map(classify);
  const propose = proposals({ eco, files, prefix, typescript });
  const front = role === "frontend";
  // 1: no HTTP, no DB
  const unitOk = cls.filter((f) => !f.http && !f.db && (f.useCase || (front && f.uiLogic && !f.ui)));
  const unit = shortest(unitOk);
  // 2: a repository (or SQL service) against the real DB; a frontend's gateway at the HTTP edge
  let repoRow;
  if (front) {
    const gw = shortest(cls.filter((f) => f.gateway && (f.msw || f.http) && !f.ui));
    repoRow = gw ? { state: "presente", path: gw.rel, detail: "gateway probado en el borde HTTP (msw)" } : { state: "falta", path: null, detail: "sin prueba de gateway / repositorio contra el borde HTTP (msw)" };
  } else {
    const real = shortest(cls.filter((f) => (f.repo || f.service) && f.db && !f.mocksDb && !f.http));
    const mocked = shortest(cls.filter((f) => (f.repo || f.service) && f.mocksDb));
    if (real) repoRow = { state: "presente", path: real.rel, detail: real.service && !real.repo ? "servicio con SQL (equivalente aceptado)" : "repositorio contra la DB" };
    else if (mocked) repoRow = { state: "falta", path: mocked.rel, detail: `${mocked.rel} mockea el cliente DB: no es integración` };
    else repoRow = { state: "falta", path: null, detail: "sin prueba de integración de repositorio contra una DB de prueba" };
    if (role === "otro" && repoRow.state === "falta" && !mocked && !cls.some((f) => f.db)) repoRow = { state: "na", path: null, detail: "sin rol backend: no aplica" };
  }
  // 3: HTTP against the real endpoint; a frontend has none
  let apiRow;
  if (front) apiRow = { state: "na", path: null, detail: "frontend sin API propia" };
  else {
    const real = shortest(cls.filter((f) => f.http && !f.mocksCore));
    const part = shortest(cls.filter((f) => f.http && f.mocksCore));
    if (real) apiRow = { state: "presente", path: real.rel, detail: "HTTP real" };
    else if (part) apiRow = { state: "parcial", path: part.rel, detail: "HTTP con controllers o pool mockeados: parcial, no presente" };
    else apiRow = { state: "falta", path: null, detail: "sin prueba de aceptación que llame al endpoint real" };
    if (role === "otro" && apiRow.state === "falta" && !cls.some((f) => f.http)) apiRow = { state: "na", path: null, detail: "sin rol backend: no aplica" };
  }
  const unitRow = unit ? { state: "presente", path: unit.rel, detail: "sin HTTP ni DB" } : { state: "falta", path: null, detail: "sin prueba unitaria de caso de uso (sin HTTP ni DB)" };
  return [unitRow, repoRow, apiRow].map((r, i) => ({ n: i + 1, title: TITLE[i + 1], ...r, propose: propose[i] }));
}

// The exact action for a minimum that is not present.
function minAction(row) {
  const to = row.propose;
  if (row.n === 1) return `crea ${to}: test del caso de uso con repositorio en memoria (sin HTTP ni DB); primer caso: el camino feliz del caso de uso más usado`;
  if (row.n === 2) return `crea ${to}: test del repositorio (o del servicio con SQL) contra una DB de prueba, sin mockear el cliente DB; primer caso: guardar y leer una entidad`;
  return row.state === "parcial"
    ? `en ${row.path}: llama al endpoint real sin mockear los controllers ni el pool (servicio y DB de prueba reales) y valida status y cuerpo`
    : `crea ${to}: test que llama al endpoint real (supertest o fetch contra la app) con servicio y DB de prueba reales y valida status y cuerpo; primer caso: el GET principal`;
}

// ---------- Vitest objective checks ----------

function vitestItems({ key, scan, cls }) {
  const out = [];
  const group = "Vitest";
  const cfg = scan.config;
  const env = cfg ? /environment\s*:\s*['"`](jsdom|happy-dom)['"`]/.exec(cfg.text)?.[1] ?? null : null;
  const split = cfg ? /environmentMatchGlobs|\bprojects\s*:|\bworkspace\b/.test(cfg.text) : false;
  const pure = cls.filter((f) => !f.ui && !f.http && !f.db);
  if (env && !split && pure.length) {
    out.push({
      key: `${key}:vitest:jsdom`, group, status: "warn",
      label: `${pure.length} ${pure.length === 1 ? "test" : "tests"} de lógica pura corren bajo ${env} (${cfg.file})`,
      action: `en ${cfg.file}: environment: 'node' por defecto y jsdom solo para componentes (environmentMatchGlobs o projects unit-node / ui-dom); lógica pura p. ej. ${pure[0].rel}`,
    });
  }
  const skipped = cls.filter((f) => f.skipIf && (f.db || f.env));
  if (skipped.length) {
    const list = skipped.slice(0, 3).map((f) => f.rel);
    out.push({
      key: `${key}:vitest:skipif`, group, status: "warn",
      label: `${skipped.length} ${skipped.length === 1 ? "prueba" : "pruebas"} de integración con skipIf: falso verde si falta la variable (${list.join(", ")}${skipped.length > 3 ? "…" : ""})`,
      action: `en ${list[0]}: sustituye skipIf por un script test:integracion que falle si falta la variable (proyecto Vitest aparte con fileParallelism: false)`,
    });
  }
  if (!out.length) out.push({ key: `${key}:vitest:ok`, group, status: "ok", label: `Vitest${cfg ? ` (${cfg.file})` : ""}: lógica pura sin jsdom global, integración sin skipIf` });
  return out;
}

// opts: { key (the component's key: every item key starts with `<key>:`), label, role, eco, scan: scanComponent's answer }
// -> check items { key, group: "Pruebas mínimas" | "Vitest", label, status: ok | warn | fail | info, action?, n?, path? }
export function componentItems({ key, label = "", role = "backend", eco = "npm", scan }) {
  const prefix = label && label !== "(raíz)" ? label : "";
  const rows = minimos({ files: scan.files, role, eco, prefix, typescript: scan.typescript });
  const out = rows.map((r) => {
    const status = r.state === "presente" ? "ok" : r.state === "parcial" ? "warn" : r.state === "na" ? "info" : "fail";
    const word = { presente: "presente", parcial: "parcial", falta: "falta", na: "n/a" }[r.state];
    return {
      key: `${key}:min:${r.n}`, group: "Pruebas mínimas", n: r.n, state: r.state, path: r.path, status,
      label: `${r.n} · ${r.title}: ${word}${r.path && r.state !== "falta" ? ` (${r.path})` : ""} — ${r.detail}`,
      action: status === "ok" || status === "info" ? null : minAction(r),
    };
  });
  if (scan.hasVitest) out.push(...vitestItems({ key, scan, cls: scan.files.map(classify) }));
  if (scan.truncated) out.push({ key: `${key}:truncado`, group: "Pruebas mínimas", status: "info", label: `se leyeron ${scan.files.length} de ${scan.total} pruebas (el resto no se revisa)` });
  return out;
}
