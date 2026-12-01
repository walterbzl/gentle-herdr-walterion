#!/usr/bin/env node
// flujo/proyecto/deps-refresh.mjs <request.json>  (flujo-agentes T38d / C36 item 4)
// Refresca la cache del registro npm de la pestana Proyecto del inspector FUERA del hilo del host: el inspector escribe
// una peticion (nombres de paquete + url del registro + carpeta de la cache, nada mas), ejecuta este proceso y vuelve a
// leer la cache cuando termina. Reutiliza RegistryClient (mods/es-inspector/proyecto/deps.js): mismo formato de cache
// (`<nombre>.json`, `/` del scope como `+`), mismo TTL (6 h), misma concurrencia (8) y mismas reglas de error; el
// timeout por peticion sube a 15 s porque aqui no se bloquea a nadie y node no tiene el limite de 8 MiB del host.
// Solo viajan NOMBRES de paquete (la URL del GET); jamas un token, archivo ni dato del proyecto. Imprime UNA linea JSON
// con el resumen ({ok, fetched, failed, offline, skipped, errors, ms}); sale con 0, o con 1 si la peticion no sirve.
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const MODULE = new URL("../../mods/es-inspector/proyecto/deps.js", import.meta.url);
export const REQUEST_TIMEOUT_MS = 15000;

// req: lo que devuelve parseRefreshRequest. opts: fetch, now, ttl (para pruebas). -> el resumen.
export async function runRefresh(req, opts = {}) {
  const D = await import(MODULE.href);
  const t0 = Date.now();
  const f = opts.fetch ?? globalThis.fetch;
  const dir = path.resolve(req.cacheDir);
  const client = new D.RegistryClient({
    fetch: (url, o) => f(url, { ...o, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS + 2000) }),
    cache: {
      read: (file) => fs.readFile(path.join(dir, file), "utf8"),
      write: async (file, text) => {
        await fs.mkdir(dir, { recursive: true });
        const tmp = path.join(dir, `${file}.${process.pid}.tmp`); // se escribe entero y se renombra: nadie lee un archivo a medias
        await fs.writeFile(tmp, text);
        await fs.rename(tmp, path.join(dir, file));
      },
    },
    sleep: (ms) => new Promise((res) => { setTimeout(res, ms).unref(); }),
    timeoutMs: opts.timeoutMs ?? REQUEST_TIMEOUT_MS,
    ...(opts.ttl ? { ttl: opts.ttl } : {}),
    ...(opts.now ? { now: opts.now } : {}),
  });
  const res = await client.resolve(req.items, { force: req.force });
  const errors = {};
  for (const [name, r] of res.results) if (r.error) errors[name] = r.error;
  return { fetched: res.fetched, failed: res.failed, offline: res.offline, skipped: req.skipped ?? 0, errors, ms: Date.now() - t0 };
}

const self = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === self || (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === path.resolve(process.argv[1]).toLowerCase())) {
  try {
    const D = await import(MODULE.href);
    const req = D.parseRefreshRequest(await fs.readFile(process.argv[2], "utf8"));
    if (!req) throw new Error("peticion no valida");
    process.stdout.write(`${D.refreshSummaryText(await runRefresh(req))}\n`);
    process.exitCode = 0;
  } catch (e) {
    process.stdout.write(`${JSON.stringify({ ok: false, error: String(e?.message ?? e) })}\n`);
    process.exitCode = 1;
  }
}
