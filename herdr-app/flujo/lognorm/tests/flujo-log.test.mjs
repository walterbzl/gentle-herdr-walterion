// Pruebas del normalizador flujo/flujo-log.mjs (S28 capa a).
// Ejecutar:  node --test flujo/lognorm/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalizeText, createNormalizer, sanitizeLogger, sanitizeReqId, stripAnsi, mapLevel } from '../../flujo-log.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const MJS = path.join(here, '..', '..', 'flujo-log.mjs');
const sample = (n) => fs.readFileSync(path.join(here, 'samples', n), 'utf8');

// "hoy" fijo: 2026-03-05 10:11:12.345 hora local
const NOW = new Date(2026, 2, 5, 10, 11, 12, 345);
const norm = (text, logger = 'app') => normalizeText(text, { logger, now: () => NOW });

const CANON = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} \[[^\]\s]+\] (TRACE|DEBUG|INFO |WARN |ERROR|FATAL) [a-z_][a-z0-9_.]* - .+$/;
const TSLINE = /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d/;

function assertAllCanonicalOrContinuation(lines) {
  for (const l of lines) {
    if (l.startsWith('  ')) { assert.ok(!TSLINE.test(l), `continuacion que parece fecha: ${l}`); continue; }
    assert.match(l, CANON);
  }
}

test('sanitizeLogger / sanitizeReqId / mapLevel', () => {
  assert.equal(sanitizeLogger('Nova-Compras.be'), 'nova_compras.be');
  assert.equal(sanitizeLogger('3d.app'), '_3d.app');
  assert.equal(sanitizeLogger(''), 'app');
  assert.equal(sanitizeLogger('CATEGORÍA'), 'categoria');
  assert.equal(sanitizeReqId('12345'), 'r-12345');
  assert.equal(sanitizeReqId('r-7f3a9c'), 'r-7f3a9c');
  assert.equal(sanitizeReqId(''), '-');
  assert.equal(mapLevel('SUCCESS'), 'INFO');
  assert.equal(mapLevel('QUERY'), 'DEBUG');
  assert.equal(mapLevel('DEBUG'), 'DEBUG');
  assert.equal(mapLevel('Advertencia'), 'WARN');
  assert.equal(mapLevel('nonsense'), null);
});

test('stripAnsi quita colores y OSC', () => {
  assert.equal(stripAnsi('\x1b[31mERROR\x1b[0m x \x1b]0;titulo\x07y'), 'ERROR x y');
});

test('NOVA LOGGER: iconos, SUCCESS->INFO y lineas de datos └─', () => {
  const out = norm([
    '2026-11-28 05:24:43 ✓ SUCCESS Servidor iniciado exitosamente',
    '2026-11-28 05:24:43 ℹ INFO    Puerto: 3000',
    '2026-11-28 05:24:48 ⚠ WARN    Base de datos desconectada',
    '2026-11-28 05:24:49 ✗ ERROR   Fallo consulta',
    '2026-11-28 05:24:50 🔍 DEBUG   detalle',
    '2026-11-28 05:24:51 📊 QUERY   SELECT 1',
    '                       └─ {"ms":12,"rows":3}',
  ].join('\n'), 'nova.be');
  assert.deepEqual(out, [
    '2026-11-28 05:24:43.000 [-] INFO  nova.be - Servidor iniciado exitosamente',
    '2026-11-28 05:24:43.000 [-] INFO  nova.be - Puerto: 3000',
    '2026-11-28 05:24:48.000 [-] WARN  nova.be - Base de datos desconectada',
    '2026-11-28 05:24:49.000 [-] ERROR nova.be - Fallo consulta',
    '2026-11-28 05:24:50.000 [-] DEBUG nova.be - detalle',
    '2026-11-28 05:24:51.000 [-] DEBUG nova.be - SELECT 1',
    '  {"ms":12,"rows":3}',
  ]);
});

test('NOVA LOGGER: icono sin palabra de nivel usa el icono', () => {
  const out = norm('2026-11-28 05:24:48 ⚠ cuidado con esto\n2026-11-28 05:24:49 ✗ cayo', 'x');
  assert.match(out[0], /\[-\] WARN  x - cuidado con esto$/);
  assert.match(out[1], /\[-\] ERROR x - cayo$/);
});

test('pino-pretty: [HH:MM:ss] INFO: msg con continuacion clave: valor y hora de hoy', () => {
  const out = norm([
    '[02:50:21] INFO: BD OK',
    '    tipoA: 12',
    '    tipoB: 7',
    '[02:50:22] WARN: lento',
    '[02:50:23] ERROR (4120 on HOST): boom',
    '    err: {',
    '      "message": "x"',
    '    }',
  ].join('\n'), 'vigia.be');
  assert.deepEqual(out, [
    '2026-03-05 02:50:21.000 [-] INFO  vigia.be - BD OK',
    '      tipoA: 12',
    '      tipoB: 7',
    '2026-03-05 02:50:22.000 [-] WARN  vigia.be - lento',
    '2026-03-05 02:50:23.000 [-] ERROR vigia.be - boom',
    '      err: {',
    '        "message": "x"',
    '      }',
  ]);
});

test('winston: ${timestamp} [${level}] : msg', () => {
  const out = norm('2026-11-28 05:24:43 [info] : listo\n2026-11-28 05:24:44 [error]: cayo\n2026-11-28 05:24:45.123 [warn] algo', 'w');
  assert.deepEqual(out, [
    '2026-11-28 05:24:43.000 [-] INFO  w - listo',
    '2026-11-28 05:24:44.000 [-] ERROR w - cayo',
    '2026-11-28 05:24:45.123 [-] WARN  w - algo',
  ]);
});

test('Gamma: <ISO> [NIVEL] ... (Z se convierte a hora local)', () => {
  const iso = '2026-11-28T05:24:43.123Z';
  const d = new Date(iso);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const local = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.123`;
  const out = norm(`${iso} [INFO] Servidor listo\n2026-11-28T05:24:44.000 [ERROR] fallo`, 'gamma.be');
  assert.equal(out[0], `${local} [-] INFO  gamma.be - Servidor listo`);
  assert.equal(out[1], '2026-11-28 05:24:44.000 [-] ERROR gamma.be - fallo');
});

test('Bundle_Cinco: emoji [ISO] [NIVEL] [CATEGORÍA] msg -> logger = categoria', () => {
  const out = norm([
    '🔧 [2026-11-28T05:24:43.000] [INFO] [BD] Conectado',
    '❌ [2026-11-28T05:24:44.500] [ERROR] [Órdenes] Falló la carga',
    '⚠️ [2026-11-28T05:24:45.000] [ADVERTENCIA] [Cache] llena',
  ].join('\n'), 'mant.be');
  assert.deepEqual(out, [
    '2026-11-28 05:24:43.000 [-] INFO  bd - Conectado',
    '2026-11-28 05:24:44.500 [-] ERROR ordenes - Falló la carga',
    '2026-11-28 05:24:45.000 [-] WARN  cache - llena',
  ]);
});

test('Vite/npm/node planas: DEP0205 -> WARN, banner INFO, "(Use node...)" como continuacion', () => {
  const out = norm(sample('appalfa-fe.raw.txt'), 'vigia.fe');
  assert.equal(out.length, 8);
  assert.match(out[0], /\[-\] INFO  vigia\.fe - > beta-frontend@0\.0\.0 dev$/);
  assert.match(out[2], /\[-\] WARN  vigia\.fe - \(node:78516\) \[DEP0205\] DeprecationWarning: `module\.register\(\)` is deprecated\./);
  assert.equal(out[3], '  (Use `node --trace-deprecation ...` to show where the warning was created)');
  assert.match(out[4], /\[-\] INFO  vigia\.fe - VITE v6\.4\.1  ready in 571 ms$/);
  assert.match(out[5], /\[-\] INFO  vigia\.fe - ➜  Local:   http:\/\/localhost:5180\/$/);
  assertAllCanonicalOrContinuation(out);
});

test('Vite con hora local a. m. y "Port in use" -> WARN', () => {
  const out = norm(sample('nova-compras-fe.raw.txt'), 'nova.fe');
  const warn = out.find((l) => /Port 3003 is in use/.test(l));
  assert.match(warn, /\[-\] WARN  nova\.fe - /);
  const vite = out.find((l) => /Re-optimizing/.test(l));
  assert.match(vite, /^2026-03-05 03:42:49\.000 \[-\] INFO  nova\.fe - \[vite\] \(client\) Re-optimizing/);
  assertAllCanonicalOrContinuation(out);
});

test('Error: y stack -> ERROR con el stack como continuacion', () => {
  const out = norm([
    'Error: Cannot find module \'x\'',
    '    at Module._resolveFilename (node:internal/modules/cjs/loader:1:1)',
    '    at node:internal/main:1:1 {',
    "  code: 'MODULE_NOT_FOUND',",
    '}',
    'Node.js v22.0.0',
    'servidor reiniciado',
  ].join('\n'), 'be');
  assert.match(out[0], /^2026-03-05 10:11:12\.345 \[-\] ERROR be - Error: Cannot find module 'x'$/);
  assert.deepEqual(out.slice(1, 6), [
    '      at Module._resolveFilename (node:internal/modules/cjs/loader:1:1)',
    '      at node:internal/main:1:1 {',
    "    code: 'MODULE_NOT_FOUND',",
    '  }',
    '  Node.js v22.0.0',
  ]);
  assert.match(out[6], /\[-\] INFO  be - servidor reiniciado$/);
  assert.equal(out.length, 7);
});

test('TypeError y UnhandledPromiseRejection son ERROR', () => {
  const out = norm('TypeError: x is not a function\n    at f (a.js:1:1)\nUnhandledPromiseRejection: nope', 'be');
  assert.match(out[0], /ERROR be - TypeError: x is not a function$/);
  assert.equal(out[1], '      at f (a.js:1:1)');
  assert.match(out[2], /ERROR be - UnhandledPromiseRejection: nope$/);
});

test('reqId: reqId=, [req:...] y nunca solo digitos', () => {
  const out = norm([
    '[10:00:00] INFO: GET /api/x reqId=r-7f3a9c 200',
    '[10:00:01] INFO: [req:abc123] POST /api/y 201',
    '[10:00:02] INFO: GET /api/z reqId=12345 200',
    '[10:00:03] INFO: sin id',
  ].join('\n'), 's.be');
  assert.match(out[0], /^2026-03-05 10:00:00\.000 \[r-7f3a9c\] INFO  s\.be - GET \/api\/x reqId=r-7f3a9c 200$/);
  assert.match(out[1], /^2026-03-05 10:00:01\.000 \[abc123\] INFO  s\.be - POST \/api\/y 201$/);
  assert.match(out[2], /\[r-12345\] INFO/);
  assert.match(out[3], /\[-\] INFO/);
});

test('JSON lines de pino/bunyan', () => {
  const t = Date.UTC(2026, 0, 2, 3, 4, 5, 6);
  const d = new Date(t);
  const out = norm([
    JSON.stringify({ level: 30, time: t, msg: 'hola', name: 'Api.Http', reqId: 'r-1' }),
    JSON.stringify({ level: 'error', time: new Date(t).toISOString(), msg: 'mal', reqId: 99 }),
    JSON.stringify({ level: 60, time: t, msg: 'fin', err: { message: 'm', stack: 'Error: m\n    at a (b.js:1:1)' } }),
  ].join('\n'), 'j');
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const ts = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.006`;
  assert.equal(out[0], `${ts} [r-1] INFO  api.http - hola`);
  assert.equal(out[1], `${ts} [r-99] ERROR j - mal`);
  assert.equal(out[2], `${ts} [-] FATAL j - fin: m`);
  assert.equal(out[3], '      at a (b.js:1:1)');
});

test('lineas planas con nivel: se conserva el texto original', () => {
  const out = norm('INFO tick 1\nWARN slow 1\nERROR boom 1\nerror: lowercase\nplain text', 'dummy.be');
  assert.deepEqual(out.map((l) => l.slice(24)), [
    '[-] INFO  dummy.be - INFO tick 1',
    '[-] WARN  dummy.be - WARN slow 1',
    '[-] ERROR dummy.be - ERROR boom 1',
    '[-] ERROR dummy.be - error: lowercase',
    '[-] INFO  dummy.be - plain text',
  ]);
});

test('lineas desconocidas -> INFO con el texto original; vacias se omiten; sin ANSI', () => {
  const out = norm('\x1b[32mhola mundo\x1b[0m\n\n   \n\t \nseñal ñandú 🚀\n', 'z');
  assert.equal(out.length, 2);
  assert.match(out[0], /\[-\] INFO  z - hola mundo$/);
  assert.match(out[1], /\[-\] INFO  z - señal ñandú 🚀$/);
});

test('sin --logger el logger es "app"', () => {
  assert.match(norm('x')[0], / INFO  app - x$/);
});

test('lineas decorativas no se pierden (DEBUG)', () => {
  const out = norm('════════════════════\nhola');
  assert.match(out[0], /\[-\] DEBUG app - ═{10,}$/);
  assert.equal(out.length, 2);
});

test('\\r sobrescribe (barras de progreso) y CRLF', () => {
  const out = norm('a 10%\rb 50%\rc 100%\r\nfin\r\n');
  assert.equal(out.length, 2);
  assert.match(out[0], /INFO  app - c 100%$/);
  assert.match(out[1], /INFO  app - fin$/);
});

test('linea parcial se vuelca al llegar EOF', () => {
  const lines = [];
  const n = createNormalizer({ logger: 'p', now: () => NOW, emit: (l) => lines.push(l) });
  // sin salto de linea final: normalizeText hace flush
  assert.equal(norm('[10:00:00] INFO: sin salto final', 'p').length, 1);
  assert.equal(lines.length, 0);
  n.push('[10:00:00] INFO: x');
  assert.equal(lines.length, 1);
});

test('idempotente: una linea ya canonica pasa igual y no se duplica', () => {
  const l = '2026-10-22 08:00:03.103 [r-7f3a9c] INFO  flujo.http - GET /api/notes 200 12ms';
  const out = norm(l + '\n' + l.replace('INFO ', 'ERROR') + '\n  continuacion\n', 'otro');
  assert.equal(out[0], l);
  assert.equal(out[1], l.replace('INFO ', 'ERROR'));
  assert.equal(out[2], '  continuacion');
  assert.equal(norm(out.join('\n'), 'otro').join('\n'), out.join('\n'));
});

test('salida: nunca empieza una continuacion con fecha y toda cabecera cumple la regex canonica', () => {
  const all = [];
  for (const [f, lg] of [['nova-compras-be.raw.txt', 'nova.be'], ['nova-compras-fe.raw.txt', 'nova.fe'], ['appalfa-be.raw.txt', 'vigia.be'], ['appalfa-fe.raw.txt', 'vigia.fe']]) {
    all.push(...norm(sample(f), lg));
  }
  assert.ok(all.length >= 40);
  assertAllCanonicalOrContinuation(all);
});

test('muestras reales Vigia BE: pino-pretty', () => {
  const out = norm(sample('appalfa-be.raw.txt'), 'vigia.be');
  assert.equal(out.length, 12);
  assert.match(out[0], /INFO  vigia\.be - Started development server: http:\/\/localhost:3010$/);
  assert.equal(out[1], '2026-03-05 02:50:21.000 [-] INFO  vigia.be - BD OK');
  assert.equal(out[2], '      tipoA: 12');
  assert.equal(out[6], '2026-03-05 04:20:20.000 [-] INFO  vigia.be - <-- GET /api/salud');
});

test('muestras reales NOVA BE: LOGGER con iconos y separadores', () => {
  const out = norm(sample('nova-compras-be.raw.txt'), 'nova.be');
  assert.ok(out.some((l) => l === '2026-11-28 05:24:43.000 [-] INFO  nova.be - Servidor iniciado exitosamente'));
  assert.ok(out.some((l) => l === '2026-11-28 05:24:48.000 [-] WARN  nova.be - Base de datos desconectada: Error de conexión: Connection terminated due to connection timeout'));
  assert.ok(out.some((l) => /DEBUG nova\.be - ═+$/.test(l)));
  assert.equal(out.length, sample('nova-compras-be.raw.txt').split('\n').filter((l) => l.trim()).length);
});

// ---- CLI ----------------------------------------------------------------------------------------------

test('CLI stdin -> stdout: UTF-8 sin BOM, LF, flush del ultimo fragmento sin salto', () => {
  const r = spawnSync(process.execPath, [MJS, '--logger', 'cli.be'], { input: '2026-11-28 05:24:43 ✓ SUCCESS listo ñ\r\n[10:00:00] ERROR: sin salto' });
  assert.equal(r.status, 0);
  assert.notEqual(r.stdout[0], 0xef);
  const txt = r.stdout.toString('utf8');
  assert.ok(!txt.includes('\r'));
  assert.ok(txt.endsWith('\n'));
  const lines = txt.trimEnd().split('\n');
  assert.equal(lines[0], '2026-11-28 05:24:43.000 [-] INFO  cli.be - listo ñ');
  assert.match(lines[1], /^\d{4}-\d\d-\d\d 10:00:00\.000 \[-\] ERROR cli\.be - sin salto$/);
});

test('CLI --exec: normaliza stdout y stderr y devuelve el codigo de salida del comando', () => {
  const prog = "console.log('INFO hola'); console.error('Error: mal'); process.exit(7)";
  const r = spawnSync(process.execPath, [MJS, '--logger', 'ex.be', '--exec', '--', process.execPath, '-e', prog], { encoding: 'utf8' });
  assert.equal(r.status, 7);
  const lines = r.stdout.trimEnd().split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines.some((l) => /\[-\] INFO  ex\.be - INFO hola$/.test(l)));
  assert.ok(lines.some((l) => /\[-\] ERROR ex\.be - Error: mal$/.test(l)));
});

test('CLI --exec: codigo 0 y comando inexistente', () => {
  let r = spawnSync(process.execPath, [MJS, '--exec', '--', process.execPath, '-e', 'console.log("ok")'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /INFO  app - ok\n$/);
  r = spawnSync(process.execPath, [MJS, '--exec', '--', 'no-existe-este-comando-xyz'], { encoding: 'utf8' });
  assert.equal(r.status, 127);
  assert.match(r.stdout, /ERROR app - Error: no se pudo iniciar/);
});

test('Vite: el banner indentado tras una linea con hora a. m. no es continuacion', () => {
  const out = norm('3:42:49 a. m. [vite] (client) Re-optimizing\n\n  VITE v8.3.5  ready in 1081 ms\n\n  ➜  Local:   http://localhost:3004/', 'v');
  assert.equal(out.length, 3);
  for (const l of out) assert.ok(!l.startsWith('  '), l);
  assert.match(out[1], /INFO  v - VITE v8\.3\.5  ready in 1081 ms$/);
});
