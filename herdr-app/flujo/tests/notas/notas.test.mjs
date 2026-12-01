// Unit tests for mods/flujo-notas/notas.js (pure note store of the notes drawer, S26 / C32).
// Run:  node --test flujo/tests/notas/        (from the Herdr home; exit code 0 = all pass)
// Every test works in a fresh temp directory (os.tmpdir) that it removes in its own teardown.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = (f) => pathToFileURL(path.join(here, "..", "..", "..", "mods", "flujo-notas", f)).href;
const N = await import(mod("notas.js"));
const P = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "es-inspector", "project.js")).href);

// The io the mod injects, on node's fs. writeText refuses a stale snapshot like the host's writeTextFile.
function nodeIo() {
  const io = {
    exists: async (p) => fs.access(p).then(() => true, () => false),
    readdir: async (p) => { try { return await fs.readdir(p); } catch { return []; } },
    readText: async (p) => { try { return await fs.readFile(p, "utf8"); } catch { return null; } },
    writeText: async (p, text, expected) => {
      const cur = await io.readText(p);
      if (cur !== expected) throw new Error("stale: the file changed since it was read");
      await fs.mkdir(path.dirname(p), { recursive: true });
      await fs.writeFile(p, text);
    },
    mkdirp: (p) => fs.mkdir(p, { recursive: true }),
    remove: (p) => fs.unlink(p),
  };
  return io;
}

async function withTmp(fn) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "notas-"));
  try {
    return await fn(root.replace(/\\/g, "/"), nodeIo());
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

const at = (h, m, d = new Date(2026, 10, 24)) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m, 5);
const NOW = at(14, 5);

// ---- names and paths -------------------------------------------------------------------------------------

test("legacySlugOf keeps the C3 leaf rule (lower case, symbols to '-', trimmed, 24 chars); slugOf adds the root hash (B-M2)", () => {
  const slug = (x) => N.legacySlugOf(`C:\\w\\${x}`);
  assert.equal(slug("AppAlfa"), "appalfa");
  assert.equal(slug("NOVA_Compras"), "nova-compras");
  assert.equal(slug("  --Mi Proyecto!!  "), "mi-proyecto");
  assert.equal(slug("a".repeat(40)), "a".repeat(24));
  assert.equal(slug("abc-def-ghi-jkl-mno-pqr-stu"), "abc-def-ghi-jkl-mno-pqr");
  assert.equal(slug("日本"), "proyecto");
  assert.match(N.slugOf("C:\\w\\NOVA_Compras"), /^nova-compras-[0-9a-f]{8}$/);
  assert.notEqual(N.slugOf("C:\\a\\main"), N.slugOf("C:\\b\\main"));
});

test("kebab: file name from a title, no accents, 60 chars, never empty", () => {
  assert.equal(N.kebab("Reunión de Planificación #3"), "reunion-de-planificacion-3");
  assert.equal(N.kebab("   "), "nota");
  assert.equal(N.kebab("???"), "nota");
  assert.equal(N.kebab("x".repeat(100)).length, 60);
});

test("uniqueFile numbers a taken name, ignoring case", () => {
  assert.equal(N.uniqueFile([], "idea"), "idea.md");
  assert.equal(N.uniqueFile(["idea.md"], "idea"), "idea-2.md");
  assert.equal(N.uniqueFile(["Idea.MD", "idea-2.md"], "idea"), "idea-3.md");
});

test("conflictFile: <stem>-conflicto-<hhmm>.md, unique, never stacked", () => {
  assert.equal(N.conflictFile("plan.md", [], at(9, 7)), "plan-conflicto-0907.md");
  assert.equal(N.conflictFile("plan.md", ["plan-conflicto-0907.md"], at(9, 7)), "plan-conflicto-0907-2.md");
  assert.equal(N.conflictFile("plan-conflicto-0907.md", [], at(9, 30)), "plan-conflicto-0930.md");
});

test("paths: base under appHome/data/notas, one folder per section, Global second", () => {
  assert.equal(N.notasBase("C:\\Users\\x\\.config\\herdr-app\\"), "C:/Users/x/.config/herdr-app/data/notas");
  const base = N.notasBase("/h/app");
  const both = N.sectionsFor(base, "NOVA_Compras", "C:\\w\\NOVA_Compras");
  const id = N.slugOf("C:\\w\\NOVA_Compras");
  assert.deepEqual(both.map((s) => [s.id, s.kind, s.label, s.dir]), [
    [id, "project", "Proyecto · NOVA_Compras", `/h/app/data/notas/${id}`],
    ["_global", "global", "Global", "/h/app/data/notas/_global"],
  ]);
  assert.deepEqual(N.sectionsFor(base, "").map((s) => s.id), ["_global"], "Sin proyecto: only Global");
});

test("the section folders never collide with each other or the trash", () => {
  assert.notEqual(N.slugOf("C:\\w\\_global"), N.GLOBAL_ID);
  assert.notEqual(N.slugOf("C:\\w\\_papelera"), N.TRASH_ID);
  // B-M2: two projects folder-named the same get two folders
  const base = N.notasBase("/h/app");
  assert.notEqual(N.sectionsFor(base, "main", "C:\\a\\main")[0].dir, N.sectionsFor(base, "main", "C:\\b\\main")[0].dir);
  assert.equal(N.sectionsFor(base, "main", "").length, 1, "no root: only Global");
});

// ---- snippets --------------------------------------------------------------------------------------------

test("expandSnippets: {fecha} and {hora}", () => {
  assert.equal(N.expandSnippets("hoy {fecha} a las {hora} / {FECHA}", NOW), "hoy 2026-11-24 a las 14:05 / 2026-11-24");
  assert.equal(N.expandSnippets("{otra} {fecha", NOW), "{otra} {fecha");
});

test("expandAtCursor keeps the caret in place", () => {
  assert.deepEqual(N.expandAtCursor("a {hora} b", 8, NOW), { text: "a 14:05 b", cursor: 7, changed: true }, "caret right after the token");
  assert.deepEqual(N.expandAtCursor("{fecha} x|", 10, NOW), { text: "2026-11-24 x|", cursor: 13, changed: true }, "token before caret shifts it");
  assert.deepEqual(N.expandAtCursor("x {fecha} y", 1, NOW).cursor, 1, "token after the caret leaves it");
  assert.deepEqual(N.expandAtCursor("sin nada", 3, NOW), { text: "sin nada", cursor: 3, changed: false });
  assert.equal(N.expandAtCursor("ab {fecha}", 5, NOW).cursor, "ab 2026-11-24".length, "caret inside the token goes after it");
});

// ---- create / list / sort --------------------------------------------------------------------------------

test("createNote makes a kebab-case .md with a heading, records its title, and numbers duplicates", async () => {
  await withTmp(async (root, io) => {
    const dir = `${root}/proyecto-x`;
    const a = await N.createNote(io, dir, "Reunión de equipo", NOW);
    assert.equal(a.file, "reunion-de-equipo.md");
    assert.equal(a.title, "Reunión de equipo");
    assert.equal(await fs.readFile(`${dir}/reunion-de-equipo.md`, "utf8"), "# Reunión de equipo\n\n");
    const b = await N.createNote(io, dir, "Reunión de equipo", NOW);
    assert.equal(b.file, "reunion-de-equipo-2.md");
    const d = await N.createNote(io, dir, "  ", NOW);
    assert.equal(d.title, "Nota 2026-11-24 14:05");
    assert.equal(d.file, "nota-2026-11-24-14-05.md");
    const meta = N.parseMeta(await fs.readFile(`${dir}/${N.META_FILE}`, "utf8"));
    assert.equal(meta["reunion-de-equipo.md"].title, "Reunión de equipo");
    assert.equal(meta["reunion-de-equipo.md"].mtime, NOW.getTime());
  });
});

test("listNotes reads titles (meta, else first line, else file name), content and mtime; skips non-notes", async () => {
  await withTmp(async (root, io) => {
    const dir = `${root}/g`;
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(`${dir}/externa.md`, "\n## Hecha fuera\ncuerpo\n");
    await fs.writeFile(`${dir}/vacia.md`, "");
    await fs.writeFile(`${dir}/foto.png`, "x");
    await fs.writeFile(`${dir}/.oculta.md`, "x");
    await N.createNote(io, dir, "Con meta", NOW);
    const notes = await N.listNotes(io, dir);
    const by = Object.fromEntries(notes.map((n) => [n.file, n]));
    assert.deepEqual(Object.keys(by).sort(), ["con-meta.md", "externa.md", "vacia.md"]);
    assert.equal(by["externa.md"].title, "Hecha fuera");
    assert.equal(by["externa.md"].mtime, 0);
    assert.equal(by["vacia.md"].title, "vacia");
    assert.equal(by["con-meta.md"].title, "Con meta");
    assert.equal(by["con-meta.md"].mtime, NOW.getTime());
    assert.equal(by["externa.md"].content, "\n## Hecha fuera\ncuerpo\n");
    assert.deepEqual(await N.listNotes(io, `${root}/no-existe`), [], "a missing folder is an empty list");
  });
});

test("listNotes asks io.mtimes only for notes the meta does not know", async () => {
  await withTmp(async (root, io) => {
    const dir = `${root}/g`;
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(`${dir}/a.md`, "a");
    let asked = 0;
    const withStamps = { ...io, mtimes: async () => { asked++; return { "a.md": 1700000000000 }; } };
    assert.equal((await N.listNotes(withStamps, dir))[0].mtime, 1700000000000);
    assert.equal(asked, 1);
    await N.createNote(io, `${root}/h`, "Uno", NOW);
    await N.listNotes(withStamps, `${root}/h`);
    assert.equal(asked, 1, "meta knew every note: no stamps asked");
  });
});

test("sortNotes: quick capture first, then newest, then title; does not mutate", () => {
  const notes = [
    { file: "b.md", title: "Beta", mtime: 10, quick: false },
    { file: N.QUICK_FILE, title: "Captura rápida", mtime: 1, quick: true },
    { file: "a.md", title: "Alfa", mtime: 10, quick: false },
    { file: "c.md", title: "Gamma", mtime: 99, quick: false },
  ];
  const copy = notes.map((n) => n.file);
  assert.deepEqual(N.sortNotes(notes).map((n) => n.title), ["Captura rápida", "Gamma", "Alfa", "Beta"]);
  assert.deepEqual(notes.map((n) => n.file), copy);
});

test("formatModified: hoy / ayer / date / year / unknown", () => {
  assert.equal(N.formatModified(at(9, 3).getTime(), NOW), "hoy 09:03");
  assert.equal(N.formatModified(at(23, 59, new Date(2026, 10, 23)).getTime(), NOW), "ayer 23:59");
  assert.equal(N.formatModified(new Date(2026, 2, 3, 10, 0).getTime(), NOW), "3 mar");
  assert.equal(N.formatModified(new Date(2025, 11, 31, 10, 0).getTime(), NOW), "31 dic 2025");
  assert.equal(N.formatModified(0, NOW), "—");
});

// ---- search ----------------------------------------------------------------------------------------------

test("searchNotes: title and content, every word, no accents/case, title hits first, snippet for content", () => {
  const notes = [
    { file: "a.md", title: "Reunión lunes", content: "# Reunión lunes\nagenda corta" },
    { file: "b.md", title: "Compras", content: "leche\nreunion con proveedor\nhuevos" },
    { file: "c.md", title: "Otra", content: "nada" },
  ];
  const r = N.searchNotes(notes, "REUNION");
  assert.deepEqual(r.map((n) => [n.file, n.hit]), [["a.md", "title"], ["b.md", "content"]]);
  assert.equal(r[1].snippet, "reunion con proveedor");
  assert.deepEqual(N.searchNotes(notes, "reunión proveedor").map((n) => n.file), ["b.md"], "words may sit in title and body");
  assert.deepEqual(N.searchNotes(notes, "zzz"), []);
  assert.deepEqual(N.searchNotes(notes, "  ").map((n) => n.file), ["a.md", "b.md", "c.md"], "empty query = everything");
});

// ---- quick capture ---------------------------------------------------------------------------------------

test("appendCapture creates Captura rápida.md and appends `- [HH:MM] texto` lines, expanding snippets", async () => {
  await withTmp(async (root, io) => {
    const dir = `${root}/p`;
    const r1 = await N.appendCapture(io, dir, "  llamar   al cliente ", at(8, 4));
    assert.equal(r1.ok, true);
    assert.equal(r1.line, "- [08:04] llamar al cliente");
    assert.equal(await fs.readFile(`${dir}/${N.QUICK_FILE}`, "utf8"), "# Captura rápida\n\n- [08:04] llamar al cliente\n");
    await N.appendCapture(io, dir, "revisar {fecha}", at(9, 30));
    assert.equal(await fs.readFile(`${dir}/${N.QUICK_FILE}`, "utf8"), "# Captura rápida\n\n- [08:04] llamar al cliente\n- [09:30] revisar 2026-11-24\n");
    const meta = N.parseMeta(await fs.readFile(`${dir}/${N.META_FILE}`, "utf8"));
    assert.equal(meta[N.QUICK_FILE].title, "Captura rápida");
  });
});

test("appendCapture adds a newline when the file does not end with one, and rejects an empty capture without writing", async () => {
  await withTmp(async (root, io) => {
    const dir = `${root}/p`;
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(`${dir}/${N.QUICK_FILE}`, "- [07:00] viejo");
    await N.appendCapture(io, dir, "nuevo", at(7, 1));
    assert.equal(await fs.readFile(`${dir}/${N.QUICK_FILE}`, "utf8"), "- [07:00] viejo\n- [07:01] nuevo\n");
    const before = await fs.readdir(dir);
    const bad = await N.appendCapture(io, dir, "   ", NOW);
    assert.deepEqual(bad, { ok: false, error: "Escribe algo para capturar" });
    assert.deepEqual(await fs.readdir(dir), before);
    assert.equal(await fs.readFile(`${dir}/${N.QUICK_FILE}`, "utf8"), "- [07:00] viejo\n- [07:01] nuevo\n");
  });
});

test("appendCapture retries when the file changed between its read and its write", async () => {
  await withTmp(async (root, io) => {
    const dir = `${root}/p`;
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(`${dir}/${N.QUICK_FILE}`, "- [07:00] a\n");
    let first = true;
    const racing = { ...io, writeText: async (p, t, e) => { if (first && p.endsWith(N.QUICK_FILE)) { first = false; await fs.writeFile(p, "- [07:00] a\n- [07:01] otra copia\n"); } return io.writeText(p, t, e); } };
    const r = await N.appendCapture(racing, dir, "b", at(7, 2));
    assert.equal(r.ok, true);
    assert.equal(await fs.readFile(`${dir}/${N.QUICK_FILE}`, "utf8"), "- [07:00] a\n- [07:01] otra copia\n- [07:02] b\n", "nothing the other copy wrote is lost");
  });
});

// ---- save and conflicts ----------------------------------------------------------------------------------

test("saveNote writes when the expected content matches and stamps the meta mtime", async () => {
  await withTmp(async (root, io) => {
    const dir = `${root}/p`;
    const n = await N.createNote(io, dir, "Diario", NOW);
    const later = at(15, 0);
    const r = await N.saveNote(io, dir, n.file, "# Diario\n\nhola\n", n.content, later);
    assert.deepEqual(r, { ok: true, file: "diario.md", mtime: later.getTime() });
    assert.equal(await fs.readFile(`${dir}/diario.md`, "utf8"), "# Diario\n\nhola\n");
    assert.equal(N.parseMeta(await fs.readFile(`${dir}/${N.META_FILE}`, "utf8"))["diario.md"].mtime, later.getTime());
  });
});

test("saveNote on a stale snapshot keeps both: the other version stays, ours goes to <name>-conflicto-<hhmm>.md", async () => {
  await withTmp(async (root, io) => {
    const dir = `${root}/p`;
    const n = await N.createNote(io, dir, "Plan", NOW);
    await fs.writeFile(`${dir}/plan.md`, "# Plan\n\nedición externa\n"); // someone else wrote meanwhile
    const r = await N.saveNote(io, dir, n.file, "# Plan\n\nmi edición\n", n.content, at(16, 42));
    assert.equal(r.ok, false);
    assert.equal(r.conflict, true);
    assert.equal(r.file, "plan-conflicto-1642.md");
    assert.equal(await fs.readFile(`${dir}/plan.md`, "utf8"), "# Plan\n\nedición externa\n", "the other version is untouched");
    assert.equal(await fs.readFile(`${dir}/plan-conflicto-1642.md`, "utf8"), "# Plan\n\nmi edición\n");
    const listed = await N.listNotes(io, dir);
    assert.equal(listed.find((x) => x.file === r.file).title, "Plan (conflicto 1642)");
    const r2 = await N.saveNote(io, dir, n.file, "# Plan\n\notra mía\n", n.content, at(16, 42));
    assert.equal(r2.file, "plan-conflicto-1642-2.md", "a second conflict in the same minute never overwrites the first");
    assert.equal(await fs.readFile(`${dir}/plan-conflicto-1642.md`, "utf8"), "# Plan\n\nmi edición\n");
  });
});

test("saveNote: a deleted note is recreated; the same content is not a conflict; a real write failure is thrown", async () => {
  await withTmp(async (root, io) => {
    const dir = `${root}/p`;
    const n = await N.createNote(io, dir, "Borrada", NOW);
    await fs.unlink(`${dir}/borrada.md`);
    const r = await N.saveNote(io, dir, n.file, "# Borrada\n\nvolví\n", n.content, NOW);
    assert.equal(r.ok, true);
    assert.equal(await fs.readFile(`${dir}/borrada.md`, "utf8"), "# Borrada\n\nvolví\n");
    const same = await N.saveNote(io, dir, "borrada.md", "# Borrada\n\nvolví\n", "algo viejo", NOW);
    assert.equal(same.ok, true);
    assert.equal((await fs.readdir(dir)).filter((f) => /conflicto/.test(f)).length, 0);
    const failing = { ...io, writeText: async (p) => { if (p.endsWith("borrada.md")) throw new Error("disco lleno"); } };
    await assert.rejects(() => N.saveNote(failing, dir, "borrada.md", "x", "# Borrada\n\nvolví\n", NOW), /disco lleno/);
  });
});

test("saveNote creates a new file with expected null, and conflicts when one already exists", async () => {
  await withTmp(async (root, io) => {
    const dir = `${root}/p`;
    assert.equal((await N.saveNote(io, dir, "nueva.md", "hola", null, NOW)).ok, true);
    const r = await N.saveNote(io, dir, "nueva.md", "otra", null, at(1, 2));
    assert.equal(r.conflict, true);
    assert.equal(await fs.readFile(`${dir}/nueva.md`, "utf8"), "hola");
  });
});

// ---- rename ----------------------------------------------------------------------------------------------

test("renameNote moves to the new kebab name, updates title and heading, keeps the content, removes the old file", async () => {
  await withTmp(async (root, io) => {
    const dir = `${root}/p`;
    const n = await N.createNote(io, dir, "Borrador", NOW);
    await N.saveNote(io, dir, n.file, "# Borrador\n\ncuerpo\n", n.content, NOW);
    const r = await N.renameNote(io, dir, "borrador.md", "Versión final", at(10, 0));
    assert.equal(r.ok, true);
    assert.equal(r.file, "version-final.md");
    assert.equal(r.title, "Versión final");
    assert.equal(r.content, "# Versión final\n\ncuerpo\n");
    assert.deepEqual((await fs.readdir(dir)).filter((f) => f.endsWith(".md")), ["version-final.md"]);
    const listed = await N.listNotes(io, dir);
    assert.equal(listed[0].title, "Versión final");
    assert.equal(listed[0].mtime, at(10, 0).getTime());
  });
});

test("renameNote: duplicates get a number; same stem keeps the file; empty title and the capture note are refused unchanged", async () => {
  await withTmp(async (root, io) => {
    const dir = `${root}/p`;
    await N.createNote(io, dir, "Uno", NOW);
    await N.createNote(io, dir, "Dos", NOW);
    const r = await N.renameNote(io, dir, "dos.md", "Uno", NOW);
    assert.equal(r.file, "uno-2.md");
    const same = await N.renameNote(io, dir, "uno.md", "UNO!", NOW);
    assert.equal(same.file, "uno.md", "kebab-case is the same: only the title changes");
    assert.equal(same.title, "UNO!");
    const before = (await fs.readdir(dir)).sort();
    assert.deepEqual(await N.renameNote(io, dir, "uno.md", "   ", NOW), { ok: false, error: "El título no puede quedar vacío" });
    await N.appendCapture(io, dir, "algo", NOW);
    assert.deepEqual(await N.renameNote(io, dir, N.QUICK_FILE, "Otro", NOW), { ok: false, error: "«Captura rápida» no se puede renombrar" });
    assert.deepEqual(await N.renameNote(io, dir, "no-esta.md", "X", NOW), { ok: false, error: "La nota ya no existe" });
    assert.deepEqual((await fs.readdir(dir)).sort(), [...before, N.QUICK_FILE].sort());
  });
});

// ---- trash -----------------------------------------------------------------------------------------------

test("trashNote moves the note to _papelera/<section>--<file>, never overwrites an earlier one, and drops its meta", async () => {
  await withTmp(async (root, io) => {
    const dir = `${root}/proyecto-x`;
    const a = await N.createNote(io, dir, "Vieja", NOW);
    const r = await N.trashNote(io, root, "proyecto-x", a.file, NOW);
    assert.equal(r.ok, true);
    assert.equal(r.trashed, "proyecto-x--vieja.md");
    assert.equal(await fs.readFile(`${root}/${N.TRASH_ID}/proyecto-x--vieja.md`, "utf8"), "# Vieja\n\n");
    assert.deepEqual((await N.listNotes(io, dir)), []);
    assert.equal(N.parseMeta(await fs.readFile(`${dir}/${N.META_FILE}`, "utf8"))["vieja.md"], undefined);
    const b = await N.createNote(io, dir, "Vieja", NOW);
    await fs.writeFile(`${dir}/${b.file}`, "# Vieja\n\nsegunda\n");
    const r2 = await N.trashNote(io, root, "proyecto-x", b.file, NOW);
    assert.equal(r2.trashed, "proyecto-x--vieja-2.md");
    assert.equal(await fs.readFile(`${root}/${N.TRASH_ID}/proyecto-x--vieja.md`, "utf8"), "# Vieja\n\n", "the first trashed note is intact");
  });
});

test("trashNote on a missing note changes nothing; a failed copy keeps the original", async () => {
  await withTmp(async (root, io) => {
    const dir = `${root}/_global`;
    const n = await N.createNote(io, dir, "Queda", NOW);
    assert.deepEqual(await N.trashNote(io, root, "_global", "fantasma.md", NOW), { ok: false, error: "La nota ya no existe" });
    assert.equal(await io.exists(`${root}/${N.TRASH_ID}`), false, "no trash folder made for nothing");
    const failing = { ...io, writeText: async (p, t, e) => { if (p.includes(N.TRASH_ID)) throw new Error("sin permiso"); return io.writeText(p, t, e); } };
    await assert.rejects(() => N.trashNote(failing, root, "_global", n.file, NOW), /sin permiso/);
    assert.equal(await fs.readFile(`${dir}/${n.file}`, "utf8"), "# Queda\n\n", "the note is still where it was");
  });
});

// ---- the project rule (C30) is the one the mod uses -------------------------------------------------------

test("the project section follows project.js: Sin proyecto -> only Global", () => {
  assert.equal(P.NO_PROJECT, "Sin proyecto");
  const base = N.notasBase("/h");
  assert.equal(N.sectionsFor(base, P.noProject().project).length, 1);
  assert.equal(N.sectionsFor(base, P.leaf("C:\\work\\NOVA_Compras"), "C:\\work\\NOVA_Compras").length, 2);
});

// ---- revision-bugs T8 (B-M7, B-L4, B-L6) -----------------------------------------------------------------

test("B-M7: listNotes persists the stamps io.mtimes gave into .notas.json, so the next listing spawns nothing", async () => {
  await withTmp(async (root, io) => {
    const dir = `${root}/g`;
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(`${dir}/a.md`, "# A\n");
    await fs.writeFile(`${dir}/b.md`, "b");
    let asked = 0;
    const withStamps = { ...io, mtimes: async () => { asked++; return { "a.md": 1700000000000, "b.md": 1700000005000 }; } };
    const first = await N.listNotes(withStamps, dir);
    assert.equal(asked, 1);
    assert.deepEqual(first.map((n) => n.mtime).sort(), [1700000000000, 1700000005000]);
    const meta = N.parseMeta(await fs.readFile(`${dir}/${N.META_FILE}`, "utf8"));
    assert.equal(meta["a.md"].mtime, 1700000000000, "the stamp is stored in the meta");
    assert.equal(meta["b.md"].mtime, 1700000005000);
    assert.equal(meta["a.md"].title, undefined, "no title is invented: it still follows the first line");
    const second = await N.listNotes(withStamps, dir);
    assert.equal(asked, 1, "second listing: no powershell spawn");
    assert.deepEqual(second.map((n) => [n.file, n.title, n.mtime]).sort(), first.map((n) => [n.file, n.title, n.mtime]).sort());
    assert.equal(second.find((n) => n.file === "a.md").title, "A");
  });
});

test("B-M7: a folder without io.mtimes and no stamps writes no meta file", async () => {
  await withTmp(async (root, io) => {
    const dir = `${root}/g`;
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(`${dir}/a.md`, "a");
    await N.listNotes(io, dir);
    assert.deepEqual(await fs.readdir(dir), ["a.md"]);
  });
});

test("B-L4: a title that kebabs to a Windows device name gets the `nota-` prefix", () => {
  for (const t of ["con", "CON", "Prn", "aux", "NUL", "com1", "COM9", "lpt1", "LPT9"]) assert.equal(N.kebab(t), `nota-${t.toLowerCase()}`, t);
  for (const t of ["com0", "console", "com10", "lpt", "con-2", "Auxiliar", "nul y"]) assert.ok(!N.kebab(t).startsWith("nota-"), `${t} is not reserved`);
  assert.equal(N.kebab("con-2"), "con-2");
});

test("B-L4: createNote and renameNote never produce a reserved file name", async () => {
  await withTmp(async (root, io) => {
    const dir = `${root}/p`;
    const a = await N.createNote(io, dir, "NUL", NOW);
    assert.equal(a.file, "nota-nul.md");
    const b = await N.createNote(io, dir, "Otra", NOW);
    const r = await N.renameNote(io, dir, b.file, "COM1", NOW);
    assert.equal(r.file, "nota-com1.md");
    assert.equal(await fs.access(`${dir}/com1.md`).then(() => true, () => false), false);
  });
});

test("B-L6: ownsNote is false for a note of a project that is no longer shown; global notes always stay", () => {
  const base = N.notasBase("/h/app");
  const cur = (id, dir) => ({ sectionId: id, dir });
  const b = N.sectionsFor(base, "beta", "C:\\w\\beta");
  assert.equal(N.ownsNote(null, b), true, "no open note: nothing to close");
  assert.equal(N.ownsNote(cur("alfa", `${base}/alfa`), b), false, "alfa's note while beta is shown");
  assert.equal(N.ownsNote(cur(b[0].id, b[0].dir), b), true);
  assert.equal(N.ownsNote(cur("_global", `${base}/_global`), b), true);
  assert.equal(N.ownsNote(cur("alfa", `${base}/alfa`), N.sectionsFor(base, "")), false, "Sin proyecto: only Global");
});
