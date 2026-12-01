// flujo-agent-cards: pure logic of the PROJECT cards (gentle-unico T1 follow-up, S1 + S12). No Herdr imports, so
// `node --test flujo/tests/cards/` loads it.
//
// The sidebar shows ONE card for each project: the sessions whose project root (project.js, C30: never a space's own
// folder) is the same are one group card (header = project name + "N sesiones" + the aggregated state, one compact row
// for each session). A project with one session keeps the simple card; a session with no project (home `~`) is always
// single. There is no role logic (the old ORQ / BE / FE group lives in respaldos/flujo-3-terminales/).

import { normPath, leaf } from "./project.js";

/** Urgency of a state inside a group: blocked wins, then working (own turn, background subagents or jobs), then done, then idle. */
const RANK = { blocked: 4, working: 3, done: 2, idle: 1 };

/**
 * The state a group shows: the most urgent of the states of its sessions (already derived by live.js and held by its calm
 * spell) and of their sub-agents. "idle" for none.
 * @param {(string | null | undefined)[]} statuses
 * @returns {string}
 */
export function aggregateStatus(statuses) {
  let best = "idle";
  for (const s of statuses) if (s && (RANK[s] ?? 0) > (RANK[best] ?? 0)) best = s;
  return best;
}

/**
 * The title of a session's card (T23 / S23). The host names a space after the folder its session runs in («main» for
 * `Proyecto/main`); when that name is just a folder of the session's path BELOW the resolved project (the worktree, or a
 * sub-folder of it), the card shows the PROJECT (the root's leaf). A name the person chose, a space with no resolved project and a
 * plain repo called main (root = cwd) keep the space name.
 * @param {{ spaceName?: string | null; cwd?: string | null; root?: string | null }} o
 * @returns {string}
 */
export function cardName({ spaceName, cwd, root }) {
  const name = String(spaceName ?? "");
  if (!name || !root || !cwd) return name;
  const want = name.trim().toLowerCase();
  const r = normPath(root);
  let c = normPath(cwd);
  if (c === r || !c.startsWith(`${r}/`)) return name;
  for (; c.length > r.length; c = c.slice(0, c.lastIndexOf("/"))) if (c.slice(c.lastIndexOf("/") + 1) === want) return leaf(root) || name;
  return name;
}

/** @param {number} n */
export const sessionsText = (n) => `${n} sesiones`;

/** @param {string | null | undefined} s */
const clean = (s) => (s ?? "").replace(/^\u03c0\s*[-\u2013\u2014]\s*/u, "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

// A title tells something when it is not a path, a prompt, or just the program's own name.
/** @param {string} text @param {{ program?: { name?: string; key?: string } | null }} a */
function telling(text, a) {
  if (!text) return false;
  if (/^[~/]|^[A-Za-z]:\\/.test(text) || text.includes("@")) return false;
  const low = text.toLowerCase();
  return low !== (a.program?.name ?? "").toLowerCase() && low !== (a.program?.key ?? "").toLowerCase();
}

/**
 * The name of a session row: its pane name, its terminal title (Gentle Shell writes "π - <session name>") or its tab name,
 * without the " · <project>" tail when that tail is the project itself; the terminal address when none tells anything.
 * @param {{ address: string; title?: string | null; pane_name?: string | null; tab_name?: string | null; program?: { name?: string; key?: string } | null }} a
 * @param {string} project
 * @returns {string}
 */
export function sessionLabel(a, project) {
  const tail = new RegExp(`\\s*[\\u00b7\\u2022]\\s*${String(project ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "iu");
  for (const candidate of [a.pane_name, a.title, a.tab_name]) {
    const text = clean(candidate);
    const label = project ? text.replace(tail, "").trim() || text : text;
    if (telling(label, a)) return label;
  }
  return a.address;
}

/**
 * Turn the (already sorted) agent list into cards: the agents of one project root are ONE group at the place of the first of
 * them; any other agent (alone in its project, or with no project) stays a single card.
 * @template {{ address: string; status: string; pinned?: boolean; focused?: boolean; title?: string | null; pane_name?: string | null; tab_name?: string | null; program?: any }} A
 * @param {A[]} list
 * @param {(a: A) => string} rootOf the project root of an agent, "" for none (home, unknown, another machine)
 * @param {(address: string) => number | undefined} changedAt
 * @param {(a: A) => { status: string }[]} [subsOf] the sub-agents of an agent
 * @returns {({ kind: "single"; agent: A } | { kind: "group"; key: string; root: string; name: string; count: number; status: string; since: number | undefined; pinned: boolean; focused: boolean; lead: A; rows: { agent: A; label: string; subs: any[] }[] })[]}
 */
export function groupByProject(list, rootOf, changedAt, subsOf = () => []) {
  /** @type {Map<string, A[]>} */
  const byRoot = new Map();
  /** @type {Map<A, string>} */
  const keyOf = new Map();
  for (const a of list) {
    const root = String(rootOf(a) ?? "");
    const key = normPath(root);
    if (!key) continue;
    keyOf.set(a, key);
    byRoot.set(key, [...(byRoot.get(key) ?? []), a]);
  }
  const seen = new Set();
  return list.flatMap((a) => {
    const key = keyOf.get(a);
    const members = key ? byRoot.get(key) ?? [] : [];
    if (!key || members.length < 2) return [{ kind: /** @type {const} */ ("single"), agent: a }];
    if (seen.has(key)) return [];
    seen.add(key);
    const root = String(rootOf(a));
    const name = leaf(root) || root;
    const subs = new Map(members.map((m) => [m, subsOf(m) ?? []]));
    const times = members.map((m) => changedAt(m.address)).filter((n) => typeof n === "number");
    const status = aggregateStatus(members.flatMap((m) => [m.status, ...(subs.get(m) ?? []).map((s) => s.status)]));
    return [{
      kind: /** @type {const} */ ("group"),
      key: `project:${key}`,
      root,
      name,
      count: members.length,
      status,
      since: times.length ? Math.max(...times) : undefined,
      pinned: members.some((m) => m.pinned),
      focused: members.some((m) => m.focused),
      lead: members.find((m) => m.focused) ?? members[0],
      rows: members.map((m) => ({ agent: m, label: sessionLabel(m, name), subs: subs.get(m) ?? [] })),
    }];
  });
}
