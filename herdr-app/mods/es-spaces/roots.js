// flujo-agent-cards: the project root of each agent's session (gentle-unico T1 follow-up). Pure: no Herdr imports; the file
// system is injected (`io`, projectio.js in the mod), so node tests it.
//
// ONE rule, project.js (C30): the folders of the session's own terminal cwd up to home, a known root first, else the
// outermost folder with a project marker (a repo, `.agents`, `odd`, CLAUDE.md ...), else the nearest package.json, else
// none (home `~`). A space's own `folder` is never used. Rendering is synchronous and probing folders is not: `rootOf` answers
// at once from a cache ("" while pending, so a session never lands in another project's card) and `request` refreshes in the
// background, calling `notify` when a root changed.

import { ProjectWatcher, flowRoots, projectOfCwd, normPath } from "./project.js";

export class AgentRoots {
  /** @param {{ io: any; appHome: string; home: string; now?: () => number; ttl?: number }} o */
  constructor({ io, appHome, home, now = () => Date.now(), ttl = 20000 }) {
    this.io = io;
    this.home = String(home ?? "");
    this.now = now;
    this.ttl = ttl;
    // registries (flujo/sesiones, flujo/tabs.json) through the same watcher the other mods use
    this.watch = new ProjectWatcher({ io, appHome, home: this.home, now, ttl: 4000 });
    /** @type {Map<string, { at: number; root: string }>} */
    this.cache = new Map();
    this.memo = new Map(); // folder probes (project.js)
    /** @type {Promise<boolean> | null} */
    this.flying = null;
  }

  /** The cached project root of a cwd; "" for none or while the first answer is pending. @param {string | null | undefined} cwd */
  rootOf(cwd) {
    const key = normPath(cwd);
    return key ? this.cache.get(key)?.root ?? "" : "";
  }

  /**
   * Resolve the cwds (awaited). -> true when a root changed.
   * @param {(string | null | undefined)[]} cwds
   * @param {Record<string, any>[]} [terms] terminals(): live flujo servers' roots count as known roots
   */
  async refresh(cwds, terms = []) {
    const reg = await this.watch.registries();
    const known = flowRoots({ sessions: reg.sessions, terms, home: this.home });
    let changed = false;
    const done = new Set();
    for (const cwd of cwds) {
      const key = normPath(cwd);
      if (!key || done.has(key)) continue;
      done.add(key);
      let root = "";
      try {
        root = (await projectOfCwd({ cwd: String(cwd), home: this.home, known, io: this.io, memo: this.memo, now: this.now, ttl: this.ttl })).root;
      } catch { root = ""; }
      const before = this.cache.get(key);
      this.cache.set(key, { at: this.now(), root });
      if ((before?.root ?? "") !== root) changed = true;
    }
    for (const key of [...this.cache.keys()]) if (!done.has(key) && this.now() - (this.cache.get(key)?.at ?? 0) > this.ttl * 6) this.cache.delete(key);
    return changed;
  }

  /**
   * Ask for the roots of these cwds from render: nothing runs while all are fresh or a refresh is in flight.
   * @param {(string | null | undefined)[]} cwds
   * @param {Record<string, any>[]} terms
   * @param {() => void} notify
   */
  request(cwds, terms, notify) {
    if (this.flying) return;
    const stale = cwds.some((cwd) => { const key = normPath(cwd); const hit = key ? this.cache.get(key) : null; return key && (!hit || this.now() - hit.at >= this.ttl); });
    if (!stale) return;
    this.flying = this.refresh(cwds, terms).then(
      (changed) => { this.flying = null; if (changed) try { notify(); } catch { /* the view is gone */ } return changed; },
      () => { this.flying = null; return false; },
    );
  }
}
