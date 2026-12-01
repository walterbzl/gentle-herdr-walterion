// gentle-unico S18: flujo/ver/md.mjs, the Markdown viewer the opener runs in the terminal.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderMarkdown, inline, main } from "../../ver/md.mjs";

const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
const plain = (md, width = 60) => strip(renderMarkdown(md, { color: false, width }));

test("encabezados, listas, tareas y citas", () => {
  const out = plain("# Título\n\n## Sub\n\n- uno\n- [x] hecho\n- [ ] falta\n\n1. a\n2. b\n\n> cita larga\n");
  assert.match(out, /^Título\n═+\n/);
  assert.match(out, /Sub\n─+/);
  assert.match(out, /• uno/);
  assert.match(out, /☑ hecho/);
  assert.match(out, /☐ falta/);
  assert.match(out, /1\. a/);
  assert.match(out, /▎ cita larga/);
});

test("color: encabezados en negrita y colores ANSI; sin color no hay escapes", () => {
  const c = renderMarkdown("# H\n\ntexto **fuerte** y `code`\n", { color: true, width: 60 });
  assert.match(c, /\x1b\[1;38;5;203mH/);
  assert.match(c, /\x1b\[1mfuerte/);
  assert.equal(/\x1b/.test(renderMarkdown("# H\n", { color: false, width: 60 })), false);
});

test("enlaces como texto (url), código en bloque e inline", () => {
  assert.equal(inline("[Herdr](https://x.dev/a)").map(([t]) => t).join(""), "Herdr (https://x.dev/a)");
  const out = plain("```js\nconst a = 1;\n```\n\ntexto `x`");
  assert.match(out, /┌─ js/);
  assert.match(out, /│ const a = 1;/);
  assert.match(out, /texto x/);
});

test("tabla: columnas alineadas y las celdas largas se parten en varias líneas", () => {
  const md = "| ID | Hallazgo |\n|---|---|\n| B-01 | " + "palabra ".repeat(20) + "|\n| B-02 | corto |\n";
  const lines = plain(md, 50).split("\n").filter(Boolean);
  assert.match(lines[0], /^ {2}ID\s+│ Hallazgo/);
  assert.match(lines[1], /^ {2}─+┼─+/);
  const body = lines.slice(2);
  assert.ok(body.length >= 4, "la celda larga ocupa varias líneas");
  assert.ok(body.every((l) => [...l].length <= 50), "ninguna línea pasa del ancho");
  assert.ok(body.some((l) => /^ {2}B-02\s+│ corto/.test(l)));
});

test("main: lee un archivo, un documento ODD se delega a odd/ver.mjs, un error sale con 1", async () => {
  const dir = mkdtempSync(join(tmpdir(), "md-t17-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const f = join(dir, "a.md");
  writeFileSync(f, "# Hola\n\n- x\n");
  const buf = (o) => ({ write: (s) => { o.t += s; } });
  const out = { t: "" };
  const err = { t: "" };
  assert.equal(await main([f, "--sin-color", "--ancho", "50"], { stdout: buf(out), stderr: buf(err) }), 0);
  assert.match(out.t, /^Hola\n/);
  mkdirSync(join(dir, "odd", "tasks"), { recursive: true });
  const odd = join(dir, "odd", "tasks", "demo.md");
  writeFileSync(odd, "# demo\n\n## Specs\n- **S1 Uno.** texto\n\n## Tasks\n- [x] T1 [S1] Hecha — route: writer — commit: n/a — status: done\n\n## Log\n- L1 ok\n");
  const o2 = { t: "" };
  assert.equal(await main([odd, "--sin-color"], { stdout: buf(o2), stderr: buf(err) }), 0);
  assert.match(o2.t, /Progreso/);
  assert.match(o2.t, /T1/);
  const e2 = { t: "" };
  assert.equal(await main([join(dir, "no.md")], { stdout: buf({ t: "" }), stderr: buf(e2) }), 1);
  assert.match(e2.t, /No se puede leer/);
});
