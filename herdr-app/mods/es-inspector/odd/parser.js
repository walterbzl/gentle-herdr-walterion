// flujo/odd/parser.mjs: lee un documento ODD (odd/tasks/<feature>.md), canónico o heredado. Puro: sin archivos, sin red.
// Es una copia ampliada de mods/es-inspector/auditor/odd.js (no se importa desde allí: este paquete viaja solo).
//
// Formato canónico (ver docs/FORMATO-ODD.md):
//   - [ ] T3 [S1,S2] título — route: writer — commit: 7fb679e — status: blocked (espera X) — nota: …
// Formatos heredados que también se leen: tabla por nombre de columna, viñeta `- R1. S1 · título · worker · commit: x`,
// encabezado `### T1 título ✓` y el `- [x] 1.2 título` de OpenSpec (grupos `## 1. Backend`).
//
// parseOdd(text, file) -> { file, title, header[], sections, specs[], extra[], tasks[], strays[], log[], logPre[], progress }

export const ID_RE = "(?:T\\d+[a-z]*|R\\d+[a-z]*|\\d+(?:\\.\\d+)+)";
const HASH_RE = /\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/gi;
const HASH_ONLY = /^[\s`]*(?=[0-9a-f]*\d)[0-9a-f]{7,40}[\s`]*$/i;
const DONE_WORD = /^(?:hech[ao]|done|ok|completad[ao]|terminad[ao]|cerrad[ao]|listo|✓|✅)(?![\p{L}\d])/iu;
const TASK_ID = new RegExp(`^\`?(${ID_RE})\`?(?![\\w])[.:)]?\\s*(.*)$`);
const SPEC_LEAD = /^(?:S\d+(?:\s*[–—-]\s*S?\d+)?\s*(?:[,/&+]|\by\b)?\s*)+/i;
const SPEC_LIST = /^S\d+(?:\s*[–—-]\s*S?\d+)?(?:\s*[,/&+]\s*S\d+(?:\s*[–—-]\s*S?\d+)?)*$/i;
const ALIAS = { specs: "specs", especificaciones: "specs", tasks: "tasks", tareas: "tasks", log: "log", registro: "log", bitacora: "log", bitácora: "log" };

const vlen = (s) => [...String(s)].length;
export const bare = (s) => String(s ?? "").replace(/`/g, "").trim();
export const isDash = (s) => /^[\s—–-]*$/.test(bare(s)) || /^n\/a$/i.test(bare(s));
const plain = (s) => String(s ?? "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
// T45: `\|` inside a cell is an escaped pipe (Markdown tables), text of the cell and never a column break.
const cellsOf = (line) => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|\s*$/, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
// T45: `~~título~~` (Markdown strike, the usual mark of a dropped task): the markers never reach the title; a title struck AS A WHOLE adds
// `struck: true` to the record (a partial strike only loses its markers). -> { title, struck }
function unstrike(s) {
  const t = String(s ?? "").trim();
  const whole = /^~~(.+)~~$/s.exec(t);
  return { title: t.replace(/~~(.+?)~~/g, "$1"), struck: Boolean(whole) && !whole[1].includes("~~") };
}

// "S1–S3" -> S1, S2, S3; "S1, S2" -> S1, S2
export function specsIn(text) {
  const out = [];
  for (const m of String(text ?? "").matchAll(/\bS(\d+)(?:\s*[–—-]\s*S?(\d+))?/gi)) {
    const a = Number(m[1]);
    const z = m[2] ? Number(m[2]) : a;
    const ids = z >= a && z - a <= 40 ? Array.from({ length: z - a + 1 }, (_, i) => `S${a + i}`) : [`S${a}`];
    for (const id of ids) if (!out.includes(id)) out.push(id);
  }
  return out;
}

// Palabra de estado (canónica o heredada) -> "done" | "in_progress" | "blocked" | "dropped" | "pending" | null
export function normStatus(word) {
  const w = bare(word).toLowerCase();
  if (/^(in[_ -]?progress|en[_ -]?(curso|progreso)|doing|wip|working)/.test(w)) return "in_progress";
  if (/^(blocked|bloquead)/.test(w)) return "blocked";
  if (/^(dropped|descartad|cancelad|obsolet)/.test(w)) return "dropped";
  if (DONE_WORD.test(w)) return "done";
  if (/^(pending|pendiente|todo|abiert)/.test(w)) return "pending";
  return null;
}

const hashesOf = (s) => [...String(s ?? "").matchAll(HASH_RE)].map((m) => m[0]);
// `writer (espera X)` -> { route: "writer", routeNote: "espera X" }
function splitRoute(raw) {
  const v = bare(raw);
  const note = [...v.matchAll(/\(([^)]*)\)/g)].map((m) => m[1].trim()).filter(Boolean).join("; ");
  return { route: isDash(v) ? "" : v.replace(/\s*\([^)]*\)/g, "").replace(/\s+/g, " ").trim(), routeNote: note };
}
// `in_progress (espera X)` -> { status: "in_progress", statusNote: "espera X" }
function splitStatus(raw) {
  const m = /^\s*([^\s(]+)\s*(?:\((.*)\))?\s*(.*)$/.exec(String(raw ?? ""));
  return { status: m ? normStatus(m[1]) : null, statusNote: m ? [m[2], m[3]].filter(Boolean).join(" ").trim() : "" };
}

function mkTask(o) {
  const t = { id: "", done: false, status: "pending", specs: [], title: "", route: "", routeNote: "", commit: "", commits: [], statusNote: "", notes: [], body: [], group: "", ...o };
  const u = unstrike(t.title);
  t.title = u.title;
  if (u.struck) t.struck = true;
  t.commits = hashesOf(t.commit);
  if (t.status === "done" || t.status === "pending") t.status = t.done ? "done" : "pending";
  t.done = t.status === "done";
  return t;
}

// One line of the Tasks section -> a task record, { header } for a table header, "separator", or null.
function taskOfLine(line, cols) {
  const cb = new RegExp(`^\\s*[-*]\\s+\\[([ xX])\\]\\s+(${ID_RE})\\b\\.?\\s*(.*)$`).exec(line);
  if (cb) {
    let rest = cb[3].replace(/^\s*\[\s*[-–—]?\s*\]\s*/, ""); // `[-]`: tarea sin spec (formato canónico)
    const notes = [];
    let specs = [];
    const ref = /\[(S\d+[^\]]*)\]/i.exec(rest);
    if (ref) {
      specs = specsIn(ref[1]);
      if (!SPEC_LIST.test(ref[1].trim())) notes.push(`ref: ${ref[1].trim()}`); // `[S10 | C13 C14]`: lo que no es un S# no se pierde
      rest = rest.replace(ref[0], " ");
    }
    const segs = rest.split(/\s+[—–]\s+/).map((x) => x.trim());
    const o = { id: cb[2], done: cb[1] !== " ", specs, title: segs[0].replace(/\s+/g, " ").trim(), notes };
    let explicit = null;
    for (const seg of segs.slice(1)) {
      const k = /^(route|ruta|commits?|status|estado|nota|notas|note)\s*:\s*(.*)$/i.exec(seg);
      if (!k) { if (seg) notes.push(seg); continue; }
      const key = k[1].toLowerCase();
      if (key === "route" || key === "ruta") Object.assign(o, splitRoute(k[2]));
      else if (/^commit/.test(key)) o.commit = isDash(k[2]) ? "" : k[2].trim();
      else if (key === "status" || key === "estado") { const s = splitStatus(k[2]); explicit = s.status; o.statusNote = s.statusNote; if (!s.status && k[2].trim()) notes.push(`${k[1]}: ${k[2].trim()}`); }
      else if (k[2].trim()) notes.push(k[2].trim());
    }
    if (explicit && explicit !== "done" && explicit !== "pending") o.status = explicit;
    return mkTask(o);
  }
  if (/^\s*\|/.test(line)) {
    const c = cellsOf(line);
    if (c.every((x) => /^:?-{2,}:?$/.test(x))) return "separator";
    // Las columnas se buscan POR NOMBRE de cabecera, nunca por posición: ID, Título | Tarea, Spec(s), Ruta | Owner | Responsable, Estado, Commit(s), Evidencia.
    if (/^(?:id|#|tarea|task)$/i.test(c[0]) || c.some((x) => /^id$/i.test(x))) {
      const find = (re) => c.findIndex((x) => re.test(x));
      const id = find(/^(?:id|#)$/i);
      const idCol = id >= 0 ? id : 0;
      const title = find(/^(?:t[ií]tulo|title|tarea|task|nombre|descripci[oó]n)$/i);
      return { header: { names: c, id: idCol, title: title === idCol ? -1 : title, specs: find(/^specs?$/i), route: find(/^(?:ruta|route|owner|responsable|due[nñ]o|asignad[oa])$/i), estado: find(/^(?:estado|status|state)$/i), commit: find(/^commits?$/i), evid: find(/^(?:evidencia|evidence|findings|detalle)/i) } };
    }
    if (!cols) return null;
    const m = TASK_ID.exec(c[cols.id ?? 0] ?? "");
    if (!m) return null;
    const at = (i) => (i >= 0 && i < c.length ? c[i] : "");
    const commitCell = at(cols.commit);
    const evid = at(cols.evid);
    const commit = !isDash(commitCell) ? bare(commitCell) : HASH_ONLY.test(evid) ? bare(evid) : "";
    const estadoRaw = bare(at(cols.estado));
    let status = cols.estado >= 0 ? normStatus(estadoRaw) : null;
    const done = status === "done" || (cols.estado < 0 && cols.commit >= 0 && hashesOf(bare(commitCell)).length > 0);
    const titleCell = cols.title >= 0 && !isDash(at(cols.title)) ? plain(at(cols.title)) : "";
    const title = titleCell || plain(m[2]) || (!isDash(evid) && !HASH_ONLY.test(evid) ? plain(evid) : "") || plain(at(cols.route));
    const rt = splitRoute(at(cols.route));
    const notes = [];
    if (cols.estado >= 0 && estadoRaw && !isDash(estadoRaw) && (status === null || vlen(estadoRaw) > 14 || /[(—:,]/.test(estadoRaw))) notes.push(`${plain(cols.names[cols.estado])}: ${plain(estadoRaw)}`);
    if (!isDash(evid) && !HASH_ONLY.test(evid) && plain(evid) !== title) notes.push(`${plain(cols.names[cols.evid])}: ${plain(evid)}`);
    const used = new Set([cols.id, cols.title, cols.specs, cols.route, cols.estado, cols.commit, cols.evid]);
    c.forEach((cell, i) => { if (!used.has(i) && !isDash(cell) && cols.names[i]) notes.push(`${plain(cols.names[i])}: ${plain(cell)}`); }); // columnas sin mapa: nunca se pierden
    if (status === null || status === "done") status = done ? "done" : "pending";
    return mkTask({ id: m[1], done, status, specs: specsIn(at(cols.specs)), title, ...rt, commit, notes });
  }
  const bullet = new RegExp(`^\\s*[-*]\\s+(T\\d+[a-z]*|R\\d+[a-z]*)[.:)]?\\s+(.*)$`).exec(line);
  if (bullet) {
    const parts = bullet[2].split(/\s+·\s+/).map((x) => x.trim());
    const lead = /^S\d/i.test(parts[0]);
    const first = lead ? parts[0].replace(SPEC_LEAD, "").trim() : parts[0];
    const title = first || parts[1] || "";
    const rest = first ? parts.slice(1) : parts.slice(2);
    const commit = /\bcommits?:\s*(.+?)\s*$/i.exec(bullet[2]);
    const routePart = rest.find((x) => !/^commits?:/i.test(x) && !/^risk\b/i.test(x)) ?? "";
    const notes = rest.filter((x) => x !== routePart && !/^commits?:/i.test(x)).map((x) => x.trim()).filter(Boolean);
    return mkTask({ id: bullet[1], done: Boolean(commit && hashesOf(commit[1]).length), specs: lead ? specsIn(parts[0].slice(0, parts[0].length - first.length)) : [], ...splitRoute(routePart.split(/\s+/)[0] ?? ""), commit: commit ? commit[1].trim() : "", title, notes: routePart.split(/\s+/).length > 1 ? [routePart.split(/\s+/).slice(1).join(" "), ...notes] : notes });
  }
  const head = /^#{3,4}\s+(T\d+[a-z]*|R\d+[a-z]*)\b[.:)]?\s*(.*)$/.exec(line);
  if (head) {
    const raw = head[2];
    const mark = /[✓✅]|\((?:hech[ao]|done)\)/gi;
    return mkTask({ id: head[1], done: /[✓✅]|\((?:hech[ao]|done)\)/i.test(raw), specs: specsIn(/\[(S[^\]]*)\]/.exec(raw)?.[1] ?? ""), title: raw.replace(/\[S[^\]]*\]/, "").replace(mark, "").trim(), heading: true });
  }
  return null;
}

const quoteInner = (s) => { const t = s.trim(); const m = /^«(.*)»$/s.exec(t); return m ? m[1] : t; };
const LOG_RE = /^\s*[-*]\s+L(\d+)\b\s*(?:\((\d{4}-\d{2}(?:-\d{2})?[^)]{0,30}|s\/f)\))?\s*:?\s*(.*)$/;

export function parseOdd(text, file = "") {
  const lines = String(text ?? "").replace(/^\uFEFF/, "").split(/\r?\n/);
  const doc = { file: String(file ?? ""), title: "", header: [], sections: { specs: false, tasks: false, log: false }, specs: [], extra: [], tasks: [], strays: [], log: [], logPre: [], specStrays: [], progress: null };
  let at = "head";
  let cols = null;
  let group = "";
  let curSpec = null;
  let curTask = null;
  let curLog = null;
  let curExtra = null;
  for (const line of lines) {
    const h2 = /^##\s+(.+?)\s*$/.exec(line);
    if (h2) {
      const first = h2[1].split(/\s+/)[0].toLowerCase().replace(/[:.]+$/, "");
      const alias = ALIAS[first];
      cols = null; curSpec = null; curTask = null; curLog = null; curExtra = null;
      if (alias) { at = alias; doc.sections[alias] = true; group = ""; }
      else if (/^\d+$/.test(first)) { at = "tasks"; doc.sections.tasks = true; group = h2[1].replace(/^\d+\.?\s*/, "").trim(); } // `## 1. Backend`: grupo de un tasks.md de OpenSpec
      else { at = "extra"; curExtra = { name: h2[1], lines: [] }; doc.extra.push(curExtra); }
      continue;
    }
    if (at === "head") {
      const h1 = /^#\s+(.+?)\s*$/.exec(line);
      if (h1 && !doc.title) doc.title = h1[1];
      else if (line.trim() && !/^#\s/.test(line)) doc.header.push(line.trimEnd());
    } else if (at === "specs") {
      const m = /^\s*[-*]\s+\*\*(S\d+)\b([^*]*)\*\*(.*)$/i.exec(line);
      if (m) {
        const boldTitle = m[2].replace(/^\s*[·:\-–—]\s*/, "").replace(/\s*\.\s*$/, "").trim();
        const after = m[3].replace(/^\s*[:.\-–—]?\s*/, "").trim();
        curSpec = { id: m[1].toUpperCase(), title: boldTitle || after, text: boldTitle ? after : "", quotes: [], bullets: [] };
        doc.specs.push(curSpec);
      } else if (line.trim()) {
        const q = /^\s*>\s?(.*)$/.exec(line);
        const b = /^\s+[-*]\s+(.*)$/.exec(line);
        if (!curSpec) doc.specStrays.push(line.trimEnd());
        else if (q) curSpec.quotes.push(quoteInner(q[1]));
        else if (b) curSpec.bullets.push(b[1].trim());
        else curSpec.bullets.push(line.trim().replace(/^[-*]\s+/, ""));
      }
    } else if (at === "tasks") {
      const t = taskOfLine(line, cols);
      if (t === "separator") continue;
      if (t?.header) { cols = t.header; continue; }
      if (t) { t.group = group; doc.tasks.push(t); curTask = t; continue; }
      if (!line.trim()) continue;
      if (/^\s*\|/.test(line)) continue;
      cols = null;
      if (curTask && (/^\s+\S/.test(line) || curTask.heading)) curTask.body.push(line.trim());
      else doc.strays.push(line.trim());
    } else if (at === "log") {
      const m = LOG_RE.exec(line);
      if (m) { curLog = { id: `L${m[1]}`, num: Number(m[1]), date: m[2] ?? "", text: m[3].trim(), cont: [] }; doc.log.push(curLog); }
      else if (line.trim()) { if (curLog) curLog.cont.push(line.trimEnd()); else doc.logPre.push(line.trim()); }
    } else if (at === "extra" && curExtra) curExtra.lines.push(line);
  }
  doc.progress = progressOf(doc.tasks);
  return doc;
}

// Las tareas descartadas (dropped) no cuentan en el total: `hechas/total`.
export function progressOf(tasks) {
  const live = tasks.filter((t) => t.status !== "dropped");
  const done = live.filter((t) => t.done).length;
  return { done, total: live.length, open: live.length - done, inProgress: live.filter((t) => t.status === "in_progress").length, blocked: live.filter((t) => t.status === "blocked").length, dropped: tasks.length - live.length };
}
