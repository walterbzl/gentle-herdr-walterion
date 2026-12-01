// flujo-agent-cards: the status a rose shows, derived from the SINGLE Gentle Shell session (gentle-unico T1 / S2). Pure: no
// Herdr imports, so `node --test flujo/tests/cards/` loads it.
//
// The card used Herdr's own status from agents(): its terminal heuristic says idle / done as soon as the session's turn
// ends, even while background subagents or jobs run. The session's snapshot (docs/desktop-feed.md, the same one the tab bar
// and the sidebar read through snapshot.js) knows: `activity.state` / `agents` / `jobs`. So:
//   blocked  Herdr says blocked, or the snapshot asks the person something;
//   working  Herdr says working, or the session's turn runs, or any background subagent / job runs;
//   idle/done  nothing runs: Herdr's own word (done = finished and unseen).
// A mod cannot import another mod's snapshot.js (and a copy would have to be listed in wiring.test.mjs A-M5), so the two small
// rules it needs (liveOf = snapshot.js liveState, matchFeed) are mirrored here; flujo/tests/cards/live.test.mjs compares liveOf
// with the real liveState so they cannot drift.

/** How long calm (idle / done) must hold before a rose that was working goes calm (ms): shorter than the 10 s pulse. */
export const CALM_MS = 4000;

const positive = (n) => Number.isInteger(n) && n > 0;
const active = (s) => s === "working" || s === "blocked";

// The machine a Herdr address lives on: "vps/t7" -> "vps"; a bare id ("t7") is this computer's (null).
const machineOf = (address) => {
  const m = /^([^/]+)\/./.exec(typeof address === "string" ? address : "");
  return m ? m[1] : null;
};

/**
 * The snapshot of the session running in `terminal` (an entry of terminals()), or null: the terminal's own pid or foreground
 * process is the publisher or one of its ancestors; a Herdr pane id the publisher saw also matches; nearest process wins.
 * A terminal on another machine never matches (its pids are that machine's).
 * @param {{ address?: string; id?: string; pane?: string; pane_id?: string; pid?: number; foreground?: { pid?: number } } | null | undefined} terminal
 * @param {any[]} feeds
 */
export function matchFeed(terminal, feeds) {
  if (!terminal || machineOf(terminal.address)) return null;
  const pids = [terminal.pid, terminal.foreground?.pid].filter(positive);
  const ids = [terminal.address, terminal.id, terminal.pane, terminal.pane_id].filter((v) => typeof v === "string" && v);
  let best = null;
  let bestRank = Infinity;
  for (const feed of feeds ?? []) {
    const id = feed?.identity;
    if (!id) continue;
    const chain = [id.pid, id.ppid, ...(Array.isArray(id.ancestors) ? id.ancestors : [])].filter(positive);
    let rank = chain.findIndex((pid) => pids.includes(pid));
    if (rank < 0 && id.herdr?.paneId && ids.includes(id.herdr.paneId)) rank = chain.length;
    if (rank >= 0 && rank < bestRank) { best = feed; bestRank = rank; }
  }
  return best;
}

/**
 * The session's live state, as snapshot.js liveState says it: blocked | working | waiting (turn ended, background work runs) | idle.
 * @param {any} feed
 * @returns {{ status: "blocked" | "working" | "waiting" | "idle"; agents: number; jobs: number }}
 */
export function liveOf(feed) {
  const a = feed?.activity ?? {};
  const agents = Number.isInteger(a.agents) ? a.agents : Number(feed?.agents?.active) || 0;
  const jobs = Number.isInteger(a.jobs) ? a.jobs : Array.isArray(feed?.jobs?.running) ? feed.jobs.running.length : 0;
  if (feed?.pendingQuestion || a.state === "blocked") return { status: "blocked", agents, jobs };
  if (a.state === "working" || a.streaming) return { status: "working", agents, jobs };
  if (a.state === "waiting" || agents > 0 || jobs > 0) return { status: "waiting", agents, jobs };
  return { status: "idle", agents, jobs };
}

/**
 * The status the rose shows now, before the anti-flicker hold (settle).
 * @param {string | undefined} herdr Herdr's status of the agent (blocked | working | done | idle)
 * @param {any} feed the session's snapshot, or null/undefined when there is none
 * @returns {string}
 */
export function roseStatus(herdr, feed) {
  const live = feed ? liveOf(feed) : null;
  if (herdr === "blocked" || live?.status === "blocked") return "blocked";
  if (herdr === "working" || live?.status === "working" || live?.status === "waiting") return "working";
  return herdr ?? "idle";
}

/**
 * The rose status of one agent of agents(): its session's snapshot is found through its terminal.
 * @param {{ address: string; status?: string }} agent
 * @param {any[]} terminals terminals()
 * @param {any[]} feeds the published snapshots
 * @param {Map<string, any>} [byAddress] T27 (S27): terminals() indexed by address, built once per render (no find per agent)
 */
export function cardStatus(agent, terminals, feeds, byAddress) {
  const terminal = (byAddress ? byAddress.get(agent.address) : (terminals ?? []).find((t) => t?.address === agent.address)) ?? null;
  return roseStatus(agent.status, terminal ? matchFeed(terminal, feeds) : null);
}

/**
 * Anti-flicker: working / blocked show at once; calm (idle / done) shows only after it held CALM_MS, so a session that flips
 * working -> idle -> working in a second keeps one rose state (and one pulse). `since` is when the current calm spell began.
 * @param {{ shown: string; raw: string; since: number } | undefined} prev
 * @param {string} raw what the rose would show now (cardStatus)
 * @param {number} now
 * @param {number} [hold]
 * @returns {{ shown: string; raw: string; since: number }}
 */
export function settle(prev, raw, now, hold = CALM_MS) {
  if (!prev) return { shown: raw, raw, since: now };
  const since = active(raw) || active(prev.raw) ? now : prev.since;
  const shown = !active(raw) && active(prev.shown) && now - since < hold ? prev.shown : raw;
  return { shown, raw, since };
}

/**
 * Milliseconds until a held calm state flips (>= 1), or null when nothing is held: the card re-renders then.
 * @param {{ shown: string; raw: string; since: number } | undefined} entry
 * @param {number} now
 * @param {number} [hold]
 */
export function settleWake(entry, now, hold = CALM_MS) {
  if (!entry || entry.shown === entry.raw || active(entry.raw)) return null;
  return Math.max(1, entry.since + hold - now);
}
