---
name: estandar-logs
description: "Estandariza el logger CENTRAL de un proyecto (pino, winston, clase propia con iconos o console.* suelto) al formato canónico de logs del flujo de agentes, legible por LogScope y por los visores de Herdr. Trigger: estandarizar logs, formato de logs, logger central, normalizar salida del servidor, estandar-logs, LogScope, reqId en logs, migrar console.log."
license: MIT
metadata:
  author: walterbzl
  version: "1.0"
---

## Para qué sirve

Cada servidor imprime logs distintos (pino-pretty, winston, clases propias, `console.log`). El flujo de agentes los pasa por `flujo-log.mjs` (capa a: normalizador al arrancar con `flujo-server.ps1`), pero lo correcto es que el propio proyecto emita el formato canónico desde su logger central (capa b: esta skill). Así la salida es idéntica con o sin el normalizador (el normalizador deja pasar sin tocar una línea ya canónica) y no depende de heurísticas.

Alcance: servidores (BE, SSR, scripts de larga duración). No toques el código del navegador (FE); la salida de Vite/Angular ya la normaliza `flujo-server.ps1`.

## Formato canónico (contrato exacto)

```
YYYY-MM-DD HH:mm:ss.SSS [<reqId|->] LEVEL logger.name - mensaje
```

- Fecha y hora LOCAL (hora de pared de la máquina), punto antes de los milisegundos (siempre 3 dígitos). Nunca `T`, `Z` ni zona.
- `[reqId]` SIEMPRE presente; `[-]` si no hay. Sin espacios ni `]`; nunca solo dígitos (usa prefijo `r-`, p. ej. `r-7f3a9c`).
- `LEVEL` ∈ `TRACE DEBUG INFO WARN ERROR FATAL`, rellenado a 5 caracteres (`INFO ` y `WARN ` llevan un espacio al final). Sin iconos, sin colores, sin códigos ANSI.
- `logger.name` en minúsculas `[a-z_][a-z0-9_.]*`: `<proyecto>.<capa>[.<módulo>]`, p. ej. `miapp.be`, `miapp.be.http`, `miapp.fe.db`.
- ` - ` (espacio, guion, espacio) y el mensaje en UNA línea. Texto sin saltos de línea.
- Líneas de continuación (stack, datos, JSON): empiezan con 2 espacios y NUNCA con una fecha. Un stack trace son líneas de continuación del ERROR.
- UTF-8 sin BOM, fin de línea LF.

Ejemplo: `2026-10-22 08:00:03.103 [r-7f3a9c] INFO  flujo.http - GET /api/notes 200 12ms`

Regex de aceptación para líneas de cabecera:

```
^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} \[[^\]]+\] (TRACE|DEBUG|INFO |WARN |ERROR|FATAL) [a-z_][a-z0-9_.]* - .+$
```

Equivalencias de nivel: SUCCESS/OK/LOG/HTTP → INFO; QUERY/SQL → DEBUG; VERBOSE/SILLY → TRACE; WARNING → WARN; CRITICAL → FATAL.

## Reglas que NO se negocian

1. Solo cambias el FORMATO de salida. No cambies niveles por entorno, destinos (archivo, stdout), rotación, mensajes de negocio, lógica ni dependencias de runtime. Si una librería de log ya está instalada, úsala; no añadas una nueva salvo que la familia lo exija y el proyecto lo permita.
2. Nunca registres secretos: contraseñas, tokens, `Authorization`, cookies, cadenas de conexión, claves API. Nunca abras archivos `.env*`. Si migrar un `console.log(obj)` volcaría un objeto con credenciales, registra solo los campos seguros.
3. Primero el logger CENTRAL; después, si hay `console.*` sueltos, migrarlos. No dupliques lógica de formato: UNA función de formato y los demás la usan.
4. Un commit por proyecto (todo el cambio junto), mensaje `chore(logs): formato canónico de logs (estandar-logs)`; respeta además las reglas de ramas/commits del proyecto.
5. Antes de editar, lee las reglas del proyecto (`AGENTS.md`, `CLAUDE.md`, `REGLAS_AGENTES.md`). Si chocan con esta skill, mandan las del proyecto: repórtalo.

## Procedimiento

1. **Detectar la familia**: lee `package.json` (dependencias `pino`, `pino-http`, `pino-pretty`, `winston`) y busca el módulo logger (`grep -rEl "createLogger|pino\(|class\s+\w*Logger|LOGGER" src`). Familias: pino · winston · clase propia · `console.*` suelto.
2. **Contar el alcance** (solo cuenta, aún sin editar):
   - PowerShell: `(Get-ChildItem src -Recurse -Include *.js,*.ts,*.mjs,*.cjs | Select-String -Pattern 'console\.(log|info|warn|error|debug)').Count`
   - Bash: `grep -rEn "console\.(log|info|warn|error|debug)" src --include=*.js --include=*.ts --include=*.mjs --include=*.cjs | wc -l`
   Anota cuántos usan ya el logger central y cuántos `console.*` quedan.
3. **Aplicar la receta de la familia** (abajo) sobre el logger central.
4. **Migrar `console.*`** si los hay (receta al final).
5. **Verificar** (sección «Criterios de aceptación»).
6. **Commit único** del proyecto.

## Receta pino

`pino-pretty` NO puede producir este orden (pone el nivel antes del mensaje y la hora con otro formato): no uses `messageFormat` para esto. Usa un stream propio que reciba el JSON de pino y escriba la línea canónica. Quita `| pino-pretty` o el transport `pino-pretty` de los scripts dev (es solo formato).

```js
// src/logger.js
import pino from 'pino';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export const requestContext = new AsyncLocalStorage();   // { reqId }
const LEVEL = { 10: 'TRACE', 20: 'DEBUG', 30: 'INFO ', 40: 'WARN ', 50: 'ERROR', 60: 'FATAL' };
const p = (n, w = 2) => String(n).padStart(w, '0');
const stamp = (d) => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
const safeReq = (v) => { const s = String(v ?? '').replace(/[\s\]\[]+/g, ''); return !s ? '-' : /^\d+$/.test(s) ? `r-${s}` : s; };

const stream = {
  write(chunk) {
    const o = JSON.parse(chunk);
    const req = safeReq(o.reqId ?? o.req?.id ?? requestContext.getStore()?.reqId);
    const name = String(o.name ?? 'app').toLowerCase().replace(/[^a-z0-9_.]+/g, '_');
    const msg = String(o.msg ?? '').replace(/\r?\n/g, ' ');
    let out = `${stamp(new Date(o.time))} [${req}] ${LEVEL[o.level] ?? 'INFO '} ${name} - ${msg || '(sin mensaje)'}\n`;
    if (o.err?.stack) out += String(o.err.stack).split('\n').slice(1).map((l) => `  ${l.trim()}\n`).join('');
    process.stdout.write(out);
  },
};

export const logger = pino(
  { name: 'proyecto.be', level: process.env.LOG_LEVEL ?? 'info', base: undefined, redact: ['req.headers.authorization', 'req.headers.cookie', '*.password', '*.token'] },
  stream,
);
export const getLogger = (modulo) => logger.child({ name: `proyecto.be.${modulo}` });   // reemplaza «proyecto» por el nombre real
```

Conserva el nivel y el destino que ya tenía el proyecto (si escribía a archivo, usa ese destino en `stream.write`). Reemplaza `proyecto.be` por el slug real del proyecto.

`pino-http`: genera el `reqId` y deja el contexto disponible para el resto de logs.

```js
import pinoHttp from 'pino-http';
app.use(pinoHttp({
  logger: logger.child({ name: 'proyecto.be.http' }),
  genReqId: (req, res) => { const id = req.headers['x-request-id'] || `r-${randomUUID().slice(0, 6)}`; res.setHeader('x-request-id', id); return id; },
  customProps: (req) => ({ reqId: req.id }),
  customSuccessMessage: (req, res) => `${req.method} ${req.url} ${res.statusCode}`,
  customErrorMessage: (req, res, err) => `${req.method} ${req.url} ${res.statusCode} ${err.message}`,
  serializers: { req: () => undefined, res: () => undefined },   // evita volcar headers (secretos)
}));
app.use((req, res, next) => requestContext.run({ reqId: req.id }, next));   // los logs del handler heredan el reqId
```

Si el proyecto ya usa `req.log`, mantenlo: el stream lee `o.reqId`.

## Receta winston

```js
// src/logger.js
import winston from 'winston';
import { AsyncLocalStorage } from 'node:async_hooks';

export const requestContext = new AsyncLocalStorage();   // { reqId }
const LEVEL = { error: 'ERROR', warn: 'WARN ', info: 'INFO ', http: 'INFO ', verbose: 'TRACE', debug: 'DEBUG', silly: 'TRACE' };
const safeReq = (v) => { const s = String(v ?? '').replace(/[\s\]\[]+/g, ''); return !s ? '-' : /^\d+$/.test(s) ? `r-${s}` : s; };

const canonico = winston.format.printf(({ level, message, timestamp, logger: name, stack }) => {
  const lvl = LEVEL[level.replace(/\u001b\[\d+m/g, '')] ?? 'INFO ';
  const req = safeReq(requestContext.getStore()?.reqId);
  const lg = String(name ?? 'proyecto.be').toLowerCase().replace(/[^a-z0-9_.]+/g, '_');
  const head = `${timestamp} [${req}] ${lvl} ${lg} - ${String(message).replace(/\r?\n/g, ' ') || '(sin mensaje)'}`;
  return stack ? head + '\n' + String(stack).split('\n').slice(1).map((l) => `  ${l.trim()}`).join('\n') : head;
});

export const logger = winston.createLogger({
  level: process.env.LOG_LEVEL ?? 'info',
  format: winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss.SSS' }),   // hora local
    winston.format.errors({ stack: true }),
    canonico,
  ),
  transports: [new winston.transports.Console()],   // conserva los transports que ya existían
});
export const getLogger = (modulo) => logger.child({ logger: `proyecto.be.${modulo}` });
```

Quita `format.colorize()` y `format.json()` de los transports (el color mete ANSI). Middleware del reqId: `app.use((req, res, next) => { const id = req.headers['x-request-id'] || 'r-' + Math.random().toString(16).slice(2, 8); res.setHeader('x-request-id', id); requestContext.run({ reqId: id }, next); });`

## Receta clase propia (p. ej. un LOGGER con iconos)

La clase ya tiene su API pública (`info`, `success`, `warn`, `error`, `debug`, `query`, `data`...): NO la cambies. Reemplaza SOLO el constructor de la línea (la función que arma `fecha + icono + nivel + mensaje` y la línea de datos `└─ {json}`).

```js
const NIVEL = { INFO: 'INFO ', SUCCESS: 'INFO ', WARN: 'WARN ', ERROR: 'ERROR', DEBUG: 'DEBUG', QUERY: 'DEBUG' };
const p = (n, w = 2) => String(n).padStart(w, '0');
const stamp = (d = new Date()) => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;

function formatLine(nivel, mensaje, reqId = '-') {
  return `${stamp()} [${reqId}] ${NIVEL[nivel] ?? 'INFO '} proyecto.be - ${String(mensaje).replace(/\r?\n/g, ' ')}`;
}
function formatData(data) {            // antes: `   └─ ${JSON.stringify(data)}`
  return `  ${JSON.stringify(data)}`;    // continuación: 2 espacios, nunca una fecha
}
```

Quita iconos y colores ANSI de la salida (si el proyecto quiere color en dev, hazlo solo cuando `process.stdout.isTTY` y fuera del contenido de la línea; lo más simple es eliminarlos). Si la clase no conoce el reqId, pásalo con `AsyncLocalStorage` como en pino/winston; si no hay forma segura, deja `-`.

## Receta `console.*` suelto (sin logger central)

1. Cuenta (paso 2 del procedimiento) y anótalo en el informe.
2. Crea PRIMERO el logger central con la receta pino o winston según lo que ya esté instalado; si no hay ninguna, usa una clase mínima propia (receta de clase) sin añadir dependencias.
3. Migra archivo por archivo, sin cambiar el texto del mensaje: `console.log`/`console.info` → `logger.info`; `console.warn` → `logger.warn`; `console.error` → `logger.error` (un `Error` se pasa como objeto para conservar el stack); `console.debug` → `logger.debug`. Un objeto como segundo argumento pasa a un campo/continuación, nunca interpolado sin revisar secretos.
4. NO sobrescribas `console` globalmente como atajo: es un cambio de comportamiento invisible. Los scripts de una sola ejecución (CLI, seeds) pueden quedarse con `console.log` si no son un servidor: anótalo.
5. Vuelve a contar; el resultado debe ser 0 en el código del servidor, o una lista justificada de excepciones.

## Criterios de aceptación (todos, con evidencia)

`<herdr home>` = la carpeta de la app de Herdr (normalmente `~/.config/herdr-app`, o `$HERDR_APP_HOME`).

1. **5 líneas de muestra** reales del servidor en marcha. Arranca con el helper SIN normalizar para ver la salida propia del proyecto y léela:
   - `powershell -NoProfile -ExecutionPolicy Bypass -File <herdr home>/flujo/flujo-server.ps1 start -Role BE -Root <raíz> -Cwd <carpeta> -Command "<comando>" -Crudo`
   - `powershell -NoProfile -ExecutionPolicy Bypass -File <herdr home>/flujo/flujo-server.ps1 logs -Role BE -Root <raíz> -Lines 200`
   Cada línea que NO empiece con 2 espacios debe cumplir la regex canónica de arriba; las de continuación no empiezan con fecha. Provoca al menos un WARN o ERROR y una petición HTTP con `reqId` (`[r-...]`, no `[-]`). Pega 5 líneas en el informe. Si el servidor ya corría fuera del flujo (`CORRE FUERA DEL FLUJO`), no lo mates: pide al usuario que lo reinicie o verifica con un arranque de prueba en otro puerto del propio proyecto.
2. **Sin secretos**: busca en las líneas de muestra y en el diff cualquier `password|token|secret|authorization|cookie|apikey` (`Select-String -Pattern 'password|token|secret|authorization|cookie|api[_-]?key' -CaseSensitive:$false`). Ninguna coincidencia con un valor real.
3. **Tests en verde**: ejecuta el comando de tests del proyecto antes y después (mismo resultado). Si algún test comparaba el texto antiguo del log, ajústalo solo si prueba formato, nunca la lógica.
4. **Conteo**: `console.*` restantes en el código del servidor = 0 (o excepciones justificadas).
5. **Solo formato**: `git diff --stat` solo toca el logger central, sus llamadas y tests de formato. Reporta cualquier cambio de comportamiento que hayas evitado.
6. **Commit único** del proyecto hecho (o el diff listo si las reglas del proyecto no permiten commitear).

## Informe final (breve)

Familia detectada · conteo antes/después de `console.*` · archivos tocados · 5 líneas de muestra · resultado de tests · commit (hash). Lo que no pudiste comprobar, dilo explícitamente.
