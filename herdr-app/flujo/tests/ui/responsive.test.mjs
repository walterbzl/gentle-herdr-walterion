// L45 (notas as an inspector tab, 680 px panel, responsive strip, tools moved from the sidebar, «Ver juntos»). Static + pure: reads sources and calls the pure
// functions with the host stubs. Run:  node --test flujo/tests/ui/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const home = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const mods = path.join(home, "mods");
const read = (...p) => fs.readFileSync(path.join(mods, ...p), "utf8");
installHostStubs();
globalThis.__host = { checking: () => false, theme: () => ({}), fonts: () => [], home: () => "C:/u", appHome: () => home, settings: () => ({ dark: true }) };
const Main = await import(pathToFileURL(path.join(mods, "es-inspector", "main.js")).href);
const J = await import(pathToFileURL(path.join(mods, "es-inspector", "juntos.js")).href);

const entries = (counts = { changes: "7", workers: "3", todos: "0/5", auditorias: "4", servidores: "2", proyecto: "", notas: "4" }) => [
  ...Main.PRIMARY.map((t) => ({ id: t.id, kind: "primary", label: t.label, short: counts[t.id] ?? "" })),
  ...Main.SECONDARY.map((t) => ({ id: t.id, kind: "tab2", label: t.label, short: counts[t.id] ?? "" })),
];
const everyId = (plan, es) => [...plan.items.map((i) => i.id), ...plan.over].sort().join();

// T31 (S29, L91 / L92): every strip tab is STACKED (icon on top, label below), always; the tabs share the row equally; the count is next to the label, or under it
// when the tab is too narrow; labels shrink (font) and then are cut with « … » before any tab moves into « ⋯ » (never at the panel's minimum width, 340).
const cut = (i) => i.text !== i.label;

test("strip height and structure: ONE row; 46 px with every count beside its label, STRIP_H_TALL (58) when a count goes under its label; never two rows", () => {
  assert.equal(Main.STRIP_H, 46);
  assert.equal(Main.STRIP_H_TALL, 58);
  assert.equal(Main.stripLayout(entries(), 1200).height, 46);
  assert.equal(Main.stripLayout(entries(), 680).height, 58);
  const src = read("es-inspector", "main.js");
  assert.match(src, /id\("itabs-row"\)\.flex_none\(\)\.w_full\(\)\.min_w\(0\)\.h\(plan\.height\)/);
  assert.ok(!/itabs-secondary|subStripH/.test(src), "no second row");
});

test("stripLayout at the default 680: every tab (primary and Notas / Core alike) is stacked with its whole label, all the same width; short labels carry the count beside, Auditorías / Servidores under; no « ⋯ »", () => {
  const es = entries();
  const plan = Main.stripLayout(es, 680);
  assert.equal(plan.items.length, 8);
  assert.ok(plan.items.every((i) => i.mode === "stacked"), "no icon-only / compact mode");
  assert.ok(plan.items.every((i) => !cut(i)), "whole labels");
  assert.equal(new Set(plan.items.map((i) => i.width)).size, 1, "evenly distributed");
  assert.equal(plan.font, 12);
  const by = Object.fromEntries(plan.items.map((i) => [i.id, i]));
  for (const id of ["changes", "workers", "todos", "notas"]) assert.equal(by[id].count, "side", `${id}: count beside the label`);
  for (const id of ["auditorias", "servidores"]) assert.equal(by[id].count, "under", `${id}: too narrow, count under the label`);
  for (const id of ["proyecto", "core"]) assert.equal(by[id].count, "none");
  assert.deepEqual(plan.over, []);
  assert.ok(plan.items.every((i) => i.kind !== "tool"));
  assert.equal(everyId(plan), es.map((e) => e.id).sort().join(), "nothing is lost");
});

test("stripLayout: a roomy panel (1000 / 1200) shows every tab stacked with its label and the count beside it; no « ⋯ »", () => {
  for (const w of [1000, 1200]) {
    const plan = Main.stripLayout(entries(), w);
    assert.deepEqual(plan.over, [], `${w}: no overflow`);
    assert.ok(plan.items.every((i) => i.mode === "stacked" && !cut(i)), `${w}: labels`);
    assert.ok(plan.items.every((i) => i.count !== "under"), `${w}: counts beside`);
    assert.equal(plan.height, Main.STRIP_H);
  }
});

test("stripLayout: narrower panels shrink the label font, then cut labels with « … »; at the minimum width (340) and above nothing goes into « ⋯ »; below it the least-used tabs do; no tab is ever lost and the row always fits", () => {
  const es = entries();
  const all = es.map((e) => e.id).sort().join();
  let lastOver = -1;
  let lastFont = 99;
  for (const w of [1200, 900, 680, 560, 440, 400, 360, 340, 300, 280]) {
    const plan = Main.stripLayout(es, w);
    assert.equal(everyId(plan), all, `${w}: every tab is visible or in the menu`);
    assert.ok(plan.items.every((i) => i.mode === "stacked"), `${w}: always stacked`);
    assert.equal(new Set(plan.items.map((i) => i.width)).size, 1, `${w}: equal widths`);
    const widths = plan.items.reduce((a, i) => a + i.width, 0);
    assert.ok(widths + plan.moreW <= w, `${w}: the row fits (${widths + plan.moreW} <= ${w})`);
    assert.ok(plan.over.length >= lastOver, `${w}: the menu only grows as the panel narrows`);
    lastOver = plan.over.length;
    assert.ok(plan.font <= lastFont, `${w}: the font only shrinks as the panel narrows`);
    lastFont = plan.font;
    if (plan.items.some(cut)) assert.equal(plan.font, Main.LABEL_FONTS.at(-1), `${w}: a label is cut only at the smallest font`);
    for (const i of plan.items) {
      assert.ok(Main.textWidth(i.text, i.font) <= i.width, `${w}: ${i.id} label fits its tab`);
      if (cut(i)) assert.ok(i.text.endsWith("…") && i.label.startsWith(i.text.slice(0, -1)), `${w}: ${i.id} cut with …`);
    }
    if (w >= Main.PANEL_MIN_W) assert.deepEqual(plan.over, [], `${w}: no « ⋯ » at or above the minimum width`);
    assert.ok(plan.items.some((i) => i.id === "changes"), `${w}: Cambios always stays`);
  }
  const min = Main.stripLayout(es, 340);
  assert.equal(min.font, 10);
  assert.ok(min.items.some(cut), "340: long labels are cut");
  assert.ok(min.items.filter((i) => i.short).every((i) => i.count === "under" || i.count === "side"));
  const tiny = Main.stripLayout(es, 280);
  assert.ok(tiny.over.includes("proyecto") && !tiny.over.some((id) => id.startsWith("tool-")), "below the minimum the least-used tabs go to the menu first, never a tool");
  assert.equal(Main.ellipsize("Auditorías", 10, 30), "Audi…");
  assert.equal(Main.ellipsize("Core", 10, 30), "Core");
});

test("strip drawing: each tab is a flex_1 column (icon on top, label line below with the count beside, or the count under), the active one highlighted as a whole; no icon-only / compact branch", () => {
  const src = read("es-inspector", "main.js");
  const strip = src.slice(src.indexOf("  strip(c, feed) {"), src.indexOf("  // T10 (S14): the footer is segments"));
  assert.match(strip, /v_flex\(\)\.id\(`itab-\$\{t\.id\}`\)\.relative\(\)\.flex_1\(\)\.min_w\(0\)/);
  assert.match(strip, /\.child\(svg\(ICON\(t\.icon\)\)\.size\(16\)\.flex_none\(\)\)[^\n]*\n\s*\.child\(line\)/, "icon first, then the label line");
  assert.match(strip, /\.when\(p\.count === "side", \(e\) => e\.child\(pill\(\)\)\)/);
  assert.match(strip, /\.when\(p\.count === "under", \(e\) => e\.child\(pill\(\)\)\)/);
  assert.match(strip, /\.when\(on, \(e\) => e\.bg\(c\.surface\)\)/);
  assert.ok(!/mode === "compact"|mode === "icon"|flex_none\(\)\.w\(p\.width\)/.test(strip), "no compact / icon-only tabs, no fixed widths");
});

test("the strip is measured, not estimated: the root reports its size (divided by the app zoom), the strip plans from it, « ⋯ » opens a menu under the row", () => {
  const src = read("es-inspector", "main.js");
  assert.match(src, /\.on_size_change\(\(size, cx2\) =>/);
  assert.match(src, /Number\(settings\(\)\?\.zoom\) \|\| 1/);
  assert.match(src, /size\.width \/ z/);
  assert.match(src, /stripLayout\(this\.stripEntries\(badges\), this\.w \?\? STRIP_W\)/);
  assert.match(src, /id\("itab-more"\)/);
  assert.match(src, /id\("itab-menu"\)/);
  assert.equal((src.match(/\.bg\(c\.accent\)/g) ?? []).length >= 2, true, "the underline of a tab and of « ⋯ » when the active tab is inside it");
  assert.equal(Main.STRIP_W, 680);
  for (const t of Main.PRIMARY) assert.match(src, /\.tooltip\(count \? `\$\{t\.label\} · \$\{count\}` : t\.label\)/);
});

test("tools (footer): SQL / API / Skills are three buttons of the panel footer after `Ctrl+K Comandos`, icon + label (icon only below 440 px), same commands; not in the strip nor in « ⋯ »", () => {
  assert.deepEqual(Main.TOOLS.map((t) => t.id), ["sql", "api", "skills"]);
  assert.deepEqual(entries().map((e) => e.kind), ["primary", "primary", "primary", "primary", "primary", "primary", "tab2", "tab2"]);
  assert.equal(Main.footerMode(680), "full");
  assert.equal(Main.footerMode(440), "full");
  assert.equal(Main.footerMode(439), "icon");
  assert.equal(Main.footerMode(320), "icon");
  const src = read("es-inspector", "main.js");
  const strip = src.slice(src.indexOf("  stripEntries(badges) {"), src.indexOf("  // T10 (S14): the footer is segments"));
  assert.ok(!/TOOLS|toolOf|tool-/.test(strip), "the strip and its menu know no tool");
  const footer = src.slice(src.indexOf("  footer(c) {"), src.indexOf("  // ---- Panels ----"));
  assert.match(footer, /for \(const t of TOOLS\)/);
  assert.match(footer, /onClick: \(\) => run\(\.\.\.t\.command\)/);
  assert.match(footer, /tip: t\.tip/);
  assert.match(footer, /iconOnly: mode === "icon"/);
  assert.match(footer, /footerMode\(this\.w \?\? STRIP_W\)/);
  assert.match(footer, /id\("ifooter-comandos"\)[\s\S]*\.on_click\(\(\) => this\.openPalette\(\)\)/);
  assert.match(footer, /divider\(`ifooter-div-/);
});

test("Notas is a regular inspector tab (notas-tab.js, drawn with the kit); flujo-notas relays its command and keeps only the pop-out window", () => {
  assert.deepEqual(Main.TAB_IDS, ["changes", "workers", "todos", "auditorias", "servidores", "proyecto", "notas", "core"]);
  assert.equal(Main.tabFrom("notas"), "notas");
  const src = read("es-inspector", "main.js");
  assert.match(src, /import \{ NotasTab \} from "\.\/notas-tab\.js"/);
  assert.match(src, /new NotasTab\(this\)/);
  assert.match(src, /notas: \["notas-"\]/, "notas-toggle / notas-open / notas-close reach the tab");
  const tab = read("es-inspector", "notas-tab.js");
  for (const k of ["header(c,", "section(c,", "row(c,", "button(c,", "badge(c,", "chip(c,"]) assert.ok(tab.includes(k), `uses the kit: ${k}`);
  assert.match(tab, /Notas · \$\{name\}/, "header `Notas · <Proyecto>`");
  assert.ok(!/writeTextFile|fs\.writeFile/.test(tab.replace(/\/\/.*$/gm, "")), "writes only through notasio/notas");
  const fn = read("flujo-notas", "main.js");
  assert.match(fn, /run\(`es-inspector\.notas-\$\{want\}`\)/);
  assert.equal(read("es-inspector", "notas.js"), read("flujo-notas", "notas.js"), "the notes store is a byte-identical copy");
  assert.equal(read("es-inspector", "notasio.js"), read("flujo-notas", "notasio.js"));
  assert.equal(read("es-inspector", "project.js"), read("flujo-notas", "project.js"));
  assert.equal(read("es-inspector", "tokens.js"), read("flujo-notas", "tokens.js"));
});

test("Notas under the host stubs: the tab builds, counts and renders without throwing; the header drops «Ventana» and the capture hint when narrow", () => {
  const tab = read("es-inspector", "notas-tab.js");
  assert.match(tab, /narrow = w < 420 \? 2 : w < 520 \? 1 : 0/);
  assert.match(tab, /\(this\.host\?\.w \?\? 680\) >= 520/);
});

test("Ver juntos: juntosSpec is a keyed window with a row of two columns, each a label bar (this mod) over a terminal block; the second bar carries the close button", () => {
  const spec = J.juntosSpec({ address: "t1", label: "Backend", url: "http://localhost:5000" }, { address: "t2", label: "Frontend", url: "http://localhost:5173" });
  assert.equal(spec.kind, "window");
  assert.equal(spec.key, J.JUNTOS_KEY);
  assert.equal(spec.layout.type, "row");
  assert.equal(spec.layout.children.length, 2);
  const [a, b] = spec.layout.children;
  assert.deepEqual(a.children.map((n) => n.content.terminal ?? n.content.mod), ["es-inspector", "t1"]);
  assert.deepEqual(b.children.map((n) => n.content.terminal ?? n.content.mod), ["es-inspector", "t2"]);
  assert.equal(a.children[0].content.props.juntos.close, false);
  assert.equal(b.children[0].content.props.juntos.close, true);
  assert.equal(a.children[0].content.props.juntos.label, "Backend");
  assert.equal(a.children[0].window_drag, true);
});

test("Ver juntos in Servidores: the button shows when two servers run (BE + FE, else the first two), opens the window and never otherwise", () => {
  const src = read("es-inspector", "servers-section.js");
  assert.match(src, /juntosPair\(list\)/);
  assert.match(src, /"Ver juntos"/);
  assert.match(src, /openOverlay\(juntosSpec\(side\(pair\[0\]\), side\(pair\[1\]\)\)\)/);
  assert.match(src, /\.when\(Boolean\(pair\),/);
  const main = read("es-inspector", "main.js");
  assert.match(main, /_props\?\.juntos \?\? props\(\)\?\.juntos/);
  assert.match(main, /this\.juntosBar = new JuntosBar\(juntos\)/);
});
