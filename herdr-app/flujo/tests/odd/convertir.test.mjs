// Formato ODD: el conversor (flujo/odd/convertir.mjs): heredado -> canónico sin perder información, idempotente, con respaldo.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const odd = path.join(here, "..", "..", "odd");
const C = await import(pathToFileURL(path.join(odd, "convertir.mjs")).href);
const { parseOdd } = await import(pathToFileURL(path.join(odd, "parser.mjs")).href);
const fx = (n) => fs.readFileSync(path.join(here, "fixtures", n), "utf8");
const conv = (n) => C.convertir(fx(n), { file: n, fecha: "2026-05-01" });
const taskLines = (text) => text.split("\n").filter((l) => /^- \[[ x]\] /.test(l));

test("tabla ancha -> una línea por tarea en el formato, sin tablas", () => {
  const { text } = conv("legacy-tabla-ancha.md");
  assert.ok(!/^\|/m.test(text));
  const lines = taskLines(text);
  assert.equal(lines.length, 6);
  assert.equal(lines[0], "- [x] T1 [S1] Caso de uso EmitirFactura — route: writer — commit: 7fb679e — nota: Evidencia: 6 pruebas verdes; Riesgo: bajo");
  assert.equal(lines[1], "- [ ] T2 [S1,S2] Repositorio de facturas (SQL) — route: writer (migración incluida) — commit: n/a — status: in_progress — nota: Findings: revisar índice por folio; Riesgo: medio");
  assert.match(lines[2], /^- \[ \] T3 \[S2\] .* — route: writer — commit: n\/a — status: blocked — nota: Evidencia: espera el esquema del cliente$/);
  assert.match(lines[5], /— status: dropped — nota: Evidencia: el usuario lo quitó$/);
  assert.match(lines[4], /^- \[ \] T5 \[S2\] Pantalla de listado — route: writer — commit: n\/a$/);
});

test("commits múltiples y evidencia larga van al Log; la línea conserva el primer commit y apunta a L#", () => {
  const { text } = conv("legacy-tabla-ancha.md");
  const t4 = taskLines(text)[3];
  assert.match(t4, /^- \[x\] T4 \[S3\] Anular factura — route: parent — commit: a91c0d2 — nota: ver L\d+$/);
  assert.ok(t4.length < 140);
  assert.match(text, /^- L4 \(2026-05-01\): Conversión a formato ODD: T4 commits: a91c0d2, b82e1f3, c3d4e5f$/m);
  assert.match(text, /^- L5 \(2026-05-01\): Conversión a formato ODD: T4 nota: Evidencia: RED: 3 pruebas fallan sin la regla\. GREEN: 3\/3 verdes .*notificación al contador\.; Riesgo: alto$/m);
});

test("specs: las citas pasan a `> «…»` y el resto del texto se conserva como sub-viñeta", () => {
  const { text } = conv("legacy-tabla-ancha.md");
  assert.match(text, /^- \*\*S1\*\* Emitir factura\n  > «quiero emitir la factura desde la ficha del cliente»\n  > «que quede guardada con su folio»\n  - Criterio: folio único\.$/m);
  assert.match(text, /^- \*\*S2\*\* Listado\n  > «necesito ver todas las facturas del mes»\n  - Filtro por mes y cliente\.$/m);
  assert.match(text, /^- \*\*S3\*\* Anular\n  - Sin cita; criterio: la anulación deja rastro\.$/m);
});

test("secciones desconocidas se conservan y el Log migra a L# (fecha): con la continuación intacta", () => {
  const { text, avisos } = conv("legacy-tabla-ancha.md");
  assert.match(text, /## Contract \(decisiones técnicas compartidas\)\n- Folio = serie \+ correlativo de 6 dígitos\.\n- Moneda: siempre CLP\.\n\n## Tasks/);
  assert.ok(avisos.some((a) => a.includes("Contract")));
  assert.match(text, /^- L1 \(s\/f\): Usuario \(literal\): "quiero emitir la factura/m);
  assert.match(text, /^- L2 \(2026-04-02\): T1 hecha con 6 pruebas\.\n  Continuación: el repositorio usa el pool de pruebas\.$/m);
  assert.ok(text.indexOf("## Specs") < text.indexOf("## Contract") && text.indexOf("## Contract") < text.indexOf("## Tasks") && text.indexOf("## Tasks") < text.indexOf("## Log"));
});

test("no pierde información: cada id, título, commit, spec y entrada del Log del original está en el resultado", () => {
  for (const n of ["legacy-tabla-ancha.md", "legacy-vinetas.md", "legacy-openspec.md"]) {
    const before = parseOdd(fx(n), n);
    const { text } = conv(n);
    const after = parseOdd(text, n);
    assert.deepEqual(after.tasks.map((t) => t.id), before.tasks.map((t) => t.id), n);
    assert.deepEqual(after.tasks.map((t) => [t.done, t.status, t.title, t.specs, t.route]), before.tasks.map((t) => [t.done, t.status, t.title, t.specs, t.route]), n);
    assert.deepEqual(after.specs.map((s) => s.id), before.specs.map((s) => s.id), n);
    for (const t of before.tasks) for (const h of t.commits) assert.ok(text.includes(h), `${n}: falta el commit ${h}`);
    for (const e of before.log) assert.ok(text.includes(e.text), `${n}: falta ${e.id}`);
    for (const t of before.tasks) for (const note of [...t.notes, ...t.body, t.routeNote].filter(Boolean)) assert.ok(text.includes(note), `${n}: falta «${note}»`);
  }
});

test("viñetas, encabezados y OpenSpec: notas (grupo, riesgo, detalle) y L1 de relleno cuando no hay Log", () => {
  const v = conv("legacy-vinetas.md").text;
  assert.match(v, /^- \[x\] R1 \[S1,S2\] buscador con debounce — route: worker — commit: 7fb679e$/m);
  assert.match(v, /^- \[ \] R2 \[S2\] ordenar por fecha — route: worker — commit: n\/a — nota: risk: bajo$/m);
  assert.match(v, /^- \[x\] T3 \[S1\] índice de búsqueda — route: n\/a — commit: n\/a$/m);
  assert.match(v, /Conversión a formato ODD: T3 detalle: Detalle del índice: usa trigramas\./);
  assert.match(v, /^- \[ \] T5 \[S10\] tarea con referencia cruzada — route: writer \(después de T4\) — commit: n\/a — nota: ref: S10 \| C13 C14; resultado: ok$/m);
  const o = conv("legacy-openspec.md");
  assert.match(o.text, /^- \[x\] 1\.1 \[-\] Crear tabla — route: n\/a — commit: n\/a — nota: grupo: Backend$/m);
  assert.match(o.text, /^- \[ \] 2\.1 \[-\] Formulario — route: n\/a — commit: n\/a — nota: grupo: Frontend$/m);
  assert.match(o.text, /## Log\n- L1 \(2026-05-01\): Documento convertido al formato ODD/);
});

test("idempotente: convertir un documento ya canónico no cambia nada (ejemplo del formato y resultados)", () => {
  const canon = fx("canonico.md");
  assert.equal(C.convertir(canon, { file: "c.md", fecha: "2026-05-01" }).text, canon);
  for (const n of ["legacy-tabla-ancha.md", "legacy-vinetas.md", "legacy-openspec.md"]) {
    const once = conv(n).text;
    assert.equal(C.convertir(once, { file: n, fecha: "2026-06-01" }).text, once, n);
  }
});

test("CLI: sin --escribir imprime y no toca el archivo; --escribir crea .bak-<fecha> y reescribe; un segundo --escribir no cambia nada", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odd-conv-"));
  try {
    const f = path.join(dir, "doc.md");
    fs.writeFileSync(f, fx("legacy-tabla-ancha.md"));
    const cap = () => { const b = { o: "", e: "", stdout: { write(s) { b.o += s; } }, stderr: { write(s) { b.e += s; } } }; return b; };
    let io = cap();
    assert.equal(C.main([f], io), 0);
    assert.match(io.o, /^# proyecto-alfa/);
    assert.match(io.e, /aviso: sección «Contract/);
    assert.equal(fs.readFileSync(f, "utf8"), fx("legacy-tabla-ancha.md"));
    assert.deepEqual(fs.readdirSync(dir), ["doc.md"]);
    io = cap();
    assert.equal(C.main([f, "--escribir"], io), 0);
    const baks = fs.readdirSync(dir).filter((n) => /^doc\.md\.bak-\d{8}$/.test(n));
    assert.equal(baks.length, 1);
    assert.equal(fs.readFileSync(path.join(dir, baks[0]), "utf8"), fx("legacy-tabla-ancha.md"));
    const written = fs.readFileSync(f, "utf8");
    assert.match(written, /^- \[x\] T1 \[S1\] Caso de uso EmitirFactura — route: writer — commit: 7fb679e/m);
    io = cap();
    assert.equal(C.main([f, "--escribir"], io), 0);
    assert.match(io.o, /ya está en formato ODD/);
    assert.equal(fs.readdirSync(dir).length, 2);
    assert.equal(fs.readFileSync(f, "utf8"), written);
    io = cap(); assert.equal(C.main([], io), 2); assert.match(io.e, /^uso: node convertir\.mjs/);
    io = cap(); assert.equal(C.main([path.join(dir, "no.md")], io), 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("CLI: un respaldo del mismo día existente no se pisa (usa -2)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odd-conv-"));
  try {
    const f = path.join(dir, "doc.md");
    fs.writeFileSync(f, fx("legacy-vinetas.md"));
    const d = new Date(); const z = (n) => String(n).padStart(2, "0");
    const bak = `${f}.bak-${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}`;
    fs.writeFileSync(bak, "respaldo previo");
    const io = { stdout: { write() {} }, stderr: { write() {} } };
    assert.equal(C.main([f, "--escribir"], io), 0);
    assert.equal(fs.readFileSync(bak, "utf8"), "respaldo previo");
    assert.equal(fs.readFileSync(bak + "-2", "utf8"), fx("legacy-vinetas.md"));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
