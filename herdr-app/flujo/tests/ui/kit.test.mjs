// L33 (S14 / visual polish): the shared UI kit of the inspector (mods/es-inspector/ui/kit.js). The pure parts are tested by value (variants, tones,
// letter spacing, tints, bar widths); every element builder is called with the host stubs (inert gpui) to prove it builds without throwing and that
// the tabs draw through it (no tab re-implements the header, the section head, the chips or the buttons).
// Run:  node --test flujo/tests/ui/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const home = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const mods = path.join(home, "mods", "es-inspector");
const read = (...p) => fs.readFileSync(path.join(mods, ...p), "utf8");
installHostStubs();
globalThis.__host = { checking: () => false, theme: () => ({}), fonts: () => [], home: () => "C:/u", appHome: () => home, settings: () => ({ dark: true }) };
const K = await import(pathToFileURL(path.join(mods, "ui", "kit.js")).href);
const { tokens } = await import(pathToFileURL(path.join(mods, "tokens.js")).href);
const c = tokens();

test("scale tokens (L35, L45): 36px rows, 20px side padding, 9px dots, 56px header, 20px chips, 24px buttons, 6px bars, 46px strip", () => {
  assert.equal(K.ROW_H, 36);
  assert.equal(K.PAD_X, 20);
  assert.equal(K.DOT, 9);
  assert.equal(K.HEADER_H, 56);
  assert.deepEqual([K.S.chipH, K.S.btnH, K.S.bar, K.S.stripH, K.S.title, K.S.body, K.S.gapSection], [20, 24, 6, 46, 16, 12.5, 18]); // T35: body 13 -> 12.5 (closed type scale)
  assert.equal(K.PANEL_W, 680, "the panel's default width, what roomChars estimates from");
  assert.ok(K.roomChars(0) > Math.floor((560 - 2 * K.PAD_X) / 7.8), "a 680 px panel has room for more characters than the old 560 px one");
});

test("header (L45, responsive): the title can shrink to 48 px and the extra chips / buttons give way, so the refresh button never leaves", () => {
  const src = read("ui", "kit.js");
  assert.match(src, /flex_1\(\)\.min_w\(48\)\.truncate\(\)/);
  assert.match(src, /el\.child\(div\(\)\.flex_shrink\(1\)\.min_w\(0\)\.overflow_hidden\(\)\.child\(extra\)\)/);
});

test("spaced: UPPERCASE with a hair space between the letters; empty and null give an empty string", () => {
  assert.equal(K.spaced("Staged"), ["S", "T", "A", "G", "E", "D"].join(K.HAIR));
  assert.equal(K.spaced("Docs y"), ["D", "O", "C", "S", " ", "Y"].join(K.HAIR));
  assert.equal(K.spaced(""), "");
  assert.equal(K.spaced(null), "");
  assert.equal(K.spaced("Staged").replaceAll(K.HAIR, ""), "STAGED");
});

test("tint: appends an alpha to #rrggbb, replaces the alpha of #rrggbbaa, leaves anything else alone", () => {
  assert.equal(K.tint("#ff4d5e", "22"), "#ff4d5e22");
  assert.equal(K.tint("#ff4d5eaa", "22"), "#ff4d5e22");
  assert.equal(K.tint("red", "22"), "red");
  assert.equal(K.tint(undefined, "22"), "");
});

test("toneColor: ok / warn / err / info / accent from the tokens; pending is amber, active crimson, done green; unknown is muted", () => {
  assert.equal(K.toneColor(c, "ok"), c.ok);
  assert.equal(K.toneColor(c, "done"), c.ok);
  assert.equal(K.toneColor(c, "pending"), c.warn);
  assert.equal(K.toneColor(c, "warn"), c.warn);
  assert.equal(K.toneColor(c, "err"), c.err);
  assert.equal(K.toneColor(c, "active"), c.accent);
  assert.equal(K.toneColor(c, "accent"), c.accent);
  assert.equal(K.toneColor(c, "nope"), c.muted);
});

test("severity and level tones: critical red, high amber, medium info, low green; ERROR red, WARN amber, INFO info", () => {
  assert.equal(K.severityTone("critical"), "err");
  assert.equal(K.severityTone("HIGH"), "warn");
  assert.equal(K.severityTone("medium"), "info");
  assert.equal(K.severityTone("low"), "ok");
  assert.equal(K.severityTone("other"), "muted");
  assert.equal(K.levelTone("ERROR"), "err");
  assert.equal(K.levelTone("fatal"), "err");
  assert.equal(K.levelTone("WARN"), "warn");
  assert.equal(K.levelTone("INFO"), "info");
  assert.equal(K.levelTone("TRACE"), "faint");
  assert.equal(K.levelTone("???"), "faint");
});

test("chipSpec: neutral = 1px line-strong + muted text; accent = crimson border and text; ok / warn / err carry their own colour; quiet is faint; unknown is neutral", () => {
  assert.deepEqual(K.chipSpec(c, "neutral"), { border: c.lineStrong, text: c.muted, bg: null });
  const a = K.chipSpec(c, "accent");
  assert.equal(a.border, c.accent);
  assert.equal(a.text, c.accent);
  assert.ok(a.bg.startsWith(c.accent));
  assert.equal(K.chipSpec(c, "ok").text, c.ok);
  assert.equal(K.chipSpec(c, "warn").text, c.warn);
  assert.equal(K.chipSpec(c, "err").text, c.err);
  assert.equal(K.chipSpec(c, "quiet").text, c.faint);
  assert.deepEqual(K.chipSpec(c, "weird"), K.chipSpec(c, "neutral"));
  assert.deepEqual(K.chipSpec(c), K.chipSpec(c, "neutral"));
});

test("buttonSpec: default has a visible border and crimson hover; primary is the crimson fill; danger hovers red; ghost has no border until hover", () => {
  const d = K.buttonSpec(c);
  assert.equal(d.border, c.lineStrong);
  assert.equal(d.hoverBorder, c.accent);
  const p = K.buttonSpec(c, "primary");
  assert.equal(p.bg, c.accent);
  assert.equal(p.text, c.onAccent);
  assert.equal(p.weight, 600);
  const x = K.buttonSpec(c, "danger");
  assert.equal(x.hoverBorder, c.err);
  assert.equal(x.hoverText, c.err);
  assert.equal(x.text, c.text, "Detener reads like its siblings until hovered");
  assert.equal(K.buttonSpec(c, "ghost").border, "#00000000");
});

test("badgeSpec: the tone border, a faint tint and the tone text (the green Running badge)", () => {
  const b = K.badgeSpec(c, "ok");
  assert.equal(b.text, c.ok);
  assert.ok(b.border.startsWith(c.ok) && b.border !== c.ok);
  assert.ok(b.bg.startsWith(c.ok));
  assert.equal(K.badgeSpec(c, "err").text, c.err);
});

test("pctOf / ratio: a bar fill is clamped to 0..100; no total is 0", () => {
  assert.equal(K.pctOf(50), 50);
  assert.equal(K.pctOf(-5), 0);
  assert.equal(K.pctOf(250), 100);
  assert.equal(K.pctOf("x"), 0);
  assert.equal(K.pctOf(null), 0);
  assert.equal(K.ratio(19, 22), (19 / 22) * 100);
  assert.equal(K.ratio(0, 0), 0);
  assert.equal(K.ratio(5, 0), 0);
});

test("every builder runs with the host stubs and returns an element (header, section, row, card, chip, badge, button, progress, segmented, table, shell…)", () => {
  const noop = () => {};
  const built = [
    K.statusDot(c, "ok"), K.statusDot(c, "muted", { ring: true }), K.countPill(c, 3, { tone: "ok" }),
    K.chip(c, "feat/T18", { variant: "accent", onRemove: noop, id: "x" }), K.badge(c, "Running"), K.button(c, "b", "Ver", { onClick: noop }),
    K.button(c, "p", "Auditar", { variant: "primary", small: true }), K.button(c, "d", "Detener", { variant: "danger", disabled: true }),
    K.progress(c, 40), K.progress(c, null), K.segmented(c, "seg", [{ id: "all", label: "Todos" }, { id: "be", label: "BE" }], "all", noop),
    K.segment(c, "seg", { id: "fe", label: "FE", tip: "Frontend" }, false), K.segmentGroup(c, "g", []), K.keycap(c, "Ctrl+K"), K.note(c, "hola"),
    K.header(c, "h", "Todos · X", { onRefresh: noop, extra: K.chip(c, "cache 96%") }), K.header(c, "h2", "Sin refrescar"),
    K.section(c, "s", "Staged", { count: 2, open: true, onToggle: noop, right: "x" }), K.section(c, "s2", "Logs", { sub: "agentes/auditorias/" }),
    K.row(c, "r", { onClick: noop, selected: true, border: true }), K.card(c, "cd", { accent: true }), K.diffCounts(c, 3, 1),
    K.table(c, "t", [{ label: "ID", w: 40 }, { label: "Hallazgo" }], [{ id: "t-r0", cells: ["A-01", { text: "algo", color: c.err }] }]),
    K.shell(c, "sh", [K.header(c, "hh", "T")], [K.note(c, "x"), null], [K.footnote(c, "pie")]),
  ];
  for (const el of built) assert.ok(el, "an element");
});

test("no inspector tab keeps its own header / chip / button implementation: they all draw through ui/kit.js", () => {
  for (const f of ["cambios-tab.js", "auditorias-tab.js", "logs-tab.js", "proyecto-tab.js", "servers-section.js", "workers-tab.js", "todos-tab.js", "main.js"]) {
    assert.match(read(f), /from "\.\/ui\/kit\.js"/, `${f} imports the kit`);
  }
  assert.match(read("trabajo", "ui.js"), /from "\.\.\/ui\/kit\.js"/, "Workers / Todos share PanelUi, which delegates to the kit");
  for (const f of ["cambios-tab.js", "auditorias-tab.js", "logs-tab.js", "proyecto-tab.js", "servers-section.js"]) {
    assert.ok(!/\bbtn\(/.test(read(f).replace(/\/\/.*$/gm, "")), `${f}: buttons come from the kit (no btn())`);
  }
});

test("the kit is mod-local and does no I/O: it imports only gpui and gpui-base, and calls no host function", () => {
  const src = read("ui", "kit.js").replace(/\/\/.*$/gm, "");
  const imports = [...src.matchAll(/^import .* from "([^"]+)"/gm)].map((m) => m[1]);
  assert.deepEqual(imports.sort(), ["gpui-base", "gpui-kit"]);
  assert.ok(!/\b(exec|run|shared|setShared|readTextFile|writeTextFile|timer|spawn|fetch)\(/.test(src), "no host call in a render primitive");
});

// fixvis (S14): a title's tooltip only when it is truncated and its row is not expanded; never over the content of an open row.
test("tipFor / roomChars: tooltip only for a title that does not fit and whose row is closed", () => {
  assert.equal(K.tipFor("short title", 40), false, "fits: no tooltip");
  assert.equal(K.tipFor("x".repeat(60), 40), true, "truncated: tooltip");
  assert.equal(K.tipFor("x".repeat(60), 40, true), false, "an expanded row never has the tooltip");
  assert.equal(K.tipFor(null, 10), false);
  assert.ok(K.roomChars(100) > K.roomChars(250), "more used width, fewer characters");
  assert.ok(K.roomChars(10_000) >= 8);
});

test("Todos and Workers rows: titles use tipFor (the row's expanded state, the truncated text only); no unconditional title tooltip remains", () => {
  const todos = read("todos-tab.js");
  assert.match(todos, /when\(tipFor\(row\.title, roomChars\(.*, open\), \(e\) => e\.tooltip\(row\.title\)\)/);
  assert.ok(!/\.tooltip\(row\.title\)/.test(todos.replace(/when\(tipFor[^\n]*?\(e\) => e\.tooltip\(row\.title\)\)/g, "")), "row.title tooltips only inside tipFor");
  const workers = read("workers-tab.js");
  assert.ok(!/\.tooltip\(r\.name\)/.test(workers.replace(/when\(tipFor\(r\.name, \d+\), \(e\) => e\.tooltip\(r\.name\)\)/g, "")));
  assert.ok(!/\.tooltip\(l\.text\)/.test(workers.replace(/when\(tipFor\(l\.text, \d+\), \(e\) => e\.tooltip\(l\.text\)\)/g, "")));
});
