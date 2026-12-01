// flujo-agent-cards: the rows of a project card (gentle-unico T37, S32; design chosen on screen L106). Pure: no Herdr
// imports, so `node --test flujo/tests/cards/` loads it.
//
//   ┌─ ✿ Pedido · 3 terminales ─────────── ● Working ┐
//   │  ❁ Pedido      ⎇ feat/filtros         ● Working │
//   │  ❁ main        ⎇ main                 ○ Sleeping│
//   │  ✳ Pestaña 5   ⎇ main                 ○ Sleeping│
//   └────────────────────────────────────────────────┘
//
// One row per terminal: the program icon (mustache = Gentle Shell, Claude = Claude Code, pi otherwise), the name of the Herdr
// TAB that holds it (the same text the tab bar shows: es-tabs/main.js name()), ⎇ the branch / worktree of its cwd (gitbranch.js)
// and the static state mark + word. The rows of one tab stay together, in tab order (spaces in order, tabs in order).

import { groupByProject, aggregateStatus, sessionLabel } from "./projectgroup.js";
import { normPath, leaf } from "./project.js";

/**
 * T37 (S32): ONE card per project, whatever the number of its terminals. projectgroup.js groupByProject (a byte-identical copy in
 * es-spaces, so it is not changed here) makes a group from 2 sessions; a project with ONE session comes back single and is turned
 * here into a group of one with the same shape (same key, name, state rule and row label). A session with no project (home
 * `~`, another machine, root pending) stays single.
 * @template {{ address: string; status: string; pinned?: boolean; focused?: boolean; title?: string | null; pane_name?: string | null; tab_name?: string | null; program?: any }} A
 * @param {A[]} list
 * @param {(a: A) => string} rootOf
 * @param {(address: string) => number | undefined} changedAt
 * @param {(a: A) => { status: string }[]} [subsOf]
 */
export function projectCards(list, rootOf, changedAt, subsOf = () => []) {
  return groupByProject(list, rootOf, changedAt, subsOf).map((e) => {
    if (e.kind !== "single") return e;
    const a = e.agent;
    const root = String(rootOf(a) ?? "");
    const key = normPath(root);
    if (!key) return e;
    const name = leaf(root) || root;
    const subs = subsOf(a) ?? [];
    const at = changedAt(a.address);
    return {
      kind: /** @type {const} */ ("group"),
      key: `project:${key}`,
      root,
      name,
      count: 1,
      status: aggregateStatus([a.status, ...subs.map((s) => s.status)]),
      since: typeof at === "number" ? at : undefined,
      pinned: Boolean(a.pinned),
      focused: Boolean(a.focused),
      lead: a,
      rows: [{ agent: a, label: sessionLabel(a, name), subs }],
    };
  });
}

/** The icon file of each program kind (mods/flujo-agent-cards/…). */
export const ICONS = { gentle: "gentle.svg", claude: "claude.svg", pi: "pi.svg" };

/** @param {number} n */
export const terminalsText = (n) => `${n} ${n === 1 ? "terminal" : "terminales"}`;

/** es-tabs snapshot.js isGentle: the apps a Gentle Shell session reports. */
const GENTLE_APPS = new Set(["gentle-shell", "pi"]);
/** @param {unknown} v */
export const isGentleApp = (v) => typeof v === "string" && GENTLE_APPS.has(v);

/**
 * The icon kind of a terminal: "claude" for Claude Code, "gentle" (mustache) for Gentle Shell / pi, "pi" for anything else.
 * @param {{ app?: string | null; program?: { key?: string; name?: string } | null } | null | undefined} a
 * @returns {"gentle" | "claude" | "pi"}
 */
export function programKind(a) {
  const id = `${a?.program?.key ?? ""} ${a?.program?.name ?? ""} ${a?.app ?? ""}`.toLowerCase();
  if (id.includes("claude")) return "claude";
  if (id.includes("gentle") || /(^|\s)pi(\s|$)/.test(id)) return "gentle";
  return "pi";
}

/** es-tabs tokens.js sessionTitle: a terminal title without pi's "π - " prefix. @param {string | null | undefined} title */
export const sessionTitle = (title) => String(title ?? "").replace(/^\s*π\s*[-–—·:]?\s*/u, "").trim();

/**
 * The name of a Herdr tab exactly as the tab bar writes it (es-tabs/main.js name()): the Gentle Shell session name of its
 * agent, else the name someone gave the tab (or any non-numeric one), else the Gentle agent's title, «Gentle Shell», or
 * «Pestaña N» for a tab nobody named. Never the space name, never a bare «5».
 * @param {{ tab: { name?: string; named?: boolean } | null | undefined; sessionName?: string | null; gentle?: { title?: string | null } | null }} o
 * @returns {string}
 */
export function tabLabel({ tab, sessionName, gentle }) {
  if (sessionName) return String(sessionName);
  const name = String(tab?.name ?? "");
  if (!name) return sessionTitle(gentle?.title) || (gentle ? "Gentle Shell" : "");
  if (tab?.named || !/^\d+$/.test(name)) return name;
  return sessionTitle(gentle?.title) || (gentle ? "Gentle Shell" : `Pestaña ${name}`);
}

/**
 * The rows of one project card, ready to draw: each row gets its icon kind, tab label and branch label; the rows of one tab
 * are adjacent and the tabs follow the tab order; inside a tab, the pane order (a status change never reorders the rows).
 * @template {{ agent: { address: string; tab?: string; pane?: string; app?: string | null; program?: any }; subs: any[] }} R
 * @param {R[]} rows
 * @param {{ tabLabelOf: (tabId: string | undefined, agent: R["agent"]) => string; tabOrder: (tabId: string | undefined) => number; paneOrder?: (pane: string | undefined) => number; branchOf: (agent: R["agent"]) => string }} o
 * @returns {(R & { kind: "gentle" | "claude" | "pi"; tabName: string; branch: string })[]}
 */
export function terminalRows(rows, { tabLabelOf, tabOrder, paneOrder = () => 0, branchOf }) {
  const far = Number.MAX_SAFE_INTEGER;
  const rank = (/** @type {number} */ n) => (Number.isFinite(n) && n >= 0 ? n : far);
  return rows
    .map((r, i) => ({ r, i, tab: rank(tabOrder(r.agent.tab)), pane: rank(paneOrder(r.agent.pane)) }))
    .sort((x, y) => x.tab - y.tab || String(x.r.agent.tab ?? "").localeCompare(String(y.r.agent.tab ?? "")) || x.pane - y.pane || x.i - y.i)
    .map(({ r }) => ({ ...r, kind: programKind(r.agent), tabName: tabLabelOf(r.agent.tab, r.agent) || r.agent.address, branch: branchOf(r.agent) ?? "" }));
}
