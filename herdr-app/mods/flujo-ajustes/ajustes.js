// flujo-ajustes: size settings the Herdr Settings screen leaves tied together (app zoom, terminal text, interface text).
// PURE logic (no host imports; tested in flujo/tests/ajustes): ranges, clamping, %<->size mapping, the three controls'
// patches and the settings.json merge. The view is ./main.js.
//
// What Herdr offers (AGENTS.md "The person: settings.json", probed live):
//  - `zoom` (0.5..3, global, live): scales EVERYTHING (terminals, panels, mods). One value for the whole app.
//  - `font_size` (px at zoom 1, live): the terminals' text (also the Files preview and the Changes diff).
//    A layout root's own `font_size` wins over it. This IS the terminal-only size; there is no per-terminal zoom.
//  - `terminal_line_height` (0.8..2, live): row height multiplier of the terminals.
//  - There is NO setting for the interface text size: `ui_font_size` in `herdr-app status` is derived (13 px x zoom) and
//    a `ui_font_size` key in settings.json is ignored (probed). So "interface size" is zoom with the terminal's
//    on-screen size held constant: font_size is rescaled to compensate (changeInterface).
// Effective px on screen = size x zoom.

export const BASE_FONT = 14; // Herdr's default terminal font size (px at zoom 1): the 100 % of the terminal control
export const UI_BASE_PX = 13; // the panels' text at zoom 1 (`ui_font_size` of herdr-app status = 13 x zoom)

// min / max / step / default per settings.json key. null in a patch deletes the key (= Herdr's default).
export const RANGE = {
  zoom: { min: 0.5, max: 3, step: 0.05, def: 1 },
  font_size: { min: 8, max: 32, step: 0.5, def: BASE_FONT },
  terminal_line_height: { min: 0.8, max: 2, step: 0.1, def: 1 },
};
export const KEYS = Object.keys(RANGE);

export const round = (n, d = 2) => { const k = 10 ** d; return Math.round(n * k) / k; };
export const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

// A usable value for `key`: not a number -> its default; clamped to its range; two decimals.
export function normalize(key, value) {
  const r = RANGE[key];
  const n = typeof value === "number" && Number.isFinite(value) ? value : r.def;
  return round(clamp(n, r.min, r.max));
}

// B-L3: the value as the file has it (a number as it is, two decimals; anything else -> default), NOT clamped: what the
// panel shows for an out-of-range value, with a note (rangeNote), instead of silently snapping it.
export function shown(key, value) {
  const n = typeof value === "number" && Number.isFinite(value) ? value : RANGE[key].def;
  return round(n);
}

// The next grid value above (dir > 0) or below (dir < 0), clamped. Off-grid values snap to the grid first. A value
// already beyond the limit in the direction asked stays as it is (no silent snap: the control then says "ya está en el máximo").
export function stepped(key, value, dir) {
  const r = RANGE[key];
  const raw = shown(key, value);
  if ((dir > 0 && raw >= r.max) || (dir < 0 && raw <= r.min)) return raw;
  const v = normalize(key, value);
  const q = v / r.step;
  const k = dir > 0 ? Math.floor(q + 1e-9) + 1 : Math.ceil(q - 1e-9) - 1;
  return normalize(key, k * r.step);
}

// The three values the panel works on, from a parsed settings.json (missing / garbage -> defaults; out-of-range numbers kept, B-L3).
export function stateFrom(person) {
  const p = person && typeof person === "object" && !Array.isArray(person) ? person : {};
  return { zoom: shown("zoom", p.zoom), font_size: shown("font_size", p.font_size), terminal_line_height: shown("terminal_line_height", p.terminal_line_height) };
}

// B-L3: the state's keys whose value lies outside Herdr's range: [{ key, value, min, max }].
export function outOfRange(state) {
  return KEYS.filter((k) => state[k] < RANGE[k].min || state[k] > RANGE[k].max).map((k) => ({ key: k, value: state[k], min: RANGE[k].min, max: RANGE[k].max }));
}
const KEY_LABEL = { zoom: "el zoom", font_size: "el tamaño de la terminal", terminal_line_height: "el interlineado" };
// One line for the panel about out-of-range values ("" when everything is in range).
export function rangeNote(state) {
  const o = outOfRange(state);
  if (!o.length) return "";
  return "settings.json tiene " + o.map((x) => `${KEY_LABEL[x.key]} en ${num(x.value)} (fuera de ${num(x.min)}–${num(x.max)})`).join(" y ") + ": se muestra tal cual; Herdr lo limita al aplicarlo.";
}

// ---- Display mappings -------------------------------------------------------------------------
export const zoomPercent = (zoom) => Math.round(shown("zoom", zoom) * 100);
export const terminalPercent = (font) => Math.round((shown("font_size", font) / BASE_FONT) * 100);
export const fontFromPercent = (pct) => normalize("font_size", (Number(pct) / 100) * BASE_FONT);
export const terminalPx = (font, zoom) => round(shown("font_size", font) * shown("zoom", zoom), 1); // on screen
export const interfacePx = (zoom) => round(UI_BASE_PX * shown("zoom", zoom), 1); // on screen (status ui_font_size)
export const lineHeightPercent = (v) => Math.round(shown("terminal_line_height", v) * 100);
// 11.7 -> "11,7", 12 -> "12"
export const num = (n) => String(round(n, 1)).replace(".", ",");

// ---- Controls: each returns { patch } (keys to write; null deletes) or { patch: null, reason } (nothing to do) ----------
const none = (reason) => ({ patch: null, reason });

export function changeZoom(state, dir) {
  const z = stepped("zoom", state.zoom, dir);
  return z === state.zoom ? none(dir > 0 ? "Ya está en el máximo (300 %)" : "Ya está en el mínimo (50 %)") : { patch: { zoom: z } };
}
export function resetZoom(state) {
  return state.zoom === 1 ? none("Ya está al 100 %") : { patch: { zoom: 1 } };
}

export function changeTerminal(state, dir) {
  const f = stepped("font_size", state.font_size, dir);
  return f === state.font_size ? none(dir > 0 ? "Ya está en el máximo (32 px)" : "Ya está en el mínimo (8 px)") : { patch: { font_size: f } };
}
export function resetTerminal(state) {
  return state.font_size === BASE_FONT ? none("Ya está en el valor de Herdr (14 px)") : { patch: { font_size: null } };
}

export function changeLine(state, dir) {
  const v = stepped("terminal_line_height", state.terminal_line_height, dir);
  return v === state.terminal_line_height ? none(dir > 0 ? "Ya está en el máximo (200 %)" : "Ya está en el mínimo (80 %)") : { patch: { terminal_line_height: v } };
}
export function resetLine(state) {
  return state.terminal_line_height === 1 ? none("Ya está al 100 %") : { patch: { terminal_line_height: null } };
}

// Interface = zoom with the terminal held still: font_size is rescaled so size x zoom (the terminal's px on screen) stays.
// Refused when the compensated font_size would leave 8..32 px.
// B-L3: the compensation is computed from a BASE (the terminal's on-screen px, size x zoom) and not from the previous,
// already rounded font_size, so a run of clicks does not drift. `base` is the one the last interface click returned; it is
// used only while the current font_size is still what that base gives at the current zoom (no other change in between),
// otherwise the base is the current size x zoom. The result carries `base` for the next click.
function interfaceTo(state, zoom, base) {
  const keep = Number.isFinite(base) && Math.abs(round(base / state.zoom) - state.font_size) < 0.006;
  const px = keep ? base : state.font_size * state.zoom;
  const raw = px / zoom;
  const r = RANGE.font_size;
  if (raw < r.min - 0.005 || raw > r.max + 0.005)
    return none(`La terminal quedaría fuera de ${r.min}–${r.max} px: usa «Tamaño de la terminal» o «Zoom de la app»`);
  return { patch: { zoom, font_size: normalize("font_size", raw) }, base: px };
}
export function changeInterface(state, dir, base) {
  const z = stepped("zoom", state.zoom, dir);
  if (z === state.zoom) return none(dir > 0 ? "Ya está en el máximo (300 %)" : "Ya está en el mínimo (50 %)");
  return interfaceTo(state, z, base);
}
export function resetInterface(state, base) {
  return state.zoom === 1 ? none("Ya está al 100 %") : interfaceTo(state, 1, base);
}

// Keys of `patch` that differ from what the app really runs with (a layout's own `font_size` / line height wins over
// settings.json). `composed` = host settings() (B-L2: what the app RUNS with = the layout's own look where it sets one, else
// settings.json's value, else Herdr's default; the host clamps line height to 0.8..2). The state holds the file's value
// (two decimals, not clamped), so a key is overridden only when the running value matches neither the file's value nor its
// clamped one; tolerance 0.01 covers the 32-bit floats (1.1 -> 1.1000000238) and the two-decimal rounding of the state.
export function overridden(state, composed) {
  const c = composed && typeof composed === "object" ? composed : {};
  const near = (a, b) => Math.abs(a - b) <= 0.01;
  return ["font_size", "terminal_line_height"].filter((k) => typeof c[k] === "number" && !near(c[k], state[k]) && !near(c[k], clamp(state[k], RANGE[k].min, RANGE[k].max)));
}

// B-L1: a UTF-8 BOM (Windows editors) is not part of the JSON.
export const stripBom = (raw) => String(raw ?? "").replace(/^﻿/, "");

// ---- settings.json merge ----------------------------------------------------------------------
// raw: the file's text (null / empty = no file yet). Writes only the keys of `patch` (null deletes), everything else in
// the file is kept as parsed. Returns { text } or { error }. Never touches a file that does not parse or is not an object.
export function applyPatch(raw, patch) {
  let obj = {};
  if (raw !== null && raw !== undefined && String(raw).trim() !== "") {
    try { obj = JSON.parse(stripBom(raw)); } catch { return { error: "settings.json no es JSON válido: corrígelo primero" }; }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { error: "settings.json no es un objeto: corrígelo primero" };
  const next = { ...obj };
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (!KEYS.includes(k)) continue; // only the size keys are ours
    if (v === null) delete next[k];
    else next[k] = normalize(k, v);
  }
  return { text: JSON.stringify(next, null, 2) + "\n" };
}

// The parsed object of a settings.json text ({} when missing or broken).
export function parseSettings(raw) {
  try { const o = JSON.parse(stripBom(raw)); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; } catch { return {}; }
}
