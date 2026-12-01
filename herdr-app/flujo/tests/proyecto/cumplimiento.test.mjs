// Unit tests for mods/es-inspector/proyecto/cumplimiento.js (flujo-agentes S27 / C33): compliance levels 0-2 over
// in-memory project trees, the exact action texts, the OkfHub-OKF bundle match, and the warn-only guarantee.
// Run:  node --test flujo/tests/proyecto/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const modPath = path.join(here, "..", "..", "..", "mods", "es-inspector", "proyecto", "cumplimiento.js");
const C = await import(pathToFileURL(modPath).href);

const OKF = "C:/h/Desktop/Proyectos_Acme/OkfHub-OKF";
// files: { "<absolute path>": "text" }; folders exist when some file is under them or listed in `emptyDirs`.
function fsOf(files, emptyDirs = []) {
  const all = Object.keys(files).map((p) => p.replace(/\\/g, "/"));
  const dirs = new Set(emptyDirs);
  for (const f of all) { const parts = f.split("/"); for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/")); }
  const calls = [];
  const io = {
    exists: async (p) => { calls.push(["exists", p]); return all.includes(p) || dirs.has(p); },
    readText: async (p) => { calls.push(["readText", p]); return p in files ? files[p] : null; },
    readdir: async (p) => {
      calls.push(["readdir", p]);
      if (!dirs.has(p)) throw new Error("ENOTDIR");
      const names = new Set();
      for (const f of [...all, ...dirs]) if (f.startsWith(`${p}/`)) names.add(f.slice(p.length + 1).split("/")[0]);
      return [...names];
    },
  };
  return { io, calls };
}
const run = (root, files, emptyDirs, okfRoot = OKF) => { const f = fsOf(files, emptyDirs); return C.checkCumplimiento({ root, okfRoot, io: f.io }).then((r) => ({ r, calls: f.calls })); };
const ROOT = "C:/p/NOVA_Compras";
const L0 = { [`${ROOT}/README.md`]: "# x", [`${ROOT}/AGENTS.md`]: "# a" };
const L1 = {
  [`${ROOT}/openspec/config.yaml`]: "# cfg\nschema: codely-spec-plan\ncontext: |\n  x\n",
  [`${ROOT}/openspec/schemas/codely-spec-plan/schema.yaml`]: "name: codely-spec-plan",
  [`${ROOT}/openspec/schemas/codely-spec-plan/templates/spec.md`]: "# spec",
  [`${ROOT}/openspec/schemas/codely-spec-plan/templates/plan.md`]: "# plan",
};
const SPECS = [`${ROOT}/openspec/specs`];
const BUNDLE = { [`${OKF}/contenido/proyectos/nova-compras/README.md`]: "# NOVA", [`${OKF}/contenido/proyectos/nova-compras/index.md`]: "" };

test("slug follows C3 and norm folds accents", () => {
  assert.deepEqual(C.slugOf("C:\\x\\NOVA_Compras"), { slug: "nova-compras", full: "nova-compras" });
  assert.equal(C.slugOf("C:/x/Un Proyecto Con Un Nombre Muy Largo Aqui").slug.length <= 24, true);
  assert.equal(C.norm("Búndle Cinco"), "bundle-cinco");
});

test("nothing there: level -1 with README.md and AGENTS.md missing first, every missing item has an action", async () => {
  const { r } = await run(ROOT, { [`${OKF}/x`]: "" });
  assert.equal(r.level, -1);
  assert.equal(r.levelLabel, "Sin nivel");
  assert.deepEqual(r.missing.slice(0, 2).map((m) => m.id), ["readme", "agents"]);
  assert.ok(r.missing.every((m) => typeof m.action === "string" && m.action.length > 10));
  assert.equal(r.levels.length, 3);
  assert.equal(r.readOnly, true);
});

test("level 0: README.md + AGENTS.md; level 1 still missing with the exact degit and config actions", async () => {
  const { r } = await run(ROOT, L0);
  assert.equal(r.level, 0);
  assert.equal(r.levelLabel, "Nivel 0 de 2");
  assert.equal(r.levels[0].ok, true);
  assert.equal(r.levels[1].ok, false);
  const ids = r.missing.filter((m) => m.level === 1).map((m) => m.id);
  assert.deepEqual(ids, ["config", "schema", "spec", "plan", "specs"]);
  assert.ok(r.actions.includes("npx degit CodelyTV/agent-harness/openspec/schemas/codely-spec-plan openspec/schemas/codely-spec-plan"));
  assert.ok(r.actions.includes("crea openspec/config.yaml con la línea «schema: codely-spec-plan»"));
  assert.ok(r.actions.includes("crea la carpeta openspec/specs/"));
  assert.equal(r.actions.filter((a) => a.startsWith("npx degit")).length, 1, "the degit action is listed once");
});

test("config.yaml present but with another schema: the action says to change it", async () => {
  const files = { ...L0, ...L1, [`${ROOT}/openspec/config.yaml`]: "schema: spec-driven\n" };
  const { r } = await run(ROOT, files, SPECS);
  const m = r.missing.find((x) => x.id === "config");
  assert.equal(m.action, "cambia openspec/config.yaml para que diga «schema: codely-spec-plan»");
  assert.equal(r.level, 0);
});

test("config.yaml: quoted schema and trailing comment count; a commented-out schema line does not", async () => {
  for (const [text, ok] of [['schema: "codely-spec-plan"', true], ["schema: 'codely-spec-plan'  # ours", true], ["  schema:   codely-spec-plan", true], ["# schema: codely-spec-plan", false], ["schema: codely-spec-plan-v2", false], ["", false]]) {
    const { r } = await run(ROOT, { ...L0, ...L1, [`${ROOT}/openspec/config.yaml`]: text }, SPECS);
    assert.equal(r.levels[1].items.find((i) => i.id === "config").ok, ok, JSON.stringify(text));
  }
});

test("level 1 needs the specs/ folder and each template: one missing file keeps level 0", async () => {
  const noPlan = { ...L0, ...L1 };
  delete noPlan[`${ROOT}/openspec/schemas/codely-spec-plan/templates/plan.md`];
  const { r } = await run(ROOT, noPlan, SPECS);
  assert.equal(r.level, 0);
  assert.deepEqual(r.missing.map((m) => m.id).filter((id) => id !== "okf"), ["plan"]);
  const { r: r2 } = await run(ROOT, { ...L0, ...L1 }, []);
  assert.deepEqual(r2.missing.filter((m) => m.level === 1).map((m) => m.id), ["specs"]);
});

test("level 1 reached: all openspec files; level 2 still missing with the generic OKF action for the project's slug", async () => {
  const { r } = await run(ROOT, { ...L0, ...L1, [`${OKF}/contenido/proyectos/otro/README.md`]: "" }, SPECS);
  assert.equal(r.level, 1);
  assert.equal(r.levels[1].ok, true);
  const m = r.missing.find((x) => x.level === 2);
  assert.equal(m.id, "okf");
  assert.match(m.action, /^crea el bundle «nova-compras» en OkfHub-OKF \(contenido\/proyectos\/nova-compras\) con la herramienta o skill OKF de tu equipo$/);
  assert.equal(r.okf, null);
});

test("level 2 by folder name: OkfHub-OKF/contenido/proyectos/<slug> with a README.md", async () => {
  const { r } = await run(ROOT, { ...L0, ...L1, ...BUNDLE }, SPECS);
  assert.equal(r.level, 2);
  assert.equal(r.levelLabel, "Nivel 2 de 2");
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.actions, []);
  assert.equal(r.okf.matchedBy, "carpeta");
  assert.equal(r.okf.dir, `${OKF}/contenido/proyectos/nova-compras`);
  assert.equal(C.aviso(r), "");
  assert.equal(C.resumen(r), "Nivel 2 de 2 · cumple todo");
});

test("the real OkfHub layout: nine bundles, a project named like one of them matches, a similar one does not", async () => {
  const names = ["delta", "bundle-tres", "bundle-uno", "gamma", "bundle-dos", "nova-compras", "bundle-cinco", "bundle-seis", "bundle-cuatro"];
  const files = {};
  for (const n of names) files[`${OKF}/contenido/proyectos/${n}/README.md`] = "# x";
  files[`${OKF}/contenido/proyectos/bundle-cinco/okf-acme.json`] = '{ "bundle": ".", "titulo": "Búndle Cinco", "guia": true, "diagramas": true }';
  files[`${OKF}/contenido/proyectos/bundle-cuatro/okf-acme.json`] = '{ "bundle": ".", "titulo": "Bundle Cuatro", "guia": true, "diagramas": true }';
  const hit = await run("C:/p/NOVA_Compras", L0, [], OKF).then(() => C.findBundle({ root: "C:/p/NOVA_Compras", okfRoot: OKF, io: fsOf(files).io }));
  assert.equal(hit.matchedBy, "carpeta");
  assert.ok(hit.dir.endsWith("/nova-compras"));
  const miss = await C.findBundle({ root: "C:/p/NOVA_Compras_v2", okfRoot: OKF, io: fsOf(files).io });
  assert.equal(miss, null);
  const vigia = await C.findBundle({ root: "C:/Users/x/appsDemo/AppAlfa", okfRoot: OKF, io: fsOf(files).io });
  assert.equal(vigia, null);
});

test("okf-acme.json fields match a project whose bundle folder has another name: titulo, codigo, bundle", async () => {
  const mk = (json) => fsOf({ [`${OKF}/contenido/proyectos/carpeta-rara/okf-acme.json`]: JSON.stringify(json) });
  const root = "C:/p/Bundle_Cinco";
  assert.equal((await C.findBundle({ root, okfRoot: OKF, io: mk({ titulo: "Búndle Cinco" }).io })).matchedBy, "titulo");
  assert.equal((await C.findBundle({ root, okfRoot: OKF, io: mk({ codigo: ["../Bundle_Cinco/src/**", "docs/**"] }).io })).matchedBy, "codigo");
  assert.equal((await C.findBundle({ root, okfRoot: OKF, io: mk({ bundle: "conocimiento/bundle-cinco" }).io })).matchedBy, "bundle");
  assert.equal(await C.findBundle({ root, okfRoot: OKF, io: mk({ bundle: ".", titulo: "Otro" }).io }), null);
  assert.equal(await C.findBundle({ root, okfRoot: OKF, io: fsOf({ [`${OKF}/contenido/proyectos/carpeta-rara/okf-acme.json`]: "{ roto" }).io }), null);
});

test("a same-named folder without README.md or okf-acme.json is not a bundle", async () => {
  const { r } = await run(ROOT, { ...L0, ...L1, [`${OKF}/contenido/proyectos/nova-compras/notas.txt`]: "" }, SPECS);
  assert.equal(r.level, 1);
});

test("OkfHub-OKF not found: level 2 is unknown with its own action, never reported as met", async () => {
  const { r } = await run(ROOT, { ...L0, ...L1 }, SPECS, "C:/nowhere/OkfHub-OKF");
  assert.equal(r.level, 1);
  const item = r.levels[2].items[0];
  assert.equal(item.ok, false);
  assert.equal(item.unknown, true);
  assert.match(item.action, /^no se encontró el repositorio OKF en C:\/nowhere\/OkfHub-OKF: clónalo ahí o corrige okfRoot en flujo\/flujo\.json$/);
});

test("the project that is OkfHub-OKF itself needs no bundle of its own", async () => {
  const root = OKF;
  const files = {};
  for (const f of ["README.md", "AGENTS.md", "openspec/config.yaml", "openspec/schemas/codely-spec-plan/schema.yaml", "openspec/schemas/codely-spec-plan/templates/spec.md", "openspec/schemas/codely-spec-plan/templates/plan.md"]) files[`${root}/${f}`] = f.endsWith("config.yaml") ? "schema: codely-spec-plan" : "x";
  const { r } = await run(root, files, [`${root}/openspec/specs`]);
  assert.equal(r.level, 2);
});

test("Windows paths and backslashes are normalized", async () => {
  const f = fsOf({ ...L0 });
  const r = await C.checkCumplimiento({ root: "C:\\p\\NOVA_Compras\\", okfRoot: "C:\\h\\Desktop\\Proyectos_Acme\\OkfHub-OKF", io: f.io });
  assert.equal(r.root, "C:/p/NOVA_Compras");
  assert.equal(r.level, 0);
});

test("short texts for a sidebar badge, a confirm dialog and the orchestrator", async () => {
  const { r } = await run(ROOT, { ...L0, [`${OKF}/contenido/proyectos/otro/README.md`]: "" });
  assert.equal(C.badge(r), "N0");
  assert.equal(C.badge({ level: -1 }), "N–");
  assert.equal(C.levelLabel(1), "Nivel 1 de 2");
  assert.equal(C.resumen(r), "Nivel 0 de 2 · falta: openspec/config.yaml, openspec/schemas/codely-spec-plan/schema.yaml, openspec/schemas/codely-spec-plan/templates/spec.md, openspec/schemas/codely-spec-plan/templates/plan.md, openspec/specs/, Bundle OKF «nova-compras» en OkfHub-OKF");
  const a = C.aviso(r);
  assert.match(a, /^El proyecto «nova-compras» no cumple el estándar \(nivel 0 de 2\)\./);
  assert.match(a, /- Nivel 1: falta openspec\/config\.yaml \(schema: codely-spec-plan\) → crea openspec\/config\.yaml con la línea «schema: codely-spec-plan»/);
  assert.match(a, /- Nivel 2: falta Bundle OKF «nova-compras» en OkfHub-OKF → crea el bundle «nova-compras» en OkfHub-OKF/);
  assert.match(a, /Esto es solo un aviso: nada se crea automáticamente\.$/);
});

test("warn only: the module can only read (io has no write), the source has no write call, and the check leaves every file as it was", async () => {
  const src = fs.readFileSync(modPath, "utf8");
  assert.equal(/writeFile|writeTextFile|mkdir|unlink|rmdir|rename|appendFile|copyFile|exec\(/.test(src), false);
  assert.equal([...src.matchAll(/^import .* from "([^"]+)"/gm)].length, 0, "no host or file-system import: it only uses the io it is given");
  const files = { ...L0, ...L1, ...BUNDLE };
  const before = JSON.stringify(files);
  const f = fsOf(files, SPECS);
  await C.checkCumplimiento({ root: ROOT, okfRoot: OKF, io: f.io });
  assert.equal(JSON.stringify(files), before);
  assert.ok(f.calls.every(([kind]) => ["exists", "readText", "readdir"].includes(kind)));
  assert.ok(f.calls.every(([, p]) => !/\.env|auth\.json/i.test(p)), "never touches .env or auth.json");
});

// ---- C38: okfRoot comes from flujo.json; an empty one switches level 2 off; neutral naming ----

test("okfRootOf reads okfRoot from flujo.json text: forward slashes, trimmed; empty / missing / broken -> '' (level 2 off)", () => {
  assert.equal(C.okfRootOf('{ "okfRoot": "C:\\\\h\\\\okf\\\\" }'), "C:/h/okf");
  assert.equal(C.okfRootOf('\uFEFF{ "okfRoot": "  /srv/okf  " }'), "/srv/okf");
  for (const bad of ['{ "okfRoot": "" }', '{ "okfRoot": "   " }', "{}", '{ "okfRoot": 3 }', "{ roto", "", null, undefined]) assert.equal(C.okfRootOf(bad), "", JSON.stringify(bad));
  assert.equal(C.CONFIG_FILE, "flujo/flujo.json");
});

test("empty okfRoot: two levels only, level 1 is the top ('Nivel 1 de 1'), no OKF item, no read under any OKF folder", async () => {
  const f = fsOf({ ...L0, ...L1 }, SPECS);
  const r = await C.checkCumplimiento({ root: ROOT, okfRoot: "", io: f.io });
  assert.equal(r.level, 1);
  assert.equal(r.maxLevel, 1);
  assert.equal(r.levelLabel, "Nivel 1 de 1");
  assert.equal(r.levels.length, 2);
  assert.deepEqual(r.missing, []);
  assert.equal(r.okf, null);
  assert.equal(C.resumen(r), "Nivel 1 de 1 · cumple todo");
  assert.ok(f.calls.every(([, p]) => !/contenido\/proyectos/.test(p)), "OKF folders are never read");
  const none = await C.checkCumplimiento({ root: ROOT, io: fsOf({ ...L0 }).io });
  assert.equal(none.maxLevel, 1, "no okfRoot at all behaves the same");
  assert.equal(none.missing.some((m) => m.level === 2), false);
});

test("with okfRoot the standard keeps three levels and reports maxLevel 2", async () => {
  const { r } = await run(ROOT, { ...L0, ...L1, ...BUNDLE }, SPECS);
  assert.equal(r.maxLevel, 2);
  assert.equal(r.levels.length, 3);
  assert.equal(C.levelLabel(0, 1), "Nivel 0 de 1");
});

test("a bundle folder is recognised by any okf*.json (not a company-specific file name) or a README.md", async () => {
  for (const name of ["okf.json", "okf-equipo.json", "OKF-Algo.JSON"]) {
    const { r } = await run(ROOT, { ...L0, ...L1, [`${OKF}/contenido/proyectos/nova-compras/${name}`]: "{}" }, SPECS);
    assert.equal(r.level, 2, name);
  }
  const { r } = await run(ROOT, { ...L0, ...L1, [`${OKF}/contenido/proyectos/nova-compras/otro.json`]: "{}" }, SPECS);
  assert.equal(r.level, 1);
});

test("the module carries no company names or personal paths", () => {
  const src = fs.readFileSync(modPath, "utf8");
  const words = ["ran" + "co", "ges" + "mind", "proyectos_", "desk" + "top", "walt" + "eri"];
  assert.equal(new RegExp(words.join("|"), "i").test(src), false);
});
