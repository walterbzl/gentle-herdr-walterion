// metricas/capturar.js: the sampler of the per-task metrics log (flujo-agentes RB-13b / S6). It appends ONE sample per live Gentle Shell
// session to `<Herdr home>/flujo/metricas/datos/<project identity>.jsonl` (never inside a user's project: the folder is the Herdr home's,
// and flujo/metricas/datos is never exported). The format, the key of a task (`doc#T#`) and the calculation are in
// flujo/metricas/FORMATO.md; the rules for WHEN and WHAT are the pure ./decidir.js; the file format and the append are the pure ./muestras.js
// (a copy of the core's, tested against it). This file only reads the host and the project and writes.
//
// No extra polling: `tick` is called from the one standing timer the inspector already has (publisher.js, 2 s) and does nothing but a
// cheap in-memory decision for each session of the feed the inspector already follows (the leader's FeedSource publishes it; nothing is
// read for sampling). Only when a sample is due does it read, once and cached: the project root of the session's folder (project.js,
// the same rule as the Proyecto tab) and the project's ODD documents (the document that holds the T#, 90 s). Single-terminal work: every
// sample is `una-terminal`, no role, and no mailbox is read. Never started under `herdr-app check` (checking()).

import * as fs from "fs/promises";
import { appHome, home, terminals, readTextFile, writeTextFile, checking } from "herdr";
import { slugOf, projectOfCwd, knownProjectRoots, usableRoot } from "../project.js";
import { projectIo } from "../projectio.js";
import { projectOf } from "../snapshot.js";
import { SIN_DOC } from "./agregar.js";
import { planSessions, obsOf, decide, remember, stickyDoc, indexOdd, pickDoc, buildSample } from "./decidir.js";
import { appendSample, dataFileOf } from "./muestras.js";

const ROOT_TTL = 300000; // the project of a folder
const KNOWN_TTL = 120000; // the known project roots (flujo registries)
const DOCS_TTL = 90000; // the ODD documents of a project
const FORGET_AFTER = 1800000; // a session unseen for this long is forgotten
const MAX_DOCS = 24;
const MAX_DOC_CHARS = 300000;

const fwd = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const readText = async (p) => { try { return await fs.readFile(p, "utf8"); } catch { return null; } };

// The folder where the samples go.
export const datosDir = (base) => `${fwd(base)}/flujo/metricas/datos`;

// The file system the pure muestras.js appends through (see its header).
export const hostIo = {
  read: (p) => readTextFile(p), // null when absent; a failure is not "absent": the write below would be refused, never overwrite
  write: (p, text, expected) => writeTextFile(p, text, expected),
  writeRaw: (p, text) => fs.writeFile(p, text),
  list: async (dir) => { try { return (await fs.readdir(dir)).map(String); } catch { return []; } },
  mkdirp: (p) => fs.mkdir(p, { recursive: true }),
};

export class MetricasSampler {
  // sessions: () => the live sessions (snapshot.js allSessions(feeds)); `io` / `now` are injectable for tests.
  constructor({ sessions, io = hostIo, now = () => Date.now() } = {}) {
    this.sessions = sessions ?? (() => []);
    this.io = io;
    this.now = now;
    this.prev = new Map(); // session id -> remember()
    this.busy = false;
    this.roots = new Map(); // cwd -> { root, at }
    this.known = { at: 0, list: [] };
    this.memo = new Map(); // folder probes of project.js
    this.docs = new Map(); // root -> { at, index }
    this.logged = new Set();
    this.written = 0; // samples written since start (for tests / diagnosis)
  }

  // Called from the standing timer. Everything ambient (terminals(), appHome(), the feeds) is read here, before any await.
  tick(cx) {
    if (checking() || this.busy) return;
    let plan;
    let ctx;
    try {
      plan = planSessions({ sessions: this.sessions() });
      ctx = { base: appHome(), homeDir: home(), terms: terminals() };
    } catch { return; }
    const now = this.now();
    const due = [];
    const seen = new Set();
    for (const p of plan) {
      const obs = obsOf(p.feed, p);
      seen.add(obs.session);
      const prev = this.prev.get(obs.session) ?? null;
      const d = decide(prev, obs, now);
      if (d.write) due.push({ p, obs, prev, reason: d.reason });
    }
    for (const [id, v] of this.prev) if (!seen.has(id) && now - v.at > FORGET_AFTER) this.prev.delete(id);
    if (!due.length) return;
    this.busy = true;
    cx.spawn(async () => {
      try {
        for (const item of due) {
          try { await this.write(item, now, ctx); } catch (e) { this.log(`muestra: ${String(e?.message ?? e).split("\n")[0]}`); }
        }
      } finally { this.busy = false; }
    });
  }

  // Resolves what a sample needs (root, ODD document) and appends it.
  async write({ p, obs, prev }, now, ctx) {
    const root = await this.rootOf(p.feed, ctx);
    if (!root) { this.prev.set(obs.session, remember(obs, now, null, prev)); return; } // no project: nothing to write, do not retry every tick
    let doc = SIN_DOC;
    if (obs.ref) doc = stickyDoc(prev, obs.ref, null) ?? pickDoc(obs.ref, await this.docIndex(root));
    const sample = buildSample({ obs, root, doc, now });
    await appendSample(this.io, dataFileOf(slugOf(root), datosDir(ctx.base)), sample);
    this.written++;
    this.prev.set(obs.session, remember(obs, now, doc, prev));
  }

  // The project root of the session's folder (the Proyecto tab's rule, cached); else the git root the snapshot names (when it can be a project);
  // "" when none: a session working from the home folder has no project and is not sampled.
  async rootOf(feed, ctx) {
    const cwd = feed?.identity?.realCwd || feed?.project?.cwd || feed?.identity?.cwd || "";
    if (!cwd) return "";
    const hit = this.roots.get(cwd);
    const now = this.now();
    if (hit && now - hit.at < ROOT_TTL) return hit.root;
    let root = "";
    try {
      if (now - this.known.at > KNOWN_TTL) this.known = { at: now, list: await knownProjectRoots({ io: projectIo, appHome: ctx.base, terms: ctx.terms }) };
      root = (await projectOfCwd({ cwd, home: ctx.homeDir, known: this.known.list, io: projectIo, memo: this.memo })).root;
    } catch { root = ""; }
    if (!root) { const git = projectOf(feed); root = git && usableRoot(git, ctx.homeDir) ? git : ""; } // never the home folder, a drive or a folder above home: that is no project
    this.roots.set(cwd, { root, at: now });
    return root;
  }

  // The ODD documents of the root (odd/tasks/*.md), indexed (decidir.js indexOdd); the modification time when the host gives one.
  async docIndex(root) {
    const hit = this.docs.get(root);
    const now = this.now();
    if (hit && now - hit.at < DOCS_TTL) return hit.index;
    const base = fwd(root);
    const docs = [];
    let names = [];
    try { names = (await fs.readdir(`${base}/odd/tasks`)).map(String).filter((n) => /\.md$/i.test(n)).sort().slice(0, MAX_DOCS); } catch { names = []; }
    for (const file of names) {
      const text = await readText(`${base}/odd/tasks/${file}`);
      if (text === null) continue;
      let mtime = 0;
      try { const s = await fs.stat(`${base}/odd/tasks/${file}`); mtime = s.mtimeMs ?? s.mtime?.getTime?.() ?? 0; } catch { mtime = 0; } // the host's fs may have no stat
      docs.push({ file, text: text.slice(0, MAX_DOC_CHARS), mtime });
    }
    const index = indexOdd(docs);
    this.docs.set(root, { at: now, index });
    return index;
  }

  log(message) {
    if (this.logged.has(message)) return;
    this.logged.add(message);
    try { console.log(`es-inspector metricas: ${message}`); } catch { /* no console */ }
  }
}
