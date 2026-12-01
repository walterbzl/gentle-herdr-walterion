// C36 (S33) for T38a: servers block sizing / log hiding / `flujo.logs` publishing / Detener confirmation / empty state,
// the level vocabulary, and the es-pane Spanish labels for mod panes.
// Run:  node --test flujo/tests/panel/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods");
const L = await import(pathToFileURL(path.join(mods, "es-inspector", "servers-logic.js")).href);
const P = await import(pathToFileURL(path.join(mods, "es-pane", "labels.js")).href);
const src = (rel) => fs.readFileSync(path.join(mods, rel), "utf8");

const term = (name, role, root, state = "live", address = `t-${name}`) => ({ address, name, state, labels: { "flujo.role": role, "flujo.root": root }, cwd: root });

// ---- item 17: the level vocabulary ----------------------------------------------------------------------------
test("17: chips use the full words ERROR WARN INFO DEBUG TRACE FATAL OTRO", () => {
  assert.deepEqual(L.LEVELS, ["ERROR", "WARN", "INFO", "DEBUG", "TRACE", "FATAL", "OTRO"]);
  assert.ok(!L.LEVELS.includes("UNKNOWN"));
});

test("17: countLevels counts every level of the vocabulary", () => {
  const lines = L.parseLog("TRACE a\nFATAL b\nDEBUG c\nplain");
  assert.deepEqual(L.countLevels(lines), { ERROR: 0, WARN: 0, INFO: 0, DEBUG: 1, TRACE: 1, FATAL: 1, OTRO: 1 });
});

test("17: the publisher shows no clock (no 12 h time anywhere in the panel source)", () => {
  const s = src("es-inspector/publisher.js");
  assert.ok(!/toLocaleTimeString|hour12|\bAM\b|\bPM\b/.test(s));
});

// ---- item 6: size by content, hide log bodies --------------------------------------------------------------
test("6: block height follows content and stays inside [min, max]", () => {
  const none = L.blockPx({ none: true });
  const full = L.blockPx({ sections: 2, bodies: true });
  const heads = L.blockPx({ sections: 2, bodies: false });
  assert.ok(none < heads && heads < full, `${none} < ${heads} < ${full}`);
  assert.ok(full <= 400 && none <= 140);
  for (const n of [L.blockPx({}), L.blockPx({ sections: 99, others: true, origen: true, error: true })]) assert.ok(n >= L.BLOCK_MIN_PX && n <= L.BLOCK_MAX_PX);
  assert.equal(L.blockPx({ sections: 99, others: true, origen: true, error: true }), L.BLOCK_MAX_PX);
  assert.ok(L.blockPx({ none: true, origen: true }) > none); // the expanded origin note needs room
});

// T44 (S39) / RB-12f: there is no `servers` block any more (the servers zone lives in the inspector's Logs tab and the publisher
// runs inside es-inspector); t44.test.mjs checks the layout in full.
test("6 (RB-12f): the layout has no `servers` block and mounts no es-servers mod", () => {
  const lay = JSON.parse(fs.readFileSync(path.join(here, "..", "..", "..", "layouts", "herdr-funky-es.json"), "utf8"));
  const all = (n) => [n, ...(n.children ?? []).flatMap(all)];
  assert.deepEqual(all(lay).filter((n) => n.id === "servers" || n.content?.mod === "es-servers"), []);
});

test("6: log bodies hide on the inspector's Logs tab or when collapsed", () => {
  assert.deepEqual(L.logsHidden("logs", false), { hide: true, auto: true });
  assert.deepEqual(L.logsHidden("changes", false), { hide: false, auto: false });
  assert.deepEqual(L.logsHidden(undefined, true), { hide: true, auto: false });
  assert.deepEqual(L.logsHidden(null, false), { hide: false, auto: false });
});

test("6/19 (gentle-unico T3): the empty state is one compact line with a neutral hint (the session starts the servers): no «Iniciar flujo» button, no es-tabs.flujo", () => {
  const s = src("es-inspector/servers-section.js");
  assert.ok(!/Iniciar flujo|iniciar-flujo/.test(s.replace(/\/\/.*$/gm, "")));
  assert.ok(!/run\("es-tabs\.flujo"\)/.test(s));
  assert.match(s, /SERVERS_HINT = "Los servidores los inicia la sesión de Gentle Shell/);
  assert.match(s, /child\(SERVERS_HINT\)/);
  assert.match(s, /"Sin servidor"/);
  assert.equal(L.EMPTY_ALL, undefined, "the orchestrator wording of the old empty state is gone");
  assert.match(L.NO_PROJECT_HINT, /proyecto/); // `Sin proyecto` says how to get one
});

// ---- item 11: Detener asks first ---------------------------------------------------------------------------
test("11: Detener opens the es-confirm dialog; only its confirm runs flujo-server stop (inspector's servers section, T44)", () => {
  const s = src("es-inspector/servers-section.js");
  assert.match(s, /onClick: \(\) => this\.askStop\(s\)/, "the Detener button only asks");
  assert.ok(!/onClick: \(_e, cx\) => this\.act\(s, "stop", cx\)/.test(s), "no direct stop from the button");
  assert.match(s, /confirm\("es-inspector",[\s\S]*?stopTitle[\s\S]*?\(cx\) => this\.act\(s, "stop", cx\)\)/);
  assert.match(src("es-inspector/main.js"), /confirmed\(c, cx\)/); // the inspector's command loop hands the dialog's confirm / cancel back
  assert.match(src("es-inspector/main.js"), /nextCommand\(\)/);
  const c = src("es-inspector/actions.js");
  assert.match(c, /mod: "es-confirm"/);
  assert.match(c, /cancel: \{ name: `\$\{mod\}\.cancel-\$\{nonce\}` \}/);
  // Reiniciar is not gated
  assert.match(s, /onClick: \(_e, cx\) => this\.act\(s, "restart", cx\)/);
});

test("11: actions.js exports the confirm / confirmed pair with the es-tabs nonce protocol (only the newest dialog confirms)", () => {
  const c = src("es-inspector/actions.js");
  assert.ok(c.includes("export function confirm(mod, { title, detail, height = 200, confirmLabel }, onConfirm)"));
  assert.ok(c.includes("export function confirmed(command, cx)"));
  assert.ok(c.includes("pending.clear(); // only the newest dialog can confirm"));
  assert.ok(c.includes('command.startsWith("cancel-")'));
});

test("11: dialog title and detail name the role, server and project", () => {
  const t = term("vigia-be", "BE", "C:\\x\\AppAlfa");
  assert.equal(L.stopTitle("BE"), "Detener servidor BE");
  const d = L.stopDetail("BE", t);
  assert.match(d, /^Servidor: BE · vigia-be\nProyecto: AppAlfa\n/);
  assert.match(d, /flujo-server stop/);
});

// ---- item 13: flujo.logs --------------------------------------------------------------------------------------
test("13: boundLines keeps the last 50 lines raw (ANSI kept), drops trailing blanks and cuts long lines (T12b: 300 are read, 50 published)", () => {
  const many = Array.from({ length: 450 }, (_, i) => `l${i}`).join("\n") + "\n\n  \n";
  const out = L.boundLines(many);
  assert.equal(out.length, L.PUBLISH_LINES);
  assert.equal(L.PUBLISH_LINES, 50);
  assert.equal(L.READ_LINES, 300);
  assert.equal(out[0], "l400");
  assert.equal(out.at(-1), "l449");
  assert.deepEqual(L.boundLines("\u001b[31mERR\u001b[0m x\r\n"), ["\u001b[31mERR\u001b[0m x"]);
  assert.equal(L.boundLines("a".repeat(5000))[0].length, L.LINE_MAX_CHARS);
  assert.deepEqual(L.boundLines(""), []);
  assert.deepEqual(L.boundLines(null), []);
});

test("13: mergeLogs builds { [root]: { BE, FE: {name,state,lines,ts} } } for the servers read", () => {
  const root = "C:\\x\\Vigia";
  const terms = [term("t-be", "BE", root), term("t-fe", "FE", root, "exited"), { address: "z", name: "shell", labels: {} }];
  const raws = new Map([["t-t-be", "one\ntwo\n"], ["t-t-fe", "boom\n"]]);
  const { value, changed } = L.mergeLogs(null, terms, raws, 1000);
  assert.equal(changed, true);
  assert.deepEqual(Object.keys(value), [root]);
  assert.deepEqual(value[root].BE, { name: "t-be", state: "live", lines: ["one", "two"], ts: 1000 });
  assert.deepEqual(value[root].FE, { name: "t-fe", state: "exited", lines: ["boom"], ts: 1000 });
});

test("13: nothing changed -> same value object back, changed false (no setShared), ts untouched", () => {
  const root = "C:\\x\\Vigia";
  const terms = [term("t-be", "BE", root)];
  const raws = new Map([["t-t-be", "a\nb\n"]]);
  const first = L.mergeLogs(null, terms, raws, 1000);
  const again = L.mergeLogs(first.value, terms, new Map([["t-t-be", "a\nb\n\n\n"]]), 5000); // only trailing blanks differ
  assert.equal(again.changed, false);
  assert.equal(again.value, first.value);
  assert.equal(again.value[root].BE.ts, 1000);
});

test("13: a new line, a state change or a server that vanishes changes the value; ts follows the change", () => {
  const root = "C:\\x\\Vigia";
  const be = term("t-be", "BE", root);
  const first = L.mergeLogs(null, [be], new Map([["t-t-be", "a\n"]]), 1000);
  const more = L.mergeLogs(first.value, [be], new Map([["t-t-be", "a\nb\n"]]), 2000);
  assert.equal(more.changed, true);
  assert.deepEqual(more.value[root].BE.lines, ["a", "b"]);
  assert.equal(more.value[root].BE.ts, 2000);
  // state flips without a fresh read: lines kept, state and ts updated
  const dead = L.mergeLogs(more.value, [{ ...be, state: "exited" }], new Map(), 3000);
  assert.equal(dead.changed, true);
  assert.equal(dead.value[root].BE.state, "exited");
  assert.deepEqual(dead.value[root].BE.lines, ["a", "b"]);
  assert.equal(dead.value[root].BE.ts, 3000);
  // the terminal is gone: its root drops out
  const gone = L.mergeLogs(dead.value, [], new Map(), 4000);
  assert.equal(gone.changed, true);
  assert.deepEqual(gone.value, {});
});

test("13: another project's entry survives while its terminal exists (not read now), and a never-read server publishes nothing", () => {
  const a = "C:\\x\\A", b = "C:\\x\\B";
  const ta = term("a-be", "BE", a), tb = term("b-be", "BE", b);
  const first = L.mergeLogs(null, [ta, tb], new Map([["t-a-be", "A1\n"], ["t-b-be", "B1\n"]]), 1000);
  const next = L.mergeLogs(first.value, [ta, tb], new Map([["t-a-be", "A1\nA2\n"]]), 2000); // project switched: only A is read
  assert.deepEqual(next.value[b].BE.lines, ["B1"]);
  assert.equal(next.value[b].BE, first.value[b].BE);
  assert.deepEqual(next.value[a].BE.lines, ["A1", "A2"]);
  const unread = L.mergeLogs(null, [term("c-be", "BE", "C:\\x\\C")], new Map(), 1);
  assert.deepEqual(unread.value, {});
});

test("13: the publisher publishes it with setShared(\"flujo.logs\") from a timer (host call) and reads 300 lines", () => {
  const s = src("es-inspector/publisher.js");
  assert.match(s, /setShared\("flujo\.logs", value\)/);
  assert.match(s, /cx\.timer\.after\(1, \(\) => \{\s*this\.pubPending = false;/);
  assert.match(s, /String\(READ_LINES\)/);
  assert.match(s, /if \(!changed\) return;/);
});

// ---- item 7: es-pane labels ----------------------------------------------------------------------------------
test("7: mod ids map to Spanish labels; terminals and unknown mods are untouched", () => {
  assert.equal(P.modLabel("flujo-api"), "API");
  assert.equal(P.modLabel("flujo-sql"), "SQL");
  assert.equal(P.modLabel("flujo-logs"), "Logs");
  assert.equal(P.modLabel("flujo-notas"), "Notas");
  assert.equal(P.modLabel("es-servers"), "Servidor");
  assert.equal(P.modLabel("some-other-mod"), null);
  assert.equal(P.modLabel(null), null);
  assert.equal(P.modLabel(undefined), null);
  assert.equal(P.modLabel("toString"), null); // not an inherited property
});

test("7: es-pane header uses the label for mod panes only; the terminal name chain is unchanged", () => {
  const s = src("es-pane/main.js");
  assert.match(s, /modLabel\(p\.terminal \? null : p\.mod\) \|\| feed\?\.identity\?\.sessionName \|\| sessionTitle\(p\.title\) \|\|/);
});

// ---- T38e: flujo.logs.readAt heartbeat ----------------------------------------------------------------------------
test("T38e: mergeReadAt stamps the roots read this poll and keeps the others while their servers exist", () => {
  const a = "C:/x/A", b = "C:/x/B";
  const terms = [term("a-be", "BE", a), term("a-fe", "FE", a), term("b-be", "BE", b), { address: "z", name: "shell", labels: {} }];
  const first = L.mergeReadAt(null, terms, [a, b], 1000);
  assert.equal(first.changed, true);
  assert.deepEqual(first.value, { [a]: 1000, [b]: 1000 });
  const next = L.mergeReadAt(first.value, terms, [a], 2000); // project switched: only A is read
  assert.deepEqual(next.value, { [a]: 2000, [b]: 1000 });
  assert.equal(next.changed, true, "every poll publishes (a tiny value)");
  const again = L.mergeReadAt(next.value, terms, [a], 3000);
  assert.deepEqual(again.value, { [a]: 3000, [b]: 1000 });
  assert.deepEqual(first.value, { [a]: 1000, [b]: 1000 }, "prev is not mutated");
});

test("T38e: mergeReadAt drops roots whose servers vanished; a root never read publishes nothing; empty stays unchanged", () => {
  const a = "C:/x/A", b = "C:/x/B";
  const prev = { [a]: 1000, [b]: 1000 };
  const gone = L.mergeReadAt(prev, [term("a-be", "BE", a)], [a], 2000);
  assert.deepEqual(gone.value, { [a]: 2000 });
  const none = L.mergeReadAt(gone.value, [], [], 3000);
  assert.equal(none.changed, true, "the last root's removal is published");
  assert.deepEqual(none.value, {});
  const idle = L.mergeReadAt(none.value, [], [], 4000);
  assert.equal(idle.changed, false, "nothing before and nothing now: no setShared");
  assert.deepEqual(L.mergeReadAt(null, [term("c-be", "BE", "C:/x/C")], [], 1).value, {}, "never read: no entry");
  assert.equal(L.mergeReadAt(null, [], [], 1).changed, false);
});

test("T38e/T40: the publisher publishes flujo.logs.readAt (via readAtStep, only while a consumer shows); the lines key is still only set on change", () => {
  const s = src("es-inspector/publisher.js");
  assert.match(s, /setShared\("flujo\.logs\.readAt", at\.value\)/);
  assert.match(s, /setShared\("flujo\.logs", value\)/);
  assert.match(s, /if \(!changed\) return;/);
  assert.match(s, /this\.readRoots = new Set\(list\.map/);
});
