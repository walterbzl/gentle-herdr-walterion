#!/usr/bin/env node
// flujo-log.mjs (S28 capa a): normalizador de logs de servidores al formato canonico del flujo.
//
//   YYYY-MM-DD HH:mm:ss.SSS [<reqId|->] LEVEL logger.name - mensaje
//
// Hora local, punto antes de los ms, UTF-8 sin BOM, LF. LEVEL (TRACE DEBUG INFO WARN ERROR FATAL) con
// relleno a 5. `[reqId]` siempre presente (`[-]` si no hay; nunca solo digitos). Las lineas de continuacion
// (stack, `clave: valor` indentado, JSON) van con 2 espacios y nunca empiezan con una fecha.
// LogScope (https://github.com/killo3967/LogScope) lo lee como ts / Tag=reqId / level / Logger / message.
//
// Uso:
//   node flujo-log.mjs [--logger <nombre>]                      stdin -> stdout
//   node flujo-log.mjs [--logger <nombre>] --exec -- <cmd> ...  ejecuta <cmd>, normaliza stdout+stderr y
//                                                                sale con el codigo de salida de <cmd>
// Sin dependencias. Nunca descarta una linea con contenido: lo desconocido sale como INFO con el texto
// original. Solo se omiten las lineas vacias (solo espacios). Las lineas parciales se vuelcan al llegar EOF.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const LEVELS = ['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL'];

// ---- utilidades ---------------------------------------------------------------------------------

const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]|\x9b[0-?]*[ -/]*[@-~]/g;
export function stripAnsi(s) {
  return s.replace(ANSI_RE, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

export function formatTs(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

const stripAccents = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Nombre de logger canonico: [a-z_][a-z0-9_.]*
export function sanitizeLogger(name, fallback = 'app') {
  let s = stripAccents(String(name ?? '')).toLowerCase().replace(/[^a-z0-9_.]+/g, '_').replace(/\.{2,}/g, '.').replace(/^[._]+(?=[a-z0-9])/, '').replace(/\.+$/, '');
  if (!s) return fallback;
  if (!/^[a-z_]/.test(s)) s = '_' + s;
  return s;
}

// reqId canonico: sin espacios ni `]`, nunca solo digitos.
export function sanitizeReqId(v) {
  let s = String(v ?? '').replace(/[\s\]\[]+/g, '').slice(0, 64);
  if (!s) return '-';
  if (/^\d+$/.test(s)) s = 'r-' + s;
  return s;
}

const LEVEL_MAP = {
  trace: 'TRACE', verbose: 'TRACE', silly: 'TRACE',
  debug: 'DEBUG', dbg: 'DEBUG', depuracion: 'DEBUG', query: 'DEBUG', sql: 'DEBUG',
  info: 'INFO', information: 'INFO', informacion: 'INFO', notice: 'INFO', log: 'INFO', http: 'INFO',
  success: 'INFO', succes: 'INFO', ok: 'INFO', exito: 'INFO', done: 'INFO',
  warn: 'WARN', warning: 'WARN', advertencia: 'WARN', aviso: 'WARN', alerta: 'WARN',
  error: 'ERROR', err: 'ERROR', severe: 'ERROR',
  fatal: 'FATAL', critical: 'FATAL', critico: 'FATAL', crit: 'FATAL', emerg: 'FATAL',
};
export function mapLevel(word) {
  if (word == null) return null;
  return LEVEL_MAP[stripAccents(String(word)).toLowerCase()] ?? null;
}

const PINO_NUM = { 10: 'TRACE', 20: 'DEBUG', 30: 'INFO', 40: 'WARN', 50: 'ERROR', 60: 'FATAL' };

const ICON_LEVEL = { 'ℹ': 'INFO', '✓': 'INFO', '✔': 'INFO', '⚠': 'WARN', '✗': 'ERROR', '✘': 'ERROR', '🔍': 'DEBUG', '📊': 'DEBUG' };
function iconLevel(icon) {
  if (!icon) return null;
  const k = icon.replace(/\uFE0F/g, '');
  return ICON_LEVEL[k] ?? ICON_LEVEL[[...k][0]] ?? null;
}

// Vocabulario: con corchetes / dos puntos se acepta en cualquier caja; como palabra suelta solo en MAYUSCULAS.
const LV_ALL = 'TRACE|VERBOSE|SILLY|DEBUG|DBG|DEPURACI[OÓ]N|QUERY|SQL|INFORMACI[OÓ]N|INFORMATION|INFO|NOTICE|LOG|HTTP|SUCCESS|SUCCES|OK|[EÉ]XITO|DONE|WARNING|WARN|ADVERTENCIA|AVISO|ALERTA|ERROR|ERR|SEVERE|FATAL|CRITICAL|CR[IÍ]TICO|CRIT|EMERG';
const LV_BARE = 'TRACE|VERBOSE|DEBUG|DEPURACI[OÓ]N|QUERY|INFORMACI[OÓ]N|INFO|NOTICE|SUCCESS|[EÉ]XITO|WARNING|WARN|ADVERTENCIA|AVISO|ERROR|FATAL|CRITICAL|CR[IÍ]TICO';

const RE_TS_BR = /^\[(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d):(\d\d)(?:[.,](\d{1,9}))?\s*(Z|[+-]\d\d(?::?\d\d)?)?\]\s*/;
const RE_TS = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d):(\d\d)(?:[.,](\d{1,9}))?(Z|[+-]\d\d(?::?\d\d)?)?\s*/;
const RE_TIME_BR = /^\[(\d{1,2}):(\d\d):(\d\d)(?:[.,](\d{1,9}))?\]\s*/;
const RE_TIME_BARE_LV = new RegExp(`^(\\d{1,2}):(\\d\\d):(\\d\\d)(?:[.,](\\d{1,9}))?\\s+(?=(?:${LV_BARE})\\b)`);
// Vite/Angular con hora local: `3:42:49 a. m. [vite] ...`
const RE_TIME_AMPM = /^(\d{1,2}):(\d\d):(\d\d)\s+([ap])\.?\s?m\.?\s+(?=\[)/i;

const RE_LV_BRACKET = new RegExp(`^\\[\\s*(${LV_ALL})\\s*\\]\\s*(?:[:\\-–]\\s*)?`, 'i');
const RE_LV_COLON = new RegExp(`^(${LV_ALL})(?:\\s*\\([^)]*\\))?\\s*:\\s?`, 'i');
const RE_LV_BARE = new RegExp(`^(${LV_BARE})\\b\\s*(?:[-–:]\\s*)?`);
const RE_ICON = /^([^\x00-\x7F\s]{1,8})\s+/u;

const RE_REQ_BRACKET = /\[req:([^\]\s]+)\]\s?/i;
const RE_REQ_KV = /\b(?:req(?:uest)?[_-]?id|x-request-id|correlation[_-]?id)\b["']?\s*[=:]\s*["']?([A-Za-z0-9][A-Za-z0-9_.:-]{0,63})/i;

function extractReq(msg) {
  let m = RE_REQ_BRACKET.exec(msg);
  if (m) return { req: sanitizeReqId(m[1]), msg: msg.replace(RE_REQ_BRACKET, '').trim() };
  m = RE_REQ_KV.exec(msg);
  if (m) return { req: sanitizeReqId(m[1]), msg };
  return { req: '-', msg };
}

function mkDate(y, mo, d, h, mi, s, frac, tz) {
  const ms = frac ? Number((frac + '00').slice(0, 3)) : 0;
  if (tz) {
    let z = tz;
    if (z !== 'Z') z = z.length === 3 ? z + ':00' : z.length === 5 ? z.slice(0, 3) + ':' + z.slice(3) : z;
    const dt = new Date(`${y}-${mo}-${d}T${pad(h)}:${mi}:${s}.${pad(ms, 3)}${z}`);
    if (!Number.isNaN(dt.getTime())) return dt;
  }
  return new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s), ms);
}

// ---- clasificacion de lineas planas ---------------------------------------------------------------

const RE_ERROR_HEAD = /^(?:Uncaught\s+|Unhandled\s+)?(?:[A-Z][A-Za-z0-9_$]*)?(?:Error|Exception)\b(?::|\s*\(|\s+\[|$)|^(?:Unhandled(?:PromiseRejection)?\b)/;
const RE_STACK = /^\s+at\s+\S|^\s+\.\.\. \d+ more\b|^\s*Caused by:/;

// Nivel de una linea sin formato estructurado. Devuelve { level, open, errorHead }.
function plainLevel(text) {
  const t = text.trim();
  let m = RE_LV_BARE.exec(t);
  if (m) {
    const lv = mapLevel(m[1]);
    if (lv) return { level: lv, open: lv === 'ERROR' || lv === 'FATAL' };
  }
  m = /^(error|warn|warning|info|debug|trace|fatal|verbose)\s*:\s/.exec(t);
  if (m) return { level: mapLevel(m[1]), open: false };
  m = /^\[\s*(TRACE|DEBUG|INFO|WARN|WARNING|ERROR|FATAL)\s*\]/i.exec(t);
  if (m) return { level: mapLevel(m[1]), open: false };
  if (/^\(node:\d+\)\s/.test(t) || /\bDeprecationWarning\b|\bExperimentalWarning\b/.test(t)) return { level: 'WARN', open: false, nodeWarn: true };
  if (/^\(Use `node\b/.test(t)) return { level: 'WARN', open: false, orphanCont: true };
  if (RE_ERROR_HEAD.test(t)) return { level: 'ERROR', open: true, errorHead: true };
  if (/^npm\s+ERR!/i.test(t)) return { level: 'ERROR', open: false };
  if (/^npm\s+(?:warn|WARN)\b/.test(t)) return { level: 'WARN', open: false };
  if (/^(?:Failed|Fatal)\b|\bEADDRINUSE\b|\bECONNREFUSED\b|\bUnhandled(?:PromiseRejection)?\b|\buncaught\b/i.test(t) && !/^Failed to? (?:load|find)\b.*\boptional\b/i.test(t)) return { level: 'ERROR', open: true, errorHead: true };
  if (/\[vite\]\s+(?:\(\w+\)\s+)?(?:http proxy |ws proxy |internal server )?error\b/i.test(t) || /\berror\s+TS\d+\b/.test(t)) return { level: 'ERROR', open: true, errorHead: true };
  if (/\[vite\]\s+(?:\(\w+\)\s+)?warn(?:ing)?\b/i.test(t) || /\bdeprecat(?:ed|ion)\b/i.test(t) || /\bis in use, trying another one\b/i.test(t) || /^warn(?:ing)?\b/i.test(t)) return { level: 'WARN', open: false };
  return { level: 'INFO', open: false };
}

const RE_DECOR = /^[\s─━═\-_=*#~·•▬▪▫■□▮█░▒▓╔╗╚╝║╠╣╦╩╬┌┐└┘│├┤┬┴┼+.]{3,}$/u;
const RE_TREE_DATA = /^\s*[└├│]─*\s*(.*)$/u;

// ---- normalizador -----------------------------------------------------------------------------------

export function createNormalizer({ logger = 'app', now = () => new Date(), emit } = {}) {
  const defLogger = sanitizeLogger(logger);
  let prev = null; // { open, kind } entrada anterior que admite continuaciones

  const out = (s) => emit(s);

  function head(date, req, level, lg, msg, open, kind) {
    const m = (msg || '').replace(/\t/g, '  ').trim() || '(sin mensaje)';
    out(`${formatTs(date)} [${req}] ${level.padEnd(5)} ${lg} - ${m}`);
    prev = { open, kind };
  }

  function cont(text) {
    out('  ' + text.replace(/\t/g, '  ').replace(/\s+$/, ''));
  }

  function tryJson(t) {
    if (t[0] !== '{' || t[t.length - 1] !== '}') return false;
    let o;
    try { o = JSON.parse(t); } catch { return false; }
    if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
    const msg = o.msg ?? o.message;
    if (msg == null || (o.level == null && o.time == null && o.timestamp == null)) return false;
    let level = typeof o.level === 'number' ? (PINO_NUM[o.level] ?? (o.level >= 60 ? 'FATAL' : o.level >= 50 ? 'ERROR' : o.level >= 40 ? 'WARN' : o.level >= 30 ? 'INFO' : o.level >= 20 ? 'DEBUG' : 'TRACE')) : mapLevel(o.level);
    level = level || 'INFO';
    let date = now();
    const tv = o.time ?? o.timestamp ?? o['@timestamp'];
    if (tv != null) {
      const d = new Date(typeof tv === 'string' && /^\d+$/.test(tv) ? Number(tv) : tv);
      if (!Number.isNaN(d.getTime())) date = d;
    }
    const reqRaw = o.reqId ?? o.requestId ?? o.req_id ?? o.req?.id ?? o.correlationId;
    const lg = o.name ? sanitizeLogger(o.name, defLogger) : defLogger;
    let m = String(msg);
    if (o.err?.message && !m.includes(o.err.message)) m += `: ${o.err.message}`;
    head(date, reqRaw != null ? sanitizeReqId(reqRaw) : '-', level, lg, m, false, 'json');
    if (o.err?.stack) for (const l of String(o.err.stack).split('\n').slice(1)) if (l.trim()) cont(l);
    return true;
  }

  // Formatos con cabecera estructurada (fecha/hora + nivel). Devuelve true si la linea se consumio.
  function tryStructured(raw) {
    let s = raw;
    let icon = null;
    let m = RE_ICON.exec(s);
    const afterIcon = m ? s.slice(m[0].length) : null;
    const headRe = (x) => RE_TS_BR.test(x) || RE_TS.test(x) || RE_TIME_BR.test(x) || RE_TIME_BARE_LV.test(x) || RE_TIME_AMPM.test(x);
    if (m && headRe(afterIcon)) { icon = m[1]; s = afterIcon; }

    let date = null;
    let ampm = false;
    if ((m = RE_TS_BR.exec(s)) || (m = RE_TS.exec(s))) {
      date = mkDate(m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8]);
    } else if ((m = RE_TIME_BR.exec(s)) || (m = RE_TIME_BARE_LV.exec(s))) {
      const n = now();
      const ms = m[4] ? Number((m[4] + '00').slice(0, 3)) : 0;
      date = new Date(n.getFullYear(), n.getMonth(), n.getDate(), Number(m[1]), Number(m[2]), Number(m[3]), ms);
    } else if ((m = RE_TIME_AMPM.exec(s))) {
      const n = now();
      let h = Number(m[1]) % 12;
      if (m[4].toLowerCase() === 'p') h += 12;
      date = new Date(n.getFullYear(), n.getMonth(), n.getDate(), h, Number(m[2]), Number(m[3]), 0);
      ampm = true;
    }
    if (!date) return false;
    s = s.slice(m[0].length);

    // icono despues de la fecha (LOGGER con iconos: `ts ▮ INFO msg`)
    if (!icon) {
      const mi = RE_ICON.exec(s);
      if (mi) { icon = mi[1]; s = s.slice(mi[0].length); }
    }
    let level = null;
    let cat = null;
    if (!ampm) {
      let ml;
      if ((ml = RE_LV_BRACKET.exec(s))) {
        level = mapLevel(ml[1]); s = s.slice(ml[0].length);
        const mc = /^\[([^\]]{1,40})\]\s*/.exec(s);
        if (mc && !/^req:/i.test(mc[1])) { cat = mc[1]; s = s.slice(mc[0].length); }
      } else if ((ml = RE_LV_COLON.exec(s))) {
        level = mapLevel(ml[1]); s = s.slice(ml[0].length);
      } else if ((ml = RE_LV_BARE.exec(s))) {
        level = mapLevel(ml[1]); s = s.slice(ml[0].length);
      }
    }
    // sin nivel explicito (hora suelta, solo icono) no admite continuaciones: p. ej. el banner de Vite que sigue
    let open = level != null || icon != null;
    let kind = 'struct';
    if (!level) level = iconLevel(icon);
    if (!level) {
      const pl = plainLevel(s);
      level = pl.level;
      if (pl.errorHead) kind = 'error';
    }
    if (level === 'ERROR' || level === 'FATAL') kind = 'error';
    const ex = extractReq(s);
    const lg = cat ? sanitizeLogger(cat, defLogger) : defLogger;
    head(date, ex.req, level, lg, ex.msg, open, kind);
    return true;
  }

  function push(rawLine) {
    // un \r suelto sobrescribe: se queda el ultimo tramo
    let line = rawLine.replace(/\r+$/, '');
    if (line.includes('\r')) line = line.slice(line.lastIndexOf('\r') + 1);
    line = stripAnsi(line).replace(/\s+$/, '');
    if (!line.trim()) return;
    const t = line.trim();
    const indented = /^\s/.test(line);

    // 0. ya canonica: pasa tal cual (idempotente)
    if (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} \[[^\]\s]+\] (?:TRACE|DEBUG|INFO |WARN |ERROR|FATAL) [a-z_][a-z0-9_.]* - .+$/.test(line)) {
      out(line);
      prev = { open: true, kind: 'canon' };
      return;
    }
    // 1. continuaciones
    if (prev) {
      if (prev.kind === 'canon' && line.startsWith('  ')) { out(line); return; }
      if (RE_STACK.test(line)) { cont(line); prev = { open: true, kind: 'error' }; return; }
      if (prev.open && indented) {
        // una linea indentada con cabecera fechada es entrada nueva
        if (!/^\s*(?:\S{1,8}\s+)?(?:\[?\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d|\[\d{1,2}:\d\d:\d\d)/u.test(line)) {
          const md = RE_TREE_DATA.exec(line);
          if (md && /^\s*[└├│]/u.test(line)) cont(md[1]); else cont(line);
          return;
        }
      }
      if (prev.kind === 'error' && /^(?:Node\.js v\d[\w.]*|[}\])]+[,;]?|\^+)$/.test(t)) { cont(line); return; }
      if (prev.open && RE_TREE_DATA.test(line) && /^\s*[└├]/u.test(line)) { cont(RE_TREE_DATA.exec(line)[1]); return; }
    }
    // 2. JSON de una linea (pino/bunyan)
    if (!indented && tryJson(t)) return;
    // 3. formatos estructurados
    if (tryStructured(t)) return;
    // 4. linea plana
    if (RE_DECOR.test(t)) { head(now(), '-', 'DEBUG', defLogger, t, false, 'plain'); return; }
    const pl = plainLevel(t);
    if (pl.orphanCont && prev && prev.kind === 'nodewarn') { cont(line); return; }
    const ex = extractReq(t);
    head(now(), ex.req, pl.level, defLogger, ex.msg === t ? t : ex.msg, pl.open, pl.errorHead ? 'error' : pl.nodeWarn ? 'nodewarn' : pl.open ? 'warn' : 'plain');
  }

  return { push };
}

// Partidor de trozos en lineas (sin perder la ultima linea parcial: flush() al llegar EOF).
export function createLineSplitter(onLine) {
  let buf = '';
  return {
    write(chunk) {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        onLine(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    },
    flush() {
      if (buf.length) onLine(buf);
      buf = '';
    },
  };
}

// Normaliza un texto completo y devuelve las lineas de salida (para pruebas y uso programatico).
export function normalizeText(text, opts = {}) {
  const lines = [];
  const norm = createNormalizer({ ...opts, emit: (l) => lines.push(l) });
  const sp = createLineSplitter((l) => norm.push(l));
  sp.write(text);
  sp.flush();
  return lines;
}

// ---- CLI ----------------------------------------------------------------------------------------------

function parseArgs(argv) {
  const o = { logger: 'app', exec: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--logger') o.logger = argv[++i] ?? 'app';
    else if (a.startsWith('--logger=')) o.logger = a.slice(9);
    else if (a === '--exec') {
      let j = i + 1;
      if (argv[j] === '--') j++;
      o.exec = argv.slice(j);
      break;
    }
  }
  return o;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const write = (s) => { try { process.stdout.write(s + '\n'); } catch { /* destino cerrado */ } };
  process.stdout.on('error', () => process.exit(0));
  const norm = createNormalizer({ logger: opts.logger, emit: write });
  const mkSplitter = () => createLineSplitter((l) => norm.push(l));

  if (!opts.exec) {
    const sp = mkSplitter();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => sp.write(c));
    process.stdin.on('end', () => { sp.flush(); });
    return;
  }

  if (opts.exec.length === 0) {
    process.stderr.write('flujo-log: --exec requiere un comando\n');
    process.exit(2);
  }
  const [cmd, ...args] = opts.exec;
  let child;
  try {
    child = spawn(cmd, args, { stdio: ['inherit', 'pipe', 'pipe'], windowsHide: true });
  } catch (e) {
    norm.push(`ERROR: no se pudo iniciar ${cmd}: ${e.message}`);
    process.exit(127);
  }
  const outSp = mkSplitter();
  const errSp = mkSplitter();
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (c) => outSp.write(c));
  child.stderr.on('data', (c) => errSp.write(c));
  child.on('error', (e) => { norm.push(`Error: no se pudo iniciar ${cmd}: ${e.message}`); process.exit(127); });
  child.on('close', (code, signal) => {
    outSp.flush();
    errSp.flush();
    process.exitCode = code ?? (signal ? 1 : 0);
    // deja que stdout se vacie antes de salir
    process.stdout.write('', () => process.exit(process.exitCode));
  });
  const killTree = () => {
    try {
      if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      else child.kill();
    } catch { /* ya termino */ }
  };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
    try { process.on(sig, () => { killTree(); }); } catch { /* senal no soportada */ }
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) main();
