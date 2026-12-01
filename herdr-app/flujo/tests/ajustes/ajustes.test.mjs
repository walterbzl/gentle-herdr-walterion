// Pure logic of mods/flujo-ajustes/ajustes.js: ranges, clamping, %<->size mapping, the controls' patches and the
// settings.json merge. Run:  node --test flujo/tests/ajustes/        (from the Herdr home; exit code 0 = all pass)
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const A = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "flujo-ajustes", "ajustes.js")).href);
const st = (o = {}) => A.stateFrom(o);

test("ranges: zoom 0.5..3, font_size 8..32, line height 0.8..2", () => {
  assert.deepEqual(A.RANGE.zoom, { min: 0.5, max: 3, step: 0.05, def: 1 });
  assert.deepEqual(A.RANGE.font_size, { min: 8, max: 32, step: 0.5, def: 14 });
  assert.deepEqual(A.RANGE.terminal_line_height, { min: 0.8, max: 2, step: 0.1, def: 1 });
});

test("normalize clamps, rounds to 2 decimals and replaces non-numbers by the default", () => {
  assert.equal(A.normalize("zoom", 9), 3);
  assert.equal(A.normalize("zoom", 0.1), 0.5);
  assert.equal(A.normalize("zoom", 1.23456), 1.23);
  assert.equal(A.normalize("font_size", 100), 32);
  assert.equal(A.normalize("font_size", 1), 8);
  assert.equal(A.normalize("font_size", "12"), 14);
  assert.equal(A.normalize("font_size", NaN), 14);
  assert.equal(A.normalize("terminal_line_height", undefined), 1);
  assert.equal(A.normalize("terminal_line_height", 5), 2);
});

test("stepped moves on the grid: off-grid values snap, limits stay put", () => {
  assert.equal(A.stepped("zoom", 0.9, 1), 0.95);
  assert.equal(A.stepped("zoom", 0.9, -1), 0.85);
  assert.equal(A.stepped("zoom", 0.93, 1), 0.95);
  assert.equal(A.stepped("zoom", 0.93, -1), 0.9);
  assert.equal(A.stepped("zoom", 3, 1), 3);
  assert.equal(A.stepped("zoom", 0.5, -1), 0.5);
  assert.equal(A.stepped("font_size", 10, 1), 10.5);
  assert.equal(A.stepped("font_size", 9.7, -1), 9.5);
  assert.equal(A.stepped("font_size", 32, 1), 32);
  assert.equal(A.stepped("terminal_line_height", 1, 1), 1.1);
  assert.equal(A.stepped("terminal_line_height", 0.8, -1), 0.8);
});

test("percent mappings: terminal 100 % = 14 px, round trip, clamped; zoom %; on-screen px", () => {
  assert.equal(A.terminalPercent(14), 100);
  assert.equal(A.terminalPercent(10), 71);
  assert.equal(A.terminalPercent(7), 50); // B-L3: shown as it is (7 px), not snapped to 8
  assert.equal(A.fontFromPercent(100), 14);
  assert.equal(A.fontFromPercent(50), 8); // 7 px -> clamped
  assert.equal(A.fontFromPercent(500), 32);
  for (const f of [8, 10, 14, 20, 32]) assert.equal(Math.abs(A.fontFromPercent(A.terminalPercent(f)) - f) < 0.1, true, String(f));
  assert.equal(A.zoomPercent(0.9), 90);
  assert.equal(A.zoomPercent(7), 700); // B-L3: shown as it is
  assert.equal(A.terminalPx(10, 0.9), 9);
  assert.equal(A.interfacePx(0.9), 11.7);
  assert.equal(A.interfacePx(1), 13);
  assert.equal(A.num(11.7), "11,7");
  assert.equal(A.num(12), "12");
});

test("stateFrom: defaults for missing / garbage; numbers outside the range are kept as they are (B-L3)", () => {
  assert.deepEqual(st(), { zoom: 1, font_size: 14, terminal_line_height: 1 });
  assert.deepEqual(st(null), { zoom: 1, font_size: 14, terminal_line_height: 1 });
  assert.deepEqual(st([1]), { zoom: 1, font_size: 14, terminal_line_height: 1 });
  assert.deepEqual(st({ zoom: 0.9, font_size: 9, terminal_line_height: 1.5, sounds: {} }), { zoom: 0.9, font_size: 9, terminal_line_height: 1.5 });
  assert.deepEqual(st({ zoom: 99, font_size: 1 }), { zoom: 99, font_size: 1, terminal_line_height: 1 });
});

test("zoom control: only the zoom key changes; limits and reset explain themselves", () => {
  assert.deepEqual(A.changeZoom(st({ zoom: 0.9 }), 1), { patch: { zoom: 0.95 } });
  assert.deepEqual(A.changeZoom(st({ zoom: 0.9 }), -1), { patch: { zoom: 0.85 } });
  assert.deepEqual(A.changeZoom(st({ zoom: 3 }), 1), { patch: null, reason: "Ya está en el máximo (300 %)" });
  assert.deepEqual(A.changeZoom(st({ zoom: 0.5 }), -1), { patch: null, reason: "Ya está en el mínimo (50 %)" });
  assert.deepEqual(A.resetZoom(st({ zoom: 0.9 })), { patch: { zoom: 1 } });
  assert.deepEqual(A.resetZoom(st({ zoom: 1 })), { patch: null, reason: "Ya está al 100 %" });
});

test("terminal control: only font_size changes (zoom untouched); reset deletes the key", () => {
  assert.deepEqual(A.changeTerminal(st({ zoom: 0.9, font_size: 10 }), 1), { patch: { font_size: 10.5 } });
  assert.deepEqual(A.changeTerminal(st({ zoom: 0.9, font_size: 10 }), -1), { patch: { font_size: 9.5 } });
  assert.deepEqual(A.changeTerminal(st({ font_size: 32 }), 1), { patch: null, reason: "Ya está en el máximo (32 px)" });
  assert.deepEqual(A.changeTerminal(st({ font_size: 8 }), -1), { patch: null, reason: "Ya está en el mínimo (8 px)" });
  assert.deepEqual(A.resetTerminal(st({ font_size: 10 })), { patch: { font_size: null } });
  assert.deepEqual(A.resetTerminal(st({})), { patch: null, reason: "Ya está en el valor de Herdr (14 px)" });
});

test("line height control: steps of 0.1 inside 0.8..2; reset deletes the key", () => {
  assert.deepEqual(A.changeLine(st({}), 1), { patch: { terminal_line_height: 1.1 } });
  assert.deepEqual(A.changeLine(st({ terminal_line_height: 2 }), 1).patch, null);
  assert.deepEqual(A.changeLine(st({ terminal_line_height: 0.8 }), -1).patch, null);
  assert.deepEqual(A.resetLine(st({ terminal_line_height: 1.3 })), { patch: { terminal_line_height: null } });
  assert.equal(A.resetLine(st({})).patch, null);
});

test("interface control: zoom moves and font_size compensates so the terminal's on-screen px stays", () => {
  const s = st({ zoom: 1, font_size: 10 });
  const r = A.changeInterface(s, 1);
  assert.equal(r.patch.zoom, 1.05);
  assert.equal(r.patch.font_size, 9.52);
  assert.equal(Math.abs(A.terminalPx(r.patch.font_size, r.patch.zoom) - A.terminalPx(10, 1)) < 0.1, true);
  const d = A.changeInterface(st({ zoom: 0.9, font_size: 10 }), -1);
  assert.equal(d.patch.zoom, 0.85);
  assert.equal(Math.abs(A.terminalPx(d.patch.font_size, d.patch.zoom) - 9) < 0.1, true);
  const back = A.changeInterface(st(r.patch), -1); // there and back: same terminal size within rounding
  assert.equal(back.patch.zoom, 1);
  assert.equal(Math.abs(back.patch.font_size - 10) < 0.02, true);
});

test("interface control: refused when the compensated font_size would leave 8..32 px, with the reason", () => {
  const r = A.changeInterface(st({ zoom: 1, font_size: 8 }), 1); // needs 7.6 px
  assert.equal(r.patch, null);
  assert.equal(r.reason, "La terminal quedaría fuera de 8–32 px: usa «Tamaño de la terminal» o «Zoom de la app»");
  assert.equal(A.changeInterface(st({ zoom: 1, font_size: 32 }), -1).patch, null);
  assert.deepEqual(A.changeInterface(st({ zoom: 3 }), 1), { patch: null, reason: "Ya está en el máximo (300 %)" });
  assert.deepEqual(A.changeInterface(st({ zoom: 0.5 }), -1), { patch: null, reason: "Ya está en el mínimo (50 %)" });
});

test("interface reset: back to 100 % keeping the terminal on-screen size; no-op at 100 %", () => {
  const r = A.resetInterface(st({ zoom: 0.9, font_size: 10 }));
  assert.equal(r.patch.zoom, 1);
  assert.equal(r.patch.font_size, 9);
  assert.deepEqual(A.resetInterface(st({ zoom: 1 })), { patch: null, reason: "Ya está al 100 %" });
  assert.deepEqual(A.resetInterface(st({ zoom: 0.5, font_size: 20 })).patch, { zoom: 1, font_size: 10 });
  assert.equal(A.resetInterface(st({ zoom: 0.5, font_size: 8 })).patch, null); // would need 4 px: refused
  assert.equal(A.resetInterface(st({ zoom: 2, font_size: 30 })).patch, null); // would need 60 px: refused
});

test("overridden: lists the keys whose real value differs (a layout's own look), tolerating float32 noise", () => {
  const s = st({ font_size: 10, terminal_line_height: 1.1 });
  assert.deepEqual(A.overridden(s, { font_size: 10, terminal_line_height: 1.100000023841858 }), []);
  assert.deepEqual(A.overridden(s, { font_size: 15, terminal_line_height: 1.1 }), ["font_size"]);
  assert.deepEqual(A.overridden(s, { font_size: 15, terminal_line_height: 1.5 }), ["font_size", "terminal_line_height"]);
  assert.deepEqual(A.overridden(s, undefined), []);
});

test("applyPatch keeps every other key (and value) and writes only the patched ones", () => {
  const raw = JSON.stringify({ zoom: 1.0, sounds: { enabled: true, done: "a.mp3" }, font_size: 10.0, font_weight: 400, appearance: "dark", worktrees: { directory: "~/w" } }, null, 2);
  const out = A.applyPatch(raw, { font_size: 12 });
  assert.equal(out.error, undefined);
  const o = JSON.parse(out.text);
  assert.deepEqual(o, { zoom: 1, sounds: { enabled: true, done: "a.mp3" }, font_size: 12, font_weight: 400, appearance: "dark", worktrees: { directory: "~/w" } });
  assert.deepEqual(Object.keys(o), ["zoom", "sounds", "font_size", "font_weight", "appearance", "worktrees"]);
  assert.equal(out.text.endsWith("}\n"), true);
});

test("applyPatch: null deletes the key, new keys are added, values are clamped, foreign keys in the patch are ignored", () => {
  const raw = JSON.stringify({ zoom: 0.9, font_size: 10, theme: "ink" });
  assert.deepEqual(JSON.parse(A.applyPatch(raw, { font_size: null }).text), { zoom: 0.9, theme: "ink" });
  assert.deepEqual(JSON.parse(A.applyPatch(raw, { terminal_line_height: 1.2 }).text), { zoom: 0.9, font_size: 10, theme: "ink", terminal_line_height: 1.2 });
  assert.deepEqual(JSON.parse(A.applyPatch(raw, { zoom: 9, font_size: 1 }).text), { zoom: 3, font_size: 8, theme: "ink" });
  assert.deepEqual(JSON.parse(A.applyPatch(raw, { theme: "paper", sounds: 1, ui_font_size: 20 }).text), { zoom: 0.9, font_size: 10, theme: "ink" });
  assert.deepEqual(JSON.parse(A.applyPatch(raw, { zoom: 1.05, font_size: 9.52 }).text), { zoom: 1.05, font_size: 9.52, theme: "ink" });
});

test("applyPatch: missing / empty file starts from {}; broken or non-object JSON is refused untouched", () => {
  assert.deepEqual(JSON.parse(A.applyPatch(null, { zoom: 1.1 }).text), { zoom: 1.1 });
  assert.deepEqual(JSON.parse(A.applyPatch("  \n", { zoom: 1.1 }).text), { zoom: 1.1 });
  assert.deepEqual(A.applyPatch("{ nope", { zoom: 1.1 }), { error: "settings.json no es JSON válido: corrígelo primero" });
  assert.deepEqual(A.applyPatch("[1]", { zoom: 1.1 }), { error: "settings.json no es un objeto: corrígelo primero" });
  assert.deepEqual(A.applyPatch("null", { zoom: 1.1 }), { error: "settings.json no es un objeto: corrígelo primero" });
});

test("parseSettings: {} for broken or non-object text", () => {
  assert.deepEqual(A.parseSettings('{"zoom":2}'), { zoom: 2 });
  assert.deepEqual(A.parseSettings("{ x"), {});
  assert.deepEqual(A.parseSettings("[1]"), {});
  assert.deepEqual(A.parseSettings(null), {});
});

// ---- revision-bugs T8 (B-L1, B-L2, B-L3) -----------------------------------------------------------------

test("B-L1: a UTF-8 BOM before the JSON is ignored by parseSettings and applyPatch (the BOM is not written back)", () => {
  const bom = "﻿";
  assert.deepEqual(A.parseSettings(bom + '{"zoom":2}'), { zoom: 2 });
  const out = A.applyPatch(bom + JSON.stringify({ zoom: 0.9, theme: "ink" }), { font_size: 12 });
  assert.equal(out.error, undefined);
  assert.deepEqual(JSON.parse(out.text), { zoom: 0.9, theme: "ink", font_size: 12 });
  assert.equal(out.text.charCodeAt(0), 0x7b, "starts with {");
  assert.equal(A.applyPatch(bom + "{ nope", { zoom: 1.1 }).error, "settings.json no es JSON válido: corrígelo primero");
});

test("B-L3: out-of-range values are shown as they are, with a note; stepping the wrong way does not snap them", () => {
  const s = st({ zoom: 1, font_size: 40, terminal_line_height: 3 });
  assert.equal(s.font_size, 40);
  assert.equal(A.terminalPercent(s.font_size), Math.round((40 / 14) * 100));
  assert.equal(A.terminalPx(40, 1), 40);
  assert.equal(A.lineHeightPercent(3), 300);
  assert.equal(A.zoomPercent(5), 500);
  assert.deepEqual(A.outOfRange(s), [{ key: "font_size", value: 40, min: 8, max: 32 }, { key: "terminal_line_height", value: 3, min: 0.8, max: 2 }]);
  assert.deepEqual(A.outOfRange(st({ zoom: 1, font_size: 10 })), []);
  assert.deepEqual(A.changeTerminal(s, 1), { patch: null, reason: "Ya está en el máximo (32 px)" }, "+ above the maximum is a no-op, not a snap to 32");
  assert.deepEqual(A.changeTerminal(s, -1), { patch: { font_size: 31.5 } }, "- brings it into the range");
  assert.deepEqual(A.changeLine(s, 1).patch, null);
  assert.deepEqual(A.changeZoom(st({ zoom: 0.4 }), -1).patch, null);
  assert.match(A.rangeNote(s), /40/);
  assert.equal(A.rangeNote(st({})), "");
});

test("B-L3: interface compensation computed from a stored base does not drift (10 steps up and 10 down)", () => {
  let raw = JSON.stringify({ zoom: 1, font_size: 15 });
  let base;
  const click = (dir) => {
    const r = A.changeInterface(A.stateFrom(A.parseSettings(raw)), dir, base);
    assert.ok(r.patch, r.reason);
    base = r.base;
    raw = A.applyPatch(raw, r.patch).text;
  };
  const px = () => { const s = A.stateFrom(A.parseSettings(raw)); return s.font_size * s.zoom; };
  for (let i = 0; i < 10; i++) { click(+1); assert.ok(Math.abs(px() - 15) < 0.06, `on-screen px stays: ${px()}`); }
  for (let i = 0; i < 10; i++) click(-1);
  assert.deepEqual(A.stateFrom(A.parseSettings(raw)), { zoom: 1, font_size: 15, terminal_line_height: 1 }, "back to the start exactly (without a base it ends at 14.99)");
});

test("B-L3: a base that no longer matches (the terminal size was changed meanwhile) is ignored", () => {
  const r1 = A.changeInterface(st({ zoom: 1, font_size: 10 }), 1);
  const edited = st({ zoom: 1.05, font_size: 12 });
  const r2 = A.changeInterface(edited, 1, r1.base);
  assert.equal(r2.base, 12 * 1.05, "new base from the current values");
  assert.equal(r2.patch.font_size, 11.45);
});

test("B-L2: overridden compares what the app runs with against the file's value or its clamped value, with 0.01 tolerance", () => {
  // file font_size 40: the app may run with 40 or the clamped 32: neither is a layout override
  assert.deepEqual(A.overridden(st({ font_size: 40 }), { font_size: 40 }), []);
  assert.deepEqual(A.overridden(st({ font_size: 40 }), { font_size: 32 }), []);
  assert.deepEqual(A.overridden(st({ terminal_line_height: 3 }), { terminal_line_height: 2 }), [], "host clamps line height to 2");
  assert.deepEqual(A.overridden(st({ font_size: 9.523 }), { font_size: 9.523 }), [], "2-decimal rounding of the state is not an override");
  assert.deepEqual(A.overridden(st({ font_size: 10 }), { font_size: 15 }), ["font_size"], "a real layout value still warns");
  assert.deepEqual(A.overridden(st({ terminal_line_height: 1 }), { terminal_line_height: 1.3 }), ["terminal_line_height"]);
  assert.deepEqual(A.overridden(st({}), { font_size: 14, terminal_line_height: 1 }), [], "nothing in the file: defaults match");
  assert.deepEqual(A.overridden(st({ font_size: 10 }), {}), []);
});
