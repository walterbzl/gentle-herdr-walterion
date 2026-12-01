// es-inspector: the shared-logs publisher of the flujo servers (flujo-agentes S6 / C10; RB-12f / S5: it moved here from the
// es-servers mod, which only existed to run it in a zero-size layout block; that block is gone, the inspector is always mounted).
// The server rows (name, port, state, Copiar URL, Ver, Detener / Reiniciar, external servers) are drawn by the Logs tab
// (servers-section.js); this class is the one that reads the servers' terminals and publishes them for every consumer, so
// `flujo.logs` (the flujo-logs tool tabs, the Logs tab) and its heartbeat behave as before and nothing else had to learn to poll:
//   - ONE timer reads `hc read <t> --lines 300` of every server of the active tab's project every POLL_MS, only while the
//     window is visible (window()?.visible), a server exists (the project is the one project.js resolves for the active tab,
//     C17 / C30: only servers whose flujo.root relates to it) AND a consumer shows (the inspector on its Logs tab or a shown
//     flujo-logs tab, servers-logic.js consumerShowing; T12b / A-L2: no consumer, no `hc read`);
//   - the last PUBLISH_LINES (50) of each go out as shared `flujo.logs` (servers-logic.js mergeLogs; C36 item 13, T12b / B-M5:
//     the store is persisted, so only a bounded tail), only when an entry changed;
//   - once, the dead debug keys `dbg.*` / `t38d.*` of old builds are cleared from the shared store (cleanDeadKeys);
//   - `flujo.logs.readAt` is the heartbeat (T38e / T40): published only while a consumer shows, at most every 5 s.
// It draws nothing and owns no layout block: es-inspector/main.js starts it in init. Pure logic: ./servers-logic.js (tested:
// flujo/tests/panel, flujo/tests/servers).
// T34 (S31): the POLL_MS timer is not standing any more: `ensure(cx)` (the inspector's sync pass, which runs when a consumer starts showing) creates it
// only while a consumer shows, and the timer cancels itself (after one last pass) once none does.

import { hc, terminals, spaces, panes, home, window, appHome, checking, shared, setShared } from "herdr";
import { ProjectWatcher } from "./project.js";
import { projectIo } from "./projectio.js";
import { READ_LINES, mergeLogs, readAtStep, consumerShowing, deadSharedKeys, INSPECTOR_TAB_KEY, SHOWN_KEY, pickServers } from "./servers-logic.js"; // consumerShowing: T34 ensure()

const POLL_MS = 2000;
const visible = () => window()?.visible !== false; // no window (herdr-app check): not hidden

export class ServersPublisher {
  constructor() {
    this.logs = new Map(); // terminal address -> { raw }
    this.loading = false;
    this.pub = null; // the `flujo.logs` value last published
    this.pubAt = null; // the `flujo.logs.readAt` value last published (T38e heartbeat)
    this.beatAt = null; // when the last heartbeat went out (T40: at most every BEAT_MS, only while a consumer shows)
    this.readRoots = new Set(); // roots whose servers the last poll read (T38e)
    this.pubPending = false;
    this.onTick = null; // RB-13b (S6): an optional hook run on each poll tick (T34: main.js no longer sets it: the sampler has its own clock, main.js tickMetricas)
  }

  // Starts the poll timer. `cx` is the owner view's context (init). herdr-app check runs init for real: no timers, no hc.
  // `this.onTick(cx)`, when set, runs first on every tick (an in-memory decision that reads nothing unless a sample is due): the inspector
  // gets no second timer, and a failure in it never stops the poll.
  start(cx) {
    if (checking()) return;
    this.refresh(cx);
    try { cx.timer.after(1, () => { this.cleanDeadKeys(); }); } catch { /* the next start */ } // setShared only takes effect inside a host call
    this.ensure(cx);
  }

  // T34: is a consumer showing the lines now (the inspector on its Logs tab, a fresh flujo-logs.shown stamp)?
  consumer() {
    try { return consumerShowing({ inspectorTab: shared(INSPECTOR_TAB_KEY), shownAt: shared(SHOWN_KEY), now: Date.now() }); } catch { return false; }
  }

  // T34: the poll timer exists only while a consumer shows: created here, cancelled by its own tick once nobody shows (that tick still runs the
  // no-consumer pass, so the lines of servers that went away are dropped as before).
  ensure(cx) {
    if (checking() || this.task || !this.consumer()) return;
    this.task = cx.timer.every(POLL_MS, (cx) => {
      if (this.onTick) { try { this.onTick(cx); } catch { /* the sampler logs its own failures */ } }
      if (!this.consumer()) { try { this.task?.cancel?.(); } catch { /* already done */ } this.task = null; }
      this.refresh(cx);
    }) ?? true;
    this.refresh(cx);
  }

  // T12b (B-M5): `dbg.*` / `t38d.*` were left in the persisted shared store by old debug builds; nothing reads them. Set to null once
  // (a key that already holds null is not touched, so a later start finds nothing to do).
  cleanDeadKeys() {
    if (this.cleaned) return;
    this.cleaned = true;
    let ids = [];
    try { ids = (panes() ?? []).map((p) => p.pane); } catch { ids = []; }
    try { for (const k of deadSharedKeys(ids, (key) => shared(key))) setShared(k, null); } catch { /* the next start */ }
  }

  // C30: the project of the active tab (project.js) and its servers: [{ role, term }] (empty with no project).
  servers(cx) {
    let h = "";
    try { h = home(); } catch { h = ""; }
    this.watch ??= new ProjectWatcher({ io: projectIo, appHome: appHome(), home: h });
    const terms = terminals();
    const project = this.watch.get({ spaces: spaces(), panes: panes(), terms }, () => { try { cx?.notify(); } catch { /* gone */ } });
    return project.root ? pickServers(terms, project.root) : [];
  }

  // C36 item 13: publishes the servers' lines as shared `flujo.logs`. setShared only takes effect inside a host call, so
  // it goes out from a timer callback; nothing is set when no entry changed (setting re-renders every mod).
  // T38e: also `flujo.logs.readAt` = { [root]: ts of this poll } (tiny; lets consumers trust quiet servers). T40: only while a
  // consumer shows (inspector on Logs / a shown flujo-logs tab) and at most every 5 s: each setShared re-renders every mod.
  schedulePublish(cx) {
    if (this.pubPending) return;
    this.pubPending = true;
    try {
      cx.timer.after(1, () => {
        this.pubPending = false;
        try {
          const raws = new Map([...this.logs].map(([a, l]) => [a, l.raw]));
          const terms = terminals();
          const now = Date.now();
          const at = readAtStep({ prev: this.pubAt, terms, readRoots: this.readRoots, now, lastBeat: this.beatAt, inspectorTab: shared(INSPECTOR_TAB_KEY), shownAt: shared(SHOWN_KEY) });
          if (at.changed) { this.pubAt = at.value; if (at.beat) this.beatAt = now; setShared("flujo.logs.readAt", at.value); }
          const { value, changed } = mergeLogs(this.pub, terms, raws, now);
          if (!changed) return;
          this.pub = value;
          setShared("flujo.logs", value);
        } catch { /* published on the next poll */ }
      });
    } catch { this.pubPending = false; }
  }

  // Reads every project server's log; publishes after each poll.
  refresh(cx) {
    if (this.loading || !visible()) return;
    const list = this.servers(cx);
    if (!list.length) { this.readRoots = new Set(); this.logs.clear(); this.schedulePublish(cx); return; }
    // T12b (A-L2): nobody shows the lines (the inspector is not on its Logs tab, no flujo-logs tab is shown): no `hc read`.
    if (!consumerShowing({ inspectorTab: shared(INSPECTOR_TAB_KEY), shownAt: shared(SHOWN_KEY), now: Date.now() })) { this.schedulePublish(cx); return; }
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const keep = new Set(list.map((s) => s.term.address));
        for (const a of [...this.logs.keys()]) if (!keep.has(a)) this.logs.delete(a);
        for (const s of list) {
          const address = s.term.address;
          let raw = "";
          try {
            const r = await hc(["read", address, "--lines", String(READ_LINES)]);
            raw = r.code === 0 ? r.stdout : "";
          } catch { raw = ""; }
          if (this.logs.get(address)?.raw !== raw) this.logs.set(address, { raw });
        }
      } catch { /* the previous lines stay */ }
      this.loading = false;
      this.readRoots = new Set(list.map((s) => s.term.labels?.["flujo.root"]).filter(Boolean));
      this.schedulePublish(cx);
    });
  }
}

export default ServersPublisher;
