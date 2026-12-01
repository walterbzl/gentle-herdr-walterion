// Tests for mods/flujo-api/detect.js (the pure endpoint detector) over small fixture projects.
// Run:  node --test flujo/tests/api/        (from the Herdr home; exit code 0 = all pass)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const D = await import(pathToFileURL(path.join(here, "..", "..", "..", "mods", "flujo-api", "detect.js")).href);
export const FIX = path.join(here, "fixtures").replace(/\\/g, "/");

export const reader = {
  async read(p) { try { return await fs.readFile(p, "utf8"); } catch { return null; } },
  async list(p) { try { return (await fs.readdir(p, { withFileTypes: true })).map((e) => ({ name: e.name, dir: e.isDirectory() })); } catch { return []; } },
};

const express = await D.detectProject(`${FIX}/express-nested`, reader);
const hono = await D.detectProject(`${FIX}/hono-modules`, reader);
const eps = (proj) => proj.backends[0].endpoints;
const find = (list, method, p) => list.find((e) => e.method === method && e.path === p);

test("findBackends: express and hono projects are found by their package.json; a folder without one is not", async () => {
  const all = await D.findBackends(FIX, reader);
  assert.deepEqual(all.map((b) => [b.name, b.framework]), [["express-nested", "express"], ["hono-modules", "hono"]]);
  assert.deepEqual(await D.findBackends(`${FIX}/postman`, reader), []);
});

test("findBackends: a folder inside the backend (src/) finds the backend above it", async () => {
  const up = await D.findBackends(`${FIX}/express-nested/src/items`, reader);
  assert.equal(up.length, 1);
  assert.equal(up[0].name, "express-nested");
});

test("express: nested mounts give the full path, the file:line and the method", () => {
  const e = eps(express);
  const list = find(e, "GET", "/api/items");
  assert.ok(list, "GET /api/items");
  assert.equal(list.file, "src/items/items.routes.js");
  assert.equal(list.line, 9);
  assert.equal(list.dinamica, false);
  assert.ok(find(e, "POST", "/api/items"));
  assert.ok(find(e, "GET", "/api/items/:id"));
  assert.deepEqual(find(e, "GET", "/api/items/:id").params, ["id"]);
});

test("express: a router mounted under a parameter (mergeParams) and imported as default / Router()", () => {
  const e = eps(express);
  const notes = find(e, "GET", "/api/items/:itemId/notes");
  assert.ok(notes);
  assert.equal(notes.file, "src/items/notes.routes.js");
  assert.deepEqual(notes.params, ["itemId"]);
  assert.ok(find(e, "POST", "/api/items/:itemId/notes"));
});

test("express: middleware names between the path and the handler are tags (member calls keep their name)", () => {
  const e = eps(express);
  assert.deepEqual(find(e, "GET", "/api/items").tags, ["jwtAuth"]);
  assert.deepEqual(find(e, "POST", "/api/items").tags, ["jwtAuth", "soloAdmin"]);
  assert.deepEqual(find(e, "POST", "/api/items/:id/archivos").tags, ["jwtAuth", "upload.array"]);
  assert.deepEqual(find(e, "GET", "/health").tags, []);
});

test("express: route('/p').get().put() chains, mount middleware and router.use(mw) become tags", () => {
  const e = eps(express);
  assert.deepEqual(find(e, "GET", "/api/items/:id/estado").tags, ["jwtAuth"]);
  assert.deepEqual(find(e, "PUT", "/api/items/:id/estado").tags, ["jwtAuth", "soloAdmin"]);
  // app.use('/api/otros', auth, otrosRouter) + otrosRouter.use(soloAdmin)
  assert.deepEqual(find(e, "GET", "/api/otros").tags, ["auth", "soloAdmin"]);
  // :otroId(\d+) -> :otroId
  const del = find(e, "DELETE", "/api/otros/:otroId");
  assert.ok(del);
  assert.deepEqual(del.params, ["otroId"]);
});

test("express: require() mounts and namespace imports are followed", () => {
  const e = eps(express);
  assert.ok(find(e, "GET", "/legacy/viejo"));
  assert.ok(find(e, "GET", "/extras/uno"));
});

test("express: template paths and factory mounts are dynamic, with ${expr} written {expr}", () => {
  const e = eps(express);
  const dyn = find(e, "GET", "/api/{c.ruta}");
  assert.ok(dyn, "GET /api/{c.ruta}");
  assert.equal(dyn.dinamica, true);
  assert.deepEqual(dyn.tags, ["jwtAuth"]);
  assert.deepEqual(find(e, "POST", "/api/{c.ruta}").tags, ["jwtAuth", "soloAdmin"]);
  assert.deepEqual(dyn.params, ["c.ruta"]);
});

test("express: a helper that gets `router` as a parameter is not confused with a router of the same name; its routes come out unmounted", () => {
  const e = eps(express);
  const orphan = find(e, "GET", "/{ruta}/:campo");
  assert.ok(orphan, "GET /{ruta}/:campo");
  assert.equal(orphan.sinMontar, true);
  assert.equal(orphan.dinamica, true);
  assert.equal(find(e, "GET", "/api/{c.ruta}/{ruta}/:campo"), undefined);
});

test("express: commented routes, routes inside strings and test files are ignored", () => {
  const e = eps(express);
  const paths = e.map((x) => x.path);
  assert.ok(!paths.includes("/comentada"));
  assert.ok(!paths.includes("/dentro-de-un-string"));
  assert.ok(!paths.includes("/solo-en-un-test"));
  assert.equal(e.length, 16);
});

test("express: the port comes from the code (process.env.PORT || 4321); hono has no port: the default", () => {
  assert.equal(express.backends[0].port, 4321);
  assert.equal(hono.backends[0].port, 3000);
  assert.equal(hono.backends[0].portSource, "default");
});

test("hono: app.route prefixes, default and named imports, chained calls, basePath, on()", () => {
  const e = eps(hono);
  assert.ok(find(e, "GET", "/api/users"));
  assert.ok(find(e, "POST", "/api/users"));
  assert.ok(find(e, "GET", "/api/salud"));
  assert.ok(find(e, "GET", "/api/reports/v1/summary"));
  assert.ok(find(e, "POST", "/api/reports/v1/generate"));
  assert.ok(find(e, "DELETE", "/api/reports/v1/old"));
  assert.equal(e.length, 8);
});

test("hono: regex constraints are dropped from the param, use('/api/*', cors()) is a tag only where it covers", () => {
  const e = eps(hono);
  const one = find(e, "GET", "/api/users/:id");
  assert.ok(one);
  assert.deepEqual(one.params, ["id"]);
  assert.deepEqual(one.tags, ["cors", "bearerAuth"]);
  assert.deepEqual(find(e, "GET", "/api/salud").tags, ["cors"]);
  // use('*', logger()) on the root app is global noise, not a tag
  assert.ok(!e.some((x) => x.tags.includes("logger")));
  // use('/api/admin/*', ...) covers no route of this project
  assert.ok(!e.some((x) => x.tags.includes("requireAdmin")));
});

test("hono: a template path is dynamic", () => {
  const e = eps(hono);
  const d = find(e, "GET", "/api/reports/v1/{dyn}/:semana");
  assert.ok(d);
  assert.equal(d.dinamica, true);
});

test("endpoints come sorted: fixed segments before parameters, unmounted last; ids are unique", () => {
  const e = eps(express);
  const i = e.findIndex((x) => x.path === "/api/items/:id");
  const j = e.findIndex((x) => x.path === "/api/items/:itemId/notes");
  assert.ok(i >= 0 && j >= 0);
  assert.equal(e[e.length - 1].sinMontar, true);
  assert.equal(new Set(e.map((x) => x.id)).size, e.length);
  assert.ok(D.comparePaths("/api/tickets/anios", "/api/tickets/:id") < 0);
});

test("joinPaths and paramsOf", () => {
  assert.equal(D.joinPaths("/api/tickets", "/"), "/api/tickets");
  assert.equal(D.joinPaths("", "/"), "/");
  assert.equal(D.joinPaths("/a/", "/b//c/"), "/a/b/c");
  assert.deepEqual(D.paramsOf("/a/:x/b/{y.z}/:x"), ["x", "y.z"]);
});

test("prepare: comments out, string bodies blanked in the skeleton, same length", () => {
  const src = "a.get('/x(', /* c(1 */ h) // tail(\nb(`t${1}`)";
  const { clean, code } = D.prepare(src);
  assert.equal(clean.length, src.length);
  assert.equal(code.length, src.length);
  assert.ok(!clean.includes("c(1"));
  assert.ok(clean.includes("'/x('"));
  assert.ok(!code.includes("/x"));
  assert.ok(!code.includes("tail"));
});

test("postman v2.1: folders, method, url (object path, raw string, string url), raw body, enabled headers", async () => {
  const [pm] = express.postman.length ? express.postman : await D.findPostman(`${FIX}/postman`, reader);
  assert.ok(pm);
  assert.equal(pm.name, "Muestra");
  assert.equal(pm.endpoints.length, 5);
  const list = pm.endpoints.find((e) => e.name === "Listar");
  assert.equal(list.method, "GET");
  assert.equal(list.path, "/api/tickets");
  assert.equal(list.group, "Tickets");
  assert.deepEqual(list.headers, [{ name: "Accept", value: "application/json" }]);
  assert.deepEqual(list.query, [{ key: "page", value: "1", disabled: false }]);
  const crear = pm.endpoints.find((e) => e.name === "Crear");
  assert.equal(crear.method, "POST");
  assert.equal(JSON.parse(crear.body).titulo, "hola");
  const detalle = pm.endpoints.find((e) => e.name === "Detalle");
  assert.equal(detalle.path, "/api/tickets/:id/detalles/{detalleId}");
  assert.deepEqual(detalle.params, ["id", "detalleId"]);
  const root = pm.endpoints.find((e) => e.name === "Raíz");
  assert.equal(root.method, "GET");
  assert.equal(root.path, "/health");
  assert.equal(root.group, "");
  assert.equal(pm.endpoints.find((e) => e.name === "Sin cuerpo form").body, null);
});

test("postman: not JSON / not a collection report an error and no endpoints", () => {
  assert.equal(D.parsePostman("{nope", "x.json").error, "JSON no válido");
  assert.equal(D.parsePostman("{\"a\":1}", "x.json").error, "No es una colección Postman v2.1");
  assert.deepEqual(D.parsePostman("{\"a\":1}", "x.json").endpoints, []);
});

test("detectProject: the project's postman collections are listed with their relative path", async () => {
  const proj = await D.detectProject(FIX, reader);
  assert.equal(proj.backends.length, 2);
  assert.equal(proj.postman.length, 1);
  assert.equal(proj.postman[0].rel, "postman/postman-collection.json");
  assert.equal(proj.postman[0].endpoints[0].absFile.endsWith("postman/postman-collection.json"), true);
});
