// T38d / C36 item 16: file sources poll by size and read only the appended bytes. Covers the PowerShell delta script
// (run for real on a temp file when PowerShell exists), its stdout parser and the model's delta mode (append,
// truncation, rotation, held-back partial line, window).
// Run:  node --test flujo/tests/logs/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mod = (f) => import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "flujo-logs", f)).href);
const M = await mod("model.js");
const S = await mod("sources.js");

// ---- the stdout contract ---------------------------------------------------------------------------------------

const out = (o = {}) => `STATUS=${o.status ?? "APPEND"}\nSIZE=${o.size ?? 10}\nMTIME=${o.mtime ?? 5}\nFROM=${o.from ?? 0}\nNEXT=${o.next ?? 10}\nHEAD=${o.head ?? "AB"}\n---\n${o.text ?? ""}`;

test("parseDelta: every status, the numbers, the text exactly (no newline added), BOM only at the start of the file", () => {
  const r = S.parseDelta(out({ status: "START", size: 100, mtime: 7, from: 40, next: 100, head: "0A1B", text: "x\r\n[10:00:00] INFO: a\n" }));
  assert.deepEqual(r, { status: "START", size: 100, mtime: 7, from: 40, next: 100, head: "0A1B", text: "x\r\n[10:00:00] INFO: a\n" });
  assert.equal(S.parseDelta(out({ status: "SAME", text: "" })).text, "");
  assert.equal(S.parseDelta(`\uFEFF${out({ from: 0, text: "\uFEFFhola" })}`).text, "hola");
  assert.equal(S.parseDelta(out({ from: 9, text: "\uFEFFhola" })).text, "\uFEFFhola");
  for (const status of S.DELTA_STATUSES) assert.equal(S.parseDelta(out({ status })).status, status);
  assert.deepEqual(S.parseDelta("MISSING\r\n"), { missing: true });
  assert.deepEqual(S.parseDelta("ERROR=Acceso denegado\r\nmás"), { error: "Acceso denegado" });
  assert.match(S.parseDelta("basura").error, /inesperada/);
  assert.match(S.parseDelta(out({ status: "OTRO" })).error, /inesperada/);
  assert.match(S.parseDelta(undefined).error, /inesperada/);
});

test("deltaScript is read-only, shares the file with its writer, quotes the path and sanitizes its inputs", () => {
  const sc = S.deltaScript("C:\\logs\\it's.log", 1234, 2097152, "0a1B");
  assert.ok(sc.includes("'C:\\logs\\it''s.log'"), "the path is a quoted literal");
  assert.ok(sc.includes("[long]1234") && sc.includes("[int]2097152") && sc.includes("$prev = '0A1B'"));
  assert.ok(/FileShare\]::ReadWrite -bor \[IO\.FileShare\]::Delete/.test(sc), "shared read");
  assert.ok(/FileAccess\]::Read\b/.test(sc));
  assert.ok(!/Set-Content|Out-File|WriteAll|Add-Content|Remove-Item|FileMode\]::(Create|Append|Truncate)|FileAccess\]::(Write|ReadWrite)/.test(sc), "never writes");
  assert.ok(S.deltaScript("p", -5, 10, "zz; calc").includes("[long]-1"), "offset below -1 means the first read");
  assert.ok(S.deltaScript("p", "x", 10, "zz; calc").includes("$prev = ''"), "a head that is not hex is dropped");
  assert.ok(S.deltaScript("p", 0, 1).includes("[int]1024"), "bytes has a floor");
  assert.ok(!sc.includes("-EncodedCommand"));
});

// ---- the script for real (Windows PowerShell) -----------------------------------------------------------------

const hasPs = process.platform === "win32" && spawnSync("powershell", ["-NoProfile", "-Command", "1"], { encoding: "utf8" }).status === 0;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "t38d-delta-"));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const runDelta = (file, offset, bytes, head) => S.parseDelta(spawnSync("powershell", S.psArgs(S.deltaScript(file, offset, bytes, head)), { encoding: "utf8" }).stdout);
const age = (file, ms = 60000) => { const t = new Date(Date.now() - ms); fs.utimesSync(file, t, t); }; // a file nobody writes any more

test("deltaScript run for real: first read, nothing new, only the appended bytes, truncation, rotation", { skip: !hasPs && "needs Windows PowerShell" }, () => {
  const f = path.join(tmp, "app.log");
  fs.writeFileSync(f, "[10:00:00] INFO: uno\n[10:00:01] INFO: dos\n");
  age(f);
  const a = runDelta(f, -1, 1 << 20, "");
  assert.equal(a.status, "START");
  assert.equal(a.text, "[10:00:00] INFO: uno\n[10:00:01] INFO: dos\n");
  assert.equal(a.next, a.size);
  assert.ok(a.head.length > 0);
  const same = runDelta(f, a.next, 1 << 20, a.head);
  assert.equal(same.status, "SAME");
  assert.equal(same.text, "");
  fs.appendFileSync(f, "[10:00:02] ERROR: tres\n");
  age(f);
  const b = runDelta(f, a.next, 1 << 20, a.head);
  assert.equal(b.status, "APPEND");
  assert.equal(b.text, "[10:00:02] ERROR: tres\n", "only the delta");
  assert.equal(b.from, a.next);
  assert.equal(b.next, b.size);
  fs.writeFileSync(f, "[11:00:00] INFO: nuevo\n"); // smaller: truncated
  age(f);
  const t = runDelta(f, b.next, 1 << 20, b.head);
  assert.equal(t.status, "TRUNCATED");
  assert.equal(t.text, "[11:00:00] INFO: nuevo\n");
  fs.writeFileSync(f, "ZZZZZ otro archivo por completo, más largo que el anterior\n".repeat(3)); // bigger, other beginning
  age(f);
  const r = runDelta(f, t.next, 1 << 20, t.head);
  assert.equal(r.status, "ROTATED");
  assert.match(r.text, /^ZZZZZ/);
  assert.equal(runDelta(path.join(tmp, "no-existe.log"), -1, 1 << 20, "").missing, true);
});

test("deltaScript run for real: a big file starts at its last bytes; a gap larger than the window; a line still being written is held back", { skip: !hasPs && "needs Windows PowerShell" }, () => {
  const f = path.join(tmp, "big.log");
  const line = (i) => `[10:00:${String(i % 60).padStart(2, "0")}] INFO: línea ${i}\n`;
  fs.writeFileSync(f, Array.from({ length: 400 }, (_, i) => line(i)).join(""));
  age(f);
  const a = runDelta(f, -1, 2048, "");
  assert.equal(a.status, "START");
  assert.ok(a.from > 0 && Buffer.byteLength(a.text) <= 2048);
  assert.ok(a.text.endsWith(line(399)));
  fs.appendFileSync(f, Array.from({ length: 400 }, (_, i) => line(400 + i)).join(""));
  age(f);
  const g = runDelta(f, a.next, 2048, a.head);
  assert.equal(g.status, "GAP");
  assert.ok(g.text.endsWith(line(799)));
  // a writer in the middle of a line: the partial line is held back, then read whole
  const w = path.join(tmp, "live.log");
  fs.writeFileSync(w, "[10:00:00] INFO: completa\n[10:00:01] INFO: a med");
  const first = runDelta(w, -1, 1 << 20, "");
  assert.equal(first.text, "[10:00:00] INFO: completa\n");
  assert.equal(first.next, Buffer.byteLength("[10:00:00] INFO: completa\n"));
  fs.appendFileSync(w, "ias\n");
  const second = runDelta(w, first.next, 1 << 20, first.head);
  assert.equal(second.text, "[10:00:01] INFO: a medias\n");
  // the same partial line in a file nobody writes any more is a whole line
  const quiet = path.join(tmp, "quiet.log");
  fs.writeFileSync(quiet, "[10:00:00] INFO: sin salto final");
  age(quiet);
  assert.equal(runDelta(quiet, -1, 1 << 20, "").text, "[10:00:00] INFO: sin salto final");
});

// ---- the model's delta mode -----------------------------------------------------------------------------------

const NOW = new Date(2026, 10, 28, 12, 0, 0).getTime();
const bytes = (s) => Buffer.byteLength(s);

// An in-memory file system answering like deltaScript: { text } per path; `quiet` = nobody is writing.
function fakeFs() {
  const files = new Map();
  const calls = [];
  const readDelta = async (p, { offset, bytes: max, head }) => {
    calls.push({ p, offset, max, head });
    const f = files.get(p);
    if (!f) return "MISSING";
    const buf = Buffer.from(f.text);
    const len = buf.length;
    const hex = buf.subarray(0, 64).toString("hex").toUpperCase();
    let status = "APPEND";
    let start = offset;
    if (offset < 0) { status = "START"; start = Math.max(0, len - max); }
    else if (len < offset) { status = "TRUNCATED"; start = Math.max(0, len - max); }
    else if (head && !hex.startsWith(head)) { status = "ROTATED"; start = Math.max(0, len - max); }
    else if (len === offset) status = "SAME";
    else if (len - offset > max) { status = "GAP"; start = len - max; }
    let chunk = status === "SAME" ? Buffer.alloc(0) : buf.subarray(start);
    if (!f.quiet && chunk.length && chunk[chunk.length - 1] !== 10) { const k = chunk.lastIndexOf(10); chunk = k >= 0 ? chunk.subarray(0, k + 1) : Buffer.alloc(0); }
    return `STATUS=${status}\nSIZE=${len}\nMTIME=${f.mtime ?? 1}\nFROM=${start}\nNEXT=${status === "SAME" ? start : start + chunk.length}\nHEAD=${hex}\n---\n${chunk.toString()}`;
  };
  return { files, calls, readDelta, put: (p, text, quiet = true) => { files.set(p, { text, quiet }); }, add: (p, text) => { files.get(p).text += text; } };
}
const mk = (fsx, extra = {}) => new M.LogModel({ now: () => NOW, hcRead: async () => null, readText: async () => { throw new Error("no se debe leer el archivo entero"); }, runPs: async () => { throw new Error("no se debe usar la cola"); }, readDelta: fsx.readDelta, ...extra });
const F = "C:\\logs\\app.log";
const iso = (i, level = "INFO") => `2026-11-28 10:00:${String(i % 60).padStart(2, "0")}.000 ${level} api.http - mensaje ${i}\n`;

test("model delta mode: the first read takes the tail, a poll with nothing new reads nothing, an append reads only the new bytes", async () => {
  const fsx = fakeFs();
  fsx.put(F, iso(0) + iso(1));
  const m = mk(fsx);
  m.setFiles([F]);
  const id = m.fileIds()[0];
  assert.equal(await m.refresh([id]), true);
  assert.equal(fsx.calls[0].offset, -1);
  assert.deepEqual(m.entries(id).map((e) => e.message), ["mensaje 0", "mensaje 1"]);
  assert.equal(m.info(id).loaded, true);
  assert.equal(await m.refresh([id]), false);
  assert.equal(fsx.calls[1].offset, bytes(iso(0) + iso(1)), "continues at the byte where it stopped");
  fsx.add(F, iso(2, "ERROR"));
  assert.equal(await m.refresh([id]), true);
  assert.equal(fsx.calls[2].offset, bytes(iso(0) + iso(1)));
  assert.deepEqual(m.entries(id).map((e) => e.message), ["mensaje 0", "mensaje 1", "mensaje 2"]);
  assert.equal(m.entries(id)[2].level, "ERROR");
});

test("model delta mode: a multi-line entry keeps growing when its stack arrives in the next delta; line numbers follow the file", async () => {
  const fsx = fakeFs();
  const big = Array.from({ length: 3000 }, (_, i) => iso(i)).join(""); // > 100 000 chars (M.FULL_REPARSE_CHARS): the incremental path
  fsx.put(F, big);
  const m = mk(fsx);
  m.setFiles([F]);
  const id = m.fileIds()[0];
  await m.refresh([id]);
  const n0 = m.entries(id).length;
  assert.equal(n0, 3000);
  fsx.add(F, iso(3000, "ERROR"));
  await m.refresh([id]);
  fsx.add(F, "    at una (x.js:1)\n    at otra (y.js:2)\n");
  await m.refresh([id]);
  fsx.add(F, "\n" + iso(3001));
  await m.refresh([id]);
  const es = m.entries(id);
  assert.equal(es.length, 3002);
  const err = es[3000];
  assert.equal(err.level, "ERROR");
  assert.equal(err.lines.length, 3, "head + two stack frames joined to the entry above");
  assert.equal(err.n, 3001);
  assert.equal(es[3001].n, 3005, "blank line counted: the line number is the file's");
  assert.equal(es[3001].message, "mensaje 3001");
  assert.equal(fsx.calls.at(-1).offset > bytes(big), true);
});

test("model delta mode: the window keeps the last `limit` entries and counts what scrolled out", async () => {
  const fsx = fakeFs();
  const big = Array.from({ length: 2500 }, (_, i) => iso(i)).join("");
  fsx.put(F, big);
  const small = new M.LogModel({ now: () => NOW, hcRead: async () => null, readDelta: fsx.readDelta }, { limit: 2000 });
  small.setFiles([F]);
  const id = small.fileIds()[0];
  await small.refresh([id]);
  assert.equal(small.entries(id).length, 2000);
  assert.equal(small.info(id).hidden, 500);
  fsx.add(F, iso(2500) + iso(2501));
  await small.refresh([id]);
  assert.equal(small.entries(id).length, 2000);
  assert.equal(small.info(id).hidden, 502);
  assert.equal(small.entries(id).at(-1).message, "mensaje 2501");
  assert.equal(small.entries(id)[0].message, "mensaje 502");
});

test("model delta mode: truncation and rotation start clean with a notice; the notice fades", async () => {
  let now = NOW;
  const fsx = fakeFs();
  fsx.put(F, iso(0) + iso(1) + iso(2) + iso(3));
  const m = mk(fsx, { now: () => now });
  m.setFiles([F]);
  const id = m.fileIds()[0];
  await m.refresh([id]);
  assert.equal(m.info(id).notice, null);
  fsx.put(F, iso(10, "WARN")); // smaller
  assert.equal(await m.refresh([id]), true);
  assert.match(m.info(id).notice.text, /truncó/);
  assert.deepEqual(m.entries(id).map((e) => e.message), ["mensaje 10"]);
  fsx.put(F, "[11:00:00] INFO: otro formato y otro principio, bastante más largo que antes\n[11:00:01] INFO: dos\n");
  assert.equal(await m.refresh([id]), true);
  assert.match(m.info(id).notice.text, /rotó/);
  assert.deepEqual(m.entries(id).map((e) => e.message), ["otro formato y otro principio, bastante más largo que antes", "dos"]);
  assert.equal(m.info(id).format, "logger");
  now += M.NOTICE_MS + 1;
  fsx.add(F, "[11:00:02] INFO: tres\n");
  await m.refresh([id]);
  assert.equal(m.info(id).notice, null);
  assert.equal(m.entries(id).length, 3);
});

test("model delta mode: missing file, error, file that appears later, loadMore widens the bytes read", async () => {
  const fsx = fakeFs();
  const m = mk(fsx);
  m.setFiles([F]);
  const id = m.fileIds()[0];
  await m.refresh([id]);
  assert.equal(m.info(id).error, "No existe el archivo");
  fsx.put(F, iso(0));
  await m.refresh([id]);
  assert.equal(m.info(id).error, null);
  assert.equal(m.entries(id).length, 1);
  const bad = mk(fsx, { readDelta: async () => "ERROR=Acceso denegado" });
  bad.setFiles([F]);
  await bad.refresh();
  assert.equal(bad.info(bad.fileIds()[0]).error, "Acceso denegado");
  // loadMore: a file bigger than the bytes window reads further back
  const big = "C:\\logs\\big.log";
  fsx.put(big, "x\n" + Array.from({ length: 5000 }, (_, i) => iso(i)).join(""));
  const m2 = mk(fsx);
  m2.setFiles([big]);
  const id2 = m2.fileIds()[0];
  m2.get(id2).bytes = 100000; // a window smaller than the file
  await m2.refresh([id2]);
  assert.equal(m2.get(id2).more, true);
  const before = m2.entries(id2).length;
  assert.equal(await m2.loadMore(id2), true);
  assert.equal(fsx.calls.at(-1).offset, -1, "a wider read starts over");
  assert.ok(m2.entries(id2).length > before);
});

test("model delta mode: a last line without newline in a quiet file is kept whole; later growth re-reads cleanly", async () => {
  const fsx = fakeFs();
  fsx.put(F, "2026-11-28 10:00:00.000 INFO api.http - uno\n2026-11-28 10:00:01.000 INFO api.http - sin salto", true);
  const m = mk(fsx);
  m.setFiles([F]);
  const id = m.fileIds()[0];
  await m.refresh([id]);
  assert.deepEqual(m.entries(id).map((e) => e.message), ["uno", "sin salto"]);
  fsx.add(F, " final\n2026-11-28 10:00:02.000 INFO api.http - tres\n");
  await m.refresh([id]);
  assert.deepEqual(m.entries(id).map((e) => e.message), ["uno", "sin salto final", "tres"]);
});

test("model without readDelta keeps the old whole-file / tail reading (compatibility)", async () => {
  const m = new M.LogModel({ now: () => NOW, hcRead: async () => null, readText: async () => "[10:00:00] INFO: a\n", runPs: async () => "MISSING" });
  m.setFiles([F]);
  await m.refresh();
  assert.equal(m.entries(m.fileIds()[0]).length, 1);
});
