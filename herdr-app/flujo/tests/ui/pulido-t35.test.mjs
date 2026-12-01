// gentle-unico T35 (S31, Gentle Shell Desktop polish): closed type scale in tokens.js, strip counters toned by meaning, empty / error states as
// title + note, two toast durations. Run:  node --test flujo/tests/ui/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const home = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const mods = path.join(home, "mods");
const read = (p) => fs.readFileSync(path.join(mods, p), "utf8");
installHostStubs();
const T = await import(pathToFileURL(path.join(mods, "es-tokens", "tokens.js")).href);
const K = await import(pathToFileURL(path.join(mods, "es-inspector", "ui", "kit.js")).href);
const Main = await import(pathToFileURL(path.join(mods, "es-inspector", "main.js")).href);

const COPIES = ["es-agents", "es-inspector", "es-palette", "es-pane", "es-sidebar", "es-spaces", "es-status", "es-tabs", "es-tokens", "flujo-ajustes", "flujo-api", "flujo-logs", "flujo-notas", "flujo-skills", "flujo-sql"];

test("T35: tokens.js is byte-identical in the 15 es-* / flujo-* copies", () => {
  const a = read("es-tokens/tokens.js");
  for (const m of COPIES) assert.equal(read(`${m}/tokens.js`), a, m);
});

test("T35: the closed type scale: 10.5 counter (mono) / 11 eyebrow (mono, caps, 600) / 12 label / 12.5 body / 13 h2 (600), line height ≈ 1.5x", () => {
  assert.deepEqual(Object.keys(T.TYPE), ["counter", "eyebrow", "label", "body", "h2"]);
  assert.deepEqual(Object.values(T.TYPE).map((t) => t.size), [10.5, 11, 12, 12.5, 13]);
  for (const [k, t] of Object.entries(T.TYPE)) {
    const lh = parseFloat(t.lh);
    assert.ok(lh / t.size >= 1.45 && lh / t.size <= 1.55, `${k}: ${t.lh} for ${t.size}`);
  }
  assert.equal(T.TYPE.counter.mono, true);
  assert.equal(T.TYPE.eyebrow.mono && T.TYPE.eyebrow.caps && T.TYPE.eyebrow.weight === 600, true);
  assert.equal(T.TYPE.h2.weight, 600);
});

test("T35: the inspector kit's text sizes are steps of the scale (title 16 is the kept layout size)", () => {
  const steps = new Set(Object.values(T.TYPE).map((t) => t.size));
  for (const k of ["body", "mono", "label", "head", "small", "counter", "eyebrow", "h2"]) assert.ok(steps.has(K.S[k]), `S.${k} = ${K.S[k]}`);
  assert.equal(K.S.title, 16);
  assert.deepEqual([K.S.body, K.S.label, K.S.h2, K.S.counter, K.S.eyebrow], [12.5, 12, 13, 10.5, 11]);
});

test("T35: no loose text size is left in our es-* / flujo-* mods (es-chat has its own tokens; layout glyphs are listed)", () => {
  const LOOSE = /text_size\((11\.5|13\.5|14\.5|10|S\.small \+ 1|S\.body \+ 1|S\.title - 1|S\.label - 1)\)/;
  const bad = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "node_modules") walk(p); continue; }
      if (!e.name.endsWith(".js")) continue;
      fs.readFileSync(p, "utf8").split("\n").forEach((l, i) => { if (LOOSE.test(l)) bad.push(`${path.relative(mods, p)}:${i + 1}`); });
    }
  };
  for (const m of fs.readdirSync(mods)) if ((m.startsWith("es-") && m !== "es-chat") || ["flujo-logs", "flujo-notas", "flujo-sql", "flujo-api", "flujo-skills", "flujo-ajustes"].includes(m)) walk(path.join(mods, m));
  assert.deepEqual(bad, []);
});

test("T35: two toast durations, short 2 s and error 5 s; the old 1.6 / 3.2 / 4 / 12 s timers are gone", () => {
  assert.deepEqual({ ...T.TOAST_MS }, { short: 2000, error: 5000 });
  assert.equal(T.toastMs("error"), 5000);
  assert.equal(T.toastMs("ok"), 2000);
  assert.equal(T.toastMs(), 2000);
  const files = ["es-inspector/auditorias-tab.js", "es-inspector/core-tab.js", "es-inspector/cumplimiento-tab.js", "es-inspector/github/ventana.js", "es-inspector/logs-tab.js",
    "es-inspector/notas-tab.js", "es-inspector/trabajo/ui.js", "es-inspector/trabajo-tab.js", "es-status/main.js", "es-tabs/main.js", "es-palette/main.js",
    "flujo-logs/main.js", "flujo-notas/main.js", "flujo-sql/main.js", "flujo-api/main.js"];
  for (const f of files) {
    const s = read(f);
    assert.ok(!/timer\.after\((1600|2500|3000|3200|4000|12000),/.test(s), `${f}: an old toast timer`);
    assert.ok(!/level: "(info|error)", timeout: \d+/.test(s), `${f}: a notify with its own duration`);
    assert.ok(s.includes("TOAST_MS."), f);
  }
});

test("T35: strip counters are toned by meaning: Auditorías pending = warn, Workers running = info, others neutral, zero never toned", () => {
  assert.equal(Main.countTone("auditorias", "3"), "warn");
  assert.equal(Main.countTone("workers", "2"), "info");
  for (const id of ["changes", "todos", "servidores", "proyecto", "notas", "core"]) assert.equal(Main.countTone(id, "5"), null, id);
  for (const empty of ["", "0", null, undefined]) assert.equal(Main.countTone("auditorias", empty), null, String(empty));
  assert.ok(read("es-inspector/main.js").includes("text_color(tone ? c[tone] : on ? c.text : c.muted)"));
});

test("T35: a tab that fails and an action error are title + note (no raw red line); a new session / project clears the error", () => {
  const m = read("es-inspector/main.js");
  assert.ok(!m.includes("No se pudo dibujar"));
  assert.ok(m.includes('emptyState(c, "tab-error"') && m.includes('emptyState(c, "action-error"'));
  assert.ok(m.includes("if (this.errorFor !== undefined && who !== this.errorFor && (this.error || this.notice)) { this.error = null; this.notice = null;"));
  assert.equal(typeof K.emptyState, "function");
  const kit = read("es-inspector/ui/kit.js");
  assert.match(kit, /export function emptyState\(c, id, \{ title, note: why = "", tone = null, action = null, px = PAD_X \} = \{\}\)/);
  assert.ok(kit.includes(".text_size(S.h2).line_height(S.lhH2).font_weight(600)"));
});

test("T35: square borders: tokens.js and the kit draw no rounded box except the status dots", () => {
  for (const f of ["es-tokens/tokens.js", "es-inspector/ui/kit.js"]) {
    const rounded = [...read(f).matchAll(/\.rounded\((\d+)\)/g)].map((x) => Number(x[1])).filter((r) => r !== 0);
    assert.ok(rounded.every((r) => r <= 5), `${f}: ${rounded}`); // 4 / 4.5: the 7-9 px status dots
  }
});
