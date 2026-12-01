// Flujo Agent Cards: a fork of Gentle Agent Cards (the agents list as cards, each with the Gentle Shell
// rose that acts out the agent's status).
// gentle-unico (T1): S1 the grouped ORQ/BE/FE card is gone (respaldos/flujo-3-terminales/group.js).
// T1 follow-up (S1, S12): cards group BY PROJECT: the sessions of one project root (project.js, C30) are ONE group card
// (project name, "N sesiones", aggregated state, one compact row for each session, click focuses its pane); a project with
// one session keeps the simple card; sessions with no project (home) stay single. Pure rules: ./projectgroup.js, ./roots.js.
// S2 the rose shows the SINGLE session's state, not Herdr's terminal heuristic alone: it is working while the session or any
// of its background subagents / jobs run, calm when idle, and a calm spell must hold ~4 s before it shows (no flicker).
// The pure rules live in ./live.js (tested); the snapshots come from the shared key the es-status leader publishes.
// T37 (S32, design L106): EVERY project is one card (rose + project name + «N terminales» + state) with one row per terminal of
// that project across all tabs / spaces: program icon (mustache Gentle Shell, Claude, pi) + the Herdr TAB name (as the tab bar
// writes it) + ⎇ branch / worktree of its cwd + the static mark and word; the rows of one tab together, in tab order. The home
// `~` session (no project) keeps its single card. Pure rules: ./terminalrows.js, ./gitbranch.js (branch cached by cwd, 20 s).

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, panes, spaces, run, theme, layout, setAgentOrder, nextCommand, shared, setShared,
  openOverlay, readTextFile, appHome, home } from "herdr";
import { flowerStage } from "./flower.js";
import { cardStatus, settle, settleWake, matchFeed } from "./live.js";
import { groupByProject, cardName } from "./projectgroup.js";
import { projectCards, terminalRows, terminalsText, tabLabel, isGentleApp, ICONS } from "./terminalrows.js";
import { BranchCache } from "./gitbranch.js";
import { AgentRoots } from "./roots.js";
import { projectIo } from "./projectio.js";
import { observe, isPulsing, nextWake, prune } from "./pulse.js";
// T33 (S31): static status marks (dot + word), no .frames / .spin / .loop on the cards; only the rose pulses.
import { LABEL, statusDot, railDot } from "./marks.js";

/** @typedef {import("gpui-kit").AsyncContext} AsyncContext */
/** @typedef {import("gpui-kit").Color} Color */
/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("gpui-kit").Element} Element */
/** @typedef {import("herdr").PaneInfo} PaneInfo */
/** @typedef {import("herdr").Program} Program */
/** @typedef {import("herdr").TabInfo} TabInfo */
/** @typedef {Record<string, Color | undefined>} ThemeColors */
/** @typedef {{ id?: string; size?: { px?: number }; children?: LayoutNode[] }} LayoutNode */
/** @typedef {{ address: string; status: string; space_name?: string; focused?: boolean; program?: Program | null; demo?: boolean; pinned?: boolean; machine?: string | null; tab?: string; pane?: string; title?: string; app?: string | null; seq?: number }} CardAgent */
/** @typedef {{ t: Record<string, any>; status: string; depth: number; last: boolean }} SubRow */
/** @typedef {{ name: string; detail: string | null }} CardInfo */
/** @typedef {{ a: CardAgent; info: CardInfo; subs: SubRow[] }} CardEntry */

/**
 * Cast a dynamic theme color or hex concatenation to `Color`.
 * @param {string | undefined} c
 * @returns {Color}
 */
const asColor = (c) => /** @type {Color} */ (c ?? "#888888");

// The Gentle Shell snapshots the es-status leader publishes (snapshot.js FEEDS_KEY / FEEDS_DIGEST_KEY): the session's own
// state, with its background subagents and jobs. A read is cached until the published digest changes.
const KEY_FEEDS = "gentle-shell.feeds";
const KEY_FEEDS_DIGEST = "gentle-shell.feeds.digest";

// The mods-hub setting "Needs you first": the agents that need you go to the top,
// and the other cards go to the bottom of the panel, under a line.
const KEY_NEEDS_YOU = "flujo-agent-cards.needsYouFirst";
const needsYouFirst = () => shared(KEY_NEEDS_YOU) === true;
// True when the person turned a kit mod off in the mods-hub: tab-namer off, the cards show no pencil;
// kanban off, no duplicate button.
/** @param {string} name */
const modOff = (name) => { const v = shared("herdr-mods.disabled"); return Array.isArray(v) && v.includes(name); };
const namerOff = () => modOff("tab-namer");
const kanbanOff = () => modOff("kanban");

/**
 * @param {LayoutNode | null | undefined} node
 * @param {string} id
 * @returns {LayoutNode | null}
 */
function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar rail goes by its width, as in the shipped `agents` mod.
const narrow = () => (find(/** @type {LayoutNode | null} */ (layout()), "sidebar")?.size?.px ?? Infinity) < 160;

// An agent on another machine has the address "<machine>/<terminal>" (the demo gives `machine`).
/** @param {CardAgent} a */
const machineOf = (a) => a.machine ?? (a.address.includes("/") ? a.address.split("/")[0] : null);
// The color of the machine chip: one hue that no agent status uses.
/** @param {ThemeColors} t */
const remoteColor = (t) => asColor(t.ansi5 || t.accent);

/** @type {Record<string, number>} */
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };

/** @param {string | null | undefined} s */
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

// The pane that names a tab: its first agent, else its focused terminal, else its first terminal.
/** @param {PaneInfo[]} all */
function leadPanes(all) {
  /** @type {Map<string, PaneInfo>} */
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

// A tab nobody named takes the agent's own title when the title tells something.
/**
 * @param {TabInfo} tab
 * @param {PaneInfo | undefined} l
 */
function tabTitle(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  const telling = live && live !== prog && !/^[~/]|^[A-Za-z]:\\/.test(live) && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}

/** @param {number} ms */
function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

/**
 * @param {Program | null | undefined} p
 * @param {number} size
 * @param {Color} color
 */
// Brand logos for the agents of the flujo: Gentle Shell (Pi) and Claude Code replace Herdr's generic icon.
function brandProgram(p, app) {
  const id = `${p?.key ?? ""} ${p?.name ?? ""} ${app ?? ""}`.toLowerCase();
  if (id.includes("claude")) return { ...(p ?? {}), icon: "mods/flujo-agent-cards/claude.svg", tint: false };
  if (id.includes("gentle") || /(^|\s)pi(\s|$)/.test(id)) return { ...(p ?? {}), icon: "mods/flujo-agent-cards/gentle.svg", tint: true, accent: true };
  return p;
}

function icon(p, size, color, app) {
  p = brandProgram(p, app);
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(p.accent ? asColor(theme().accent) : color) : image(p.icon).w(size).h(size).flex_none();
}

// T45 (S31): the section header in Spanish, like the rest of the sidebar: «Agentes», «N activos · total» («1 activo»), Demo, and the empty state.
export function agentsHeader(busy, total, demo) {
  const n = Number(busy) || 0;
  return {
    title: "Agentes",
    count: demo ? "Demo" : total ? `${n} ${n === 1 ? "activo" : "activos"} · ${total}` : "",
    empty: "Aún no hay agentes. Aparecen aquí cuando informan su estado.",
  };
}

export default class FlujoAgentCards extends View {
  /**
   * @param {import("gpui-shell").Props | undefined} _props
   * @param {AsyncContext} cx
   */
  init(_props, cx) {
    // When each agent last changed its status (ms). Done and idle count as one.
    /** @type {Record<string, { s: string; at: number }>} */
    this.changed = {};
    // C37: per card / group (key = address or `group:<tab>`), the status its flower last showed and when it
    // changed (first appearance included). The animated scene plays while now - at < PULSE_MS.
    /** @type {Record<string, { s: string; at: number }>} */
    this.pulses = {};
    // The one pending re-render that ends the earliest pulse: { at: ms, task }.
    /** @type {{ at: number; task: { cancel(): void } } | null} */
    this.wake = null;
    // S2: per agent, what its rose would show (raw), what it shows (shown, held while calm is short) and when calm began.
    /** @type {Record<string, { shown: string; raw: string; since: number }>} */
    this.settled = {};
    /** @type {{ digest: unknown; feeds: any[] }} */
    this.feedCache = { digest: undefined, feeds: [] };
    /** @type {AgentRoots | null} */
    this.rootsOf = null;
    // T37 (S32): the ⎇ branch of each terminal's cwd, probed in the background (≤ once per 20 s per cwd), never in render.
    /** @type {BranchCache | null} */
    this.branchesOf = null;
    /** @type {(string | null | undefined)[]} */
    this.branchCwds = [];
    // The terminal row under the pointer (its rename / duplicate buttons show); the card keeps its own `hovered`.
    /** @type {string | null} */
    this.hoveredRow = null;
    /** @type {boolean} */
    this.demo = false;
    /** @type {Set<string>} */
    this.demoPins = new Set(["demo-3"]);
    // Cards whose sub-agents are folded.
    /** @type {Set<string>} */
    this.folded = new Set();
    /** @type {string | null} */
    this.hovered = null;
    // The pencil of a card opens the tab-namer dialog, when that mod is installed. The duplicate
    // button opens the duplicate menu of the kanban mod, when that mod is installed.
    /** @type {boolean} */
    this.namer = false;
    /** @type {boolean} */
    this.kanban = false;
    /** @param {string} mod */
    const installed = async (mod) => { try { return Boolean(await readTextFile(`${appHome()}/mods/${mod}/mod.json`)); } catch { return false; } };
    /** @param {AsyncContext} cx */
    const findNamer = (cx) => cx.spawn(async (cx) => {
      const [hasNamer, hasKanban] = [await installed("tab-namer"), await installed("kanban")];
      if (hasNamer !== this.namer || hasKanban !== this.kanban) { this.namer = hasNamer; this.kanban = hasKanban; cx.notify(); }
    });
    findNamer(cx);
    cx.timer.every(60000, (cx) => findNamer(cx));
    // T27 (S27): the minute tick redraws only when a shown duration text ("3m" -> "4m") would change (render records them).
    /** @type {number[]} */
    this.sinceShown = [];
    this.durationsShown = "";
    cx.timer.every(30000, (cx) => { if (this.durationsText(Date.now()) !== this.durationsShown) cx.notify(); });
    // T37: a branch switched in a terminal shows within 20 s even when nothing else redraws (notify only on a real change).
    cx.timer.every(20000, (cx) => { if (this.branchCwds.length) this.branches().request(this.branchCwds, () => cx.notify()); });
    // `herdr-app do flujo-agent-cards.demo` shows one example card for each status.
    // `flujo-agent-cards.needs-you` turns "Needs you first" on or off.
    cx.spawn(async () => {
      for (;;) {
        const c = await nextCommand();
        if (c === "demo") this.demo = !this.demo;
        if (c === "needs-you") setShared(KEY_NEEDS_YOU, !needsYouFirst());
        cx.notify();
      }
    });
  }

  /**
   * @param {number} now
   * @returns {CardEntry[]}
   */
  demoCards(now) {
    /** @param {number} m */
    const ago = (m) => now - m * 60000;
    /** @type {[string, string, string, number][]} */
    const rows = [
      ["blocked", "api-server", "Approve: run migrations?", 3],
      ["done", "web-app", "Fix the login redirect", 12],
      ["working", "herdr-mods", "Gentle agent cards", 1],
      ["idle", "docs", "Release notes", 95],
    ];
    return rows.map(([status, space, tab, m], i) => {
      const address = `demo-${i}`;
      /** @type {CardAgent} */
      const a = { address, status, space_name: space, focused: i === 2, program: null, demo: true, pinned: this.demoPins.has(address), machine: i === 0 ? "build-box" : null };
      this.changed[a.address] = { s: status, at: ago(m) };
      /**
       * @param {number} n
       * @param {string} name
       * @param {string} st
       * @param {number} depth
       * @param {boolean} last
       * @returns {SubRow}
       */
      const kid = (n, name, st, depth, last) => ({ t: { address: `${address}-${n}`, name }, status: st, depth, last });
      const subs = i === 2
        ? [kid(1, "explore: find the panel", "working", 0, false), kid(2, "review: check the diff", "blocked", 0, false), kid(3, "test: run the check", "idle", 1, true)]
        : [];
      return { a, info: { name: space, detail: tab }, subs };
    }).sort((x, y) => (y.a.pinned ? 1 : 0) - (x.a.pinned ? 1 : 0));
  }

  // The demo's project card: three sessions of one project (the grouping by project root).
  /** @param {number} now */
  demoProject(now) {
    /** @type {[string, string, number][]} */
    const rows = [["working", "Backend API", 2], ["idle", "Fix the login", 52], ["blocked", "Release notes", 8]];
    /** @type {CardAgent[]} */
    const members = rows.map(([status, title, m], i) => {
      const address = `demo-p${i}`;
      this.changed[address] = { s: status, at: now - m * 60000 };
      return { address, status, space_name: "shop-web", title: `\u03c0 - ${title} \u00b7 shop-web`, program: null, demo: true, pinned: false, focused: i === 0 };
    });
    /** @type {Record<string, [string, string, string]>} tab name, app, branch of each demo terminal */
    const demo = { "demo-p0": ["Backend API", "pi", "feat/filtros"], "demo-p1": ["Backend API", "pi", "main"], "demo-p2": ["Pesta\u00f1a 3", "claude-code", "main"] };
    for (const m of members) { m.tab = `demo-tab-${demo[m.address][0]}`; m.app = demo[m.address][1]; }
    return groupByProject(members, () => "C:\\demo\\shop-web", (address) => this.changed[address]?.at).map((e) => e.kind === "group"
      ? { key: e.key, status: e.status, g: { ...e, rows: terminalRows(e.rows, {
        tabLabelOf: (_tab, a) => demo[a.address]?.[0] ?? "",
        tabOrder: (tab) => (tab === "demo-tab-Backend API" ? 0 : 1),
        branchOf: (a) => demo[a.address]?.[2] ?? "",
      }) } }
      : { key: e.agent.address, status: e.agent.status, c: { a: e.agent, info: { name: "shop-web", detail: null }, subs: [] } });
  }

  // The header button that turns "Needs you first" on or off.
  /**
   * @param {ThemeColors} t
   * @param {boolean} on
   */
  needsYouButton(t, on) {
    const blocked = asColor(t.blocked);
    const dim = asColor(t.dim);
    return div()
      .id("gac-needs-you")
      .flex_none()
      .p(3)
      .rounded(0)
      .text_color(on ? blocked : dim)
      .when(on, (el) => el.bg(asColor(`${blocked}22`)))
      .cursor_pointer()
      .hover((s) => s.bg(asColor(t.hover)).text_color(on ? blocked : asColor(t.foreground)))
      .tooltip(on ? "Needs you first: on. Click to turn off." : "Needs you first: off. Click to put the agents that need you at the top.")
      .on_click((_e, cx) => {
        setShared(KEY_NEEDS_YOU, !on);
        cx.notify();
      })
      .child(svg("mods/flujo-agent-cards/needs-you.svg").size(13));
  }

  // The project root of each session (project.js, C30), asked in the background (lazy: needs the host's home folder).
  roots() {
    let h = "";
    try { h = String(home()); } catch { h = ""; }
    this.rootsOf ??= new AgentRoots({ io: projectIo, appHome: appHome(), home: h });
    return this.rootsOf;
  }

  // T37 (S32): the branch of each terminal's cwd (gitbranch.js), lazy like roots().
  branches() {
    let h = "";
    try { h = String(home()); } catch { h = ""; }
    this.branchesOf ??= new BranchCache({ io: projectIo, home: h });
    return this.branchesOf;
  }

  // T37: the program icon of a terminal row: the mustache (Gentle Shell, accent), Claude's logo, or pi.
  /**
   * @param {ThemeColors} t
   * @param {"gentle" | "claude" | "pi"} kind
   * @param {number} size
   */
  kindIcon(t, kind, size) {
    const file = `mods/flujo-agent-cards/${ICONS[kind] ?? ICONS.pi}`;
    if (kind === "claude") return image(file).w(size).h(size).flex_none();
    return svg(file).size(size).flex_none().text_color(asColor(kind === "gentle" ? t.accent : t.foreground));
  }

  /**
   * @param {string} key
   * @param {boolean} on
   * @param {Context} cx
   */
  hoverRowTo(key, on, cx) {
    const next = on ? key : this.hoveredRow === key ? null : this.hoveredRow;
    if (next === this.hoveredRow) return;
    this.hoveredRow = next;
    cx.notify();
  }

  // S2: the published snapshots (cached by digest); none while the leader has not published (Herdr's status then stands).
  /** @returns {any[]} */
  feeds() {
    try {
      const digest = shared(KEY_FEEDS_DIGEST);
      if (digest !== this.feedCache.digest || !digest) {
        const v = shared(KEY_FEEDS);
        this.feedCache = { digest, feeds: Array.isArray(v?.feeds) ? v.feeds : [] };
      }
    } catch { /* not in a host call: the last value read */ }
    return this.feedCache.feeds;
  }

  // S2: the agents with the status their rose shows: the session's state (cardStatus), held while calm is short (settle).
  /**
   * @param {CardAgent[]} list
   * @param {Record<string, any>[]} terms
   * @param {number} now
   * @returns {CardAgent[]}
   */
  shownStatuses(list, terms, now) {
    const feeds = this.feeds();
    const live = new Set(list.map((a) => a.address));
    for (const k of Object.keys(this.settled)) if (!live.has(k)) delete this.settled[k];
    // T27 (S27): one index of the terminals by address (live.js cardStatus does a find per agent: O(A·T)); same rule.
    const byAddress = new Map((terms ?? []).map((t) => [t?.address, t]));
    return list.map((a) => {
      const raw = cardStatus(a, terms, feeds, byAddress);
      const entry = settle(this.settled[a.address], raw, now);
      this.settled[a.address] = entry;
      return entry.shown === a.status ? a : { ...a, status: entry.shown };
    });
  }

  // Live sub-agents of `addr`, depth first. A sub-agent without a pane is not in agents(): take
  // its raw word, with error as blocked. It is never done: it reports to its parent.
  /**
   * @param {Record<string, any>[]} all
   * @param {string} addr
   * @param {number} [depth]
   * @param {Map<string, string>} [listed]
   * @returns {SubRow[]}
   */
  tree(all, addr, depth = 0, listed = new Map(), kidsOf = this.childIndex(all)) {
    // T27 (S27): the live children come from one parent index built per render (was a filter of every terminal per node).
    const kids = kidsOf.get(addr) ?? [];
    return kids.flatMap((k, i) => {
      const s = listed.get(k.address) ?? k.status;
      const status = s === "error" ? "blocked" : s === "done" ? "idle" : s;
      return [
        { t: k, status, depth, last: i === kids.length - 1 },
        ...this.tree(all, k.address, depth + 1, listed, kidsOf),
      ];
    });
  }

  // T27 (S27): the live terminals by parent address, in terminals() order (the order tree() showed before).
  /** @param {Record<string, any>[]} all */
  childIndex(all) {
    /** @type {Map<string, Record<string, any>[]>} */
    const m = new Map();
    for (const k of all) {
      if (k?.state !== "live" || k.parent === undefined || k.parent === null) continue;
      const list = m.get(k.parent);
      if (list) list.push(k); else m.set(k.parent, [k]);
    }
    return m;
  }

  // T27 (S27): the duration text of `since`, recorded so the minute tick knows whether a shown text would change.
  /**
   * @param {number} since
   * @param {number} now
   */
  dur(since, now) {
    this.sinceShown.push(since);
    return duration(now - since);
  }

  /** @param {number} now */
  durationsText(now) {
    return this.sinceShown.map((s) => duration(now - s)).join("|");
  }

  // T27 (S27): hover only redraws when the hovered card really changes (leaving one card and entering the next is one change).
  /**
   * @param {string} key
   * @param {boolean} on
   * @param {Context} cx
   */
  hoverTo(key, on, cx) {
    const next = on ? key : this.hovered === key ? null : this.hovered;
    if (next === this.hovered) return;
    this.hovered = next;
    cx.notify();
  }

  /**
   * @param {CardAgent[]} list
   * @param {number} now
   */
  track(list, now) {
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s !== s) this.changed[a.address] = { s, at: now };
    }
  }

  // C37: record the status each card / group flower shows now (a change or a first appearance starts a pulse).
  /**
   * @param {string} key
   * @param {string} status
   * @param {number} now
   */
  seen(key, status, now) {
    this.pulses[key] = observe(this.pulses[key], status, now);
  }

  /**
   * @param {string} key
   * @param {number} now
   */
  animated(key, now) {
    return isPulsing(this.pulses[key], now);
  }

  // C37: ONE re-render when the earliest pulse ends; nothing is scheduled while no flower pulses.
  /**
   * @param {Context} cx
   * @param {number} now
   */
  schedule(cx, now) {
    // S2: a held calm state flips at its own time; the pulse of any flower ends at its own: ONE re-render at the earliest.
    const wakes = [nextWake(Object.values(this.pulses), now), ...Object.values(this.settled).map((e) => settleWake(e, now))].filter((n) => n !== null);
    const ms = wakes.length ? Math.min(...wakes) : null;
    if (ms === null) {
      this.wake?.task.cancel();
      this.wake = null;
      return;
    }
    const at = now + ms;
    if (this.wake && this.wake.at === at) return;
    this.wake?.task.cancel();
    const task = cx.timer.after(ms + 20, (cx2) => { this.wake = null; cx2.notify(); });
    this.wake = { at, task };
  }

  // The machine of an agent on another computer: a server icon and the name, in the remote color.
  /**
   * @param {ThemeColors} t
   * @param {string} machine
   * @param {string} key
   */
  machineChip(t, machine, key) {
    const color = remoteColor(t);
    return h_flex()
      .id(`gac-machine-${key}`)
      .flex_none()
      .min_w(0)
      .h(18)
      .px(7)
      .gap(4)
      .rounded(0)
      .items_center()
      .bg(asColor(`${color}26`))
      .border(1)
      .border_color(asColor(`${color}66`))
      .tooltip(`Runs on ${machine}`)
      .child(svg("mods/flujo-agent-cards/server.svg").size(11).flex_none().text_color(color))
      .child(div().truncate().text_size(10.5).font_semibold().text_color(color).child(machine));
  }

  /**
   * @param {ThemeColors} t
   * @param {string} status
   */
  pill(t, status) {
    // T33 (S31): a static dot + the word in the state colour (was a «Working…» .frames cycle redrawing the window).
    const color = asColor(t[status] ?? t.dim);
    return h_flex()
      .flex_none()
      .h(18)
      .px(7)
      .gap(5)
      .rounded(0)
      .items_center()
      .bg(asColor(`${color}22`))
      .child(statusDot(t, status))
      .child(div().text_size(10.5).font_semibold().text_color(color).child(LABEL[status] ?? status));
  }

  // A small status mark for a sub-agent row.
  /**
   * @param {ThemeColors} t
   * @param {string} status
   */
  mark(t, status) {
    const blocked = asColor(t.blocked);
    if (status === "blocked") return div().size(13).flex_none().rounded(0).bg(asColor(`${blocked}26`)).text_size(10).font_bold()
      .text_color(blocked).flex().items_center().justify_center().child("!");
    // T33 (S31): working is a static 7 px dot in the info colour (was a .spin(900) spinner); idle stays a ring.
    return statusDot(t, status).mx(3);
  }

  // The pin button: shown while the pointer is on the card, or always when the card is pinned. A project card pins (or
  // unpins) all its sessions: `a.members` lists their addresses.
  /**
   * @param {ThemeColors} t
   * @param {CardAgent & { members?: string[] }} a
   */
  pin(t, a) {
    return div()
      .id(`gac-pin-${a.address}`)
      .flex_none()
      .p(2)
      .rounded(0)
      .text_color(asColor(a.pinned ? t.accent : t.dim))
      .cursor_pointer()
      .hover((s) => s.bg(asColor(t.hover)).text_color(asColor(t.foreground)))
      .tooltip(a.pinned ? "Unpin" : "Pin to the top")
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (a.demo) this.demoPins.has(a.address) ? this.demoPins.delete(a.address) : this.demoPins.add(a.address);
        else for (const terminal of a.members ?? [a.address]) run("terminal.pin", { terminal, pinned: !a.pinned });
        this.hovered = null;
        cx.notify();
      })
      .child(svg(`mods/flujo-agent-cards/${a.pinned && this.hovered === a.address ? "pin-off" : "pin"}.svg`).size(13));
  }

  // The pencil button: shown while the pointer is on the card. It opens the tab-namer dialog for the agent's tab.
  /**
   * @param {ThemeColors} t
   * @param {CardAgent} a
   */
  rename(t, a) {
    return div()
      .id(`gac-rename-${a.address}`)
      .flex_none()
      .p(2)
      .rounded(0)
      .text_color(asColor(t.dim))
      .cursor_pointer()
      .hover((s) => s.bg(asColor(t.hover)).text_color(asColor(t.foreground)))
      .tooltip("Rename the tab")
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (!a.demo) openOverlay({ mod: "tab-namer", kind: "dialog", width: 460, props: { tab: a.tab, terminal: a.address } });
      })
      .child(svg("mods/flujo-agent-cards/pencil.svg").size(13));
  }

  // The duplicate button: shown while the pointer is on the card. It opens the duplicate menu of the
  // kanban mod at the pointer: a new session of the same agent in this space, or in a new worktree.
  /**
   * @param {ThemeColors} t
   * @param {CardAgent} a
   */
  duplicate(t, a) {
    return div()
      .id(`gac-clone-${a.address}`)
      .flex_none()
      .p(2)
      .rounded(0)
      .text_color(asColor(t.dim))
      .cursor_pointer()
      .hover((s) => s.bg(asColor(t.hover)).text_color(asColor(t.foreground)))
      .tooltip("Duplicate this agent")
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (a.demo) return;
        const name = a.space_name || a.program?.name || a.app || "Agent";
        openOverlay({
          mod: "kanban", kind: "popup", width: 270, height: 5 * 2 + 26 + 2 * 32,
          props: { part: "clone-menu", title: `Duplicate ${name}`, address: a.address },
        });
      })
      .child(svg("mods/flujo-agent-cards/copy.svg").size(13));
  }

  // The sub-agents of a card: a header that folds them, then one row for each.
  /**
   * @param {ThemeColors} t
   * @param {CardAgent} a
   * @param {SubRow[]} subs
   */
  subs(t, a, subs) {
    const open = !this.folded.has(a.address);
    const top = subs.reduce((/** @type {string | null} */ m, s) => ((RANK[s.status] ?? 0) > (m ? (RANK[m] ?? 0) : 0) ? s.status : m), null);
    const header = h_flex()
      .id(`gac-subs-${a.address}`)
      .h(22)
      .px(4)
      .gap(6)
      .rounded(0)
      .items_center()
      .text_size(11)
      .text_color(asColor(t.dim))
      .cursor_pointer()
      .hover((s) => s.bg(asColor(t.hover)).text_color(asColor(t.foreground)))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (open) this.folded.add(a.address);
        else this.folded.delete(a.address);
        cx.notify();
      })
      .child(svg(`mods/flujo-agent-cards/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
      .child(div().flex_1().child(`${subs.length} sub-agent${subs.length === 1 ? "" : "s"}`))
      .when(!open && Boolean(top), (el) => el.child(this.mark(t, top ?? "idle")));
    /** @param {SubRow} s */
    const row = (s) => {
      const subIcon = icon(s.t.program, 12, asColor(t.foreground));
      return h_flex()
        .id(`gac-sub-${s.t.address}`)
        .h(22)
        .pl(4 + s.depth * 14)
        .pr(4)
        .gap(6)
        .rounded(0)
        .items_center()
        .text_size(11.5)
        .cursor_pointer()
        .hover((el) => el.bg(asColor(t.hover)))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (!a.demo) run("terminal.peek", { terminal: s.t.address });
        })
        .child(div().flex_none().text_color(asColor(t.input)).child(s.last ? "└" : "├"))
        .when(Boolean(subIcon), (el) => subIcon ? el.child(subIcon) : el)
        .child(div().flex_1().min_w(0).truncate().text_color(asColor(t.muted)).child(s.t.name || s.t.template || s.t.program?.name || s.t.address))
        .child(this.mark(t, s.status));
    };
    return v_flex().pt(4).mt(6).border_t(1).border_color(asColor(t.border))
      .child(header)
      .when(open, (el) => el.children(subs.map(row)));
  }

  // The top of a card, shared by the single card and the group card (flujo-agentes S9): the 64px flower
  // stage acting out the status, then the program icon + title + time + buttons, the detail line, and the
  // status pill (with the machine chip). `since` is the text of the time, or null for none.
  /**
   * @param {ThemeColors} t
   * @param {{ status: string; program?: Program | null; name: string; detail?: string | null; since: string | null; animated?: boolean; hovered: boolean; actions: Element[]; chip?: Element | null }} o
   */
  head(t, o) {
    const progIcon = icon(o.program, 14, asColor(t.foreground), o.app);
    return h_flex().gap(10).items_center()
      .child(flowerStage(t, o.status, o.animated !== false))
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(h_flex().gap(6).items_center()
          .when(Boolean(progIcon), (el) => progIcon ? el.child(progIcon) : el)
          .child(div().flex_1().min_w(0).truncate().font_medium().text_color(asColor(o.status === "idle" ? t.muted : t.foreground)).child(o.name))
          .when(o.since !== null && !o.hovered, (el) => el.child(div().flex_none().text_size(11).text_color(asColor(t.dim)).child(o.since ?? "")))
          .children(o.actions))
        .when(Boolean(o.detail), (el) => el.child(div().truncate().text_size(11.5).text_color(asColor(t.dim)).child(o.detail ?? "")))
        .child(h_flex().gap(6).items_center()
          .child(this.pill(t, o.status))
          .when(Boolean(o.chip), (el) => o.chip ? el.child(div().flex_1()).child(o.chip) : el)));
  }

  /**
   * @param {ThemeColors} t
   * @param {CardAgent} a
   * @param {CardInfo} info
   * @param {number} now
   * @param {SubRow[]} [subs]
   */
  card(t, a, info, now, subs = []) {
    const since = this.changed[a.address]?.at;
    const machine = machineOf(a);
    const border = asColor(a.status === "blocked" ? `${t.blocked}99` : a.focused ? t.accent : machine ? `${remoteColor(t)}88` : t.border);
    const hovered = this.hovered === a.address;
    return v_flex()
      .id(`gac-card-${a.address}`)
      .flex_none()
      .p(8)
      .rounded(0)
      .bg(asColor(a.focused ? t.selected : t.surface))
      .border(1)
      .border_color(border)
      .cursor_pointer()
      .hover((s) => s.bg(asColor(t.hover)))
      .on_hover((on, cx) => this.hoverTo(a.address, on, cx))
      .on_click(() => a.pane && run("pane.focus", { pane: a.pane }))
      .child(this.head(t, {
        status: a.status,
        program: a.program,
        app: a.app,
        name: info.name,
        detail: info.detail,
        since: since !== undefined ? this.dur(since, now) : null,
        animated: this.animated(a.address, now),
        hovered,
        actions: [
          ...(hovered && this.namer && !namerOff() ? [this.rename(t, a)] : []),
          ...(hovered && this.kanban && !kanbanOff() ? [this.duplicate(t, a)] : []),
          ...(hovered || a.pinned ? [this.pin(t, a)] : []),
        ],
        chip: machine ? this.machineChip(t, machine, a.address) : null,
      }))
      .when(subs.length > 0, (el) => el.child(this.subs(t, a, subs)));
  }

  // T37 (S32): one terminal of a project card: program icon + tab name + ⎇ branch / worktree + the static mark and word. A click
  // focuses its pane (an explicit action); hovering shows rename (its tab) and duplicate. Its sub-agents fold below.
  /**
   * @param {ThemeColors} t
   * @param {{ agent: CardAgent; subs: SubRow[]; kind: "gentle" | "claude" | "pi"; tabName: string; branch: string }} r
   */
  terminalRow(t, r) {
    const a = r.agent;
    const hovered = this.hoveredRow === a.address;
    const actions = [
      ...(hovered && this.namer && !namerOff() ? [this.rename(t, a)] : []),
      ...(hovered && this.kanban && !kanbanOff() ? [this.duplicate(t, a)] : []),
    ];
    return v_flex().id(`gac-session-wrap-${a.address}`).flex_none()
      .child(h_flex()
        .id(`gac-session-${a.address}`)
        .h(26)
        .px(4)
        .gap(6)
        .rounded(0)
        .items_center()
        .cursor_pointer()
        .when(Boolean(a.focused), (el) => el.bg(asColor(t.selected)))
        .hover((s) => s.bg(asColor(t.hover)))
        .on_hover((on, cx) => this.hoverRowTo(a.address, on, cx))
        .tooltip(r.branch ? `${r.tabName} · ⎇ ${r.branch}` : r.tabName)
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (a.pane) run("pane.focus", { pane: a.pane });
        })
        .child(this.kindIcon(t, r.kind, 14))
        .child(div().flex_1().min_w(0).truncate().text_size(12).font_medium().text_color(asColor(a.status === "idle" ? t.muted : t.foreground)).child(r.tabName))
        .child(h_flex().flex_1().min_w(0).gap(4).items_center()
          .when(Boolean(r.branch), (el) => el
            .child(svg("mods/flujo-agent-cards/branch.svg").size(11).flex_none().text_color(asColor(t.dim)))
            .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(asColor(t.dim)).child(r.branch))))
        .children(actions)
        .child(h_flex().flex_none().w(84).justify_end().child(this.pill(t, a.status))))
      .when(r.subs.length > 0, (el) => el.child(this.subs(t, a, r.subs)));
  }

  // The project card: the flower stage + project name + "N terminales" + the aggregated state, then a row for each terminal
  // (T37: icon + tab + branch + state, rows of one tab together in tab order; no program icon in the header).
  // Click on the header focuses the focused (else the first) session; pin pins all of them.
  /**
   * @param {ThemeColors} t
   * @param {ReturnType<typeof groupByProject>[number] & { kind: "group" }} g
   * @param {number} now
   */
  projectCard(t, g, now) {
    const border = asColor(g.status === "blocked" ? `${t.blocked}99` : g.focused ? t.accent : t.border);
    const hovered = this.hovered === g.key;
    const lead = g.lead;
    return v_flex()
      .id(`gac-group-${g.key}`)
      .flex_none()
      .p(8)
      .rounded(0)
      .bg(asColor(g.focused ? t.selected : t.surface))
      .border(1)
      .border_color(border)
      .cursor_pointer()
      .hover((s) => s.bg(asColor(t.hover)))
      .on_hover((on, cx) => this.hoverTo(g.key, on, cx))
      .on_click(() => lead.pane && run("pane.focus", { pane: lead.pane }))
      .child(this.head(t, {
        status: g.status,
        program: null,
        app: null,
        name: g.name,
        detail: terminalsText(g.count),
        since: g.since !== undefined ? this.dur(g.since, now) : null,
        animated: this.animated(g.key, now),
        hovered,
        actions: hovered || g.pinned ? [this.pin(t, { ...lead, address: g.key, pinned: g.pinned, members: g.rows.map((r) => r.agent.address) })] : [],
        chip: null,
      }))
      .child(v_flex().pt(4).mt(6).gap(2).border_t(1).border_color(asColor(t.border))
        .children(g.rows.map((r) => this.terminalRow(t, /** @type {any} */ (r)))));
  }

  // The rail: a number and a status dot for each agent.
  /**
   * @param {ThemeColors} t
   * @param {CardAgent} a
   * @param {number} i
   */
  railRow(t, a, i) {
    return h_flex()
      .id(`gac-rail-${a.address}`)
      .h(26)
      .px(8)
      .flex_none()
      .items_center()
      .gap(4)
      .hover((s) => s.bg(asColor(t.hover)))
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .when(Boolean(machineOf(a)), (el) => el.child(svg("mods/flujo-agent-cards/server.svg").size(10).flex_none().text_color(remoteColor(t))))
      .child(div().flex_1().text_right().text_color(asColor(t.muted)).child(String(i + 1)))
      // T33 (S31): a static dot (was an opacity .loop while working / blocked); blocked is a ring in the warn colour.
      .child(railDot(t, a.status));
  }

  /** @param {Context} _cx */
  render(cx) {
    // "Waiting" has no theme color of its own here: the flower scene takes dim.
    const t = /** @type {ThemeColors} */ (theme());
    const now = Date.now();
    this.sinceShown = [];
    const all = terminals();
    // S2: the status of each agent is its session's (background subagents / jobs count), held while calm is short.
    /** @type {CardAgent[]} */
    const list = this.shownStatuses([...agents()], all, now);
    this.track(list, now);
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const kidsOf = this.childIndex(all);
    const subsOf = new Map(list.map((a) => [a.address, this.tree(all, a.address, 0, this.listed, kidsOf)]));
    // A card ranks by its most urgent status, its sub-agents included.
    const urgency = new Map(list.map((a) => [a.address, Math.max(RANK[a.status] ?? 0, ...(subsOf.get(a.address) ?? []).map((s) => RANK[s.status] ?? 0))]));
    /** @param {CardAgent} a */
    const since = (a) => this.changed[a.address]?.at ?? 0;
    const first = needsYouFirst();
    /** @param {CardAgent} a */
    const top = (a) => (first && a.status === "blocked" ? 1 : 0);
    list.sort((x, y) => top(y) - top(x) || (y.pinned ? 1 : 0) - (x.pinned ? 1 : 0) || (urgency.get(y.address) ?? 0) - (urgency.get(x.address) ?? 0) || since(y) - since(x) || (y.seq ?? 0) - (x.seq ?? 0));
    setAgentOrder(list.map((a) => a.address));

    if (narrow()) {
      return v_flex().size_full().min_h(0).bg(asColor(t.chrome)).border_t(1).border_color(asColor(t.border)).text_size(13)
        .child(v_flex().id("gac-rail").flex_1().min_h(0).overflow_y_scrollbar().children(list.map((a, i) => this.railRow(t, a, i))));
    }

    // Each card reads its space as the name and its tab (or the agent's title) as the detail.
    const allPanes = panes();
    const leads = leadPanes(allPanes);
    const tabs = new Map(spaces().flatMap((s) => s.tabs).map((tab) => [tab.id, tabTitle(tab, leads.get(tab.id))]));
    /**
     * @param {CardAgent} a
     * @returns {CardInfo}
     */
    const infoOf = (a) => {
      const tab = (a.tab ? tabs.get(a.tab) : undefined) ?? (a.title || a.program?.name || "");
      // T23: a space the host named after the session's worktree folder («main») is shown as its project.
      const cwd = machineOf(a) ? "" : cwds.get(a.pane ?? "");
      const space = cardName({ spaceName: a.space_name, cwd, root: cwd ? roots.rootOf(cwd) : "" });
      return { name: space || tab || a.address, detail: /^\d+$/.test(tab) ? a.program?.name ?? null : tab };
    };
    const busy = list.filter((a) => a.status !== "idle").length;
    // The project of each session: its own terminal's cwd through project.js (C30); a session on another machine has none here.
    const cwds = new Map(allPanes.map((p) => [p.pane, p.cwd]));
    const roots = this.roots();
    // T27 (S27): ask for the roots only when the set of cwds changed, or once per freshness window (roots.js ttl 20 s).
    const askCwds = list.filter((a) => !machineOf(a)).map((a) => cwds.get(a.pane ?? ""));
    const cwdSig = askCwds.join("\n");
    if (cwdSig !== this.cwdSig || now - (this.cwdAskAt ?? 0) >= 20000) {
      // a refresh in flight answers the old set: ask again on the next render
      if (!roots.flying) { this.cwdSig = cwdSig; this.cwdAskAt = now; }
      roots.request(askCwds, all, () => cx.notify());
    }
    /** @param {CardAgent} a */
    const rootOf = (a) => (machineOf(a) ? "" : roots.rootOf(cwds.get(a.pane ?? "")));
    /** @type {{ key: string; status: string; c?: CardEntry; g?: Extract<ReturnType<typeof groupByProject>[number], { kind: "group" }> }[]} */
    // T37 (S32): what each terminal row says. The tab name is the tab bar's (es-tabs name(): its Gentle agent's session name,
    // a given name, «Pestaña N»); the tab order is the spaces' order, then each space's tabs; the branch comes from the cache
    // (pending: Herdr's own pane branch).
    const feeds = this.feeds();
    const termBy = new Map(all.map((x) => [x?.address, x]));
    /** @type {Map<string, { tab: TabInfo; order: number }>} */
    const tabBy = new Map(spaces().flatMap((s) => s.tabs).map((tab, i) => [tab.id, { tab, order: i }]));
    /** @type {Map<string, CardAgent>} */
    const gentleBy = new Map();
    for (const a of list) if (a.tab && isGentleApp(a.app) && !gentleBy.has(a.tab)) gentleBy.set(a.tab, a);
    const paneBy = new Map(allPanes.map((p, i) => [p.pane, { p, order: i }]));
    const branches = this.branches();
    this.branchCwds = askCwds;
    branches.request(askCwds, () => cx.notify());
    const rowCtx = {
      /** @param {string | undefined} tabId */
      tabLabelOf: (tabId) => {
        const info = tabId ? tabBy.get(tabId) : undefined;
        const gentle = tabId ? gentleBy.get(tabId) : undefined;
        const sessionName = gentle ? matchFeed(termBy.get(gentle.address), feeds)?.identity?.sessionName : null;
        return tabLabel({ tab: info?.tab, sessionName, gentle });
      },
      /** @param {string | undefined} tabId */
      tabOrder: (tabId) => (tabId ? tabBy.get(tabId)?.order ?? -1 : -1),
      /** @param {string | undefined} pane */
      paneOrder: (pane) => (pane ? paneBy.get(pane)?.order ?? -1 : -1),
      /** @param {CardAgent} a */
      branchOf: (a) => {
        if (machineOf(a)) return "";
        const label = branches.labelOf(cwds.get(a.pane ?? ""));
        return label ?? (paneBy.get(a.pane ?? "")?.p.branch ?? "");
      },
    };
    const cards = this.demo
      ? [...this.demoProject(now), ...this.demoCards(now).map((c) => ({ key: c.a.address, status: c.a.status, c }))]
      : projectCards(list, rootOf, (address) => this.changed[address]?.at, (a) => subsOf.get(a.address) ?? []).map((e) => e.kind === "group"
        ? { key: e.key, status: e.status, g: { ...e, rows: terminalRows(e.rows, rowCtx) } }
        : { key: e.agent.address, status: e.agent.status, c: { a: e.agent, info: infoOf(e.agent), subs: subsOf.get(e.agent.address) ?? [] } });
    // C37: each card / project flower pulses on its own status; drop the ones that went away.
    for (const e of cards) this.seen(e.key, e.status, now);
    prune(this.pulses, new Set(cards.map((e) => e.key)));
    this.schedule(cx, now);
    /** @param {typeof cards[number]} e */
    const statusOf = (e) => e.status;
    /** @param {typeof cards[number]} e */
    const draw = (e) => (e.g ? this.projectCard(t, e.g, now) : e.c ? this.card(t, e.c.a, e.c.info, now, e.c.subs) : div());
    // "Needs you first": the blocked cards at the top, a space that grows, a line,
    // and the other cards at the bottom of the panel.
    const body = !first ? cards.map(draw) : (() => {
      const needs = cards.filter((c) => statusOf(c) === "blocked");
      const rest = cards.filter((c) => statusOf(c) !== "blocked");
      return [
        ...needs.map(draw),
        div().id("gac-spacer").flex_1(),
        ...(needs.length && rest.length ? [h_flex().id("gac-divider").flex_none().mx(4).gap(8).items_center()
          .child(div().flex_1().h(1).bg(asColor(t.input)))
          .child(div().flex_none().text_size(10.5).font_medium().text_color(asColor(t.dim)).child("Other agents"))
          .child(div().flex_1().h(1).bg(asColor(t.input)))] : []),
        ...rest.map(draw),
      ];
    })();

    this.durationsShown = this.durationsText(now);
    const head = agentsHeader(busy, list.length, this.demo);
    return v_flex()
      .size_full()
      .min_h(0)
      .bg(asColor(t.chrome))
      .border_t(1)
      .border_color(asColor(t.border))
      .text_size(13)
      .child(h_flex().px(16).h(41).pt(14).pb(5).flex_none().items_center().justify_between()
        .child(div().text_size(11.5).font_medium().text_color(asColor(t.dim)).child(head.title))
        .child(h_flex().gap(6).items_center()
          .child(div().text_size(11).text_color(asColor(this.demo ? t.accent : t.dim))
            .child(head.count))
          .child(this.needsYouButton(t, first))))
      .when(cards.length === 0, (el) => el.child(div().px(16).text_size(12).text_color(asColor(t.dim))
        .child(head.empty)))
      .child(v_flex().id("gac-list").flex_1().min_h(0).px(10).pb(10).gap(8).overflow_y_scrollbar()
        .children(body));
  }
}
