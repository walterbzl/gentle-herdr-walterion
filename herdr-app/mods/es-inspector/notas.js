// notas.js: the note store of the notes drawer (flujo-agentes S26, contract C32). Pure: no host imports; the file
// system is injected (`io`), so node tests it against temp folders (flujo/tests/notas/). The mod (main.js) injects the
// host's fs / writeTextFile through notasio.js.
//
// Layout on disk (outside every repo): <appHome>/data/notas/
//   <slug>/            one folder per project (B-M2: `<leaf slug>-<hash8>` of the C30 project's ROOT, project.js `slugOf`, so two
//                      projects with the same folder name never share notes; the old leaf-only folder is adopted once by
//                      project.js `migrateProjectData`); notes are plain `.md`
//   _global/           notes that belong to no project
//   _papelera/         deleted notes, moved here (never erased by the mod)
//   <folder>/.notas.json   { "<file>.md": { "title", "mtime" } }: the host's fs has no stat, so the app remembers
//                      when it last wrote each note and its title (a note made elsewhere falls back to its first
//                      line / file name, and to io.mtimes() when the host offers it).
// Quick capture appends `- [HH:MM] text` to `Captura rápida.md` of the section. Saves go through io.writeText(path, text,
// expected), which refuses a stale snapshot; on a refusal both versions are kept (`<name>-conflicto-<hhmm>.md`).
//
//   io: { exists(p), readdir(p) -> names, readText(p) -> string|null, writeText(p, text, expected|null) (rejects on a
//         stale snapshot), mkdirp(p), remove(p), mtimes?(dir) -> { name: ms } }

export const QUICK_FILE = "Captura rápida.md";
export const QUICK_TITLE = "Captura rápida";
export const GLOBAL_ID = "_global";
export const TRASH_ID = "_papelera";
export const META_FILE = ".notas.json";
export const SAVE_DEBOUNCE_MS = 800;

const MAX_STEM = 60;

// ---- names ---------------------------------------------------------------------------------------------------

// B-M2: the folder name of a project's notes = its identity (`<leaf slug>-<hash8>` of the root; never empty).
export { slugOf, legacySlugOf } from "./project.js";
import { slugOf } from "./project.js";

const stripAccents = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");

// A note's file stem from its title: kebab-case, no accents, at most 60 chars; "nota" when nothing is left.
// B-L4: a stem that is a Windows device name (con, prn, aux, nul, com1-9, lpt1-9) cannot be a file name: `nota-` goes first.
const RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/;
export function kebab(title) {
  const s = stripAccents(title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, MAX_STEM).replace(/-+$/g, "");
  if (RESERVED.test(s)) return `nota-${s}`;
  return s || "nota";
}

export const stemOf = (file) => String(file ?? "").replace(/\.md$/i, "");
const lc = (s) => String(s ?? "").toLowerCase();

// `stem.md`, or `stem-2.md`, `stem-3.md`... that no name in `existing` (case-insensitive: Windows) already has.
export function uniqueFile(existing, stem, ext = ".md") {
  const taken = new Set([...existing].map(lc));
  let name = `${stem}${ext}`;
  for (let n = 2; taken.has(lc(name)); n++) name = `${stem}-${n}${ext}`;
  return name;
}

const z2 = (n) => String(n).padStart(2, "0");
export const ymd = (now) => `${now.getFullYear()}-${z2(now.getMonth() + 1)}-${z2(now.getDate())}`;
export const hm = (now) => `${z2(now.getHours())}:${z2(now.getMinutes())}`;
const hhmm = (now) => `${z2(now.getHours())}${z2(now.getMinutes())}`;

// `<stem>-conflicto-<hhmm>.md` (a stem that already is a conflict copy loses that suffix first), made unique.
export function conflictFile(file, existing, now) {
  const base = stemOf(file).replace(/-conflicto-\d{4}(?:-\d+)?$/i, "");
  return uniqueFile(existing, `${base}-conflicto-${hhmm(now)}`);
}

// ---- paths ---------------------------------------------------------------------------------------------------

const clean = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
export const notasBase = (appHome) => `${clean(appHome)}/data/notas`;
export const sectionDir = (base, sectionId) => `${clean(base)}/${sectionId}`;
export const notePath = (dir, file) => `${clean(dir)}/${file}`;

// The sections to show, project first: [{ id, kind, label, dir }]. `project`: C30's leaf name and `root` its folder
// ("" = none: Global only); the folder is named after the root's identity.
export function sectionsFor(base, project, root = "") {
  const out = [];
  if (project && root) out.push({ id: slugOf(root), kind: "project", label: `Proyecto · ${project}`, dir: sectionDir(base, slugOf(root)) });
  out.push({ id: GLOBAL_ID, kind: "global", label: "Global", dir: sectionDir(base, GLOBAL_ID) });
  return out;
}

// B-L6: the open note (`cur` = { dir }) still belongs to what is shown: Global, or the current project's section.
export const ownsNote = (cur, sections) => !cur || sections.some((s) => s.dir === cur.dir);

// ---- snippets ------------------------------------------------------------------------------------------------

const SNIPPETS = (now) => ({ fecha: ymd(now), hora: hm(now) });
const SNIPPET_RE = /\{(fecha|hora)\}/gi;

export const expandSnippets = (text, now) => String(text ?? "").replace(SNIPPET_RE, (_m, k) => SNIPPETS(now)[k.toLowerCase()]);

// Expands the snippets of an editor's text keeping the caret where it was in the text (a snippet before the caret
// shifts it by the length change; one under it puts the caret after the expansion). -> { text, cursor, changed }.
export function expandAtCursor(text, cursor, now) {
  const src = String(text ?? "");
  let out = "";
  let last = 0;
  let caret = Math.max(0, Math.min(Number(cursor) || 0, src.length));
  let outCaret = null;
  const table = SNIPPETS(now);
  for (const m of src.matchAll(SNIPPET_RE)) {
    out += src.slice(last, m.index);
    const rep = table[m[1].toLowerCase()];
    const start = out.length;
    out += rep;
    last = m.index + m[0].length;
    if (outCaret === null && caret > m.index && caret < last) outCaret = start + rep.length; // inside the token
  }
  out += src.slice(last);
  if (outCaret === null) {
    // the caret sits in plain text: re-count what precedes it
    outCaret = expandSnippets(src.slice(0, caret), now).length;
  }
  return { text: out, cursor: outCaret, changed: out !== src };
}

// ---- meta ----------------------------------------------------------------------------------------------------

export function parseMeta(text) {
  try {
    const j = JSON.parse(String(text ?? "").replace(/^\uFEFF/, ""));
    return j && typeof j === "object" && !Array.isArray(j) ? j : {};
  } catch {
    return {};
  }
}

// Reads, changes and writes the folder's meta file with the stale-snapshot check; a refusal (another copy of the mod
// wrote in between) re-reads and applies `fn` again. A meta that cannot be written never fails the note operation.
async function updateMeta(io, dir, fn) {
  const file = notePath(dir, META_FILE);
  for (let i = 0; i < 4; i++) {
    const current = await io.readText(file);
    const meta = parseMeta(current);
    fn(meta);
    try {
      await io.writeText(file, `${JSON.stringify(meta, null, 2)}\n`, current ?? null);
      return true;
    } catch { /* stale or busy: read again */ }
  }
  return false;
}

// ---- listing, sorting, searching -----------------------------------------------------------------------------

const isNoteFile = (n) => /\.md$/i.test(String(n)) && !String(n).startsWith(".");

// A note made outside the app: its first non-empty line without the Markdown heading marks, else the file name.
export function titleFromContent(content, file) {
  for (const raw of String(content ?? "").split(/\r?\n/)) {
    const t = raw.replace(/^\s*#+\s*/, "").trim();
    if (t) return t.slice(0, 80);
  }
  return stemOf(file);
}

// Every note of a folder: [{ file, title, mtime, content, quick }]. Unsorted (see sortNotes).
export async function listNotes(io, dir) {
  let names = [];
  try { names = (await io.readdir(dir)) ?? []; } catch { names = []; }
  const files = names.filter(isNoteFile);
  if (!files.length) return [];
  const meta = parseMeta(await io.readText(notePath(dir, META_FILE)));
  const missing = files.some((f) => !(Number(meta[f]?.mtime) > 0));
  let stamps = {};
  if (missing && io.mtimes) { try { stamps = (await io.mtimes(dir)) ?? {}; } catch { stamps = {}; } }
  // B-M7: the stamps io.mtimes found are stored in the meta, so the next listing does not ask the host again.
  const learned = Object.fromEntries(files.filter((f) => !(Number(meta[f]?.mtime) > 0) && Number(stamps[f]) > 0).map((f) => [f, Number(stamps[f])]));
  if (Object.keys(learned).length) {
    await updateMeta(io, dir, (m) => { for (const [f, t] of Object.entries(learned)) if (!(Number(m[f]?.mtime) > 0)) m[f] = { ...(m[f] ?? {}), mtime: t }; });
  }
  const notes = [];
  for (const file of files) {
    const content = (await io.readText(notePath(dir, file))) ?? "";
    const m = meta[file] ?? {};
    notes.push({
      file,
      title: String(m.title || "") || (file === QUICK_FILE ? QUICK_TITLE : titleFromContent(content, file)),
      mtime: Math.max(Number(m.mtime) || 0, Number(stamps[file]) || 0),
      content,
      quick: file === QUICK_FILE,
    });
  }
  return notes;
}

// The quick-capture note first, then the most recently modified, then by title.
export function sortNotes(notes) {
  return [...notes].sort((a, b) => (b.quick - a.quick) || (b.mtime - a.mtime) || String(a.title).localeCompare(String(b.title), "es", { sensitivity: "base" }));
}

const fold = (s) => stripAccents(s).toLowerCase();

// Notes whose title or content has every word of the query (accents and case ignored). Title hits come first.
// Each result carries `hit` ("title" | "content" | "") and `snippet` (the first matching content line).
export function searchNotes(notes, query) {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return notes.map((n) => ({ ...n, hit: "", snippet: "" }));
  const out = [];
  for (const n of notes) {
    const title = fold(n.title);
    const body = fold(n.content);
    if (!terms.every((t) => title.includes(t) || body.includes(t))) continue;
    const inTitle = terms.every((t) => title.includes(t));
    let snippet = "";
    if (!inTitle) {
      const line = String(n.content).split(/\r?\n/).find((l) => terms.some((t) => fold(l).includes(t)));
      snippet = (line ?? "").trim().slice(0, 100);
    }
    out.push({ ...n, hit: inTitle ? "title" : "content", snippet });
  }
  return [...out.filter((n) => n.hit === "title"), ...out.filter((n) => n.hit !== "title")];
}

// "hoy 14:05", "ayer 09:10", "12 nov", with the year when it is another one; "—" when unknown.
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
export function formatModified(ms, now) {
  if (!(Number(ms) > 0)) return "—";
  const d = new Date(ms);
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff === 0) return `hoy ${hm(d)}`;
  if (diff === 1) return `ayer ${hm(d)}`;
  return d.getFullYear() === now.getFullYear() ? `${d.getDate()} ${MONTHS[d.getMonth()]}` : `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

// ---- writing -------------------------------------------------------------------------------------------------

const asFiles = async (io, dir) => { try { return ((await io.readdir(dir)) ?? []).map(String); } catch { return []; } };

// A new note `# <title>` in the folder (default title `Nota <fecha> <hora>`). -> { file, title, content, mtime }.
export async function createNote(io, dir, title, now) {
  const t = String(title ?? "").replace(/\s+/g, " ").trim() || `Nota ${ymd(now)} ${hm(now)}`;
  await io.mkdirp(dir);
  const content = `# ${t}\n\n`;
  for (let i = 0; i < 6; i++) {
    const file = uniqueFile(await asFiles(io, dir), kebab(t));
    try {
      await io.writeText(notePath(dir, file), content, null);
    } catch (e) {
      if (i === 5) throw e;
      continue; // someone made that name meanwhile: pick the next one
    }
    const mtime = now.getTime();
    await updateMeta(io, dir, (m) => { m[file] = { title: t, mtime }; });
    return { file, title: t, content, mtime };
  }
  throw new Error("No se pudo crear la nota");
}

// Saves `text` over `file`, which the caller last saw as `expected` (null: a new file). The host refuses a stale
// snapshot; then BOTH versions are kept: the other one stays in place and ours goes to `<name>-conflicto-<hhmm>.md`.
// -> { ok: true, file, mtime } | { ok: false, conflict: true, file: <our copy>, mtime }.
export async function saveNote(io, dir, file, text, expected, now) {
  const path = notePath(dir, file);
  const mtime = now.getTime();
  const noted = (f) => updateMeta(io, dir, (m) => { m[f] = { ...(m[f] ?? {}), mtime, title: m[f]?.title || titleFromContent(text, f) }; });
  try {
    await io.writeText(path, text, expected ?? null);
    await noted(file);
    return { ok: true, file, mtime };
  } catch (e) {
    const now2 = await io.readText(path);
    if (now2 === text) { await noted(file); return { ok: true, file, mtime }; } // already what we wanted
    if (now2 === null && expected !== null) { // the file vanished: recreate it
      await io.writeText(path, text, null);
      await noted(file);
      return { ok: true, file, mtime };
    }
    if (now2 === (expected ?? null)) throw e; // not stale: a real write failure
    const copy = conflictFile(file, await asFiles(io, dir), now);
    await io.writeText(notePath(dir, copy), text, null);
    const base = (parseMeta(await io.readText(notePath(dir, META_FILE)))[file]?.title) || titleFromContent(text, file);
    await updateMeta(io, dir, (m) => { m[copy] = { title: `${base} (conflicto ${hhmm(now)})`, mtime }; });
    return { ok: false, conflict: true, file: copy, mtime };
  }
}

// Quick capture: appends `- [HH:MM] <text>` (snippets expanded, one line) to `Captura rápida.md`, creating it with a
// heading. -> { ok: true, line, content, mtime } | { ok: false, error }.
export async function appendCapture(io, dir, text, now) {
  const body = expandSnippets(String(text ?? ""), now).replace(/\s+/g, " ").trim();
  if (!body) return { ok: false, error: "Escribe algo para capturar" };
  const line = `- [${hm(now)}] ${body}`;
  const path = notePath(dir, QUICK_FILE);
  await io.mkdirp(dir);
  for (let i = 0; i < 3; i++) {
    const current = await io.readText(path);
    const next = current === null ? `# ${QUICK_TITLE}\n\n${line}\n` : `${current}${current === "" || current.endsWith("\n") ? "" : "\n"}${line}\n`;
    try {
      await io.writeText(path, next, current);
    } catch (e) {
      if (i === 2) throw e;
      continue; // changed between the read and the write: append to the new text
    }
    const mtime = now.getTime();
    await updateMeta(io, dir, (m) => { m[QUICK_FILE] = { title: QUICK_TITLE, mtime }; });
    return { ok: true, line, content: next, mtime };
  }
  return { ok: false, error: "No se pudo guardar la captura" };
}

// Renames a note: new title, and a new file name from it (kebab-case, unique) unless the stem would not change. The
// first line `# <old title>` follows. The quick-capture note keeps its name. -> { ok, file, title, content, mtime, error }.
export async function renameNote(io, dir, file, newTitle, now) {
  const title = String(newTitle ?? "").replace(/\s+/g, " ").trim();
  if (!title) return { ok: false, error: "El título no puede quedar vacío" };
  if (file === QUICK_FILE) return { ok: false, error: "«Captura rápida» no se puede renombrar" };
  const current = await io.readText(notePath(dir, file));
  if (current === null) return { ok: false, error: "La nota ya no existe" };
  const meta = parseMeta(await io.readText(notePath(dir, META_FILE)));
  const old = String(meta[file]?.title || "") || titleFromContent(current, file);
  const first = current.split(/\r?\n/, 1)[0];
  const content = first.replace(/^\s*#+\s*/, "").trim() === old && /^\s*#/.test(first) ? current.replace(first, `# ${title}`) : current;
  const mtime = now.getTime();
  const others = (await asFiles(io, dir)).filter((f) => lc(f) !== lc(file));
  const stem = kebab(title);
  const next = kebab(old) === stem || stemOf(file) === stem ? file : uniqueFile(others, stem);
  if (next === file) {
    await io.writeText(notePath(dir, file), content, current);
  } else {
    await io.writeText(notePath(dir, next), content, null);
    await io.remove(notePath(dir, file));
  }
  await updateMeta(io, dir, (m) => { delete m[file]; m[next] = { title, mtime }; });
  return { ok: true, file: next, title, content, mtime };
}

// Moves a note to <base>/_papelera/<section>--<file> (a unique name there): copy first, then remove the original, so a
// failure never loses the note. -> { ok, trashed, error }.
export async function trashNote(io, base, sectionId, file, now) {
  const dir = sectionDir(base, sectionId);
  const content = await io.readText(notePath(dir, file));
  if (content === null) return { ok: false, error: "La nota ya no existe" };
  const trash = sectionDir(base, TRASH_ID);
  await io.mkdirp(trash);
  const name = uniqueFile(await asFiles(io, trash), `${sectionId}--${stemOf(file)}`);
  await io.writeText(notePath(trash, name), content, null);
  await io.remove(notePath(dir, file));
  await updateMeta(io, dir, (m) => { delete m[file]; });
  return { ok: true, trashed: name, at: now.getTime() };
}
