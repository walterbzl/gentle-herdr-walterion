// The Gentle Shell rose: the brand rose vector acting out each agent status.
// All motion is native (`loop`): no timer redraws the mod. C37: the animated scene only plays for 10 s after
// a status change (main.js decides); the rest of the time `flowerStage` draws the static POSES below (no loops). The rose asset is
// `mods/flujo-agent-cards/gentle-logo-rosa.svg` (cropped to 806x1052 viewBox).

import { div, image } from "gpui-kit";

/** @typedef {import("gpui-kit").Color} Color */
/** @typedef {import("gpui-kit").Element} Element */
/** @typedef {import("gpui-shell").LoopPolicy} LoopPolicy */
/** @typedef {Record<string, Color | undefined>} ThemeColors */

export const STAGE = 64;

/** @type {Color} */
const ROSE = "#f0447a";

// The rose on the stage: 200x261 source. Halo anchor = the center of the bloom
// head mapped into the drawn box (not the 64px square center, not the alpha
// centroid: that sits on the stem and pinned the disc half above the stage).
const ROSE_SRC_W = 200, ROSE_SRC_H = 261;
const ROSE_W = 40, ROSE_H = 52;
const roseLeft = (STAGE - ROSE_W) / 2, roseTop = 6;
const HALO_CX = roseLeft + (99.5 / ROSE_SRC_W) * ROSE_W;
const HALO_CY = roseTop + (68 / ROSE_SRC_H) * ROSE_H + 3; // +3: the mist reads best just under the bloom
// The halo needs air: a 64px stage with a full-bleed rose shows no rim, so the
// rose is drawn at 40x52 and the halo may reach d=50 around the bloom head.

/**
 * Append a hex alpha suffix while preserving the `Color` template literal type.
 * @param {Color | undefined} color
 * @param {string} alpha
 * @returns {Color}
 */
const withAlpha = (color, alpha) => /** @type {Color} */ (`${color ?? ROSE}${alpha}`);

/**
 * An element at a fixed spot in the stage.
 * @param {Element} el
 * @param {number} x
 * @param {number} y
 */
const at = (el, x, y) => el.absolute().left(x).top(y);

/**
 * Soft halo on the bloom: pinned with static `left`/`top` at the midpoint of
 * [a, b] so the center stays true around (HALO_CX, HALO_CY) without needing a
 * `left`/`top` loop (which stays at 0,0 until the first tick). Two discs out of
 * phase (outer grows while inner shrinks) read as one continuous breathing mist.
 * @param {Color} tint
 * @param {number} d1
 * @param {number} d2
 * @param {number} period
 * @param {number} [opacity]
 */
function halo(tint, d1, d2, period, opacity = 0.14) {
  /**
   * @param {number} a
   * @param {number} b
   * @param {number} opFrom
   * @param {number} opTo
   * @param {number} p
   */
  const disc = (a, b, opFrom, opTo, p) => {
    const mid = (a + b) / 2;
    const r = Math.max(a, b) / 2;
    return at(
      div()
        .w(mid)
        .h(mid)
        .rounded(r)
        .bg(tint)
        .loop("width", { from: a, to: b, period: p })
        .loop("height", { from: a, to: b, period: p })
        .loop("opacity", { from: opFrom, to: opTo, period: p }),
      HALO_CX - mid / 2,
      HALO_CY - mid / 2,
    );
  };
  const w1 = d1 * 1.2, w2 = d2 * 1.2;
  const c1 = d1 * 0.78, c2 = d2 * 0.78;
  return div()
    .absolute()
    .left(0).top(0).w(STAGE).h(STAGE)
    .children([
      disc(w1, w2, opacity * 0.5, opacity, period),
      disc(c2, c1, opacity * 1.35, opacity * 0.65, Math.round(period * 0.85)),
    ]);
}

/**
 * The rose image, lifted by the status motion (`motion`: a `top` loop).
 * Drawn 3px below the top of the stage, matching the halo's +3 anchor offset.
 * @param {LoopPolicy | null} motion
 */
function rose(motion) {
  const r = at(image("mods/flujo-agent-cards/gentle-logo-rosa.svg").w(ROSE_W).h(ROSE_H), roseLeft, roseTop + 3);
  const g = div().absolute().left(0).w(STAGE).h(STAGE).children([r]);
  return motion ? g.loop("top", motion) : g.top(0);
}

/**
 * Keeps a breathing halo on the bloom while the rose bobs in the same wrapper.
 * @param {Element} el
 * @param {LoopPolicy | null} motion
 */
const withBob = (el, motion) =>
  motion
    ? div().absolute().left(0).w(STAGE).h(STAGE).children([el]).loop("top", motion)
    : el;

/**
 * C36 item 1: a halo with no motion of its own (two static discs). The calm scenes (idle, done, waiting) let their
 * one bobbing wrapper carry it, so the stage costs a couple of native loops instead of a dozen.
 * @param {Color} tint
 * @param {number} d
 * @param {number} [opacity]
 */
function haloStill(tint, d, opacity = 0.12) {
  const disc = (size, op) => at(div().w(size).h(size).rounded(size / 2).bg(tint).opacity(op), HALO_CX - size / 2, HALO_CY - size / 2);
  return div().absolute().left(0).top(0).w(STAGE).h(STAGE).children([disc(d * 1.2, opacity * 0.75), disc(d * 0.78, opacity)]);
}

/**
 * C36 item 1: halo and rose in ONE wrapper with ONE `top` loop (the calm scenes' single bob).
 * @param {Element[]} els
 * @param {LoopPolicy} motion
 */
const bobGroup = (els, motion) => div().absolute().left(0).w(STAGE).h(STAGE).children(els).loop("top", motion);

/**
 * A rising pollen/spark particle that drifts vertically and pulses in opacity.
 * @param {Color} color
 * @param {number} x
 * @param {number} size
 * @param {number} fromY
 * @param {number} toY
 * @param {number} period
 * @param {number} [maxOp]
 */
const spark = (color, x, size, fromY, toY, period, maxOp = 0.85) =>
  div()
    .absolute()
    .left(x)
    .w(size)
    .h(size)
    .rounded(size / 2)
    .bg(color)
    .loop("top", { from: fromY, to: toY, period })
    .loop("opacity", { from: 0.1, to: maxOp, period: Math.round(period / 2) });

/**
 * C36 item 1: the calm scenes' "z": rises and fades with two slow loops (no sway loop).
 * @param {ThemeColors} t
 * @param {number} x
 * @param {number} size
 * @param {number} period
 * @param {number} from
 * @param {number} to
 */
const zzzSlow = (t, x, size, period, from, to) =>
  div()
    .absolute()
    .left(x)
    .text_size(size)
    .font_bold()
    .text_color(t.muted ?? ROSE)
    .loop("top", { from, to, period, easing: "linear" })
    .child(div().loop("opacity", { from: 0, to: 0.9, period: Math.round(period / 2) }).child("z"));

/**
 * A "z" that rises, sways slightly, and fades.
 * @param {ThemeColors} t
 * @param {number} x
 * @param {number} size
 * @param {number} period
 * @param {number} from
 * @param {number} to
 */
const zzz = (t, x, size, period, from, to) =>
  div()
    .absolute()
    .left(x)
    .text_size(size)
    .font_bold()
    .text_color(t.muted ?? ROSE)
    .loop("top", { from, to, period, easing: "linear" })
    .loop("left", { from: x - 1, to: x + 1.5, period: Math.round(period * 0.6) })
    .child(div().loop("opacity", { from: 0, to: 0.9, period: Math.round(period / 2) }).child("z"));

/**
 * The ground line every scene stands on, optionally breathing in opacity with the scene.
 * @param {ThemeColors} _t
 * @param {Color} color
 * @param {number} [period]
 * @param {number} [minOp]
 * @param {number} [maxOp]
 */
const ground = (_t, color, period = 0, minOp = 0.4, maxOp = 0.75) => {
  const bar = at(div().w(48).h(2.5).rounded(1).bg(withAlpha(color, "88")), 8, 58);
  return period ? bar.loop("opacity", { from: minOp, to: maxOp, period }) : bar;
};

/**
 * Working: the rose bobs gently, its halo breathes, and glowing pollen sparks rise around it.
 * @param {ThemeColors} t
 */
function working(t) {
  const c = t.working ?? ROSE;
  /** @type {LoopPolicy} */
  const bob = { from: -1, to: 1.5, period: 900 };
  return [
    withBob(halo(c, 34, 44, 1800, 0.15), bob),
    ground(t, c, 900, 0.45, 0.8),
    spark(c, 11, 3, 42, 16, 1700, 0.75),
    spark(ROSE, 50, 2.5, 38, 12, 1350, 0.8),
    spark(c, 16, 2, 26, 8, 2100, 0.65),
    rose(bob),
  ];
}

/**
 * Sleeping: a slow deep breath, a dim halo, and three drifting "z".
 * @param {ThemeColors} t
 */
function idle(t) {
  const c = t.idle ?? t.dim ?? ROSE;
  // C36 item 1: ~5x slower than before (3200 -> 16000 ms), one bob loop, a still halo and ground, two z's.
  /** @type {LoopPolicy} */
  const bob = { from: 0, to: 2.2, period: 16000 };
  return [
    ground(t, c),
    bobGroup([haloStill(c, 40, 0.1), rose(null)], bob),
    zzzSlow(t, 47, 9, 12000, 16, 4),
    zzzSlow(t, 52, 11, 15000, 10, -4),
  ];
}

/**
 * Needs you: fast dual-disc alert pulse, centered horizontal shake, and side alert sparks.
 * @param {ThemeColors} t
 */
function blocked(t) {
  const c = t.blocked ?? ROSE;
  /** @type {LoopPolicy} */
  const shake = { from: -1.5, to: 1.5, period: 240, easing: "linear" };
  return [
    halo(c, 40, 52, 520, 0.28),
    ground(t, c, 520, 0.5, 0.95),
    spark(c, 9, 3.5, 28, 18, 520, 0.9),
    spark(c, 51, 3.5, 26, 16, 620, 0.9),
    rose(null).loop("left", shake),
  ];
}

/**
 * Done: the rose jumps in celebration while bright sparks float up around the wide bloom.
 * @param {ThemeColors} t
 */
function done(t) {
  const c = t.done ?? ROSE;
  // C36 item 1: a gentler, ~4x slower hop (750 -> 3200 ms), one bob loop, still halo and ground, two sparks.
  /** @type {LoopPolicy} */
  const bob = { from: 0, to: -4.5, period: 3200 };
  return [
    ground(t, c),
    bobGroup([haloStill(c, 44, 0.17), rose(null)], bob),
    spark(c, 10, 3, 36, 10, 5200, 0.85),
    spark(c, 51, 3, 34, 8, 6400, 0.85),
  ];
}

/**
 * Waiting: the rose sways gently while a dew drop falls onto the bloom and a soft ripple breathes below.
 * @param {ThemeColors} t
 */
function waiting(t) {
  const c = t.waiting ?? t.dim ?? ROSE;
  // C36 item 1: ~4x slower (2400 -> 10000 ms), one bob loop for halo + rose, no sway loop, still ground, a slow drop.
  /** @type {LoopPolicy} */
  const bob = { from: -0.5, to: 1, period: 10000 };
  const dropX = Math.round(HALO_CX) - 2;
  return [
    ground(t, c),
    bobGroup([haloStill(c, 40, 0.12), rose(null)], bob),
    at(
      div()
        .w(4)
        .h(6)
        .rounded(2)
        .bg(c)
        .loop("top", { from: 2, to: roseTop + 8, period: 8000, easing: "ease-in" })
        .loop("opacity", { from: 0.15, to: 0.95, period: 4000 }),
      dropX,
      0,
    ),
  ];
}

/** @type {Record<string, (t: ThemeColors) => Element[]>} */
const SCENES = { working, idle, blocked, done, waiting };

// ---- C37: static poses. The same composition as each scene at rest (halo, ground, rose, sparks, z, drop),
// with fixed values (the middle of each loop range) and no `.loop`: they cost nothing once painted.

/**
 * Two still discs on the bloom, at the middle of the breathing range of `halo(d1, d2)`.
 * @param {Color} tint
 * @param {number} d1
 * @param {number} d2
 * @param {number} opacity
 */
function haloPose(tint, d1, d2, opacity) {
  const disc = (size, op) => at(div().w(size).h(size).rounded(size / 2).bg(tint).opacity(op), HALO_CX - size / 2, HALO_CY - size / 2);
  const outer = ((d1 + d2) / 2) * 1.2, inner = ((d1 + d2) / 2) * 0.78;
  return div().absolute().left(0).top(0).w(STAGE).h(STAGE).children([disc(outer, opacity * 0.75), disc(inner, opacity)]);
}

/**
 * A still pollen spark.
 * @param {Color} color
 * @param {number} x
 * @param {number} size
 * @param {number} y
 * @param {number} op
 */
const sparkPose = (color, x, size, y, op) => at(div().w(size).h(size).rounded(size / 2).bg(color).opacity(op), x, y);

/**
 * A still "z".
 * @param {ThemeColors} t
 * @param {number} x
 * @param {number} y
 * @param {number} size
 * @param {number} op
 */
const zPose = (t, x, y, size, op) =>
  at(div().text_size(size).font_bold().text_color(t.muted ?? ROSE).opacity(op).child("z"), x, y);

/** @param {ThemeColors} t */
function workingPose(t) {
  const c = t.working ?? ROSE;
  return [
    haloPose(c, 34, 44, 0.15),
    ground(t, c),
    sparkPose(c, 11, 3, 29, 0.45),
    sparkPose(ROSE, 50, 2.5, 25, 0.5),
    sparkPose(c, 16, 2, 17, 0.4),
    rose(null),
  ];
}

/** @param {ThemeColors} t */
function idlePose(t) {
  const c = t.idle ?? t.dim ?? ROSE;
  return [ground(t, c), haloPose(c, 40, 40, 0.1), rose(null), zPose(t, 47, 10, 9, 0.5), zPose(t, 52, 3, 11, 0.5)];
}

/** @param {ThemeColors} t */
function blockedPose(t) {
  const c = t.blocked ?? ROSE;
  return [
    haloPose(c, 40, 52, 0.28),
    ground(t, c),
    sparkPose(c, 9, 3.5, 23, 0.5),
    sparkPose(c, 51, 3.5, 21, 0.5),
    rose(null),
  ];
}

/** @param {ThemeColors} t */
function donePose(t) {
  const c = t.done ?? ROSE;
  return [ground(t, c), haloPose(c, 44, 44, 0.17), rose(null), sparkPose(c, 10, 3, 23, 0.5), sparkPose(c, 51, 3, 21, 0.5)];
}

/** @param {ThemeColors} t */
function waitingPose(t) {
  const c = t.waiting ?? t.dim ?? ROSE;
  return [ground(t, c), haloPose(c, 40, 40, 0.12), rose(null), at(div().w(4).h(6).rounded(2).bg(c).opacity(0.55), Math.round(HALO_CX) - 2, 4)];
}

/** @type {Record<string, (t: ThemeColors) => Element[]>} */
const POSES = { working: workingPose, idle: idlePose, blocked: blockedPose, done: donePose, waiting: waitingPose };

/**
 * The 64px stage of one card: the tint of the status behind, the rose in front. `animated` plays the status
 * scene (native loops); otherwise the static pose of that status is drawn (C37, no loops).
 * @param {ThemeColors} t
 * @param {string} status
 * @param {boolean} [animated]
 */
export function flowerStage(t, status, animated = true) {
  const tint = t[status] ?? ROSE;
  const scene = (animated ? SCENES : POSES)[status] ?? (animated ? idle : idlePose);
  return div()
    .relative()
    .flex_none()
    .w(STAGE)
    .h(STAGE)
    .rounded(10)
    .bg(withAlpha(tint, "1f"))
    .overflow_hidden()
    .children(scene({ ...t, idle: t.idle, waiting: t.waiting }).filter(Boolean));
}
