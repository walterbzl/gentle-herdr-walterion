// Tests for mods/flujo-api/schema.js (flujo-agentes S20 / C27): the Zod subset, the inferred input keys, the static
// envelopes, the real-response shape, the example JSON, the code snippets. Pure: fixtures on disk + in-memory files.
// Run:  node --test flujo/tests/api/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods", "flujo-api");
const D = await import(pathToFileURL(path.join(mods, "detect.js")).href);
const S = await import(pathToFileURL(path.join(mods, "schema.js")).href);
const fx = (name) => path.join(here, "schema-fixtures", name).replace(/\\/g, "/");

const diskReader = {
  async read(p) { try { return await fs.readFile(p, "utf8"); } catch { return null; } },
  async list(p) { try { return (await fs.readdir(p, { withFileTypes: true })).map((e) => ({ name: e.name, dir: e.isDirectory() })); } catch { return []; } },
};
// An in-memory project: { "/p/a.ts": "text", ... }.
const memReader = (files) => ({
  async read(p) { return Object.hasOwn(files, p) ? files[p] : null; },
  async list(p) {
    const base = p.replace(/\/+$/, "");
    const seen = new Map();
    for (const f of Object.keys(files)) if (f.startsWith(`${base}/`)) { const rest = f.slice(base.length + 1).split("/"); seen.set(rest[0], rest.length > 1); }
    return [...seen].map(([name, dir]) => ({ name, dir }));
  },
});
const zod = (text, files = {}) => S.parseZod(text, S.createProject(memReader({ "/p/a.ts": "", ...files }), "/p"), "/p/a.ts");
const byName = (f, name) => f.fields.find((x) => x.name === name);

const backend = async (name) => {
  const root = fx(name);
  const proj = await D.detectProject(root, diskReader);
  const be = proj.backends[0];
  const project = S.createProject(diskReader, be.root);
  const errors = await S.findErrorEnvelopes(project);
  const run = (method, p) => {
    const e = be.endpoints.find((x) => x.method === method && x.path === p);
    assert.ok(e, `endpoint ${method} ${p} detected`);
    return S.analyzeEndpoint(project, e, { errors });
  };
  return { be, project, errors, run };
};
const names = (role) => role.fields.map((f) => f.name);
const keysOf = (node) => S.keysOfShape(node);

// ---- Zod subset ----------------------------------------------------------------------------------------

test("parseZod: scalar types, constraints, optional / nullable / default", async () => {
  const f = await zod(`z.object({
    nombre: z.string().min(2).max(60),
    email: z.string().email(),
    edad: z.number().int().min(18).max(120).optional(),
    nota: z.number().nullable(),
    activo: z.boolean().default(true),
    codigo: z.string().regex(/^[A-Z]{3}$/),
    id: z.string().uuid(),
    nac: z.coerce.date(),
  })`);
  assert.equal(f.type, "object");
  assert.deepEqual(f.fields.map((x) => x.name), ["nombre", "email", "edad", "nota", "activo", "codigo", "id", "nac"]);
  const nombre = byName(f, "nombre");
  assert.equal(nombre.type, "string");
  assert.equal(nombre.required, true);
  assert.deepEqual(nombre.constraints, ["min 2", "max 60"]);
  assert.equal(byName(f, "email").format, "email");
  const edad = byName(f, "edad");
  assert.equal(edad.type, "integer");
  assert.equal(edad.required, false);
  assert.deepEqual(edad.constraints, ["min 18", "max 120"]);
  assert.equal(byName(f, "nota").nullable, true);
  assert.equal(byName(f, "nota").required, true);
  const activo = byName(f, "activo");
  assert.equal(activo.required, false);
  assert.equal(activo.default, "true");
  assert.deepEqual(byName(f, "codigo").constraints, ["regex /^[A-Z]{3}$/"]);
  assert.equal(byName(f, "id").format, "uuid");
  assert.equal(byName(f, "nac").type, "date");
  assert.equal(byName(f, "nac").coerce, true);
});

test("parseZod: enum (inline, const array, native), literal unions, arrays, nested objects", async () => {
  const f = await zod(`z.object({
    rol: z.enum(['admin', 'editor']),
    nivel: z.enum(NIVELES),
    estado: z.union([z.literal('on'), z.literal('off')]),
    tags: z.array(z.string().min(1)).max(5),
    nums: z.number().array(),
    dir: z.object({ calle: z.string(), depto: z.string().optional() }),
    items: z.array(z.object({ sku: z.string(), qty: z.number().int().positive() })),
    mixto: z.union([z.string(), z.number()]),
  })`, { "/p/a.ts": "export const NIVELES = ['bajo', 'alto'] as const;" });
  assert.deepEqual(byName(f, "rol").values, ["admin", "editor"]);
  assert.deepEqual(byName(f, "nivel").values, ["bajo", "alto"]);
  const estado = byName(f, "estado");
  assert.equal(estado.type, "enum");
  assert.deepEqual(estado.values, ["on", "off"]);
  const tags = byName(f, "tags");
  assert.equal(tags.type, "array");
  assert.equal(tags.items.type, "string");
  assert.deepEqual(tags.constraints, ["max 5"]);
  assert.equal(byName(f, "nums").type, "array");
  assert.equal(byName(f, "nums").items.type, "number");
  const dir = byName(f, "dir");
  assert.deepEqual(dir.fields.map((x) => [x.name, x.required]), [["calle", true], ["depto", false]]);
  assert.deepEqual(byName(f, "items").items.fields.map((x) => x.name), ["sku", "qty"]);
  assert.equal(byName(f, "mixto").type, "union");
  assert.equal(S.typeText(byName(f, "mixto")), "string | number");
  assert.equal(S.typeText(tags), "array<string>");
  assert.equal(S.typeText(byName(f, "rol")), "enum(admin | editor)");
});

test("parseZod: schemas by name (same file and imported), .extend, .merge, .pick, .omit, .partial, spread", async () => {
  const files = {
    "/p/base.ts": `import { z } from 'zod';
export const BASE = z.object({ id: z.number().int(), nombre: z.string() });
export const AUDIT = z.object({ creado: z.coerce.date() });`,
    "/p/a.ts": "",
  };
  const text = `z.object({ ...BASE.shape, extra: z.string() })`;
  const mk = (src) => S.parseZod(src, S.createProject(memReader({ ...files, "/p/a.ts": `import { BASE, AUDIT } from './base.ts';\n` }), "/p"), "/p/a.ts");
  assert.deepEqual((await mk(text)).fields.map((x) => x.name), ["id", "nombre", "extra"]);
  assert.deepEqual((await mk(`BASE.extend({ activo: z.boolean() })`)).fields.map((x) => x.name), ["id", "nombre", "activo"]);
  assert.deepEqual((await mk(`BASE.merge(AUDIT)`)).fields.map((x) => x.name), ["id", "nombre", "creado"]);
  assert.deepEqual((await mk(`BASE.pick({ nombre: true })`)).fields.map((x) => x.name), ["nombre"]);
  assert.deepEqual((await mk(`BASE.omit({ id: true })`)).fields.map((x) => x.name), ["nombre"]);
  const partial = await mk(`BASE.partial()`);
  assert.ok(partial.fields.every((x) => x.required === false));
  assert.equal((await mk(`BASE.array().min(1)`)).type, "array");
});

test("parseZod: helper functions that return a schema or a z.transform are typed by heuristic and flagged", async () => {
  const files = {
    "/p/campos.ts": `import { z } from 'zod';
export const textoCorto = (max: number) => z.string().max(max);
export const enteroSiViene = (invalido: string) =>
  z.transform((valor, ctx) => (valor === undefined ? undefined : Number.isInteger(Number(valor)) ? Number(valor) : fallar(ctx, valor, invalido)));
export const sinIdManual = () =>
  z.transform((valor, ctx) => (valor === undefined ? undefined : fallar(ctx, valor, 'No se puede especificar un ID')));
export const ceroOUno = (invalido: string) =>
  z.transform((valor, ctx) => {
    if (valor === undefined) return undefined;
    if (valor === null) return null;
    const numero = Number.parseInt(String(valor), 10);
    return numero === 0 || numero === 1 ? numero : fallar(ctx, valor, invalido);
  });`,
    "/p/a.ts": `import { textoCorto, enteroSiViene, sinIdManual, ceroOUno } from './campos.ts';`,
  };
  const f = await S.parseZod(`z.object({ a: textoCorto(40), id: sinIdManual(), n: enteroSiViene('El n debe ser número'), e: ceroOUno('0 o 1'), raro: noExisto('x') })`, S.createProject(memReader(files), "/p"), "/p/a.ts");
  assert.deepEqual(byName(f, "a").constraints, ["max max"]); // `max` is a parameter here: shown as written, the type is still right
  assert.equal(byName(f, "a").type, "string");
  const id = byName(f, "id");
  assert.equal(id.forbidden, true);
  assert.equal(id.required, false);
  assert.match(id.note, /No se puede especificar un ID/);
  const n = byName(f, "n");
  assert.equal(n.type, "integer");
  assert.equal(n.required, false);
  assert.equal(n.heur, true);
  assert.equal(n.note, "El n debe ser número");
  const e = byName(f, "e");
  assert.deepEqual(e.values, [0, 1]);
  assert.equal(e.nullable, true);
  assert.equal(byName(f, "raro").type, "any");
});

test("parseZod: garbage and unknown methods never throw; refine and describe are noted", async () => {
  assert.equal((await zod("")).type, "any");
  assert.equal((await zod("{{{ ((")).type, "any");
  assert.equal((await zod("z.mystery().foo(1)")).type, "any");
  const f = await zod(`z.string().trim().min(1, 'obligatorio').refine((v) => v !== 'x', { message: 'no puede ser x' }).describe('Nombre')`);
  assert.equal(f.type, "string");
  assert.ok(f.constraints.some((c) => c.startsWith("validación propia") && c.includes("no puede ser x")));
  assert.equal(f.description, "Nombre");
});

test("flattenFields / typeText / example: nested rows, required flags, forbidden skipped", async () => {
  const f = await zod(`z.object({ nombre: z.string().min(8), edad: z.number().int().min(18), rol: z.enum(['a','b']), mail: z.string().email(), act: z.boolean(), fecha: z.coerce.date(), dir: z.object({ calle: z.string() }), tags: z.array(z.string()), nota: z.string().nullable() })`);
  const rows = S.flattenFields(f.fields);
  assert.deepEqual(rows.map((r) => [r.depth, r.name]).filter((r) => r[1] === "calle" || r[1] === "dir"), [[0, "dir"], [1, "calle"]]);
  assert.equal(rows.find((r) => r.name === "nombre").flag, "requerido");
  assert.equal(rows.find((r) => r.name === "edad").constraints, "min 18");
  const ex = S.exampleOf(f.fields);
  assert.equal(ex.nombre.length, 8);
  assert.equal(ex.edad, 18);
  assert.equal(ex.rol, "a");
  assert.equal(ex.mail, "usuario-ejemplo");
  assert.equal(ex.act, true);
  assert.match(ex.fecha, /^2025-01-01T/);
  assert.deepEqual(ex.dir, { calle: "texto" });
  assert.deepEqual(ex.tags, ["texto"]);
  assert.equal(S.exampleJson([{ name: "id", type: "any", forbidden: true, constraints: [] }, { name: "a", type: "integer", constraints: [], required: true }]), JSON.stringify({ a: 1 }, null, 2));
});

// ---- the endpoints of the fixtures --------------------------------------------------------------------

test("Express + Zod: body fields come from the schema behind the validator the handler calls", async () => {
  const { run } = await backend("express");
  const a = await run("POST", "/api/usuarios");
  const body = a.input.body;
  assert.equal(body.source, "zod");
  assert.deepEqual(body.via, ["leerUsuario"]);
  assert.match(body.origin, /^src\/usuarios\/usuarios\.esquemas\.ts:\d+-\d+$/);
  assert.deepEqual(names(body), ["nombre", "email", "rol", "edad", "activo", "nacimiento", "etiquetas", "direccion", "jefeId", "estado"]);
  const f = (n) => body.fields.find((x) => x.name === n);
  assert.deepEqual(f("nombre").constraints, ["min 2", "max 60"]);
  assert.equal(f("email").format, "email");
  assert.equal(f("rol").default, "'lector'");
  assert.deepEqual(f("rol").values, ["admin", "editor", "lector"]);
  assert.equal(f("edad").required, false);
  assert.equal(f("nacimiento").nullable, true);
  assert.deepEqual(f("direccion").fields.map((x) => x.name), ["calle", "numero", "depto"]);
  assert.equal(f("jefeId").heur, true);
  assert.deepEqual(f("estado").values, ["on", "off"]);
  assert.equal(a.input.query.source, "ninguno");
  // the example prefill for the body editor
  const ex = S.exampleOf(body.fields);
  assert.equal(ex.nombre, "texto");
  assert.equal(ex.email, "usuario-ejemplo");
  assert.equal(ex.rol, "lector");
  assert.equal(ex.edad, 18);
  assert.deepEqual(ex.direccion, { calle: "texto", numero: 1, depto: "texto" });
  assert.equal(ex.estado, "on");
});

test("Express + Zod: query fields from the schema + the extra keys the validator reads are labelled inferido", async () => {
  const { run } = await backend("express");
  const a = await run("GET", "/api/usuarios");
  const q = a.input.query;
  assert.equal(q.source, "zod");
  assert.deepEqual(names(q), ["q", "pagina", "orden", "desde"]);
  const pagina = q.fields.find((x) => x.name === "pagina");
  assert.equal(pagina.type, "integer");
  assert.deepEqual(pagina.constraints, ["min 1"]);
  assert.equal(pagina.default, "1");
  assert.deepEqual(q.fields.find((x) => x.name === "orden").values, ["asc", "desc"]);
  assert.equal(q.fields.find((x) => x.name === "desde").inferred, true);
  assert.ok(!q.fields.find((x) => x.name === "q").inferred);
});

test("Express without a schema: query / body keys are inferred (req.query.x, destructuring, ['x'], aliases); path params from the route", async () => {
  const { run } = await backend("express");
  const b = await run("GET", "/api/usuarios/buscar");
  assert.equal(b.input.query.source, "inferido");
  assert.deepEqual(names(b.input.query).sort(), ["limite", "orden", "texto"]);
  assert.ok(b.input.query.fields.every((x) => x.inferred === true));
  assert.equal(b.input.query.rest, "otros");
  const p = await run("PUT", "/api/usuarios/:id");
  assert.equal(p.input.body.source, "inferido");
  assert.deepEqual(names(p.input.body).sort(), ["email", "nombre"]);
  assert.deepEqual(p.input.params.fields.map((x) => [x.name, x.type, x.required]), [["id", "string", true]]);
  // the example of an inferred body still has its keys
  assert.deepEqual(Object.keys(S.exampleOf(p.input.body.fields)).sort(), ["email", "nombre"]);
});

test("static envelopes: handler literal, service followed with its file:line range, optional keys, error of the handler, global error middleware", async () => {
  const { run } = await backend("express");
  const list = await run("GET", "/api/usuarios");
  assert.equal(list.output.success.length, 1);
  const ok = list.output.success[0];
  assert.equal(ok.status, 200);
  assert.deepEqual(keysOf(ok.node), ["data", "total", "siguiente", "debug"]);
  assert.equal(ok.node.children.find((c) => c.key === "debug").optional, true);
  assert.equal(ok.source, "src/usuarios/usuarios.servicio.ts:3-8"); // `return {` ... `};` of listarUsuarios
  assert.equal(ok.via, "listarUsuarios");
  const create = await run("POST", "/api/usuarios");
  assert.equal(create.output.success[0].status, 201);
  assert.deepEqual(keysOf(create.output.success[0].node), ["data"]);
  assert.equal(create.output.success[0].source, "src/usuarios/usuarios.rutas.ts:15");
  const buscar = await run("GET", "/api/usuarios/buscar");
  assert.deepEqual(keysOf(buscar.output.success[0].node), ["ok", "items", "orden", "limite"]);
  assert.equal(buscar.output.errors.length, 1);
  assert.equal(buscar.output.errors[0].status, 400);
  assert.deepEqual(keysOf(buscar.output.errors[0].node), ["ok", "error"]);
  // the error middleware of the backend: { codigo, mensaje, error } with its file:line
  assert.equal(buscar.output.global.length, 1);
  assert.deepEqual(keysOf(buscar.output.global[0].node), ["codigo", "mensaje", "error"]);
  assert.equal(buscar.output.global[0].source, "src/middleware/errores.ts:5");
  const del = await run("DELETE", "/api/usuarios/:id");
  assert.deepEqual(del.output.success.map((r) => [r.status, r.kind]), [[204, "empty"]]);
});

test("Hono: zValidator('json'|'query', schema) gives the fields; c.req.query('x') adds inferred keys; c.json envelopes and onError", async () => {
  const { run, errors } = await backend("hono");
  const post = await run("POST", "/api/tareas");
  assert.equal(post.input.body.source, "zod");
  assert.deepEqual(post.input.body.via, ["zValidator"]);
  assert.deepEqual(names(post.input.body), ["titulo", "prioridad", "vence"]);
  assert.deepEqual(post.input.body.fields[0].constraints, ["min 1", "max 80"]);
  assert.equal(post.input.body.fields[2].format, "iso-datetime");
  assert.ok(post.code.some((s) => s.kind === "schema" && s.label === "Esquema · NuevaTarea"));
  assert.equal(post.output.success[0].status, 201);
  assert.deepEqual(keysOf(post.output.success[0].node), ["exito", "datos"]);
  const list = await run("GET", "/api/tareas");
  assert.deepEqual(names(list.input.query), ["estado", "limite", "pagina"]);
  assert.equal(list.input.query.fields[2].inferred, true);
  assert.deepEqual(keysOf(list.output.success[0].node), ["exito", "datos", "total", "paginacion"]);
  assert.deepEqual(keysOf(list.output.success[0].node.children[3].node), ["pagina", "hay_mas"]);
  const one = await run("GET", "/api/tareas/:id");
  assert.deepEqual(one.input.params.fields.map((x) => x.name), ["id"]);
  assert.equal(one.output.errors[0].status, 400);
  assert.equal(one.output.errors[0].node.children[0].node.lit, false); // exito: false
  assert.equal(errors.length, 1);
  assert.equal(errors[0].status, 500);
  assert.deepEqual(keysOf(errors[0].node), ["exito", "error"]);
});

// ---- snippets ------------------------------------------------------------------------------------------

test("code snippets: handler with the route line highlighted, validator and schema as extra snippets, read-only text", async () => {
  const { run, be } = await backend("express");
  const a = await run("POST", "/api/usuarios");
  const [handler, validator, schema] = a.code;
  assert.equal(handler.kind, "handler");
  assert.equal(handler.file, "src/usuarios/usuarios.rutas.ts");
  assert.equal(handler.highlight, 13);
  assert.equal(handler.startLine, 13);
  assert.equal(handler.endLine, 16);
  assert.match(handler.lines[0], /usuariosRutas\.post\('\/'/);
  assert.match(handler.lines.at(-1), /^\}\);$/);
  assert.equal(validator.kind, "validator");
  assert.equal(validator.label, "Validación · leerUsuario");
  assert.match(validator.lines.join("\n"), /CrearUsuario\.parse\(cuerpo\)/);
  assert.match(validator.lines[0], /^\/\*\* El cuerpo de POST/); // the doc comment above belongs to the snippet
  assert.equal(schema.kind, "schema");
  assert.equal(schema.label, "Esquema · CrearUsuario");
  assert.match(schema.lines.join("\n"), /BASE\.extend\(\{/);
  // the comment line above a route comes with it
  const list = await run("GET", "/api/usuarios");
  assert.match(list.code[0].lines[0], /Lista paginada/);
  assert.equal(list.code[0].highlight, be.endpoints.find((e) => e.method === "GET" && e.path === "/api/usuarios").line);
  assert.equal(list.code[0].highlight, list.code[0].startLine + 1);
});

test("code snippets: a long handler is cut at 80 lines and says so", async () => {
  const body = Array.from({ length: 120 }, (_, i) => `  const x${i} = ${i};`).join("\n");
  const files = {
    "/p/package.json": '{ "dependencies": { "express": "5.0.0" } }',
    "/p/src/r.js": `import express from 'express';\nconst router = express.Router();\nrouter.get('/largo', (req, res) => {\n${body}\n  res.json({ ok: true });\n});\nexport default router;\nconst app = express();\napp.use('/api', router);\n`,
  };
  const reader = memReader(files);
  const proj = await D.detectProject("/p", reader);
  const e = proj.backends[0].endpoints.find((x) => x.path === "/api/largo");
  const project = S.createProject(reader, "/p");
  const a = await S.analyzeEndpoint(project, e);
  const h = a.code[0];
  assert.equal(h.lines.length, 80);
  assert.equal(h.truncated, true);
  assert.equal(h.fullEndLine, 125);
  assert.equal(h.endLine, h.startLine + 79);
});

test("a handler that is a named function: both the route line and the function are shown, validation followed inside it", async () => {
  const files = {
    "/p/package.json": '{ "dependencies": { "express": "5.0.0" } }',
    "/p/src/c.ts": `import { z } from 'zod';\nconst Datos = z.object({ nombre: z.string() });\nexport function crear(req, res) {\n  const d = Datos.parse(req.body);\n  res.status(201).json({ data: d });\n}\n`,
    "/p/src/r.ts": `import express from 'express';\nimport { crear } from './c.ts';\nexport const router = express.Router();\nrouter.post('/x', crear);\n`,
    "/p/src/app.ts": `import express from 'express';\nimport { router } from './r.ts';\nconst app = express();\napp.use('/api', router);\n`,
  };
  const reader = memReader(files);
  const proj = await D.detectProject("/p", reader);
  const e = proj.backends[0].endpoints.find((x) => x.path === "/api/x");
  const a = await S.analyzeEndpoint(S.createProject(reader, "/p"), e);
  assert.deepEqual(a.code.slice(0, 2).map((s) => s.label), ["Handler", "Handler · crear"]);
  assert.deepEqual(names(a.input.body), ["nombre"]);
  assert.equal(a.input.body.source, "zod");
  assert.equal(a.output.success[0].status, 201);
});

test("Postman endpoints (no code) are reported as unsupported, not as an error", async () => {
  const project = S.createProject(memReader({}), "/p");
  const a = await S.analyzeEndpoint(project, { source: "postman", method: "GET", path: "/x", params: [] });
  assert.equal(a.unsupported, true);
  assert.deepEqual(a.code, []);
});

// ---- real response shape -------------------------------------------------------------------------------

test("shapeOfJson / shapeLines: keys and types of the real response, arrays by their first item", () => {
  const shape = S.shapeOfJson({ exito: true, datos: [{ id: 1, nombre: "a", tags: ["x"] }, { id: 2 }], total: 2, paginacion: { hay_mas: false, pagina: 1 }, nada: null, nota: "hola" });
  assert.deepEqual(keysOf(shape), ["exito", "datos", "total", "paginacion", "nada", "nota"]);
  assert.equal(shape.children[1].node.type, "array");
  assert.equal(shape.children[1].node.count, 2);
  assert.deepEqual(keysOf(shape.children[1].node.items), ["id", "nombre", "tags"]);
  const text = S.shapeLines(shape).map((l) => `${"  ".repeat(l.depth)}${l.text}`).join("\n");
  assert.match(text, /^\{\n/);
  assert.match(text, /  exito: boolean\n/);
  assert.match(text, /  datos: \[ 2 ítems de\n/);
  assert.match(text, /      tags: string\[\] \(1\)\n/);
  assert.match(text, /  paginacion: \{\n    hay_mas: boolean\n    pagina: number\n  \}/);
  assert.match(text, /  nada: null/);
  assert.equal(S.shapeLines(S.shapeOfJson([])).map((l) => l.text).join(""), "[] (0)");
  assert.equal(S.shapeLines(S.shapeOfJson("x")).map((l) => l.text).join(""), "string");
});

test("shapeOfJson never explodes on deep or wide values", () => {
  let v = { a: 1 };
  for (let i = 0; i < 30; i++) v = { n: v };
  const lines = S.shapeLines(S.shapeOfJson(v));
  assert.ok(lines.length < 40);
});

// ---- display helpers -----------------------------------------------------------------------------------

test("highlightLines: keywords, strings, comments (also across lines), numbers, calls; text is preserved", () => {
  const lines = ["const a = 'x'; // nota", "/* abre", "sigue */ foo(12);"];
  const hl = S.highlightLines(lines);
  assert.deepEqual(hl.map((l) => l.map((t) => t.t).join("")), lines);
  assert.deepEqual(hl[0].filter((t) => t.k !== "txt").map((t) => [t.k, t.t]), [["kw", "const"], ["str", "'x'"], ["com", "// nota"]]);
  assert.ok(hl[1].every((t) => t.k === "com"));
  assert.deepEqual(hl[2].filter((t) => t.k !== "txt").map((t) => [t.k, t.t]), [["com", "sigue */"], ["fn", "foo"], ["num", "12"]]);
});

test("analysis never reads .env files and never calls fetch", async () => {
  const reads = [];
  const files = {
    "/p/package.json": '{ "dependencies": { "express": "5.0.0" } }',
    "/p/.env": "SECRET=1",
    "/p/src/a.js": "import express from 'express';\nconst app = express();\napp.get('/x', (req, res) => { res.json({ a: 1 }); });\n",
  };
  const inner = memReader(files);
  const reader = { read: async (p) => { reads.push(p); return inner.read(p); }, list: inner.list };
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error("fetch must not be called"); };
  try {
    const proj = await D.detectProject("/p", reader);
    const project = S.createProject(reader, "/p");
    await S.findErrorEnvelopes(project);
    await S.analyzeEndpoint(project, proj.backends[0].endpoints[0]);
  } finally { globalThis.fetch = realFetch; }
  assert.ok(!reads.some((p) => /\.env/.test(p)), `read: ${reads.join(", ")}`);
});
