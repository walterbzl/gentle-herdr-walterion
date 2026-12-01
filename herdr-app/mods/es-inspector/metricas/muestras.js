// metricas/muestras.js: the minimal pure copy of flujo/metricas/muestras.mjs that the inspector needs (RB-13b / S6): validate and
// serialise ONE sample, append it to the project's JSONL, read the samples back. A mod cannot import outside its folder and the host's
// `fs/promises` has no appendFile / stat / rename, so the file system is INJECTED (`io`, built in capturar.js) and an append is a
// compare-and-swap rewrite of the (small) current file; the rotation copies instead of renaming. The result on disk is the same as
// the core's (flujo/tests/inspector/metricas-copias.test.mjs appends the same samples with both and compares every byte).
// Pure: no host module (node tests: flujo/tests/inspector/metricas-*.test.mjs). Format: flujo/metricas/FORMATO.md.
//
//   io = {
//     read(path)            -> string | null   (null = no such file)
//     write(path, text, expected)              (atomic: only if the file still holds `expected`, null = new file; rejects when stale)
//     writeRaw(path, text)                     (plain write: rotated copies)
//     list(dir)             -> names[]         ([] when the folder is missing)
//     mkdirp(dir)
//   }

export const VERSION = 2; // v:2: task = `doc#T#` (agregar.js); v:1 samples are still read
export const MAX_ARCHIVOS = 200;
// The host reads at most 1 MiB of text per file, and every append rewrites the current file: rotate well below that (the core's 5 MB
// suits a plain append).
export const MOD_MAX_BYTES = 512 * 1024;
export const MAX_READ_FILES = 24; // the view reads the newest files only
export const MODOS = ["una-terminal", "flujo-gentle", "flujo-claude"];

const parseAt = (s) => (typeof s === "string" || typeof s === "number" ? Date.parse(s) : NaN);
const baseName = (p) => String(p).replace(/[\\/]+$/, "").split(/[\\/]/).pop();
const dirName = (p) => { const i = Math.max(String(p).lastIndexOf("/"), String(p).lastIndexOf("\\")); return i < 0 ? "" : String(p).slice(0, i); };

// Bytes of the UTF-8 form of a string (the core measures the same with Buffer.byteLength).
export function utf8Length(str) {
  let n = 0;
  for (const ch of String(str)) {
    let c = ch.codePointAt(0);
    if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

// <base>/<identity>.jsonl, the identity being project.js slugOf(root) (the core's identidad.mjs is a tested copy of it).
export const dataFileOf = (slug, base) => `${String(base).replace(/[\\/]+$/, "")}/${slug}.jsonl`;

// A sample ready to write (a copy; `v` defaults to VERSION; changesFiles bounded). Throws when it is not a sample.
export function prepareSample(sample) {
  if (!sample || typeof sample !== "object" || Array.isArray(sample)) throw new TypeError("la muestra debe ser un objeto");
  if (!Number.isFinite(parseAt(sample.at))) throw new TypeError("la muestra necesita `at` (fecha ISO valida)");
  if (typeof sample.root !== "string" || !sample.root.trim()) throw new TypeError("la muestra necesita `root` (carpeta del proyecto)");
  const out = { ...sample, v: Number.isInteger(sample.v) && sample.v > 0 ? sample.v : VERSION };
  if (Array.isArray(out.changesFiles) && out.changesFiles.length > MAX_ARCHIVOS) {
    out.changesFilesTotal = out.changesFiles.length;
    out.changesFiles = out.changesFiles.slice(0, MAX_ARCHIVOS);
  }
  return out;
}

// The rotated copies of `file` (`file.1` is the NEWEST of them): [{ name, n }] sorted by n descending (oldest first), from a folder listing.
export function rotatedOf(file, names) {
  const base = baseName(file);
  const found = [];
  for (const name of names ?? []) {
    const s = String(name);
    if (!s.startsWith(`${base}.`)) continue;
    const suffix = s.slice(base.length + 1);
    if (/^[1-9]\d*$/.test(suffix)) found.push({ name: s, n: Number(suffix) });
  }
  return found.sort((a, b) => b.n - a.n);
}

// file -> file.1, the older ones shift (.1 -> .2 ...). Nothing is deleted: the highest number moves first, so a copy never overwrites
// one that has not moved yet. `text`: the current content of `file`.
async function rotate(io, file, text) {
  const dir = dirName(file);
  for (const r of rotatedOf(file, await io.list(dir))) await io.writeRaw(`${file}.${r.n + 1}`, (await io.read(`${dir}/${r.name}`)) ?? "");
  await io.writeRaw(`${file}.1`, text);
}

// Appends one sample: the line `json\n` goes at the end of `file`; a file that ends without a newline (a cut write) gets one first; a
// file that would pass `maxBytes` is rotated before. Returns the written sample. A stale compare-and-swap is read and tried once more.
export async function appendSample(io, file, sample, { maxBytes = MOD_MAX_BYTES } = {}) {
  const s = prepareSample(sample);
  const line = `${JSON.stringify(s)}\n`;
  await io.mkdirp(dirName(file));
  for (let attempt = 0; ; attempt++) {
    const text = await io.read(file);
    const size = text === null ? 0 : utf8Length(text);
    let next;
    if (size > 0 && size + utf8Length(line) > maxBytes) { await rotate(io, file, text); next = line; }
    else next = `${text ?? ""}${size > 0 && !text.endsWith("\n") ? "\n" : ""}${line}`;
    try { await io.write(file, next, text); return s; } catch (e) { if (attempt >= 1) throw e; }
  }
}

// Text JSONL -> valid samples; broken lines or ones without `at` / `root` are skipped (counted in `descartadas`).
export function parseSamples(text) {
  const samples = [];
  let descartadas = 0;
  for (const raw of String(text ?? "").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (!raw.trim()) continue;
    let j;
    try { j = JSON.parse(raw); } catch { descartadas++; continue; }
    if (!j || typeof j !== "object" || Array.isArray(j) || !Number.isFinite(parseAt(j.at)) || typeof j.root !== "string") { descartadas++; continue; }
    samples.push(j);
  }
  return { samples, descartadas };
}

// Every sample of `file` and its rotated copies, ordered by `at` (stable). `maxFiles`: only the newest N files are read.
export async function readSamples(io, file, { maxFiles = Infinity } = {}) {
  const dir = dirName(file);
  const names = [...(await io.list(dir)).map(String)];
  const rot = rotatedOf(file, names).map((r) => `${dir}/${r.name}`);
  const files = (names.includes(baseName(file)) ? [...rot, file] : rot).slice(-maxFiles);
  const all = [];
  let descartadas = 0;
  for (const f of files) {
    const text = await io.read(f);
    if (text === null) continue;
    const r = parseSamples(text);
    descartadas += r.descartadas;
    all.push(...r.samples);
  }
  const samples = all.map((s, i) => [s, i]).sort((a, b) => parseAt(a[0].at) - parseAt(b[0].at) || a[1] - b[1]).map((x) => x[0]);
  return { samples, descartadas };
}
