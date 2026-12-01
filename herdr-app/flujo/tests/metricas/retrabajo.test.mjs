// Retrabajo (S6): commits `fix` en los 7 dias siguientes que tocan los mismos archivos; git se inyecta (runner falso).
import test from "node:test";
import assert from "node:assert/strict";
import { parseOddCommits, esFix, commitInfo, retrabajo } from "../../metricas/retrabajo.mjs";

const T = "2026-03-02T12:00:00.000Z";

// Un `git log --name-only --format=@@%H%x09%cI%x09%s` falso.
const LOG = [
  "@@h1\t2026-03-03T10:00:00+00:00\tfix: crash en a.js", "a.js", "",
  "@@h2\t2026-03-03T11:00:00+00:00\tfeat: algo nuevo", "a.js", "",
  "@@h3\t2026-03-04T10:00:00+00:00\tfix(ui): otro archivo", "c.js", "",
  "@@h4\t2026-03-05T10:00:00+00:00\tFix: dos archivos", "z.js", "b.js", "",
  "@@hc\t2026-03-02T12:00:00+00:00\tfix: el mismo commit", "a.js", "",
  "@@h5\t2026-03-12T10:00:00+00:00\tfix: a los 10 dias", "a.js", "",
  "@@h6\t2026-03-01T10:00:00+00:00\tfix: antes del commit", "a.js", "",
  "@@h7\t2026-03-06T10:00:00+00:00\tbugfix: variante", "B.JS", "",
].join("\n");

const runner = (log = LOG, calls = []) => async (args, opts) => {
  calls.push({ args, opts });
  if (args[0] === "log") return log;
  throw new Error(`comando inesperado ${args.join(" ")}`);
};

test("parseOddCommits: T# ... commit: <hash> (hash de 7 a 40); lo que no es hash se ignora", () => {
  const doc = [
    "- [x] T1 [S1] perfil limpio — route: writer — commit: (perfil, parent)",
    "- [x] T3 [S3] algo — route: writer — commit: 1a2b3c4",
    "- [ ] T13a [S6] metricas — commit: ABCDEF1234567890abcdef1234567890ABCDEF12 despues",
    "- [x] T4b [S3] sin commit",
    "- [x] T5 [S3] hash corto commit: abc12",
    "texto T9 commit: 1234567 que no es una tarea de lista",
  ].join("\n");
  assert.deepEqual(parseOddCommits(doc), { "?#T3": "1a2b3c4", "?#T13a": "ABCDEF1234567890abcdef1234567890ABCDEF12" });
  assert.deepEqual(parseOddCommits([doc, "- [x] T3 [S3] repetida commit: 9999999\n- [x] T8 [S3] x commit: deadbeef"]), { "?#T3": "1a2b3c4", "?#T13a": "ABCDEF1234567890abcdef1234567890ABCDEF12", "?#T8": "deadbeef" }, "varios documentos: gana el primero");
  assert.deepEqual(parseOddCommits(""), {});
  assert.deepEqual(parseOddCommits(null), {});
});

test("esFix: fix / bugfix / hotfix con o sin ambito, sin distinguir mayusculas; no 'prefix', 'fixture' ni 'feat'", () => {
  for (const s of ["fix: a", "Fix: a", "fix(ui): a", "fix!: a", "fix a", "bugfix: a", "hotfix(api): a", "FIX"]) assert.equal(esFix(s), true, s);
  for (const s of ["feat: fix a", "prefix: a", "fixture: a", "chore: arreglo", "", "fixes: a", "refactor: fix"]) assert.equal(esFix(s), false, s);
});

test("commitInfo: hora (ISO) y archivos del commit desde git", async () => {
  const calls = [];
  const run = async (args, opts) => {
    calls.push({ args, opts });
    if (args[0] === "show") return "2026-03-02T09:00:00-03:00\n";
    if (args[0] === "diff-tree") return "src/a.js\nui\\b.js\n\n";
    throw new Error("no");
  };
  const info = await commitInfo({ repo: "R", hash: "abc1234", run });
  assert.equal(info.at, "2026-03-02T12:00:00.000Z");
  assert.deepEqual(info.files, ["src/a.js", "ui/b.js"]);
  assert.ok(calls.every((c) => c.opts.cwd === "R"));
  assert.ok(calls.some((c) => c.args.includes("abc1234")));
  await assert.rejects(() => commitInfo({ repo: "R", hash: "abc1234", run: async () => { throw new Error("fatal: bad object"); } }), /bad object/);
  await assert.rejects(() => commitInfo({ repo: "R", hash: "abc1234", run: async () => "no es fecha" }), /fecha/);
});

test("retrabajo: cuenta commits fix en 7 dias que tocan los mismos archivos (no feat, no otro archivo, no el mismo commit, no fuera de la ventana)", async () => {
  const calls = [];
  const r = await retrabajo({ repo: "R", desde: T, archivos: ["A.js", "b.js"], excluir: "hc", run: runner(LOG, calls) });
  assert.equal(r.fixes, 3);
  assert.deepEqual(r.commits.map((c) => c.hash), ["h1", "h4", "h7"]);
  assert.deepEqual(r.commits[1].archivos, ["b.js"], "solo los archivos en comun");
  assert.deepEqual(r.commits[2].archivos, ["b.js"], "rutas normalizadas (minuscula, /) en el log y en la entrada");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.cwd, "R");
  const a = calls[0].args;
  assert.equal(a[0], "log");
  assert.ok(a.includes("--name-only"));
  assert.ok(a.includes("--since=2026-03-02T12:00:00Z"), `--since con la hora del commit (segundos, Z): ${a}`);
  assert.ok(a.includes("--until=2026-03-09T12:00:00Z"), `--until a 7 dias: ${a}`);
  assert.ok(a.some((x) => x.startsWith("--format=")));
});

test("retrabajo: dias configurable; sin archivos o sin fix da 0 / null; un fallo de git se informa y no lanza", async () => {
  const r3 = await retrabajo({ repo: "R", desde: T, archivos: ["a.js"], excluir: "hc", dias: 3, run: runner() });
  assert.deepEqual(r3.commits.map((c) => c.hash), ["h1"], "dias: 3 -> hasta el 5 de marzo 12:00 UTC; solo h1 toca a.js dentro de la ventana");
  const sinFix = await retrabajo({ repo: "R", desde: T, archivos: ["q.js"], run: runner() });
  assert.equal(sinFix.fixes, 0);
  const sinArchivos = await retrabajo({ repo: "R", desde: T, archivos: [], run: runner() });
  assert.equal(sinArchivos.fixes, null);
  assert.match(sinArchivos.error, /archivos/);
  const roto = await retrabajo({ repo: "R", desde: T, archivos: ["a.js"], run: async () => { throw new Error("fatal: not a git repository"); } });
  assert.equal(roto.fixes, null);
  assert.match(roto.error, /not a git repository/);
  const sinFecha = await retrabajo({ repo: "R", desde: "nada", archivos: ["a.js"], run: runner() });
  assert.equal(sinFecha.fixes, null);
});

test("retrabajo: el runner puede ser sincrono", async () => {
  const r = await retrabajo({ repo: "R", desde: T, archivos: ["a.js"], excluir: "hc", run: () => LOG });
  assert.equal(r.fixes, 1);
});
