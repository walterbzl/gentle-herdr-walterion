// flujo-agent-cards: pure pulse logic (flujo-agentes S34, contract C37). No Herdr imports, so
// `node --test flujo/tests/cards/` can load it.
//
// A card (or group) flower animates its status scene for PULSE_MS after its status changes (and on
// first appearance); after that it renders a static pose. An entry is `{ s: status, at: ms }`:
// `at` is when the status last changed (or when the card first appeared).

/** How long the animated scene plays after a status change (ms). */
export const PULSE_MS = 10000;

/**
 * The entry after seeing `status` at `now`: the same entry when the status did not change,
 * else a new one that starts a pulse (first appearance included).
 * @param {{ s: string; at: number } | undefined} prev
 * @param {string} status
 * @param {number} now
 * @returns {{ s: string; at: number }}
 */
export function observe(prev, status, now) {
  return prev && prev.s === status ? prev : { s: status, at: now };
}

/**
 * Whether the animated scene shows at `now`: only while now - at < PULSE_MS.
 * @param {{ s: string; at: number } | undefined} entry
 * @param {number} now
 * @param {number} [pulse]
 */
export function isPulsing(entry, now, pulse = PULSE_MS) {
  return entry !== undefined && now - entry.at < pulse;
}

/**
 * Milliseconds until the earliest pulse among `entries` ends (>= 1), or null when none pulses
 * (so nothing needs to be scheduled).
 * @param {Iterable<{ s: string; at: number } | undefined>} entries
 * @param {number} now
 * @param {number} [pulse]
 * @returns {number | null}
 */
export function nextWake(entries, now, pulse = PULSE_MS) {
  let wake = null;
  for (const e of entries) {
    if (!isPulsing(e, now, pulse)) continue;
    const left = Math.max(1, (e?.at ?? 0) + pulse - now);
    if (wake === null || left < wake) wake = left;
  }
  return wake;
}

/**
 * Keep only the entries whose key is in `live`, so cards that went away do not pile up.
 * @param {Record<string, { s: string; at: number }>} entries
 * @param {Set<string>} live
 */
export function prune(entries, live) {
  for (const k of Object.keys(entries)) if (!live.has(k)) delete entries[k];
}
