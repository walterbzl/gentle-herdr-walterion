// trabajo/sesionrefs.js: what the FOCUSED Gentle Shell session itself points at (gentle-unico S15, session-first tracking). Pure: no host module, no
// file access (node tests: flujo/tests/trabajo/sesionrefs.test.mjs); todos-tab.js (SessionScan) does the reads.
// The panel follows the focused session first and its project second: a session whose folder is the home folder has no project, but its tool calls
// say where it works: the files it Read / Edit / Write (their folders lead to the repository they live in) and the ODD documents it names
// (`odd/tasks/<doc>.md` in a command, an edit path or a subagent's launch prompt, absolute or relative to the session's folder).

const fwd = (p) => String(p ?? "").replace(/\\/g, "/");
const PATH_KEYS = ["path", "file_path", "filePath", "file", "notebook_path"];
const EDIT_TOOLS = new Set(["edit", "multiedit", "write", "notebookedit"]);
const READ_TOOLS = new Set(["read"]);
const LAUNCH_TOOL = /sub-?agent|^task$|^agent$|delegate|dispatch/i; // S15b: a tool call that launches a subagent
const MAX_STRINGS = 40;
const MAX_STRING = 20000;
// the text before `odd/tasks` (a path prefix, no spaces or shell punctuation), the optional `<doc>.md` after it
const ODD_RE = /([^\s"'`,;()<>|&=]*?)odd[\\/]+tasks(?:[\\/]+([\w.-]+\.md))?/gi;

export const isAbs = (p) => /^(?:[A-Za-z]:\/|\/)/.test(fwd(p));
const trimSlash = (p) => fwd(p).replace(/\/+$/, "");

// `~/x` -> <home>/x; relative -> <cwd>/x; absolute stays; `.`/`..` segments are resolved. "" when it cannot be made absolute.
export function resolvePath(p, cwd = "", home = "") {
  let s = fwd(String(p ?? "").trim());
  if (!s) return "";
  if (s === "~" || s.startsWith("~/")) s = home ? `${trimSlash(home)}${s.slice(1)}` : "";
  else if (!isAbs(s)) s = cwd ? `${trimSlash(cwd)}/${s}` : "";
  if (!s || !isAbs(s)) return "";
  const drive = /^[A-Za-z]:/.exec(s)?.[0] ?? "";
  const out = [];
  for (const part of s.slice(drive.length).split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") out.pop(); else out.push(part);
  }
  return `${drive}/${out.join("/")}`.replace(/\/+$/, "") || `${drive}/`;
}

// The string leaves of a tool call's arguments (bounded).
function leaves(value, out = [], depth = 0) {
  if (out.length >= MAX_STRINGS || depth > 3) return out;
  if (typeof value === "string") out.push(value.length > MAX_STRING ? value.slice(0, MAX_STRING) : value);
  else if (Array.isArray(value)) for (const v of value) leaves(v, out, depth + 1);
  else if (value && typeof value === "object") for (const v of Object.values(value)) leaves(v, out, depth + 1);
  return out;
}

// The ODD references of a text: [{ prefix (as written, "" when the path starts at odd/), file ("" for a bare folder) }].
export function oddRefs(text) {
  const out = [];
  const s = String(text ?? "");
  ODD_RE.lastIndex = 0;
  let m;
  while ((m = ODD_RE.exec(s)) && out.length < 200) out.push({ prefix: m[1] ?? "", file: m[2] ?? "" });
  return out;
}

// entries: activity.js parseEntries(); texts: extra strings (the live subagents' launch prompts). -> { edited, read, odd, counts, launches } in the order
// they happened (the newest last, no repeats): `edited` / `read` absolute file paths, `odd` [{ dir (absolute prefix or "" when relative), file }],
// `launches` the document file names named by subagent launches (the live prompts last: they are running now).
export function sessionRefs({ entries = [], texts = [], cwd = "", home = "" } = {}) {
  const edited = [];
  const read = [];
  const odd = [];
  const counts = {};
  const launches = [];
  const launched = (text) => {
    for (const r of oddRefs(text)) if (r.file) { const i = launches.indexOf(r.file); if (i >= 0) launches.splice(i, 1); launches.push(r.file); }
  };
  const push = (list, v, same = (a, b) => a === b) => { if (v && !list.some((x) => same(x, v))) list.push(v); };
  const addOdd = (text) => {
    for (const r of oddRefs(text)) {
      const dir = r.prefix ? resolvePath(r.prefix.replace(/[\\/]+$/, "") || "/", cwd, home) : "";
      if (r.prefix && !dir) continue;
      if (r.file) counts[r.file] = (counts[r.file] ?? 0) + 1;
      push(odd, { dir, file: r.file }, (a, b) => a.dir === b.dir && a.file === b.file);
    }
  };
  for (const { message: m } of entries) {
    if (m?.role !== "assistant" || !Array.isArray(m.content)) continue;
    for (const part of m.content) {
      if (part?.type !== "toolCall" || typeof part.name !== "string") continue;
      const name = part.name.toLowerCase();
      const args = part.arguments && typeof part.arguments === "object" ? part.arguments : {};
      const raw = PATH_KEYS.map((k) => args[k]).find((v) => typeof v === "string" && v.trim());
      const abs = raw ? resolvePath(raw, cwd, home) : "";
      if (abs && EDIT_TOOLS.has(name)) { const i = edited.indexOf(abs); if (i >= 0) edited.splice(i, 1); edited.push(abs); }
      else if (abs && READ_TOOLS.has(name)) push(read, abs);
      for (const s of leaves(args)) if (/odd[\\/]+tasks/i.test(s)) { addOdd(s); if (LAUNCH_TOOL.test(part.name)) launched(s); }
    }
  }
  for (const t of texts) if (/odd[\\/]+tasks/i.test(String(t ?? ""))) { addOdd(t); launched(t); }
  return { edited, read, odd, counts, launches };
}

// A folder and its parents, nearest first, at most `depth`; the drive root itself is not included (pass the folder of a file, see dirname).
export function ancestors(dir, depth = 10) {
  const out = [];
  let d = trimSlash(fwd(dir));
  while (d && out.length < depth) {
    out.push(d);
    const i = d.lastIndexOf("/");
    if (i <= 0) break;
    const up = d.slice(0, i);
    if (/^[A-Za-z]:$/.test(up)) break;
    d = up;
  }
  return out;
}
export const dirname = (file) => { const s = trimSlash(fwd(file)); const i = s.lastIndexOf("/"); return i > 0 ? s.slice(0, i) : s; };

// The document the session works on now: the `odd/tasks/<doc>.md` of its most recent subagent launch (S15b); without launches, the one it names
// most often (its edits keep coming back to it), a tie going to the one named last. "" when none.
export function preferredDoc(refs) {
  const last = (refs?.launches ?? []).at(-1);
  if (last) return last;
  const files = (refs?.odd ?? []).filter((r) => r.file);
  if (!files.length) return "";
  const counts = refs?.counts ?? {};
  let best = files[0].file;
  files.forEach((r, i) => { if ((counts[r.file] ?? 1) >= (counts[best] ?? 1) && i >= 0) best = r.file; });
  return best;
}

// Which folders could hold `odd/tasks/`, in order (the IO stage keeps those that do): the absolute prefixes the session wrote, then for the relative
// references the session's folder and the folders of the files it touched (nearest first).
export function oddCandidates(refs, { cwd = "", extra = [] } = {}) {
  const out = [];
  const add = (d) => { const s = trimSlash(fwd(d)); if (s && !out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s); };
  for (const r of refs?.odd ?? []) if (r.dir) add(r.dir);
  const relative = (refs?.odd ?? []).some((r) => !r.dir);
  if (relative) {
    add(cwd);
    for (const d of extra ?? []) add(d); // S15b: the session's worktree roots and the sub-folders of its folder (the IO stage lists them)
    for (const f of [...(refs?.edited ?? [])].reverse().concat([...(refs?.read ?? [])].reverse())) for (const a of ancestors(dirname(f), 6)) add(a);
  }
  return out.slice(0, 24);
}
