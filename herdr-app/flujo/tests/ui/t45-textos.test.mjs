// gentle-unico T45 (S16, S31): texts and counters seen in Desktop\herdr-capturas (INDICE.md): 07 Todos (raw ~~ and a «\» pill), 02/07/20 the Cambios
// counter 0 with 7 files, 12 Notas «Proyecto 0» with a red badge, 17 the palette's English descriptions, 02 commit rows that cut the message.
// The elements are RECORDED (_t45-rec.mjs), so the tests look at what a row really draws. Run:  node --test flujo/tests/ui/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { installRecorder, elOf, textOf, findAll, called, has, ownText } from "./_t45-rec.mjs";

const home = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const mods = path.join(home, "mods");
const at = (...p) => path.join(mods, ...p);
installRecorder([at("es-inspector", "main.js"), at("es-inspector", "todos-tab.js"), at("es-inspector", "notas-tab.js"), at("es-inspector", "cambios-tab.js"), at("es-palette", "main.js")]);
globalThis.__host = { checking: () => true, appHome: () => "C:/home/herdr", home: () => "C:/Users/u", theme: () => ({}), fonts: () => [], agents: () => [], terminals: () => [], panes: () => [], spaces: () => [], focused: () => null, layout: () => null, shared: () => undefined, settings: () => ({}) };
globalThis.localStorage = { getItem: () => null, setItem: () => {} };
const imp = (...p) => import(pathToFileURL(at(...p)).href);

const { tokens } = await imp("es-inspector", "tokens.js");
const c = tokens();
const T = await imp("es-inspector", "trabajo", "todos.js");
const O = await imp("es-inspector", "auditor", "odd.js");
const { TodosTab } = await imp("es-inspector", "todos-tab.js");
const Notas = await imp("es-inspector", "notas-tab.js");
const { CambiosTab } = await imp("es-inspector", "cambios-tab.js");
const { parseGraph } = await imp("es-inspector", "cambios", "modelo.js");
const Main = await imp("es-inspector", "main.js");
const Pal = await imp("es-palette", "main.js");

// ---- 1. Todos: ~~ and the «\» pill ---------------------------------------------------------------------------------------------------------
const DOC = [
  "# cierre", "## Specs", "- **S1 Algo.** x", "## Tasks",
  "- [ ] T1 [S1] ~~Cancelar un despacho desde el frontend~~ — route: descartada — status: dropped (no es una función para usuarios)",
  "- [ ] T2 [S1] Una sola normalización — route: \\",
  "- [ ] T3 [S1] Concentración por planta — route: writer",
  "## Log", "- L1 x", "",
].join("\n");
const todos = () => T.buildTodos({ repos: [{ name: "g", root: "C:/w/g", docs: O.summarizeDocs([{ file: "cierre.md", text: DOC, mtime: 1 }]) }], session: null, agents: [], changed: [] });
const rowOf = (id) => todos().rows.find((r) => r.id === id);

test("T45 Todos: a struck task arrives without ~~ and with struck: true; an escape-only route («\\») is no route", () => {
  assert.deepEqual([rowOf("T1").title, rowOf("T1").struck], ["Cancelar un despacho desde el frontend", true]);
  assert.equal(rowOf("T2").route, "", "a route made only of `\\` is not a pill");
  assert.deepEqual([rowOf("T3").route, rowOf("T3").struck], ["writer", false], "a plain route and title stay as they were");
});

test("T45 Todos: the row draws the struck title with line_through and muted, no ~~, and no pill made of `\\`", () => {
  const tab = new TodosTab(null);
  tab.openRows = new Set();
  const struck = tab.rowView(c, rowOf("T1"), null, [], {});
  const titleEl = findAll(struck, (el) => ownText(el) === "Cancelar un despacho desde el frontend")[0];
  assert.ok(titleEl, "the title is drawn without its markers");
  assert.ok(has(titleEl, "line_through"), "struck");
  assert.deepEqual(called(titleEl, "text_color").at(-1), [c.muted], "muted");
  assert.ok(!textOf(struck).includes("~~"));
  const plain = tab.rowView(c, rowOf("T3"), null, [], {});
  assert.ok(!has(findAll(plain, (el) => ownText(el) === "Concentración por planta")[0], "line_through"), "an unstruck title is not struck");
  assert.ok(textOf(plain).includes("writer"), "a real route keeps its pill");
  const escaped = tab.rowView(c, rowOf("T2"), null, [], {});
  assert.deepEqual(findAll(escaped, (el) => /^\s*\\\s*$/.test(ownText(el))), [], "no element whose text is only `\\`");
});

// ---- 2. Cambios: the strip counts the files the tab lists ---------------------------------------------------------------------------------
test("T45 Cambios badge: the tab's own count once it has read; before that the session's own count, never an uncounted 0", () => {
  assert.equal(Main.changesBadge(["7", null], { changes: { summary: { files: 3 } } }), "7", "what the tab lists wins");
  assert.equal(Main.changesBadge(["0", null], { changes: { summary: { files: 3 } } }), "0", "a real 0 (read, nothing changed) stays 0");
  assert.equal(Main.changesBadge(null, { changes: { summary: { files: 7 } } }), "7", "not read yet: the session's snapshot count");
  assert.equal(Main.changesBadge(null, null), "", "nothing known: no counter");
  assert.equal(Main.changesBadge(null, { changes: { summary: { files: 7 } } }, "0"), "7", "Cambios' count() 0 before it read is not a count");
  assert.equal(Main.changesBadge(null, null, "0"), "", "an uncounted 0 never shows");
  assert.equal(Main.changesBadge(null, null, "9"), "9", "a tab without badge() keeps its count()");
});

// ---- 3. Notas: a zero count is neutral --------------------------------------------------------------------------------------------------
test("T45 Notas: the section count is accent only when the target section holds notes; 0 (and 0/n) is neutral", () => {
  assert.equal(Notas.sectionCountTone(0, true), "muted");
  assert.equal(Notas.sectionCountTone("0/2", true), "muted");
  assert.equal(Notas.sectionCountTone(2, true), "accent");
  assert.equal(Notas.sectionCountTone("1/2", true), "accent");
  assert.equal(Notas.sectionCountTone(2, false), "muted", "a section that is not the target stays neutral, as before");
});

// ---- 4. Palette: Spanish descriptions ------------------------------------------------------------------------------------------------------
test("T45 palette: pi's built-in commands read in Spanish; an unknown or extension command keeps its own text", () => {
  const feed = { commands: { items: [
    { name: "new", description: "Start a new session", source: "builtin" },
    { name: "resume", description: "Resume another session", source: "builtin" },
    { name: "compact", description: "Manually compact the session context", source: "builtin" },
    { name: "zzz", description: "Something new upstream", source: "builtin" },
    { name: "odd", description: "Run the ODD flow", source: "extension" },
  ] } };
  const rows = Pal.paletteRows(feed, [], []);
  const d = (id) => rows.find((r) => r.id === id)?.detail;
  assert.equal(d("cmd-new"), "Empezar una sesión nueva");
  assert.equal(d("cmd-resume"), "Retomar otra sesión");
  assert.equal(d("cmd-compact"), "Compactar a mano el contexto de la sesión");
  assert.equal(d("cmd-zzz"), "Something new upstream", "no translation known: the command's own text");
  assert.equal(d("cmd-odd"), "Run the ODD flow", "extension commands describe themselves");
  for (const [name, en] of [["settings", "Open settings menu"], ["model", "Select model (opens selector UI)"], ["tree", "Navigate session tree (switch branches)"], ["fork", "Create a new fork from a previous user message"], ["clone", "Duplicate the current session at the current position"], ["name", "Set session display name"], ["export", "Export session (HTML default, or specify path: .html/.jsonl)"], ["session", "Show session info and stats"], ["copy", "Copy last agent message to clipboard"], ["thinking", "Set thinking level"], ["reload", "Reload keybindings, extensions, skills, prompts, themes, and context files"], ["quit", "Quit pi"]]) {
    const r = Pal.paletteRows({ commands: { items: [{ name, description: en, source: "builtin" }] } }, [], []).find((x) => x.id === `cmd-${name}`);
    assert.notEqual(r.detail, en, `/${name} still in English`);
  }
});

// ---- 5. Cambios commit rows -----------------------------------------------------------------------------------------------------------------
test("T45 commit rows: the message takes the flexible width (basis auto, grows), the ref pills come after it and shrink first, ellipsized, with the full name as tooltip", () => {
  const graph = parseGraph("* \x1f1638b03e\x1f1700000000\x1fHEAD -> feat/filtros-de-cabecera, origin/feat/filtros-de-cabecera\x1ftest(dinamica): un filtro por cabecera con su prueba");
  const tab = new CambiosTab();
  const [row] = tab.graphRows(c, { root: "C:/p", graph, marks: new Map() }, 0);
  const kids = elOf(row).kids.map(elOf);
  const subjIdx = kids.findIndex((el) => el && ownText(el) === "test(dinamica): un filtro por cabecera con su prueba");
  assert.ok(subjIdx > 0, "the message is drawn");
  const subj = kids[subjIdx];
  assert.ok(has(subj, "flex_auto") || (called(subj, "flex_grow")[0]?.[0] >= 1 && !has(subj, "flex_1")), "the message grows from its own width (not flex_1's 0 basis)");
  assert.ok(has(subj, "truncate") && called(subj, "tooltip")[0]?.[0] === "test(dinamica): un filtro por cabecera con su prueba");
  const refs = kids[subjIdx + 1];
  assert.ok(refs && !has(refs, "flex_none"), "the pills sit after the message in a box that can shrink");
  assert.ok((called(refs, "flex_shrink")[0]?.[0] ?? 0) > 1, "the pills shrink before the message");
  const pills = refs.kids.map(elOf);
  assert.deepEqual(pills.map((p) => called(p, "tooltip")[0]?.[0]), ["feat/filtros-de-cabecera", "origin/feat/filtros-de-cabecera"], "full ref name as tooltip");
  for (const p of pills) {
    assert.ok(!has(p, "flex_none"), "a pill can shrink");
    assert.ok(called(p, "min_w")[0]?.[0] > 0, "down to a few letters, never to nothing");
    assert.ok(p.kids.some((k) => elOf(k) && has(elOf(k), "truncate")), "ellipsized");
  }
});
