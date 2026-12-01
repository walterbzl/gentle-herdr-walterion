// B-M2: project identity = `<leaf slug>-<hash8>` of the normalized root, the same in JS (project.js) and PowerShell
// (the `project-identity` block of flujo-server.ps1), and the migration of the old leaf-only files.
// Run:  node --test flujo/tests/project/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as P from "../../../mods/es-inspector/project.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const flujo = path.join(here, "..", "..");
const mods = path.join(flujo, "..", "mods");
const readPs = (f) => fs.readFileSync(path.join(flujo, f), "utf8").replace(/^\uFEFF/, "");

// ---- the identity ----------------------------------------------------------------------------------------------

// Spaces, accents, case, slashes, UNC, drive roots, empty, very long leaf, repeated separators.
export const ROOTS = [
  "C:\\A\\main",
  "C:\\B\\main",
  "c:/a/MAIN/",
  "C:\\Users\\demo\\Desktop\\Proyectos Demo\\Proyecto Alfa",
  "C:\\Proyectos\\Ñandú Año\\Ü-app",
  "\\\\srv\\share\\Mi  Proy",
  "C:\\",
  "",
  `C:\\x\\${"a".repeat(40)}`,
  "C:\\a\\\\b//c\\",
  "D:\\Ünï Çode\\日本語",
];

// Pinned from the PowerShell implementation (the source of the algorithm's reference values).
const PINNED = {
  "C:\\A\\main": "main-150a1e94",
  "C:\\B\\main": "main-29e1aa2b",
  "c:/a/MAIN/": "main-150a1e94",
  "C:\\": "c-8d29e7b8",
  "": "proyecto-811c9dc5",
};

test("slugOf: `<leaf slug>-<8 hex>`; the pinned values hold", () => {
  for (const [root, want] of Object.entries(PINNED)) assert.equal(P.slugOf(root), want, root);
  for (const root of ROOTS) assert.match(P.slugOf(root), /^[a-z0-9-]{1,20}-[0-9a-f]{8}$/, root);
});

test("slugOf: `<identity>-be|fe` fits the 32 characters hc allows in a terminal name, and starts with a letter or digit", () => {
  for (const root of ROOTS) {
    const name = `${P.slugOf(root)}-be`;
    assert.ok(name.length <= 32, `${name} (${name.length})`);
    assert.match(name, /^[a-z0-9][a-z0-9-]*$/, root);
  }
});

test("slugOf: slashes, case and a trailing separator do not change the identity", () => {
  assert.equal(P.slugOf("C:\\A\\main\\"), P.slugOf("c:/a/MAIN"));
  assert.equal(P.slugOf("C:\\a\\\\b//c\\"), P.slugOf("c:/a/b/c"));
});

test("collision case: two projects folder-named `main` get different identities (and the same readable leaf)", () => {
  const a = P.slugOf("C:\\A\\main");
  const b = P.slugOf("C:\\B\\main");
  assert.notEqual(a, b);
  assert.ok(a.startsWith("main-") && b.startsWith("main-"));
  assert.equal(P.legacySlugOf("C:\\A\\main"), "main");
  assert.equal(P.legacySlugOf("C:\\B\\main"), "main");
});

test("legacySlugOf is the old leaf-only rule (max 24, `proyecto` when empty)", () => {
  assert.equal(P.legacySlugOf("C:\\x\\NOVA_Compras\\"), "nova-compras");
  assert.equal(P.legacySlugOf(`C:\\x\\${"a".repeat(40)}`).length, 24);
  assert.equal(P.legacySlugOf("C:\\x\\!!!"), "proyecto");
});

test("the mods' own slugOf is the project.js identity", async () => {
  const api = await import("../../../mods/flujo-api/logic.js");
  const src = await import("../../../mods/flujo-logs/sources.js");
  const srv = await import("../../../mods/es-inspector/servers-logic.js");
  const root = "C:\\Work\\Mi App";
  for (const m of [api, src, srv]) {
    assert.equal(m.slugOf(root), P.slugOf(root));
    assert.equal(m.legacySlugOf(root), "mi-app");
  }
});

// JS == PowerShell for the whole table (skipped where there is no Windows PowerShell).
const ps = spawnSync("powershell", ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.Major"], { encoding: "utf8" });
const HAS_PS = ps.status === 0;

function block(file) {
  const m = /# BEGIN project-identity[\s\S]*?# END project-identity/.exec(readPs(file));
  return m ? m[0] : null;
}

test("the project-identity PowerShell block is present in flujo-server", () => {
  const b = block("flujo-server.ps1");
  assert.ok(b, "flujo-server.ps1 has the block");
});

test("PowerShell Get-ProjectSlug / Get-LeafSlug give the same strings as project.js for the whole table", { skip: !HAS_PS }, async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "rb5-id-"));
  try {
    fs.writeFileSync(path.join(dir, "block.ps1"), `${block("flujo-server.ps1")}\n`);
    fs.writeFileSync(path.join(dir, "roots.json"), JSON.stringify(ROOTS));
    fs.writeFileSync(path.join(dir, "run.ps1"), [
      "[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)",
      ". (Join-Path $PSScriptRoot 'block.ps1')",
      "$roots = [System.IO.File]::ReadAllText((Join-Path $PSScriptRoot 'roots.json'), [System.Text.Encoding]::UTF8) | ConvertFrom-Json",
      "$out = @(); foreach ($r in @($roots)) { $out += [pscustomobject]@{ root = [string]$r; slug = (Get-ProjectSlug $r); leaf = (Get-LeafSlug $r) } }",
      "ConvertTo-Json -InputObject $out -Compress",
    ].join("\n"));
    const r = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(dir, "run.ps1")], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const got = JSON.parse(r.stdout);
    assert.equal(got.length, ROOTS.length);
    for (const g of got) {
      assert.equal(g.slug, P.slugOf(g.root), `slug of ${JSON.stringify(g.root)}`);
      assert.equal(g.leaf, P.legacySlugOf(g.root), `leaf of ${JSON.stringify(g.root)}`);
    }
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

// ---- the migration -----------------------------------------------------------------------------------------------

// A node `io` with the shape the mods' projectio.js offers.
const nodeIo = {
  exists: async (p) => { try { await fsp.access(p); return true; } catch { return false; } },
  readdir: (p) => fsp.readdir(p),
  readText: async (p) => { try { return await fsp.readFile(p, "utf8"); } catch { return null; } },
  writeText: async (p, text, expected) => {
    await fsp.mkdir(path.dirname(p), { recursive: true });
    if (expected === null && fs.existsSync(p)) throw new Error("stale snapshot");
    await fsp.writeFile(p, text);
  },
  mkdirp: (p) => fsp.mkdir(p, { recursive: true }),
  unlink: (p) => fsp.unlink(p),
  rmdir: (p) => fsp.rmdir(p),
  isDir: async (p) => { try { return (await fsp.stat(p)).isDirectory(); } catch { return false; } },
};

async function home() {
  const h = await fsp.mkdtemp(path.join(os.tmpdir(), "rb5-mig-"));
  return { h, done: () => fsp.rm(h, { recursive: true, force: true }) };
}
const put = (h, rel, text) => { const f = path.join(h, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const slash = (p) => p.replace(/\\/g, "/");

test("migrate api/logs: the only known root with that leaf adopts the old file (new name, `.bak` of the original, old gone)", async () => {
  const { h, done } = await home();
  try {
    const root = "C:\\Work\\Alfa";
    put(h, "flujo/api/alfa.json", '{"baseUrl":"http://x"}');
    put(h, "flujo/sesiones/alfa.json", JSON.stringify({ root }));
    const logs = [];
    const r = await P.migrateProjectData({ io: nodeIo, appHome: slash(h), root, area: "api", terms: [], log: (m) => logs.push(m) });
    assert.equal(r.status, "adopted");
    assert.equal(fs.readFileSync(path.join(h, "flujo/api", `${P.slugOf(root)}.json`), "utf8"), '{"baseUrl":"http://x"}');
    assert.equal(fs.existsSync(path.join(h, "flujo/api/alfa.json")), false);
    assert.equal(fs.readFileSync(path.join(h, "flujo/api/alfa.json.bak"), "utf8"), '{"baseUrl":"http://x"}');
    // a second access changes nothing
    assert.equal((await P.migrateProjectData({ io: nodeIo, appHome: slash(h), root, area: "api", terms: [], log: () => {} })).status, "present");
  } finally { await done(); }
});

test("migrate logs: known roots are also found in the scan cache, tabs.json, externos and live terminals", async () => {
  const { h, done } = await home();
  try {
    const root = "C:\\Work\\Track";
    put(h, "flujo/logs/track.json", '{"version":1,"files":["a.log"]}');
    put(h, "data/cache/sql/x.json", JSON.stringify({ root: "D:/Other/Track" })); // another project with the same leaf
    const logs = [];
    const r = await P.migrateProjectData({ io: nodeIo, appHome: slash(h), root, area: "logs", terms: [], log: (m) => logs.push(m) });
    assert.equal(r.status, "ambiguous");
    assert.equal(fs.existsSync(path.join(h, "flujo/logs/track.json")), true, "left untouched");
    assert.equal(fs.existsSync(path.join(h, "flujo/logs", `${P.slugOf(root)}.json`)), false);
    assert.ok(logs.length >= 1 && /track/.test(logs[0]));
    for (const [rel, text, terms] of [
      ["flujo/tabs.json", JSON.stringify({ t1: "D:\\Other\\Track" }), []],
      ["flujo/sesiones/zz-externos.json", JSON.stringify({ BE: { root: "D:\\Other\\Track" } }), []],
      ["flujo/other.txt", "", [{ labels: { "flujo.root": "D:\\Other\\Track" } }]],
    ]) {
      const h2 = await fsp.mkdtemp(path.join(os.tmpdir(), "rb5-mig2-"));
      try {
        put(h2, "flujo/logs/track.json", "{}");
        put(h2, rel, text);
        const r2 = await P.migrateProjectData({ io: nodeIo, appHome: slash(h2), root, area: "logs", terms, log: () => {} });
        assert.equal(r2.status, "ambiguous", rel);
      } finally { await fsp.rm(h2, { recursive: true, force: true }); }
    }
  } finally { await done(); }
});

test("migrate: the new file already there -> nothing touched; no old file -> nothing", async () => {
  const { h, done } = await home();
  try {
    const root = "C:\\Work\\Alfa";
    put(h, "flujo/api/alfa.json", "old");
    put(h, `flujo/api/${P.slugOf(root)}.json`, "new");
    assert.equal((await P.migrateProjectData({ io: nodeIo, appHome: slash(h), root, area: "api", terms: [], log: () => {} })).status, "present");
    assert.equal(fs.readFileSync(path.join(h, "flujo/api/alfa.json"), "utf8"), "old");
    assert.equal(fs.readFileSync(path.join(h, `flujo/api/${P.slugOf(root)}.json`), "utf8"), "new");
    assert.equal((await P.migrateProjectData({ io: nodeIo, appHome: slash(h), root: "C:\\Work\\Otro", area: "api", terms: [], log: () => {} })).status, "none");
  } finally { await done(); }
});

test("migrate notas: the whole folder (notes + .notas.json) moves, the original is kept as `<slug>.bak`; a folder with subfolders is left alone", async () => {
  const { h, done } = await home();
  try {
    const root = "C:\\Work\\Alfa";
    put(h, "data/notas/alfa/Captura rápida.md", "- [10:00] hola\n");
    put(h, "data/notas/alfa/uno.md", "# uno");
    put(h, "data/notas/alfa/.notas.json", '{"uno.md":{"title":"uno","mtime":1}}');
    const r = await P.migrateProjectData({ io: nodeIo, appHome: slash(h), root, area: "notas", terms: [], log: () => {} });
    assert.equal(r.status, "adopted");
    const dst = path.join(h, "data/notas", P.slugOf(root));
    assert.deepEqual(fs.readdirSync(dst).sort(), [".notas.json", "Captura rápida.md", "uno.md"]);
    assert.equal(fs.readFileSync(path.join(dst, "Captura rápida.md"), "utf8"), "- [10:00] hola\n");
    assert.equal(fs.existsSync(path.join(h, "data/notas/alfa")), false);
    assert.deepEqual(fs.readdirSync(path.join(h, "data/notas/alfa.bak")).sort(), [".notas.json", "Captura rápida.md", "uno.md"]);

    const root2 = "C:\\Work\\Sub";
    put(h, "data/notas/sub/a.md", "a");
    put(h, "data/notas/sub/inner/b.md", "b");
    const r2 = await P.migrateProjectData({ io: nodeIo, appHome: slash(h), root: root2, area: "notas", terms: [], log: () => {} });
    assert.equal(r2.status, "skipped");
    assert.equal(fs.readFileSync(path.join(h, "data/notas/sub/a.md"), "utf8"), "a");
    assert.equal(fs.existsSync(path.join(h, "data/notas", P.slugOf(root2))), false);
  } finally { await done(); }
});

test("adoptLegacy: a file that declares ANOTHER root is not this root's (left untouched); one that declares this root is", async () => {
  const { h, done } = await home();
  try {
    const legacy = path.join(h, "flujo/sesiones/main-externos.json");
    const target = path.join(h, "flujo/sesiones", `${P.slugOf("C:\\A\\main")}-externos.json`);
    put(h, "flujo/sesiones/main-externos.json", "{}");
    const a = await P.adoptLegacy({ io: nodeIo, root: "C:\\A\\main", legacy, target, declaredRoot: "C:\\B\\main", known: [], log: () => {} });
    assert.equal(a.status, "foreign");
    assert.equal(fs.existsSync(target), false);
    assert.equal(fs.existsSync(legacy), true);
    const b = await P.adoptLegacy({ io: nodeIo, root: "C:\\A\\main", legacy, target, declaredRoot: "c:/a/MAIN/", known: [], log: () => {} });
    assert.equal(b.status, "adopted");
    assert.equal(fs.existsSync(target), true);
    assert.equal(fs.existsSync(`${legacy}.bak`), true);
  } finally { await done(); }
});

test("two `main` projects with their own files never share data through the new names", async () => {
  const { h, done } = await home();
  try {
    const a = "C:\\A\\main";
    const b = "C:\\B\\main";
    put(h, `flujo/api/${P.slugOf(a)}.json`, "A");
    put(h, `flujo/api/${P.slugOf(b)}.json`, "B");
    put(h, "flujo/api/main.json", "legacy"); // ambiguous legacy leftover
    put(h, "flujo/sesiones/x.json", JSON.stringify({ root: a }));
    put(h, "flujo/sesiones/y.json", JSON.stringify({ root: b }));
    for (const root of [a, b]) assert.equal((await P.migrateProjectData({ io: nodeIo, appHome: slash(h), root, area: "api", terms: [], log: () => {} })).status, "present");
    assert.equal(fs.readFileSync(path.join(h, `flujo/api/${P.slugOf(a)}.json`), "utf8"), "A");
    assert.equal(fs.readFileSync(path.join(h, `flujo/api/${P.slugOf(b)}.json`), "utf8"), "B");
  } finally { await done(); }
});

test("projectio.js offers the extra operations the migration needs (and keeps the project ones)", () => {
  const src = fs.readFileSync(path.join(mods, "es-inspector", "projectio.js"), "utf8");
  for (const k of ["exists", "readdir", "readText", "writeText", "mkdirp", "unlink", "rmdir", "isDir"]) assert.ok(new RegExp(`\\b${k}\\b`).test(src), k);
});

// The mods that own per-project files run the migration before their first read (and never while `herdr-app check` loads them).
test("flujo-api, flujo-logs, es-inspector logs and flujo-notas adopt the old files before reading (skipped while checking)", () => {
  const src = (mod, f) => fs.readFileSync(path.join(mods, mod, f), "utf8");
  for (const [mod, f, area] of [["flujo-api", "main.js", "api"], ["flujo-logs", "main.js", "logs"], ["es-inspector", "logs-tab.js", "logs"], ["flujo-notas", "main.js", "notas"]]) {
    const s = src(mod, f);
    assert.match(s, /import \{[^}]*migrateProjectData[^}]*\} from "\.\/project\.js"/, `${mod}/${f} imports migrateProjectData`);
    assert.ok(s.includes(`area: "${area}"`) && /migrateProjectData\(\{/.test(s), `${mod}/${f} migrates area ${area}`);
    assert.ok(/checking\(\)/.test(s), `${mod}/${f} knows checking()`);
  }
});

test("the old servers panel reads both `<identity>-externos.json` and the old `<leaf>-externos.json` (entries must name their root)", () => {
  const s = fs.readFileSync(path.join(mods, "es-inspector", "servers-section.js"), "utf8");
  assert.ok(s.includes("-externos.json`") && s.includes("legacySlug"));
});
