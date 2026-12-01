// flujo-agent-cards: the static status marks (T33, S31). Like Gentle Shell Desktop's stateDot
// (mods/gentle-tokens/tokens.js): nothing animates while an agent works, a dot and its word say the state. Any native
// animation (.frames / .spin / .loop) redraws the whole window every frame while it is drawn (herdr/PERF.md), so the
// «Working…» pill, the sub-agent spinner and the pulsing rail dot are gone. Only the rose pulses (flower.js, pulse.js).
// Pure builders on `div` only, so `node --test flujo/tests/cards/` can load them with a stub.

import { div } from "gpui-kit";

/** @typedef {import("gpui-kit").Color} Color */
/** @typedef {Record<string, Color | undefined>} ThemeColors */

/** The word of each status in the pill (no cycling dots). */
/** @type {Record<string, string>} */
export const LABEL = { working: "Working", idle: "Sleeping", blocked: "Needs you", done: "Done" };

/**
 * @param {string | undefined} c
 * @returns {Color}
 */
const asColor = (c) => /** @type {Color} */ (c ?? "#888888");

/**
 * The status dot of the pill and of a sub-agent row: idle is a ring in its colour; every other state is a dot filled
 * in the state colour (working = the info tone, blocked = warn). Static.
 * @param {ThemeColors} t
 * @param {string} status
 * @param {number} [size]
 */
export function statusDot(t, status, size = 7) {
  const el = div().size(size).flex_none().rounded(4);
  if (status === "idle") return el.border(1.5).border_color(asColor(t.idle ?? t.dim));
  return el.bg(asColor(t[status] ?? t.dim));
}

/**
 * The rail dot: filled in the state colour; blocked is a ring in the warn (blocked) colour so it stands out without
 * pulsing. Static.
 * @param {ThemeColors} t
 * @param {string} status
 */
export function railDot(t, status) {
  const el = div().size(8).flex_none().rounded(4);
  if (status === "blocked") return el.border(1.5).border_color(asColor(t.blocked ?? t.dim));
  return el.bg(asColor(t[status] ?? t.dim));
}
