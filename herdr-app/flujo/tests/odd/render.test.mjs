// Formato ODD: el visor de terminal (flujo/odd/ver.mjs): render sin y con color, modos, plegado del Log, ancho y CLI.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const V = await import(pathToFileURL(path.join(here, "..", "..", "odd", "ver.mjs")).href);
const { parseOdd } = await import(pathToFileURL(path.join(here, "..", "..", "odd", "parser.mjs")).href);
const fx = (n) => fs.readFileSync(path.join(here, "fixtures", n), "utf8");
const doc = (n) => parseOdd(fx(n), n);
const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, "");
const vlen = (s) => [...s].length;

test("render canónico sin color: cabecera, progreso hechas/total, Specs con citas y glifos por estado", () => {
  const out = V.render(doc("canonico.md"), { width: 100 });
  assert.ok(!out.includes("\x1b"));
  assert.match(out, /^exportar-informe\n/);
  assert.match(out, /Progreso █+░+ 1\/3 hechas · 1 en curso · 1 bloqueadas · 1 descartadas/);
  assert.match(out, /S1 Exportar a CSV\n\s+» quiero bajar los resultados filtrados a un CSV\n\s+· Respeta los filtros/);
  assert.match(out, /☑ T1 caso de uso ExportarInforme.* \[S1\] · writer · 7fb679e/);
  assert.match(out, /◐ T2 endpoint GET \/informes\/export \[S1\] · writer ‹en curso›/);
  assert.match(out, /⊘ T3 botón desactivado sin filas \[S2\] · writer ‹bloqueada: espera el diseño del estado vacío›/);
  assert.match(out, /✕ T4 exportar a XLSX \[S1\] · writer ‹descartada: el usuario lo descartó, L4›/);
  assert.match(out, /L4 2026-03-03 Usuario: «XLSX no, solo CSV»/);
});

test("con color: S# en negrita, citas tenues, hecha en verde tenue, en curso acento, bloqueada ámbar", () => {
  const out = V.render(doc("canonico.md"), { color: true, width: 100 });
  assert.match(out, /\x1b\[1;36mS1\x1b\[0m/);
  assert.match(out, /\x1b\[2m» quiero bajar[^\x1b]*\x1b\[0m/);
  assert.match(out, /\x1b\[32;2m☑/);
  assert.match(out, /\x1b\[36m◐/);
  assert.match(out, /\x1b\[38;5;214m⊘/);
  assert.equal(strip(out), V.render(doc("canonico.md"), { width: 100 }));
});

test("--abiertas lista solo pendientes, en curso y bloqueadas; --todo omite Specs y Log", () => {
  const ab = V.render(doc("canonico.md"), { mode: "abiertas", width: 100 });
  assert.match(ab, /TAREAS ABIERTAS {2}2 de 4/);
  assert.ok(ab.includes("T2") && ab.includes("T3") && !ab.includes("T1 caso") && !ab.includes("T4"));
  assert.ok(!ab.includes("SPECS") && !ab.includes("LOG"));
  const todo = V.render(doc("canonico.md"), { mode: "todo", width: 100 });
  assert.ok(todo.includes("T1") && todo.includes("T4") && !todo.includes("SPECS") && !todo.includes("LOG"));
  assert.match(V.render(doc("legacy-openspec.md"), { mode: "abiertas", width: 80 }).replace(/\d/g, "#"), /TAREAS ABIERTAS {2}# de #/);
  const none = V.render(parseOdd("# x\n## Tasks\n- [x] T1 [S1] a — route: writer — commit: n/a\n"), { mode: "abiertas" });
  assert.match(none, /Sin tareas abiertas\./);
});

test("Log plegado: últimas 3 entradas y recorte; --log muestra todo completo", () => {
  const entries = Array.from({ length: 6 }, (_, i) => `- L${i + 1} (2026-01-0${i + 1}): ${i === 5 ? "x".repeat(400) : "entrada " + (i + 1)}`).join("\n");
  const d = parseOdd(`# t\n## Log\n${entries}\n`, "t.md");
  const folded = V.render(d, { width: 100 });
  assert.match(folded, /últimas 3 de 6/);
  assert.match(folded, /… 3 entradas anteriores \(--log para verlas\)/);
  assert.ok(!folded.includes("entrada 1") && folded.includes("entrada 4") && folded.includes("…") && !folded.includes("x".repeat(300)));
  const full = V.render(d, { width: 100, log: true });
  assert.ok(full.includes("entrada 1") && full.includes("x".repeat(80)) && !full.includes("entradas anteriores"));
  assert.equal((full.match(/x/g) || []).length, 400);
});

test("ajusta al ancho: ninguna línea lo supera, también con una palabra larguísima", () => {
  for (const [name, width] of [["legacy-tabla-ancha.md", 60], ["canonico.md", 48], ["legacy-vinetas.md", 40]]) {
    for (const color of [false, true]) {
      const out = V.render(doc(name), { width, color });
      for (const line of strip(out).split("\n")) assert.ok(vlen(line) <= width, `${name} @${width}: ${vlen(line)} > ${width}: ${line}`);
    }
  }
  const long = V.render(parseOdd("# t\n## Tasks\n- [ ] T1 [S1] " + "a".repeat(200) + " — route: writer — commit: n/a\n"), { width: 50 });
  for (const line of long.split("\n")) assert.ok(vlen(line) <= 50);
});

test("tabla ancha heredada: título, ruta con nota, commits cortos con +N, notas de las columnas sobrantes", () => {
  const out = V.render(doc("legacy-tabla-ancha.md"), { mode: "todo", width: 200 });
  assert.match(out, /Progreso █+░+ 2\/5 hechas/);
  assert.match(out, /☑ T4 Anular factura \[S3\] · parent · a91c0d2 \+2/);
  assert.match(out, /◐ T2 Repositorio de facturas \(SQL\) \[S1,S2\] · writer \(migración incluida\) ‹en curso›/);
  assert.match(out, /— Evidencia: 6 pruebas verdes; Riesgo: bajo/);
});

test("CLI main: lee el archivo, --sin-color, opciones inválidas y archivo inexistente", () => {
  const cap = () => { const b = { o: "", e: "", stdout: { isTTY: false, columns: 80, write(s) { b.o += s; } }, stderr: { write(s) { b.e += s; } } }; return b; };
  const f = path.join(here, "fixtures", "canonico.md");
  let io = cap();
  assert.equal(V.main([f, "--sin-color", "--abiertas"], io), 0);
  assert.match(io.o, /TAREAS ABIERTAS/);
  assert.ok(!io.o.includes("\x1b"));
  io = cap(); assert.equal(V.main([f, "--todo", "--abiertas"], io), 2); assert.match(io.e, /^uso: node ver\.mjs/); assert.equal(io.o, "");
  io = cap(); assert.equal(V.main([f, "--nada"], io), 2);
  io = cap(); assert.equal(V.main([path.join(here, "fixtures", "no-existe.md")], io), 1); assert.match(io.e, /No se puede leer/);
});
