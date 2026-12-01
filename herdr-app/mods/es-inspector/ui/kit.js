// es-inspector/ui/kit.js: the shared drawing primitives of every inspector tab (gentle-unico S14 / L33, visual polish pass).
// ONE place for the look of the mockups (crimson-dark): the tab header `<Tab> · <Proyecto>` with its bordered ↻, UPPERCASE letter-spaced section heads with a
// rounded count pill, 30px rows with generous padding, 8px status dots, 1px rounded-full chips (crimson for the active / important one), 1px rounded-md
// buttons (6px / 12px), a status badge, a 4px progress bar, the segmented control, keycaps, tables and the tab shell (header, scroll, footer).
// Colours and fonts are the tokens of ../tokens.js (the same as the left sidebar and the crimson-dark theme): mono for paths, hashes, ids, times; sans for
// labels and titles. No data and no I/O: every function takes `c = tokens()` and returns a gpui element; the `*Spec` / helper functions are pure (tests:
// flujo/tests/ui/kit.test.mjs). Rendering stays cheap: nothing here reads state.
//
// Mod-local on purpose: gpui-shell refuses imports outside a mod's own folder, so this file lives in mods/es-inspector/ui/.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";

export const ICON = (name) => `mods/es-inspector/icons/${name}.svg`;
export const SYM = "Segoe UI Symbol"; // the glyphs ✓ ◐ ⊘ ○ ✕ ↻

// THE scale of the panel (gentle-unico S14 / L35): the mockups are 1152 px images of a ~560 px panel (2.06x), so at 1x they ask for these sizes. One token set
// for every tab, the strip and the footer; nothing else in the inspector picks a size of its own.
//   text: title 16 semibold sans · body / row / label / button 13 (rows of titles, names, files, log lines and hashes in MONO) · head 12 uppercase letter-spaced · small 11
//   boxes: row 36 · chip 20 (1px, full radius, 7px) · button 24 (1px, radius 6, 11px) · count pill 18 · dot 9 · bar 6 · strip tab 44 · side padding 18 · section gap 16
// T35 (S31, Gentle Shell Desktop): the TEXT sizes follow the closed scale of ../tokens.js TYPE (counter 10.5 mono · eyebrow 11 · label 12 · body 12.5 · h2 13),
// each with its line height (≈ 1.5×). Kept as layout sizes (not running text): title 16 (the tab header) and the boxes (row 36, chip 20, button 24…).
export const S = Object.freeze({
  title: 16, body: 12.5, mono: 12.5, label: 12, head: 11, small: 10.5, counter: 10.5, eyebrow: 11, h2: 13,
  lhBody: "19px", lhSmall: "16px", lhHead: "16.5px", lhLabel: "18px", lhEyebrow: "16.5px", lhH2: "19.5px",
  rowH: 36, subRowH: 32, chipH: 20, chipPx: 7, btnH: 24, btnPx: 11, pillH: 18,
  padX: 20, gapSection: 18, dot: 9, bar: 6, stripH: 46, headerH: 56, sectionH: 36, footerH: 38, subStripH: 34,
});
// notas (S14 / L45): the right panel is 680 px wide by default (the layout's `panel` size); the characters a row has room for are estimated from it.
export const PANEL_W = 680;
export const ROW_H = S.rowH;
export const PAD_X = S.padX;
export const HEADER_H = S.headerH;
export const SECTION_H = S.sectionH;
export const DOT = S.dot;
// fixvis: a title gets its tooltip ONLY when it is truncated (the text does not fit in `maxChars`, an estimate of the characters the row has room for) and its row is
// not expanded: a tooltip must never cover the content of an open row. Pure.
export const tipFor = (text, maxChars, expanded = false) => !expanded && String(text ?? "").length > maxChars;
// The characters a mono title has room for in a row of the 560 px panel: `used` px are taken by the other cells (id, chips, links), 7.8 px per character.
export const roomChars = (used) => Math.max(8, Math.floor((PANEL_W - 2 * PAD_X - used) / 7.8));
export const HAIR = "\u200A"; // gpui has no letter-spacing: a hair space between the letters of a heading stands in for it

const HEX6 = /^#[0-9a-f]{6}$/i;
const HEX8 = /^#[0-9a-f]{8}$/i;

// A colour with an alpha (`22` = 13 %): the tint behind a badge or a coloured row. Anything that is not a hex colour is returned as it is.
export function tint(color, alpha = "22") {
  const s = String(color ?? "");
  if (HEX6.test(s)) return `${s}${alpha}`;
  if (HEX8.test(s)) return `${s.slice(0, 7)}${alpha}`;
  return s;
}

// UPPERCASE with a hair space between the letters: `Staged` -> `S T A G E D` (thin). Empty / null -> "".
export function spaced(text) {
  return [...String(text ?? "").toUpperCase()].join(HAIR);
}

// tone name -> colour. Unknown tones are muted.
export function toneColor(c, tone) {
  return { ok: c.ok, done: c.ok, warn: c.warn, pending: c.warn, err: c.err, fail: c.err, info: c.info, work: c.info, accent: c.accent, active: c.accent, muted: c.muted, faint: c.faint, text: c.text }[tone] ?? c.muted;
}

// Severity (auditor reports): critical / high / medium / low / other -> tone name.
export const SEVERITY_TONE = { critical: "err", high: "warn", medium: "info", low: "ok" };
export const severityTone = (s) => SEVERITY_TONE[String(s ?? "").toLowerCase()] ?? "muted";

// Level (logs): ERROR / FATAL red, WARN amber, INFO neutral-info, the rest faint.
export const LEVEL_TONE = { FATAL: "err", ERROR: "err", WARN: "warn", INFO: "info", DEBUG: "muted", TRACE: "faint" };
export const levelTone = (l) => LEVEL_TONE[String(l ?? "").toUpperCase()] ?? "faint";

// ---- specs (pure) ------------------------------------------------------------------------------------------------

// chip variants: neutral (1px line, muted), accent (crimson border: the active / important one), quiet (faint: finished things), ok / warn / err / info (their own border), solid (filled).
export function chipSpec(c, variant = "neutral") {
  switch (variant) {
    case "accent": return { border: c.accent, text: c.accent, bg: tint(c.accent, "14") };
    case "ok": return { border: tint(c.ok, "99"), text: c.ok, bg: tint(c.ok, "14") };
    case "warn": return { border: tint(c.warn, "99"), text: c.warn, bg: tint(c.warn, "14") };
    case "err": return { border: tint(c.err, "99"), text: c.err, bg: tint(c.err, "14") };
    case "info": return { border: tint(c.info, "99"), text: c.info, bg: null };
    case "quiet": return { border: c.line, text: c.faint, bg: null };
    case "solid": return { border: c.accent, text: c.onAccent, bg: c.accent };
    default: return { border: c.lineStrong, text: c.muted, bg: null };
  }
}

// button variants: default (1px line-strong, muted), primary (crimson fill), danger (hover red), ghost (no border until hover).
export function buttonSpec(c, variant = "default") {
  switch (variant) {
    case "primary": return { border: c.accent, text: c.onAccent, bg: c.accent, weight: 600 };
    case "danger": return { border: c.lineStrong, text: c.text, bg: null, weight: 400, hoverBorder: c.err, hoverText: c.err };
    case "ghost": return { border: "#00000000", text: c.muted, bg: null, weight: 400, hoverBorder: c.lineStrong, hoverText: c.text };
    default: return { border: c.lineStrong, text: c.text, bg: null, weight: 400, hoverBorder: c.accent, hoverText: c.text };
  }
}

// badge variants (status): the tone border, a faint tint behind, the tone text.
export function badgeSpec(c, tone = "ok") {
  const color = toneColor(c, tone);
  return { border: tint(color, "aa"), text: color, bg: tint(color, "18") };
}

// the width of a bar's fill: 0..100 (NaN / null -> 0).
export function pctOf(p) {
  const n = Number(p);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
}

// `d/t` of a plan as a percentage (0 when there is no total).
export const ratio = (done, total) => (Number(total) > 0 ? pctOf((100 * Number(done)) / Number(total)) : 0);

// ---- atoms -------------------------------------------------------------------------------------------------------

// An 8px status dot. tone: ok (green) · accent (crimson, active) · warn (amber, pending) · err · info · muted. `ring`: an unfilled ring (idle).
export function statusDot(c, tone = "muted", { ring = false, size = DOT } = {}) {
  const color = toneColor(c, tone);
  const el = div().size(size).flex_none().rounded(size / 2);
  return ring ? el.border(1.5).border_color(color) : el.bg(color);
}

// A number in a rounded pill (`2`, `11`): the count after a section title or a tab label.
export function countPill(c, n, { tone = "muted", id = null } = {}) {
  const color = toneColor(c, tone);
  let el = div().flex_none().min_w(22).h(S.pillH).px(6).rounded(0).bg(c.raised).border(1).border_color(c.line).text_center().font_family(c.mono).font_weight(600).text_size(S.small).line_height("16px").text_color(color);
  if (id) el = el.id(id);
  return el.child(String(n));
}

// A 1px rounded-full chip, mono text. variant: neutral | accent | ok | warn | err | info | solid. `onRemove` adds a × (the removable filter chip).
export function chip(c, text, { variant = "neutral", id = null, tip = null, onClick = null, onRemove = null, mono = true, max = 180 } = {}) {
  const s = chipSpec(c, variant);
  let el = h_flex().flex_none().h(S.chipH).max_w(max).px(S.chipPx).gap(4).items_center().rounded(0).border(1).border_color(s.border).text_size(12).line_height("16px").whitespace_nowrap().text_color(s.text);
  if (mono) el = el.font_family(c.mono);
  if (s.bg) el = el.bg(s.bg);
  if (id) el = el.id(id);
  if (tip) el = el.tooltip(tip);
  if (onClick) el = el.cursor_pointer().hover((x) => x.bg(c.selected)).on_click(onClick);
  el = el.child(div().min_w(0).truncate().child(String(text)));
  if (onRemove) el = el.child(div().id(`${id ?? "chip"}-x`).flex_none().px(3).rounded(0).cursor_pointer().text_size(S.body).line_height("16px").text_color(c.muted).hover((x) => x.text_color(c.text).bg(c.selected)).tooltip("Quitar el filtro").on_click(onRemove).child("×"));
  return el;
}

// A status badge (`Running`, `Detenido`): tone border + tint + text, 600.
export function badge(c, text, { tone = "ok", id = null, tip = null } = {}) {
  const s = badgeSpec(c, tone);
  let el = div().flex_none().h(S.chipH).px(8).flex().items_center().rounded(0).border(1).border_color(s.border).bg(s.bg).text_size(12).line_height("16px").font_weight(600).whitespace_nowrap().text_color(s.text);
  if (id) el = el.id(id);
  if (tip) el = el.tooltip(tip);
  return el.child(String(text));
}

// A 1px rounded-md button, 6px / 12px padding. variant: default | primary | danger | ghost. `small`: 4px / 9px for a tight row.
// `iconOnly`: just the icon (a square-ish button, the label should be in `tip`).
export function button(c, id, label, { variant = "default", onClick = null, tip = null, icon = null, small = false, disabled = false, iconOnly = false } = {}) {
  const s = buttonSpec(c, variant);
  let el = h_flex().id(id).flex_none().h(S.btnH).gap(6).items_center().rounded(0).border(1).border_color(s.border).text_size(S.label).line_height("18px").font_weight(s.weight).whitespace_nowrap().text_color(disabled ? c.faint : s.text);
  el = small ? el.px(8) : el.px(S.btnPx);
  if (iconOnly && icon) el = el.px(0).w(S.btnH + 8).justify_center();
  if (s.bg) el = el.bg(s.bg);
  if (!disabled) {
    el = el.cursor_pointer();
    if (variant === "primary") el = el.hover((x) => x.border_color(c.text));
    else el = el.hover((x) => x.border_color(s.hoverBorder).text_color(s.hoverText).bg(c.surface));
  }
  if (tip) el = el.tooltip(tip);
  if (icon) el = el.child(svg(icon).size(14).flex_none());
  if (!(iconOnly && icon)) el = el.child(String(label));
  if (onClick && !disabled) el = el.on_click(onClick);
  return el;
}

// A 4px rounded bar on a dark track. pct 0..100 (null: an indeterminate 35 % fill, nothing animates). tone: accent (crimson) | ok | warn | err | info.
export function progress(c, pct, { tone = "accent", id = null, tip = null } = {}) {
  const known = pct !== null && pct !== undefined;
  let el = div().h(S.bar).flex_1().min_w(40).rounded(0).bg(c.raised).overflow_hidden();
  if (id) el = el.id(id);
  if (tip) el = el.tooltip(tip);
  return el.child(div().h_full().w(`${known ? pctOf(pct) : 35}%`).rounded(0).bg(known ? toneColor(c, tone) : c.faint));
}

// `Todos | BE | FE`: a segmented control; the active segment has the crimson border. `segment` is one segment (the caller adds .on_click),
// `segmentGroup` the rounded frame around them, `segmented` both with an `onPick(id, e, cx)`. items: [{ id, label, tip? }]; `active`: the id.
export function segment(c, id, it, on) {
  let el = div().id(`${id}-${it.id}`).px(10).h(S.btnH - 2).flex().items_center().rounded(0).border(1).border_color(on ? c.accent : "#00000000").cursor_pointer().text_size(12).line_height("16px")
    .text_color(on ? c.text : c.muted).when(on, (x) => x.bg(c.selected).font_weight(600)).hover((x) => x.text_color(c.text));
  if (it.tip) el = el.tooltip(it.tip);
  return el.child(it.label);
}

export function segmentGroup(c, id, segments) {
  return h_flex().id(id).flex_none().p(2).gap(2).rounded(0).border(1).border_color(c.line).bg(c.surface).children(segments);
}

export function segmented(c, id, items, active, onPick) {
  return segmentGroup(c, id, items.map((it) => segment(c, id, it, it.id === active).on_click((e, cx) => onPick(it.id, e, cx))));
}

// `Ctrl+K`: the keycap of the footer.
export const keycap = (c, text) => div().flex_none().h(S.chipH).px(6).flex().items_center().rounded(0).border(1).border_color(c.lineStrong).font_family(c.mono).text_size(12).line_height("16px").text_color(c.muted).child(text);

// T35 (S31): an empty or error state as Desktop draws it: a title (h2 13 / 600) and a note saying why (body 12.5, muted), plus an optional action
// (a kit button: { id, label, onClick, tip }). tone "err" / "warn" colours only the title, never a raw red block. Pure drawing.
export function emptyState(c, id, { title, note: why = "", tone = null, action = null, px = PAD_X } = {}) {
  return v_flex().id(id).flex_none().min_w(0).px(px).py(12).gap(4)
    .child(div().min_w(0).text_size(S.h2).line_height(S.lhH2).font_weight(600).text_color(tone ? toneColor(c, tone) : c.text).child(String(title ?? "")))
    .when(Boolean(why), (el) => el.child(div().min_w(0).text_size(S.body).line_height(S.lhBody).text_color(c.muted).child(String(why))))
    .when(Boolean(action?.label), (el) => el.child(h_flex().mt(6).child(button(c, `${id}-act`, action.label, { small: true, tip: action.tip ?? null, onClick: action.onClick ?? null }))));
}

// An empty / hint line: muted 12px, comfortable padding. tone: a tone name.
export function note(c, text, { tone = null, px = PAD_X } = {}) {
  return div().flex_none().min_w(0).px(px).py(8).text_size(S.body).line_height(S.lhBody).text_color(tone ? toneColor(c, tone) : c.muted).child(text);
}

// ---- layout ------------------------------------------------------------------------------------------------------

// The tab header: `<Tab> · <Proyecto>` (15px semibold) with chips / pills (`extra`) and the bordered ↻ button on the right.
export function header(c, id, title, { tip = "Volver a leer", onRefresh = null, extra = null, refreshLabel = "↻", tipTitle = null } = {}) {
  let el = h_flex().id(id).flex_none().h(HEADER_H).px(PAD_X).gap(10).items_center().border_b(1).border_color(c.line)
    .child(div().flex_1().min_w(48).truncate().font_weight(600).text_size(S.title).line_height("24px").text_color(c.text).tooltip(tipTitle ?? "").child(title));
  if (extra) el = el.child(div().flex_shrink(1).min_w(0).overflow_hidden().child(extra)); // responsive (L45): chips / buttons give way, the ↻ never leaves
  if (onRefresh) {
    el = el.child(div().id(`${id}-refresh`).flex_none().min_w(S.btnH + 4).h(S.btnH + 4).px(refreshLabel === "↻" ? 0 : 10).flex().items_center().justify_center().rounded(0).border(1).border_color(c.lineStrong).font_family(SYM).text_size(15).text_color(c.muted).cursor_pointer()
      .hover((s) => s.border_color(c.accent).text_color(c.text).bg(c.surface)).tooltip(tip).on_click(onRefresh).child(refreshLabel));
  }
  return el;
}

// A section head: UPPERCASE letter-spaced title, a rounded count pill, a right-hand summary (or any element). With `onToggle` it is a folding row with a chevron.
export function section(c, id, title, { count = null, tone = "muted", open = null, onToggle = null, right = null, sub = null, px = PAD_X, mt = S.gapSection } = {}) {
  let el = h_flex().id(id).w_full().min_w(0).h(SECTION_H).px(px).mt(mt).gap(8).items_center().flex_none();
  if (onToggle) el = el.cursor_pointer().hover((s) => s.bg(c.surface)).on_click(onToggle);
  if (open !== null && onToggle) el = el.child(svg(ICON(open ? "chev-d" : "chev-r")).size(12).flex_none().text_color(c.muted));
  el = el.child(div().flex_none().font_family(c.mono).font_weight(600).text_size(S.head).line_height(S.lhHead).text_color(c.muted).whitespace_nowrap().child(spaced(title)));
  if (count !== null && count !== undefined) el = el.child(countPill(c, count, { tone }));
  if (sub) el = el.child(div().flex_1().min_w(0).truncate().font_family(c.mono).text_size(S.small).text_color(c.faint).child(sub));
  else el = el.child(div().flex_1().min_w(0));
  if (right !== null && right !== undefined) el = el.child(typeof right === "string" ? div().flex_none().max_w(220).truncate().text_size(S.label).text_color(c.muted).child(right) : right);
  return el;
}

// A list row: 30px tall, 14px of side padding, hover. Add the children with .child(). `onClick` makes it pressable; `selected` draws the crimson left edge.
export function row(c, id, { onClick = null, selected = false, h = ROW_H, px = PAD_X, pl = null, border = false, tip = null, gap = 8 } = {}) {
  let el = h_flex().id(id).w_full().min_w(0).min_h(h).px(px).gap(gap).items_center().flex_none();
  if (pl !== null) el = el.pl(pl);
  if (border) el = el.border_b(1).border_color(c.line);
  if (selected) el = el.bg(c.selected);
  if (onClick) el = el.cursor_pointer().hover((s) => s.bg(c.surface)).on_click(onClick);
  if (tip) el = el.tooltip(tip);
  return el;
}

// T29 (S27): a long list builds its first `max` rows and a «Ver más (n)» row; «Ver menos» folds it again. Not a lazy list (list / uniform_list /
// v_virtual_list): those must be the scroll container themselves and their item renderer cannot register handlers, while these rows have several click
// targets and share the tab's one scroll with their sections. Pure: nothing is dropped from the model, `hidden` counts the rest.
export const LIST_SHOWN = 20;
export function capRows(rows, { all = false, max = LIST_SHOWN } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const shown = all || list.length <= max ? list : list.slice(0, max);
  return { shown, hidden: list.length - shown.length, total: list.length, capped: list.length > max };
}

// The «Ver más (n)» / «Ver menos» row of a capped list (the look of Cambios' COMMITS `Ver más`).
export function moreRow(c, id, { hidden = 0, all = false, pl = PAD_X, onClick = null, tip = null } = {}) {
  return row(c, id, { h: S.subRowH, pl, tip, onClick })
    .child(div().font_family(c.mono).text_size(S.head).text_color(c.accent).child(all ? "Ver menos" : `Ver más (${hidden})`));
}

// A bordered card (server block, job, agent): rounded-lg, surface background; `accent` borders it crimson (the selected / active one).
export function card(c, id, { accent = false, selected = false, mx = PAD_X, p = 14, gap = 8 } = {}) {
  let el = v_flex().id(id).flex_none().min_w(0).mx(mx).p(p).gap(gap).rounded(0).border(1).border_color(accent ? c.accent : c.line).bg(selected ? c.selected : c.surface);
  return el;
}

// +x −y, right aligned (mono; green / red).
export function diffCounts(c, added, deleted) {
  return h_flex().flex_none().gap(6).font_family(c.mono).text_size(S.label).line_height(S.lhLabel)
    .when(added !== null && added !== undefined, (el) => el.child(div().text_color(c.ok).child(`+${added ?? 0}`)))
    .when(deleted !== null && deleted !== undefined, (el) => el.child(div().text_color(c.err).child(`−${deleted ?? 0}`)));
}

// A table: a header row (small, faint, letter-spaced), rows separated by 1px lines. cols: [{ label, w?, align? }] (no w: it takes the rest);
// rows: [{ id, cells: [string | { text, color?, mono?, bold?, tip? } | element] }].
export function table(c, id, cols, rows, { px = PAD_X } = {}) {
  const cell = (col, v, k) => {
    if (v && typeof v === "object" && typeof v.child === "function") return v; // an element
    const o = v && typeof v === "object" ? v : { text: v };
    let el = div().min_w(0).text_size(S.body).line_height("18px").text_color(o.color ?? c.text);
    el = col.w ? el.w(col.w).flex_none() : el.flex_1();
    if (col.align === "right") el = el.text_right();
    if (o.mono) el = el.font_family(c.mono);
    if (o.bold) el = el.font_weight(600);
    if (o.tip) el = el.tooltip(o.tip);
    return el.child(String(o.text ?? ""));
  };
  const head = h_flex().id(`${id}-head`).flex_none().min_w(0).px(px).h(30).gap(8).items_center().border_b(1).border_color(c.line)
    .children(cols.map((col) => {
      let el = div().min_w(0).truncate().font_family(c.mono).font_weight(600).text_size(S.small).line_height("14px").text_color(c.faint).child(spaced(col.label));
      el = col.w ? el.w(col.w).flex_none() : el.flex_1();
      return col.align === "right" ? el.text_right() : el;
    }));
  return v_flex().id(id).flex_none().min_w(0).child(head)
    .children(rows.map((r, i) => h_flex().id(r.id ?? `${id}-r${i}`).flex_none().min_w(0).px(px).py(8).gap(8).items_start().border_b(1).border_color(c.line)
      .children(r.cells.map((v, k) => cell(cols[k] ?? {}, v, k)))));
}

// The shell of a tab: the header, a scrolling body, optional footer rows. `body` / `foot` may contain null (skipped).
export function shell(c, id, head, body, foot = []) {
  return v_flex().id(id).flex_1().min_h(0)
    .children([].concat(head).filter(Boolean))
    .child(v_flex().id(`${id}-scroll`).flex_1().min_h(0).pb(S.gapSection).overflow_y_scrollbar().children(body.filter(Boolean)))
    .children(foot.filter(Boolean));
}

// A one-line footer note inside the shell (the muted explanation under the list).
export function footnote(c, text, { tone = null } = {}) {
  return div().flex_none().px(PAD_X).py(8).border_t(1).border_color(c.line).text_size(12).line_height("16px").text_color(tone ? toneColor(c, tone) : c.muted).child(text);
}
