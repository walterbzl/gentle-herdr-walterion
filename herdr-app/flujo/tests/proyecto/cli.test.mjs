// Tests for flujo/proyecto/cumplimiento-cli.mjs (flujo-agentes S27 / C35b): the one-line compliance block that
// a launcher can append to the Gentle Shell session's first message. Real NOVA root read-only, a fixture at level 1 and 2,
// and every error path (always exit 0, nothing printed).
// Run:  node --test flujo/tests/proyecto/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const home = path.join(here, "..", "..", "..");
const CLI = path.join(home, "flujo", "proyecto", "cumplimiento-cli.mjs");
const NOVA = path.join(os.homedir(), "Desktop", "Proyectos_Acme", "NOVA_Compras");
const CIERRE = "Solo informa y propón al usuario; no crees archivos sin su aprobación.";
const PREFIJO = "Cumplimiento del proyecto: ";

const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "t32-cli-"));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const put = (p, text = "x") => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const snapshot = (dir) => fs.readdirSync(dir, { recursive: true }).map(String).sort();

// A project that follows levels 0 and 1; the OKF root is an empty-but-valid OkfHub-OKF.
function fixture(name) {
  const root = path.join(tmp, name);
  put(path.join(root, "README.md"), "# x");
  put(path.join(root, "AGENTS.md"), "# a");
  put(path.join(root, "openspec", "config.yaml"), "schema: codely-spec-plan\n");
  put(path.join(root, "openspec", "schemas", "codely-spec-plan", "schema.yaml"), "name: codely-spec-plan");
  put(path.join(root, "openspec", "schemas", "codely-spec-plan", "templates", "spec.md"), "# spec");
  put(path.join(root, "openspec", "schemas", "codely-spec-plan", "templates", "plan.md"), "# plan");
  fs.mkdirSync(path.join(root, "openspec", "specs"), { recursive: true });
  const okf = path.join(tmp, "okf-" + name);
  put(path.join(okf, "contenido", "proyectos", "otro", "README.md"), "# otro");
  return { root, okf };
}

test("NOVA (real root, read-only): exactly one line, Sin nivel, README.md and AGENTS.md first, every action present", { skip: !fs.existsSync(NOVA) }, () => {
  const before = snapshot(NOVA);
  const r = run(NOVA);
  assert.equal(r.status, 0);
  assert.equal(r.stderr, "");
  assert.ok(r.stdout.endsWith("\n") && r.stdout.trim().split("\n").length === 1, "one single line");
  const line = r.stdout.trim();
  assert.ok(line.startsWith(PREFIJO + "Sin nivel; faltan: README.md, AGENTS.md, openspec/config.yaml, "), line);
  assert.ok(line.endsWith(". " + CIERRE), line);
  assert.match(line, /; acciones sugeridas: crea README\.md en la raíz del proyecto/);
  assert.match(line, /npx degit CodelyTV\/agent-harness\/openspec\/schemas\/codely-spec-plan openspec\/schemas\/codely-spec-plan/);
  assert.match(line, /crea la carpeta openspec\/specs\//);
  assert.ok(!line.includes('"'), "no double quotes: it travels as a command-line argument");
  assert.deepEqual(snapshot(NOVA), before, "the project is untouched");
});

test("fixture at level 1: Nivel 1 de 2, only the OKF bundle missing, with the generic OKF action", () => {
  const { root, okf } = fixture("fx-t32-uno");
  const before = snapshot(root);
  const r = run(root, okf);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, PREFIJO + "Nivel 1 de 2; faltan: Bundle OKF «fx-t32-uno» en okf-fx-t32-uno; acciones sugeridas: crea el bundle «fx-t32-uno» en okf-fx-t32-uno (contenido/proyectos/fx-t32-uno) con la herramienta o skill OKF de tu equipo. " + CIERRE + "\n");
  assert.deepEqual(snapshot(root), before, "nothing was created in the project");
});

test("fixture at level 2: cumple todo, no instruction to create anything", () => {
  const { root, okf } = fixture("fx-t32-dos");
  put(path.join(okf, "contenido", "proyectos", "fx-t32-dos", "README.md"), "# bundle");
  const r = run(root, okf);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, PREFIJO + "Nivel 2 de 2; cumple todo.\n");
});

test("a partially configured project names what to change: a config.yaml with another schema", () => {
  const { root, okf } = fixture("fx-t32-cfg");
  put(path.join(root, "openspec", "config.yaml"), "schema: spec-driven\n");
  const r = run(root, okf);
  assert.equal(r.status, 0);
  assert.ok(r.stdout.startsWith(PREFIJO + "Nivel 0 de 2; faltan: openspec/config.yaml, Bundle OKF"), r.stdout);
  assert.match(r.stdout, /cambia openspec\/config\.yaml para que diga «schema: codely-spec-plan»/);
});

test("errors print nothing and exit 0: no argument, a folder that does not exist, a file instead of a folder", () => {
  for (const args of [[], [path.join(tmp, "no-existe")], [path.join(tmp, "fx-t32-uno", "README.md")]]) {
    const r = run(...args);
    assert.equal(r.status, 0, JSON.stringify(args));
    assert.equal(r.stdout, "", JSON.stringify(args));
  }
});

test("when the compliance module cannot be imported the CLI prints nothing and exits 0", () => {
  const lone = path.join(tmp, "solo", "a", "b");
  put(path.join(lone, "cumplimiento-cli.mjs"), fs.readFileSync(CLI, "utf8"));
  const r = spawnSync(process.execPath, [path.join(lone, "cumplimiento-cli.mjs"), tmp], { encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
});

test("bloque(): one clean line even with quotes, shell metacharacters and line breaks in labels or actions", async () => {
  const { bloque } = await import(pathToFileURL(CLI).href);
  const line = bloque({
    levelLabel: "Sin nivel",
    missing: [{ label: 'A "x" & B (detalle)' }, { label: "C\nD | E" }],
    actions: ['haz "esto" > ahora', "luego\r\n100%"],
  });
  assert.ok(!/["&|<>^%\r\n]/.test(line), line);
  assert.equal(line, PREFIJO + "Sin nivel; faltan: A x B, C D E; acciones sugeridas: haz esto ahora; luego 100. " + CIERRE);
});

test("static guard: the CLI never writes, never opens env or auth files, only imports the inspector's module", () => {
  const src = fs.readFileSync(CLI, "utf8").replace(/\/\/.*$/gm, "");
  assert.ok(!/writeFile|appendFile|mkdir|unlink|\brm\(|rename|copyFile|createWriteStream|writeSync|child_process|\bexec\(|fetch\(/.test(src));
  assert.ok(!/\.env|auth\.json|token/i.test(src));
  assert.match(src, /mods\/es-inspector\/proyecto\/cumplimiento\.js/);
});

test("C38: an explicit empty okfRoot switches level 2 off: a level-1 project 'cumple todo' at Nivel 1 de 1", () => {
  const { root } = fixture("fx-t37-sin-okf");
  const r = run(root, "");
  assert.equal(r.status, 0);
  assert.equal(r.stdout, PREFIJO + "Nivel 1 de 1; cumple todo.\n");
});
