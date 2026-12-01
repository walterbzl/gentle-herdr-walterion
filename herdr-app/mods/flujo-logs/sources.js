// sources.js: where the log views read from (flujo-agentes S23 / C29). Pure, no host imports (node tests:
// flujo/tests/logs/sources.test.mjs). The SAME file lives in mods/flujo-logs/ and mods/es-inspector/
// (flujo/tests/logs/copies.test.mjs asserts it).
//   servers             the BE / FE server terminals of a project root (the root itself comes from project.js, C30).
//   store               flujo/logs/<slug>.json: the log files someone opened for a project, PATHS ONLY.
//   file reads          the PowerShell scripts for a file too big for readTextFile (tail of the last bytes), for
//                       `Buscar en todo el archivo` (Select-String), and how their output is read back; the
//                       rotation / truncation check.

export const ROLES = ["BE", "FE"];
// The neutral single-session hint (the same text servers-section.js shows): the Gentle Shell session starts the servers when it needs them.
export const emptyServerText = (role) => `Sin servidor ${role}: la sesión lo inicia cuando haga falta.`;

// ---- folders -------------------------------------------------------------------------------------------------

export const normPath = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/+$/, "").toLowerCase();
export const leaf = (p) => String(p ?? "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";

export function rootsRelate(a, b) {
  const x = normPath(a);
  const y = normPath(b);
  if (!x || !y) return false;
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}

// B-M2 project identity: `<leaf slug>-<hash8>` of the whole root (project.js, the same rule as the PowerShell scripts);
// `legacySlugOf` is the old leaf-only slug (only for finding files named before B-M2).
export { slugOf, legacySlugOf } from "./project.js";

export const roleOf = (t) => {
  const r = String(t?.labels?.["flujo.role"] ?? "").toUpperCase();
  return ROLES.includes(r) ? r : null;
};

// The server terminal of each role for `root`: live first, then the newest address. -> { BE: term|null, FE: term|null }
export function serversByRole(terms, root) {
  const out = { BE: null, FE: null };
  for (const t of terms ?? []) {
    const role = roleOf(t);
    if (!role || !rootsRelate(t.labels?.["flujo.root"], root)) continue;
    const cur = out[role];
    if (!cur || (t.state === "live" && cur.state !== "live") || (t.state === cur.state && String(t.address) > String(cur.address))) out[role] = t;
  }
  return out;
}

// ---- the opened files (flujo/logs/<slug>.json) ---------------------------------------------------------------

export const STORE_VERSION = 1;
export const MAX_FILES = 12;
const cleanPath = (p) => (typeof p === "string" ? p.trim().replace(/^"(.*)"$/, "$1").trim() : "");
const goodPath = (p) => p.length > 0 && p.length <= 1000 && !/[\u0000-\u001f]/.test(p);

// File text -> the paths (strings, no control characters, no repeats, at most MAX_FILES); [] for anything unreadable.
export function parseStore(text) {
  let j;
  try { j = JSON.parse(String(text ?? "").replace(/^\uFEFF/, "")); } catch { return []; }
  const list = Array.isArray(j?.files) ? j.files : [];
  return addPaths([], list);
}

// Paths only: no content, no tokens.
export const storeText = (files) => `${JSON.stringify({ version: STORE_VERSION, files: addPaths([], files) }, null, 2)}\n`;

// The valid, unique paths of `files` then `paths` (repeats by case-insensitive path left out), no cap.
function uniquePaths(files, paths) {
  const out = [];
  const seen = new Set();
  for (const raw of [...(files ?? []), ...[].concat(paths ?? [])]) {
    const p = cleanPath(raw);
    if (!goodPath(p) || seen.has(normPath(p))) continue;
    seen.add(normPath(p));
    out.push(p);
  }
  return out;
}

// `files` plus `paths` (repeats by case-insensitive path left out), at most MAX_FILES.
export const addPaths = (files, paths) => uniquePaths(files, paths).slice(0, MAX_FILES);

// T12b (A-L4): like addPaths, plus how many valid new paths did not fit (the caller says so instead of dropping them silently).
export function addPathsInfo(files, paths) {
  const all = uniquePaths(files, paths);
  return { files: all.slice(0, MAX_FILES), dropped: Math.max(0, all.length - MAX_FILES) };
}
export const filesLimitText = (dropped) => `Máximo ${MAX_FILES} archivos abiertos por proyecto: no se abrió${dropped === 1 ? " 1 archivo" : `ron ${dropped} archivos`}. Cierra alguno con × para abrir otro.`;

// T12b (A-M3): which file sources a Logs poll reads. `files`: [{ id, loaded }]; `active`: the file shown (null when a server or
// Todos shows); `showingAll`: Todos shows; `lastAt`: Map id -> when it was last read. A file never read is read once; the
// active file every tick (when `tail` is on, or `force`: a click); the others only under Todos and at most every FILE_SLOW_MS.
export const FILE_SLOW_MS = 15000;
export function filePollIds({ files, active = null, showingAll = false, force = false, tail = true, now = Date.now(), lastAt = new Map() } = {}) {
  const out = [];
  for (const f of files ?? []) {
    const last = lastAt?.get?.(f.id);
    if (!f.loaded) out.push(f.id);
    else if (!(tail || force)) continue;
    else if (f.id === active) out.push(f.id);
    else if (showingAll && (last === undefined || now < last || now - last >= FILE_SLOW_MS)) out.push(f.id);
  }
  return out;
}

export const removePath = (files, path) => (files ?? []).filter((p) => normPath(p) !== normPath(path));
export const baseName = (p) => String(p ?? "").split(/[\\/]/).filter(Boolean).pop() ?? String(p ?? "");

// Tab labels of files: the file name; a repeated name gets its folder (`logs/app.log`).
export function fileLabels(paths) {
  const names = (paths ?? []).map(baseName);
  return (paths ?? []).map((p, i) => {
    if (names.filter((n) => n.toLowerCase() === names[i].toLowerCase()).length < 2) return names[i];
    const parts = String(p).split(/[\\/]/).filter(Boolean);
    return parts.slice(-2).join("/");
  });
}

// ---- PowerShell scripts ---------------------------------------------------------------------------------------

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function base64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
    out += B64[a >> 2] + B64[((a & 3) << 4) | ((b ?? 0) >> 4)];
    out += b === undefined ? "=" : B64[((b & 15) << 2) | ((c ?? 0) >> 6)];
    out += c === undefined ? "=" : B64[c & 63];
  }
  return out;
}

// `powershell -EncodedCommand <this>`: a script as UTF-16LE base64, so no quoting survives to be broken.
export function psEncode(script) {
  const bytes = [];
  const s = String(script);
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); bytes.push(c & 255, c >> 8); }
  return base64(bytes);
}

export const psArgs = (script) => ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", psEncode(script)];
const q = (s) => `'${String(s).replace(/'/g, "''")}'`; // a PowerShell single-quoted string

// The last `bytes` of a file, read-only (shared with whoever writes it), plus its size and mtime:
//   SIZE=<bytes> / MTIME=<ticks> / READ=<bytes read> / --- / <text>   |   MISSING   |   ERROR=<message>
export function tailScript(path, bytes) {
  return [
    "$ErrorActionPreference = 'Stop'",
    "[Console]::OutputEncoding = [Text.Encoding]::UTF8",
    `$p = ${q(path)}`,
    "if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { 'MISSING'; exit 0 }",
    "try {",
    "  $fs = [IO.File]::Open($p, [IO.FileMode]::Open, [IO.FileAccess]::Read, ([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))",
    `  try { $len = $fs.Length; $n = [int][Math]::Min($len, ${Math.max(1024, Math.floor(bytes))}); [void]$fs.Seek($len - $n, [IO.SeekOrigin]::Begin); $buf = New-Object byte[] $n; $r = $fs.Read($buf, 0, $n); $txt = [Text.Encoding]::UTF8.GetString($buf, 0, $r) } finally { $fs.Close() }`,
    "  $m = (Get-Item -LiteralPath $p).LastWriteTimeUtc.Ticks",
    "  \"SIZE=$len\"; \"MTIME=$m\"; \"READ=$r\"; '---'; $txt",
    "} catch { 'ERROR=' + $_.Exception.Message }",
  ].join("\n");
}

// tailScript's stdout -> { missing } | { error } | { size, mtime, read, partial, text }. A tail that starts mid-file drops
// its first (cut) line; a UTF-8 BOM is dropped.
export function parseTail(stdout) {
  const s = String(stdout ?? "").replace(/\r\n/g, "\n");
  const t = s.trim();
  if (t === "MISSING") return { missing: true };
  if (/^ERROR=/.test(t)) return { error: t.slice(6).split("\n")[0] };
  const cut = s.indexOf("\n---\n");
  if (cut < 0) return { error: "Salida inesperada al leer el archivo" };
  const head = {};
  for (const line of s.slice(0, cut).split("\n")) { const m = /^(SIZE|MTIME|READ)=(\d+)/.exec(line.trim()); if (m) head[m[1]] = Number(m[2]); }
  let text = s.slice(cut + 5).replace(/^\uFEFF/, "");
  const size = head.SIZE ?? 0;
  const read = head.READ ?? size;
  const partial = read < size;
  if (partial) { const nl = text.indexOf("\n"); text = nl >= 0 ? text.slice(nl + 1) : ""; }
  return { size, mtime: head.MTIME ?? 0, read, partial, text };
}

// `Buscar en todo el archivo`: Select-String over the WHOLE file (read-only). Output: `<line>|<text>` per hit (the first
// `max`), then COUNT=<all hits>; MISSING; ERROR=<message>.
export function searchScript(path, query, { regex = false, max = 500 } = {}) {
  return [
    "$ErrorActionPreference = 'Stop'",
    "[Console]::OutputEncoding = [Text.Encoding]::UTF8",
    `$p = ${q(path)}`,
    `$q = ${q(query)}`,
    "if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { 'MISSING'; exit 0 }",
    "try {",
    "  $i = 0",
    `  Select-String -LiteralPath $p -Pattern $q${regex ? "" : " -SimpleMatch"} -Encoding UTF8 | ForEach-Object { $i++; if ($i -le ${Math.floor(max)}) { '{0}|{1}' -f $_.LineNumber, $_.Line } }`,
    "  \"COUNT=$i\"",
    "} catch { 'ERROR=' + $_.Exception.Message }",
  ].join("\n");
}

// searchScript's stdout -> { missing } | { error } | { hits: [{ line, text }], total }.
export function parseSearch(stdout) {
  const lines = String(stdout ?? "").replace(/\r\n/g, "\n").split("\n");
  const first = lines.find((l) => l.trim());
  if (first && first.trim() === "MISSING") return { missing: true };
  const err = lines.find((l) => /^ERROR=/.test(l));
  if (err) return { error: err.slice(6).trim().split("\n")[0] };
  const hits = [];
  let total = null;
  for (const l of lines) {
    const c = /^COUNT=(\d+)\s*$/.exec(l);
    if (c) { total = Number(c[1]); continue; }
    const m = /^(\d+)\|(.*)$/.exec(l);
    if (m) hits.push({ line: Number(m[1]), text: m[2] });
  }
  return { hits, total: total ?? hits.length };
}

// ---- rotation / truncation -----------------------------------------------------------------------------------

export const ROTATION_NOTICE = {
  truncated: "El archivo se truncó: se volvió a leer desde el inicio.",
  rotated: "El archivo rotó (otro contenido): se volvió a leer desde el inicio.",
};
const HEAD_CHARS = 200;
export const headOf = (text) => String(text ?? "").slice(0, HEAD_CHARS);

// prev / next: { size, head, mtime, mode }. -> "truncated" | "rotated" | null. A smaller size is a truncation; with the
// whole text in hand (mode "full") a different beginning is a rotation; in tail mode a newer mtime with no growth is.
export function detectRotation(prev, next) {
  if (!prev || !next) return null;
  if (next.size < prev.size) return "truncated";
  if (prev.mode === "full" && next.mode === "full" && prev.size >= HEAD_CHARS && next.head !== prev.head) return "rotated";
  if (prev.mode === "tail" && next.mode === "tail" && next.size === prev.size && next.mtime !== prev.mtime && next.head !== prev.head) return "rotated";
  return null;
}

// ---- file deltas (T38d / C36 item 16) --------------------------------------------------------------------------
// A file source is polled by SIZE and reads only what was appended since the last poll (byte offset), instead of the
// whole file every time. One read-only PowerShell run per poll answers with the file's size / mtime / head and, when
// there is something new, the new bytes:
//   deltaScript(path, offset, bytes, head)   offset: the byte after the last one already consumed (-1: first read, the
//                                            last `bytes` of the file); head: hex of the first bytes seen last time.
//   stdout:  MISSING | ERROR=<message> | STATUS=<s> / SIZE / MTIME / FROM / NEXT / HEAD / --- / <text>
//   STATUS   START (first read) | SAME (nothing new, no text) | APPEND (the bytes after offset) | GAP (more than
//            `bytes` were appended between two polls: the last `bytes`) | TRUNCATED (smaller than offset) | ROTATED
//            (the first bytes are not the ones seen before): the last three read the last `bytes` from the start.
//   A last line still being written (no newline, file touched < 3 s ago) is held back: NEXT stops before it, so the
//   next poll reads it whole.
export const DELTA_STATUSES = ["START", "SAME", "APPEND", "GAP", "TRUNCATED", "ROTATED"];
export const DELTA_HOLD_TICKS = 30000000; // 3 s in .NET ticks

export function deltaScript(path, offset, bytes, head = "") {
  const off = Number.isFinite(Number(offset)) ? Math.max(-1, Math.floor(Number(offset))) : -1;
  const max = Math.max(1024, Math.floor(Number(bytes) || 0));
  const prev = /^[0-9A-Fa-f]*$/.test(String(head ?? "")) ? String(head ?? "").toUpperCase() : "";
  return [
    "$ErrorActionPreference = 'Stop'",
    "[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)",
    `$p = ${q(path)}`,
    `$off = [long]${off}`,
    `$max = [int]${max}`,
    `$prev = '${prev}'`,
    "if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { 'MISSING'; exit 0 }",
    "try {",
    "  $fs = [IO.File]::Open($p, [IO.FileMode]::Open, [IO.FileAccess]::Read, ([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))",
    "  try {",
    "    $len = $fs.Length",
    "    $hn = [int][Math]::Min(64, $len); $hb = New-Object byte[] $hn",
    "    if ($hn -gt 0) { [void]$fs.Seek(0, [IO.SeekOrigin]::Begin); $hn = $fs.Read($hb, 0, $hn) }",
    "    $head = if ($hn -gt 0) { [BitConverter]::ToString($hb, 0, $hn).Replace('-', '') } else { '' }",
    "    $m = (Get-Item -LiteralPath $p).LastWriteTimeUtc.Ticks",
    "    $status = 'APPEND'; $start = $off",
    "    if ($off -lt 0) { $status = 'START'; $start = [Math]::Max(0, $len - $max) }",
    "    elseif ($len -lt $off) { $status = 'TRUNCATED'; $start = [Math]::Max(0, $len - $max) }",
    "    elseif ($prev -ne '' -and -not $head.StartsWith($prev)) { $status = 'ROTATED'; $start = [Math]::Max(0, $len - $max) }",
    "    elseif ($len -eq $off) { $status = 'SAME' }",
    "    elseif ($len - $off -gt $max) { $status = 'GAP'; $start = $len - $max }",
    "    $n = 0; $txt = ''; $next = $start",
    "    if ($status -ne 'SAME') {",
    "      $n = [int]($len - $start); $buf = New-Object byte[] $n; $r = 0",
    "      [void]$fs.Seek($start, [IO.SeekOrigin]::Begin)",
    "      while ($r -lt $n) { $c = $fs.Read($buf, $r, $n - $r); if ($c -le 0) { break }; $r += $c }",
    "      $keep = $r",
    "      if ($r -gt 0 -and $buf[$r - 1] -ne 10 -and (([DateTime]::UtcNow.Ticks - $m) -lt " + DELTA_HOLD_TICKS + ")) {",
    "        $k = [Array]::LastIndexOf($buf, [byte]10, $r - 1)",
    "        if ($k -ge 0) { $keep = $k + 1 } elseif ($r -lt $max) { $keep = 0 }",
    "      }",
    "      $txt = [Text.Encoding]::UTF8.GetString($buf, 0, $keep); $next = $start + $keep",
    "    }",
    "  } finally { $fs.Close() }",
    "  [Console]::Out.Write(\"STATUS=$status`nSIZE=$len`nMTIME=$m`nFROM=$start`nNEXT=$next`nHEAD=$head`n---`n\" + $txt)",
    "} catch { 'ERROR=' + $_.Exception.Message }",
  ].join("\n");
}

// deltaScript's stdout -> { missing } | { error } | { status, size, mtime, from, next, head, text }.
export function parseDelta(stdout) {
  const s = String(stdout ?? "").replace(/^\uFEFF/, "").replace(/^\r?\n/, "");
  const t = s.trim();
  if (t === "MISSING") return { missing: true };
  if (/^ERROR=/.test(t)) return { error: t.slice(6).split(/\r?\n/)[0] };
  const cut = s.indexOf("\n---\n");
  if (cut < 0) return { error: "Salida inesperada al leer el archivo" };
  const h = {};
  for (const line of s.slice(0, cut).split(/\r?\n/)) { const m = /^(STATUS|SIZE|MTIME|FROM|NEXT|HEAD)=(.*)$/.exec(line.trim()); if (m) h[m[1]] = m[2]; }
  if (!DELTA_STATUSES.includes(h.STATUS)) return { error: "Salida inesperada al leer el archivo" };
  const num = (v) => (/^\d+$/.test(String(v ?? "")) ? Number(v) : 0);
  const from = num(h.FROM);
  let text = s.slice(cut + 5);
  if (from === 0) text = text.replace(/^\uFEFF/, "");
  return { status: h.STATUS, size: num(h.SIZE), mtime: num(h.MTIME), from, next: num(h.NEXT), head: /^[0-9A-Fa-f]*$/.test(h.HEAD ?? "") ? String(h.HEAD ?? "") : "", text };
}
