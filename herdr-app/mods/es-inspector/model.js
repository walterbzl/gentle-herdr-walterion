// model.js: the log sources and their state (flujo-agentes S23 / C29), host-free: every read goes through the `deps`
// the view injects, so node tests drive it with fakes (flujo/tests/logs/model.test.mjs). The SAME file lives in
// mods/flujo-logs/ and mods/es-inspector/ (copies.test.mjs).
//
//   deps.hcRead(address, lines)  -> text | null          `hc read <t> --lines N`
//   deps.readText(path)          -> string | null | undefined   readTextFile (≤ 1 MiB); null = absent or too big, undefined = unreadable
//   deps.runPs(script)           -> stdout string        a PowerShell script (tail of a big file)
//   deps.readDelta(path, { offset, bytes, head }) -> stdout string   OPTIONAL (T38d / C36 item 16): sources.js deltaScript's
//                                answer. When given, a file is polled by size and only the appended bytes are read
//                                (readText / runPs are then not used for files); without it the old whole-file / tail
//                                reading stays.
//   deps.sharedLog(role, name)   -> text | null          OPTIONAL (C36 item 13): the fresh lines es-servers published in
//                                shared("flujo.logs") for this project's server; null = none or stale: read with hcRead.
//   deps.now()                   -> ms
//
// Sources: `sv:BE` and `sv:FE` (the project's flujo servers, always listed) and `file:<path>` for each opened file.
// gentle-unico T32 (S30): `job:<id>` for each dev server the agent started as a background job (its job-N.log, read like a file), with the
// role its title / command gives (BE / FE / none); `segmentEntries(sv:<role>)` merges the role's flujo server with its job servers by instant.
// Every source keeps the last `limit` (5000) entries; `loadMore` widens the window (and the bytes / lines read).
// A file is read whole with readTextFile while it is small and by its last bytes (tail script) when it is big; a
// shrinking size or a different beginning is reported as truncation / rotation (`notice`). With deps.readDelta (the
// views) a file is read by its last bytes once and then only by the bytes appended since (see readFileDelta).

// T43 (S30): every source that changes in a refresh is visible at once (bump + onChange per source), so a slow source (a 9 MiB job-N.log) no
// longer hides the others of the same refresh behind the version-keyed caches; a job reads a smaller first tail (JOB_TAIL_BYTES); the output of a
// running server / job parses plain lines as INFO (logs.js plainLevel); a job's error is not hidden behind an idle flujo server of its segment.
import { parseText, lastWindow, mergeSources, stripAnsi, parseHead, isContinuation, blockOpen, WINDOW_ENTRIES } from "./logs.js";
import { headOf, detectRotation, ROTATION_NOTICE, parseTail, tailScript, parseDelta, normPath, baseName, fileLabels, ROLES } from "./sources.js";

export const BIG_CHARS = 900000; // readTextFile stops at 1 MiB: a text this long may be cut, read the end instead
export const TAIL_BYTES = 2 * 1024 * 1024;
export const JOB_TAIL_BYTES = 256 * 1024; // T43: a job server's first read (and each Cargar más antiguas step): its log grows fast (prisma) and is parsed on the UI thread
export const SERVER_LINES = 2000;
export const NOTICE_MS = 15000;
export const FULL_REPARSE_CHARS = 100000; // a file text up to this long is parsed whole on every change; a longer one only its new part
export const SHARED_FULL = 50; // a shared server text this long may have older lines behind it (Cargar más antiguas)
export const ALL = "all";

export const serverId = (role) => `sv:${role}`;
export const jobSourceId = (id) => `job:${id}`;
const countLines = (text) => (text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0));
export const fileId = (path) => `file:${normPath(path)}`;

export class LogModel {
  constructor(deps, opts = {}) {
    this.deps = deps;
    this.limit = opts.limit ?? WINDOW_ENTRIES;
    this.sources = new Map();
    this.version = 0;
    this.merged = null;
    for (const role of ROLES) this.sources.set(serverId(role), this.blank(serverId(role), "server", `SV ${role}`, { role, address: null, name: "", state: "" }));
  }

  blank(id, kind, label, extra) {
    return {
      id, kind, label, entries: [], hidden: 0, format: "plain", loaded: false, error: null, notice: null, busy: false, dirty: false,
      limit: this.limit, lines: SERVER_LINES, bytes: TAIL_BYTES, raw: "", snap: null, anchor: this.deps.now(), more: false, ...extra,
    };
  }

  bump() { this.version++; this.merged = null; }
  get(id) { return this.sources.get(id) ?? null; }
  ids() { return [...this.sources.keys()]; }
  fileIds() { return this.ids().filter((id) => id.startsWith("file:")); }
  // T32: the job server sources (all, or those of one role: "BE" | "FE" | null).
  jobIds(role) { return this.ids().filter((id) => id.startsWith("job:") && (role === undefined || this.get(id).role === role)); }

  // T32: jobs = [{ id, path, role: "BE" | "FE" | null, title }] -> one `job:<id>` source each (label `JOB BE` / `JOB FE` / `JOB`), read like a file; a job that is
  // gone loses its source, one whose log path changed starts clean. Jobs without a path are left out.
  setJobs(jobs) {
    const want = (jobs ?? []).filter((j) => j && j.id && j.path).map((j) => ({ ...j, sid: jobSourceId(j.id), role: j.role === "BE" || j.role === "FE" ? j.role : null }));
    let changed = false;
    for (const id of this.jobIds()) if (!want.some((w) => w.sid === id)) { this.sources.delete(id); changed = true; }
    for (const w of want) {
      const label = w.role ? `JOB ${w.role}` : "JOB";
      const cur = this.sources.get(w.sid);
      if (cur && normPath(cur.path) === normPath(w.path)) {
        if (cur.role !== w.role || cur.label !== label) { cur.role = w.role; cur.label = label; changed = true; }
        cur.name = String(w.title ?? w.id);
        continue;
      }
      if (cur) this.sources.delete(w.sid);
      this.sources.set(w.sid, this.blank(w.sid, "job", label, { path: w.path, role: w.role, name: String(w.title ?? w.id), bytes: JOB_TAIL_BYTES }));
      changed = true;
    }
    if (changed) this.bump();
  }

  // T32: the ids a LOGS segment reads: Todos = every source; sv:<role> = that flujo server and the job servers of the role; anything else = itself.
  segmentIds(id) {
    if (id === ALL) return this.ids();
    const role = /^sv:(\w+)$/.exec(String(id))?.[1];
    return role ? [id, ...this.jobIds(role)] : [id];
  }

  // T32: the entries of a segment: a role with job servers merges them with its flujo server by instant; otherwise exactly entries(id).
  segmentEntries(id) {
    const ids = this.segmentIds(id);
    if (id === ALL || ids.length < 2) return this.entries(id);
    if (!this.seg || this.seg.id !== id || this.seg.version !== this.version) {
      this.seg = { id, version: this.version, rows: mergeSources(ids.map((x) => this.get(x)).filter(Boolean).map((s) => ({ id: s.id, label: s.label, entries: s.entries }))) };
    }
    return this.seg.rows;
  }

  // T32: what a view shows about a segment: info(id), and for a role with job servers the union of its sources (loaded when all are, the job count in `jobs`).
  segmentInfo(id) {
    const ids = this.segmentIds(id);
    const base = this.info(id);
    if (id === ALL || ids.length < 2 || !base) return base;
    const all = ids.map((x) => this.get(x)).filter(Boolean);
    const fine = all.filter((s) => !s.error && !(s.kind === "server" && !s.address)); // T43: an idle flujo server does not hide a job's error
    return {
      ...base, count: this.segmentEntries(id).length, hidden: all.reduce((n, s) => n + s.hidden, 0), more: all.some((s) => s.more),
      error: fine.length ? null : base.error ?? all.find((s) => s.error)?.error ?? null, loaded: all.every((s) => s.loaded),
      notice: all.map((s) => s.notice).filter(Boolean).sort((a, b) => b.at - a.at)[0] ?? null, jobs: ids.length - 1,
    };
  }

  // byRole: { BE: terminal|null, FE: terminal|null } (serversByRole). A role whose terminal changed starts clean.
  setServers(byRole) {
    for (const role of ROLES) {
      const s = this.sources.get(serverId(role));
      const t = byRole?.[role] ?? null;
      const address = t ? String(t.address) : null;
      if (s.address !== address) {
        Object.assign(s, { address, entries: [], hidden: 0, raw: "", snap: null, loaded: false, error: null, lines: SERVER_LINES, limit: this.limit, more: false });
        this.bump();
      }
      s.name = t ? String(t.name ?? t.address) : "";
      s.state = t ? String(t.state ?? "") : "";
    }
  }

  // paths: the files to show, in order. Added ones start unloaded, removed ones go; labels get their folder when repeated.
  setFiles(paths) {
    const want = (paths ?? []).map((p) => ({ path: p, id: fileId(p) }));
    const labels = fileLabels(want.map((w) => w.path));
    for (const id of this.fileIds()) if (!want.some((w) => w.id === id)) { this.sources.delete(id); this.bump(); }
    const next = new Map();
    for (const role of ROLES) next.set(serverId(role), this.sources.get(serverId(role)));
    for (const id of this.jobIds()) next.set(id, this.sources.get(id)); // T32: the job servers stay
    want.forEach((w, i) => {
      const cur = this.sources.get(w.id);
      if (cur) { cur.label = labels[i]; next.set(w.id, cur); }
      else { next.set(w.id, this.blank(w.id, "file", labels[i], { path: w.path, name: baseName(w.path) })); this.bump(); }
    });
    this.sources = next;
  }

  // The entries of a source, or (id === ALL) every source merged by instant.
  entries(id) {
    if (id !== ALL) return this.get(id)?.entries ?? [];
    if (!this.merged || this.merged.version !== this.version) {
      this.merged = { version: this.version, rows: mergeSources([...this.sources.values()].map((s) => ({ id: s.id, label: s.label, entries: s.entries }))) };
    }
    return this.merged.rows;
  }

  // Reads the sources `ids` (default: all). -> true when anything changed. A source being read is skipped.
  // T43: each source that changed bumps the version as soon as ITS read ends and calls onChange(id) (the view redraws), so the
  // cached merges (Todos, a BE / FE segment) never show a finished source as loaded with no entries while a slow one is still read.
  async refresh(ids, onChange) {
    const list = (ids ?? this.ids()).map((id) => this.get(id)).filter(Boolean);
    let changed = false;
    await Promise.all(list.map(async (s) => {
      if (s.busy) return;
      s.busy = true;
      let mine = false;
      try { mine = Boolean(s.kind === "server" ? await this.readServer(s) : this.deps.readDelta ? await this.readFileDelta(s) : await this.readFile(s)); }
      catch (e) { const msg = String(e?.message ?? e); if (s.error !== msg) { s.error = msg; mine = true; } s.loaded = true; }
      finally { s.busy = false; }
      if (mine) {
        changed = true;
        this.bump();
        if (typeof onChange === "function") { try { onChange(s.id); } catch { /* the view is gone */ } }
      }
    }));
    return changed;
  }

  // T43: the output of a running server / job: a plain line no keyword upgrades is INFO, not OTRO (an opened file keeps OTRO).
  plainLevel(s) { return s.kind === "server" || s.kind === "job" ? "INFO" : undefined; }

  parse(s, text, firstLine = 1) {
    const { entries, format } = parseText(text, { now: this.deps.now(), fallbackTs: s.anchor, firstLine, plainLevel: this.plainLevel(s) });
    const w = lastWindow(entries, s.limit);
    s.entries = w.entries;
    s.hidden = w.hidden;
    s.format = format;
  }

  async readServer(s) {
    if (!s.address) { const had = s.entries.length > 0 || s.raw !== "" || s.error; s.entries = []; s.raw = ""; s.error = null; s.hidden = 0; s.more = false; const first = !s.loaded; s.loaded = true; return Boolean(had) || first; }
    // C36 item 13: the lines es-servers already read (fresh, this very terminal) replace our own `hc read`; a widened
    // window (Cargar más antiguas) needs more lines than it publishes, so that one reads for itself.
    let text = null;
    let viaShared = false;
    if (this.deps.sharedLog && s.lines <= SERVER_LINES) {
      let sh = null;
      try { sh = this.deps.sharedLog(s.role, s.name); } catch { sh = null; }
      if (typeof sh === "string") { text = sh; viaShared = true; }
    }
    if (text === null) text = await this.deps.hcRead(s.address, s.lines);
    if (text === null || text === undefined) { const e = "No se pudo leer la terminal del servidor"; const was = s.error; s.error = e; s.loaded = true; return was !== e; }
    const first = !s.loaded;
    s.loaded = true;
    if (text === s.raw && !s.dirty && !s.error) return first;
    s.error = null;
    s.dirty = false;
    s.raw = text;
    this.parse(s, text);
    s.more = s.hidden > 0 || text.split("\n").length >= (viaShared ? SHARED_FULL : s.lines);
    s.viaShared = viaShared;
    return true;
  }

  async readFile(s) {
    const now = this.deps.now();
    let snap;
    let t;
    try { t = await this.deps.readText(s.path); } catch { t = undefined; } // unreadable here (outside the allowed folders): the tail script tries
    if (typeof t === "string" && t.length < BIG_CHARS) {
      snap = { mode: "full", size: t.length, head: headOf(t), mtime: 0, text: t.replace(/^\uFEFF/, ""), partial: false };
    } else {
      const r = parseTail(await this.deps.runPs(tailScript(s.path, s.bytes)));
      if (r.missing || r.error) {
        const msg = r.missing ? "No existe el archivo" : r.error;
        const was = s.error;
        s.error = msg; s.loaded = true; s.entries = []; s.hidden = 0; s.snap = null; s.raw = "";
        return was !== msg;
      }
      snap = { mode: "tail", size: r.size, mtime: r.mtime, head: headOf(r.text), text: r.text, partial: r.partial };
    }
    const first = !s.loaded;
    s.loaded = true;
    if (s.notice && now - s.notice.at > NOTICE_MS) { s.notice = null; }
    const rot = detectRotation(s.snap, snap);
    const same = s.snap && !rot && s.snap.mode === snap.mode && s.snap.size === snap.size && (snap.mode === "full" ? s.snap.text === snap.text : s.snap.mtime === snap.mtime);
    if (same && !s.dirty && !s.error) return first;
    if (rot) s.notice = { text: ROTATION_NOTICE[rot], at: now };
    s.error = null;
    s.dirty = false;
    s.snap = snap;
    this.parse(s, snap.text);
    s.more = s.hidden > 0 || snap.partial;
    return true;
  }

  // C36 item 16: a file polled by size. The first read (and a widened one, `dirty`) takes the last `bytes`; the next ones
  // ask only for what was appended after the last byte consumed (the script answers SAME when there is nothing).
  // Truncation / rotation read the tail again with a notice. A text up to FULL_REPARSE_CHARS is parsed whole each
  // time (its format may still be settling); a longer one only parses what is new, joining the lines that continue the
  // last entry (a stack trace arriving in a later poll) to it.
  async readFileDelta(s) {
    const now = this.deps.now();
    const prev = s.dsnap;
    const fresh = s.dirty || !prev;
    const raw = await this.deps.readDelta(s.path, { offset: fresh ? -1 : prev.next, bytes: s.bytes, head: fresh ? "" : prev.head });
    const r = parseDelta(raw);
    if (r.missing || r.error) {
      const msg = r.missing ? "No existe el archivo" : r.error;
      const was = s.error;
      Object.assign(s, { error: msg, loaded: true, entries: [], hidden: 0, snap: null, dsnap: null, raw: "", text: null, more: false });
      return was !== msg;
    }
    const first = !s.loaded;
    s.loaded = true;
    if (s.notice && now - s.notice.at > NOTICE_MS) s.notice = null;
    const snap = { next: r.next, head: r.head, size: r.size, mtime: r.mtime };
    if (r.status === "SAME" || (r.status === "APPEND" && !fresh && r.text === "")) { // nothing new (or only a line still being written, held back)
      const had = s.error;
      s.error = null;
      s.dsnap = snap;
      return first || Boolean(had);
    }
    if (r.status === "APPEND" && !fresh) {
      if (s.endsNL === false) { s.dsnap = null; return this.readFileDelta(s); } // the last line had no newline and grew: read it again whole
      s.error = null;
      s.dsnap = snap;
      this.appendText(s, r.text, now);
      return true;
    }
    // START, a widened read, GAP, TRUNCATED, ROTATED: the text is the last bytes of the file
    const rot = r.status === "TRUNCATED" ? "truncated" : r.status === "ROTATED" ? "rotated" : null;
    if (rot) s.notice = { text: ROTATION_NOTICE[rot], at: now };
    let text = r.text;
    if (r.from > 0) { const nl = text.indexOf("\n"); text = nl >= 0 ? text.slice(nl + 1) : ""; } // the first line is cut
    s.error = null;
    s.dirty = false;
    s.dsnap = snap;
    s.moreBytes = r.from > 0;
    s.text = text.length <= FULL_REPARSE_CHARS ? text : null;
    s.endsNL = text === "" || text.endsWith("\n");
    s.lineCount = countLines(text);
    this.parse(s, text);
    s.more = s.hidden > 0 || s.moreBytes;
    return true;
  }

  // The new complete lines of a file (APPEND) into the entries of the source.
  appendText(s, d, now) {
    s.endsNL = d.endsWith("\n");
    if (s.text !== null) {
      s.text += d;
      s.lineCount += countLines(d);
      this.parse(s, s.text);
      if (s.text.length > FULL_REPARSE_CHARS) s.text = null; // from now on only the new part is parsed (the format stays)
      s.more = s.hidden > 0 || s.moreBytes;
      return;
    }
    const lines = stripAnsi(d).split("\n").map((l) => l.replace(/\r+$/, ""));
    if (s.endsNL) lines.pop();
    const last = s.entries[s.entries.length - 1];
    let i = 0;
    if (last) {
      const structured = s.format !== "plain";
      let open = blockOpen(last); // T43: an object block whose lines arrive in a later poll
      for (; i < lines.length; i++) {
        const line = lines[i];
        if (!line.trim()) continue; // blank: it is the entry above's, and is not stored
        if (last.format === "canonical" && line.startsWith("  ")) { last.lines.push(line); continue; }
        if (open && !parseHead(line)) { last.lines.push(line); if (/^[}\]]/.test(line)) open = false; continue; }
        if (!parseHead(line) && isContinuation(line, structured)) { last.lines.push(line); continue; }
        break;
      }
      if (i > 0) { last.text = last.lines.join("\n"); delete last._lc; }
    }
    const rest = lines.slice(i).join("\n");
    let added = [];
    if (rest.trim()) {
      added = parseText(rest, { now, fallbackTs: last?.eff ?? s.anchor, firstLine: s.lineCount + 1 + i, format: s.format, plainLevel: this.plainLevel(s) }).entries;
      for (const e of added) { if (e.ts === null && e.tod === null && last) e.eff = last.eff; else break; } // no time: the instant of the entry above
    }
    s.lineCount += lines.length;
    const w = lastWindow(s.entries.concat(added), s.limit);
    s.entries = w.entries;
    s.hidden += w.hidden;
    s.more = s.hidden > 0 || s.moreBytes;
  }

  // Cargar más antiguas: widen the window (and what is read) of one source, then read it again.
  async loadMore(id) {
    const s = this.get(id);
    if (!s || !s.more) return false;
    s.limit += this.limit;
    if (s.kind === "server") s.lines += SERVER_LINES;
    else s.bytes += s.kind === "job" ? JOB_TAIL_BYTES : TAIL_BYTES;
    s.dirty = true;
    return this.refresh([id]);
  }

  // What a view shows about a source.
  info(id) {
    if (id === ALL) {
      const all = [...this.sources.values()];
      return { id, label: "Todos", kind: "all", count: this.entries(ALL).length, hidden: all.reduce((n, s) => n + s.hidden, 0), more: false, error: null, notice: all.map((s) => s.notice).filter(Boolean).sort((a, b) => b.at - a.at)[0] ?? null, loaded: all.every((s) => s.loaded) };
    }
    const s = this.get(id);
    if (!s) return null;
    return { id, label: s.label, kind: s.kind, count: s.entries.length, hidden: s.hidden, more: s.more, error: s.error, notice: s.notice, loaded: s.loaded, format: s.format, address: s.address, name: s.name, state: s.state, path: s.path, role: s.role };
  }
}
