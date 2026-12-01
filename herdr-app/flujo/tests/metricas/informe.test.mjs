// CLI node flujo/metricas/informe.mjs [--root <dir>] [--desde YYYY-MM-DD] [--json] (S6). Procesos reales, carpetas temporales.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { appendSample, dataFile } from "../../metricas/muestras.mjs";
import { slugOf } from "../../metricas/identidad.mjs";
import { renderInforme } from "../../metricas/reporte.mjs";
import { generarInforme } from "../../metricas/generar.mjs";
import { S, ROOT, at, escenarioUna, escenarioFlujo, escenarioComparacion } from "./_fixtures.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(here, "..", "..", "metricas", "informe.mjs");
const REGLA = "el flujo de 3 terminales se justifica si es ≥30% más rápido sin más retrabajo ni más intervenciones";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "metricas-cli-"));
const done = (d) => fs.rmSync(d, { recursive: true, force: true });
const cli = (args, opts = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", ...opts });
const escribir = (datos, samples, root = ROOT) => { for (const s of samples) appendSample(dataFile(root, datos), s); };

test("insuficiente: una tarea por modo -> tabla por modo, lista por tarea, regla y 'datos insuficientes'", () => {
  const datos = tmp();
  try {
    escribir(datos, [...escenarioUna(), ...escenarioFlujo()]);
    const r = cli(["--root", ROOT, "--datos", datos, "--sin-git"]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, "");
    const o = r.stdout;
    assert.ok(o.includes(slugOf(ROOT)), "identidad del proyecto");
    for (const x of ["una-terminal", "flujo-gentle", "T1", "T2", "Tareas", "Mediana tiempo", "Costo mediano", "Esperas", "Intervenciones", "Conflictos", "Retrabajo"]) assert.ok(o.includes(x), `falta «${x}» en:\n${o}`);
    assert.ok(o.includes(REGLA), "la regla de decision");
    assert.match(o, /datos insuficientes/i);
    assert.ok(o.includes("24 min"), "tiempo de T1");
    assert.ok(o.includes("$0,58"), "costo de T1 con coma decimal");
    assert.ok(o.includes("src/compartido.js"), "el archivo en conflicto de T2 aparece");
  } finally { done(datos); }
});

test("--json: mismo contenido en JSON", () => {
  const datos = tmp();
  try {
    escribir(datos, [...escenarioUna(), ...escenarioFlujo()]);
    const r = cli(["--root", ROOT, "--datos", datos, "--sin-git", "--json"]);
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.equal(j.identidad, slugOf(ROOT));
    assert.equal(j.root, ROOT);
    assert.equal(j.tareas.length, 2);
    assert.equal(j.modos["una-terminal"].n, 1);
    assert.equal(j.decision[0].estado, "insuficiente");
    assert.equal(j.regla, REGLA);
    assert.equal(j.muestras, escenarioUna().length + escenarioFlujo().length);
  } finally { done(datos); }
});

test("--desde: solo tareas desde esa fecha; sin ninguna lo dice", () => {
  const datos = tmp();
  try {
    escribir(datos, escenarioUna());
    const r = cli(["--root", ROOT, "--datos", datos, "--sin-git", "--desde", "2026-03-03"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Sin tareas/);
    const j = JSON.parse(cli(["--root", ROOT, "--datos", datos, "--sin-git", "--desde", "2026-03-02", "--json"]).stdout);
    assert.equal(j.tareas.length, 1);
    assert.equal(j.desde, "2026-03-02");
  } finally { done(datos); }
});

test("sin archivo de muestras: lo dice con la ruta y sale 0", () => {
  const datos = tmp();
  try {
    const r = cli(["--root", ROOT, "--datos", datos, "--sin-git"]);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /Sin muestras/);
    assert.ok(r.stdout.includes(`${slugOf(ROOT)}.jsonl`));
  } finally { done(datos); }
});

test("argumentos invalidos: salida 2, mensaje en stderr, nada en stdout", () => {
  for (const args of [["--desde", "ayer"], ["--desde", "2026-13-45"], ["--desde"], ["--root"], ["--no-existe"], ["sobra"]]) {
    const r = cli(args);
    assert.equal(r.status, 2, args.join(" "));
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /informe\.mjs|--desde|--root|argumento/, args.join(" "));
  }
  const h = cli(["--help"]);
  assert.equal(h.status, 0);
  assert.match(h.stdout, /--root/);
  assert.match(h.stdout, /--desde/);
  assert.match(h.stdout, /--json/);
});

test("lineas rotas en el archivo: se saltan y se avisa", () => {
  const datos = tmp();
  try {
    escribir(datos, escenarioUna());
    fs.appendFileSync(dataFile(ROOT, datos), "esto no es json\n");
    const r = cli(["--root", ROOT, "--datos", datos, "--sin-git"]);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /1 línea descartada/);
  } finally { done(datos); }
});

test("renderInforme: con datos suficientes dice si se justifica", async () => {
  const r = await generarInforme({ samples: escenarioComparacion(), repo: null });
  const txt = renderInforme({ ...r, root: ROOT, identidad: slugOf(ROOT), muestras: 0, descartadas: 0 });
  assert.match(txt, /una-terminal\s+3/);
  assert.match(txt, /flujo-gentle\s+3/);
  assert.match(txt, /no concluyente|Retrabajo/i);
  assert.ok(txt.includes(REGLA));
});

// ---- de punta a punta con un repositorio git real (carpeta temporal) ------------------------------------------------
const git = (cwd, args, env = {}) => {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=noreply@example.test", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", env: { ...process.env, ...env } });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

test("de punta a punta: ODD con hashes reales + un fix real -> retrabajo en el informe y decision", () => {
  const dir = tmp();
  try {
    const repo = path.join(dir, "proyecto-alfa");
    fs.mkdirSync(path.join(repo, "odd", "tasks"), { recursive: true });
    git(repo, ["init", "-q"]);
    const hashes = {};
    const commit = (task, file, msg, min) => {
      fs.writeFileSync(path.join(repo, file), `${task} ${msg} ${min}\n`);
      git(repo, ["add", file]);
      const when = at(min);
      git(repo, ["commit", "-q", "-m", msg], { GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when });
      return git(repo, ["rev-parse", "HEAD"]);
    };
    const finDe = { T1: 60, T2: 160, T3: 260, T11: 1030, T12: 1130, T13: 1230 };
    for (const t of Object.keys(finDe)) hashes[t] = commit(t, `${t}.js`, `feat: ${t}`, finDe[t] + 5);
    commit("fix", "T11.js", "fix: corrige T11", finDe.T11 + 60 * 24); // al dia siguiente, mismo archivo
    commit("fix", "T12.js", "feat: no es un fix", finDe.T12 + 60); // no cuenta
    fs.writeFileSync(path.join(repo, "odd", "tasks", "demo.md"), Object.entries(hashes).map(([t, h]) => `- [x] ${t} [S1] hecho — route: writer — commit: ${h.slice(0, 12)}`).join("\n"));
    const datos = path.join(dir, "datos");
    const muestras = escenarioComparacion().map((s) => ({ ...s, root: repo }));
    escribir(datos, muestras, repo);
    const j = JSON.parse(cli(["--root", repo, "--datos", datos, "--json"]).stdout);
    const t11 = j.tareas.find((t) => t.task === "?#T11");
    assert.equal(t11.retrabajo, 1, JSON.stringify(t11));
    assert.equal(t11.retrabajoFuente, "commit");
    assert.equal(j.tareas.find((t) => t.task === "?#T12").retrabajo, 0);
    assert.equal(j.tareas.find((t) => t.task === "?#T1").retrabajo, 0);
    assert.equal(j.decision[0].estado, "no-se-justifica");
    const txt = cli(["--root", repo, "--datos", datos]).stdout;
    assert.match(txt, /no se justifica/i);
  } finally { done(dir); }
});
