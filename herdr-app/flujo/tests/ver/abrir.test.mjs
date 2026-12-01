// gentle-unico S18: every document opens INSIDE Herdr (abrir.js + flujo/ver/md.mjs); no mod launches VS Code, Explorer or another program.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { kindOf, termName, parseAddress, planDocument, planFolder, planDiff, openDocumentNow, openDiffNow } from "../../../mods/es-inspector/abrir.js";

const aqui = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const MODS = aqui("../../../mods/");

test("abrir.js es idéntico byte a byte en es-inspector y flujo-skills", () => {
  assert.ok(readFileSync(MODS + "es-inspector/abrir.js").equals(readFileSync(MODS + "flujo-skills/abrir.js")));
});

test("kindOf: Markdown se renderiza, lo demás se muestra tal cual", () => {
  assert.equal(kindOf("C:/x/a.md"), "md");
  assert.equal(kindOf("a.MARKDOWN"), "md");
  assert.equal(kindOf("src/a.ts"), "text");
  assert.equal(kindOf("README"), "text");
});

test("termName: 1-32 de a-z 0-9 - _, legible y distinto en cada apertura", () => {
  const n = termName("C:\\p\\Informe Final_01.md", 123456);
  assert.match(n, /^[a-z0-9_-]{1,32}$/);
  assert.ok(n.startsWith("informe-final_01-md-"));
  assert.notEqual(termName("a.md", 1), termName("a.md", 2));
  assert.match(termName("C:/x/" + "z".repeat(80) + ".md", 5), /^[a-z0-9_-]{1,32}$/);
  assert.match(termName("", 5), /^documento-/);
});

test("parseAddress: la dirección de `hc run --bg --json`, o null", () => {
  assert.equal(parseAddress('{"address":"t7","state":"live"}\n'), "t7");
  assert.equal(parseAddress("no json"), null);
  assert.equal(parseAddress('{"error":{}}'), null);
});

test("planDocument: .md -> md.mjs con less -R; código -> less -N -R; sin less -> more", () => {
  const md = planDocument({ path: "C:\\p\\agentes\\auditorias\\r_001.md", appHome: "C:\\h\\herdr-app", less: "C:/Program Files/Git/usr/bin/less.exe", stamp: 1 });
  assert.deepEqual(md.argv, ["node", "C:/h/herdr-app/flujo/ver/md.mjs", "C:/p/agentes/auditorias/r_001.md", "--color", "--paginador", "C:/Program Files/Git/usr/bin/less.exe"]);
  assert.equal(md.cwd, "C:/p/agentes/auditorias");
  assert.equal(md.kind, "md");
  assert.equal(planDocument({ path: "C:/p/odd/tasks/x.md", appHome: "C:/h", less: null, stamp: 1 }).kind, "odd");
  assert.equal(planDocument({ path: "C:/p/odd/tasks/x.md", appHome: "C:/h", less: null, stamp: 1 }).argv.at(-1), "more.com");
  const code = planDocument({ path: "C:/p/src/a.ts", appHome: "C:/h", less: "L.exe", stamp: 1 });
  assert.deepEqual(code.argv, ["L.exe", "-N", "-R", "C:/p/src/a.ts"]);
  assert.deepEqual(planDocument({ path: "C:/p/src/a.ts", appHome: "C:/h", less: null, stamp: 1 }).argv, ["cmd.exe", "/d", "/c", "more", "C:/p/src/a.ts"]);
});

test("planFolder / planDiff: lazygit en un repo, PowerShell si no; diff con colores y less -R", () => {
  assert.deepEqual(planFolder({ path: "C:/p/repo", isRepo: true, lazygit: "lazygit.exe", stamp: 1 }).argv, ["lazygit.exe", "-p", "C:/p/repo"]);
  assert.deepEqual(planFolder({ path: "C:/p/plain", isRepo: false, lazygit: "lazygit.exe", stamp: 1 }).argv, ["powershell.exe", "-NoLogo"]);
  assert.equal(planFolder({ path: "C:/p/repo", isRepo: true, lazygit: null, stamp: 1 }).kind, "shell");
  const d = planDiff({ path: "C:/p/repo/a.ts", root: "C:/p/repo", stamp: 1 });
  assert.deepEqual(d.argv, ["git", "-c", "color.ui=always", "-c", "core.pager=less -R", "diff", "--", "C:/p/repo/a.ts"]);
  assert.equal(d.cwd, "C:/p/repo");
});

test("openDocumentNow: hc run --bg y terminal.peek; un fallo de hc se informa sin abrir nada", async () => {
  const calls = [];
  const host = {
    exec: async (c, a) => (c === "where.exe" ? { code: 0, stdout: "C:\\Git\\less.exe\r\n", stderr: "" } : { code: 1, stdout: "", stderr: "" }),
    hc: async (a) => { calls.push(["hc", a]); return { code: 0, stdout: '{"address":"t9"}', stderr: "" }; },
    run: (n, a) => calls.push(["run", n, a]),
    appHome: () => "C:/h",
  };
  const file = aqui("./abrir.test.mjs");
  const ok = await openDocumentNow(file, { host });
  assert.equal(ok.ok, true);
  assert.equal(ok.address, "t9");
  assert.deepEqual(calls[0][1].slice(0, 6), ["run", "--bg", "--json", "--no-parent", "--rm", "--name"]);
  assert.ok(calls[0][1].includes("--"));
  assert.deepEqual(calls[1], ["run", "terminal.peek", { terminal: "t9" }]);
  const peeks = calls.length;
  const bad = await openDocumentNow(file, { host: { ...host, hc: async () => ({ code: 1, stdout: "", stderr: "boom\nmore" }) } });
  assert.deepEqual(bad, { ok: false, error: "boom" });
  assert.equal(calls.length, peeks);
  assert.deepEqual(await openDocumentNow("C:/no/existe/x.md", { host }), { ok: false, error: "no existe x.md" });
  const diff = await openDiffNow("C:/p/a.ts", { host, root: "C:/p" });
  assert.equal(diff.ok, true);
});

test("ningún mod abre documentos fuera de Herdr: sin `code`, explorer, start ni Invoke-Item", () => {
  const bad = /exec\(\s*["'`](code|code\.cmd|explorer|explorer\.exe|start)["'`]|\[\s*["'`]code(\.cmd)?["'`]\s*,\s*[(\[]|["'`]\/c["'`]\s*,\s*["'`]code["'`]|Invoke-Item|openExternal|xdg-open|Start-Process|shell\.open/;
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name.includes(".bak")) continue;
      const p = dir + name;
      if (statSync(p).isDirectory()) { walk(p + "/"); continue; }
      if (!/\.(js|mjs)$/.test(name)) continue;
      readFileSync(p, "utf8").split("\n").forEach((l, i) => { if (bad.test(l) && !/^\s*\/\//.test(l)) hits.push(`${p.replace(MODS, "")}:${i + 1}`); });
    }
  };
  for (const m of ["es-inspector", "flujo-skills", "flujo-sql", "flujo-api", "flujo-notas", "es-tabs", "flujo-logs", "flujo-ajustes"]) walk(MODS + m + "/");
  assert.deepEqual(hits, []);
});
