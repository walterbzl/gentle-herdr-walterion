// Tests for mods/flujo-api/logic.js (project root rules, live port, tree, request, curl, memory).
// Run:  node --test flujo/tests/api/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods", "flujo-api");
const L = await import(pathToFileURL(path.join(mods, "logic.js")).href);

const HOME = "C:\\Users\\demo";

// CHANGED (C30 / S24): the five resolveRoot tests encoded the old fallbacks (focused pane cwd, common ancestor of the
// panes, other tabs of the space, the space folder). Those rules are gone: a tool tab's root comes only from
// project.js (props -> flujo/tabs.json -> tab name vs known roots; tested in flujo/tests/project/).
test("the old root rules are gone from flujo-api/logic.js: no resolveRoot, tabCwds, commonAncestor, space folder", () => {
  for (const name of ["resolveRoot", "tabCwds", "commonAncestor", "pickFlujoRoot"]) assert.equal(L[name], undefined, name);
});

test("legacySlugOf and tabName follow C3; slugOf adds the root hash (B-M2)", () => {
  assert.equal(L.legacySlugOf("C:\\Desktop\\appsDemo\\AppAlfa"), "appalfa");
  assert.equal(L.legacySlugOf("C:\\x\\NOVA_Compras\\"), "nova-compras");
  assert.equal(L.legacySlugOf(""), "proyecto");
  assert.match(L.slugOf("C:\\Desktop\\appsDemo\\AppAlfa"), /^appalfa-[0-9a-f]{8}$/);
  assert.notEqual(L.slugOf("C:\\a\\main"), L.slugOf("C:\\b\\main"));
  assert.equal(L.tabName("C:\\x\\AppAlfa"), "API · AppAlfa");
  assert.equal(L.tabName(""), "API · proyecto");
});

test("portFromLogs: pino/bun/express announcements, the last one wins, ANSI ignored, none -> null", () => {
  assert.equal(L.portFromLogs('[10:00:00] INFO: Servidor escuchando\n    port: "3010"\n'), 3010);
  assert.equal(L.portFromLogs("\u001b[32mServer listening on http://localhost:5180/\u001b[0m"), 5180);
  assert.equal(L.portFromLogs("port=3000\nrestarting\nport=3001"), 3001);
  assert.equal(L.portFromLogs("listening on port 3003"), 3003);
  assert.equal(L.portFromLogs("Servidor escuchando en el puerto 3004"), 3004);
  assert.equal(L.portFromLogs("nothing to see"), null);
  assert.equal(L.portFromLogs(""), null);
});

test("liveBeTerminal: only a live BE terminal whose flujo.root relates to the project", () => {
  const terms = [
    { address: "t1", state: "live", labels: { "flujo.role": "FE", "flujo.root": "C:\\p\\Vigia" } },
    { address: "t2", state: "exited", labels: { "flujo.role": "BE", "flujo.root": "C:\\p\\Vigia" } },
    { address: "t3", state: "live", labels: { "flujo.role": "BE", "flujo.root": "C:\\p\\Other" } },
    { address: "t4", state: "live", labels: { "flujo.role": "BE", "flujo.root": "C:\\p\\Vigia" } },
  ];
  assert.equal(L.liveBeTerminal(terms, "C:/p/Vigia/beta-backend"), "t4");
  assert.equal(L.liveBeTerminal(terms, "C:/p/Nope"), null);
});

test("defaultBase: remembered > live port > detected port", () => {
  assert.deepEqual(L.defaultBase({ remembered: "http://x:1", livePort: 3010, detectedPort: 3000 }), { url: "http://x:1", from: "memoria" });
  assert.equal(L.defaultBase({ remembered: "", livePort: 3010, detectedPort: 3000 }).url, "http://localhost:3010");
  assert.equal(L.defaultBase({ remembered: "", livePort: null, detectedPort: 4321 }).url, "http://localhost:4321");
  assert.equal(L.defaultBase({}).url, "http://localhost:3000");
});

test("tree: groups by the first two fixed segments, postman folders, unmounted last; filter by words", () => {
  const eps = [
    { id: 1, method: "GET", path: "/api/tickets", tags: ["jwtAuth"], file: "a.ts" },
    { id: 2, method: "POST", path: "/api/tickets/:id/detalles", tags: ["jwtAuth", "upload.array"], file: "a.ts" },
    { id: 3, method: "GET", path: "/health", tags: [], file: "s.js" },
    { id: 4, method: "GET", path: "/api/{c.ruta}", tags: [], file: "c.ts", dinamica: true },
    { id: 5, method: "GET", path: "/{ruta}", tags: [], file: "src/ext/j.ts", sinMontar: true, dinamica: true },
  ];
  const g = L.groupEndpoints(eps);
  assert.deepEqual(g.map((x) => x.key), ["/api", "/api/tickets", "/health", "(sin montar) src/ext"]);
  assert.equal(g.find((x) => x.key === "/api/tickets").items.length, 2);
  assert.equal(L.shortPath(eps[1], "/api/tickets"), "/:id/detalles");
  assert.equal(L.shortPath(eps[0], "/api/tickets"), "/");
  assert.deepEqual(L.groupEndpoints(eps, "jwtauth post").flatMap((x) => x.items.map((i) => i.id)), [2]);
  assert.deepEqual(L.groupEndpoints(eps, "dinámica").flatMap((x) => x.items.map((i) => i.id)), [4, 5]);
  assert.deepEqual(L.groupEndpoints(eps, "nada-que-coincida"), []);
  assert.equal(L.groupOf({ source: "postman", group: "Tickets / Admin" }), "Tickets / Admin");
});

test("buildUrl: params (:id, {name}) are put in and encoded; missing ones are reported; query appended", () => {
  assert.deepEqual(L.buildUrl("http://localhost:3010/", "/api/maritimo/envios/:id", { id: "a b/1" }), { url: "http://localhost:3010/api/maritimo/envios/a%20b%2F1", missing: [] });
  const r = L.buildUrl("http://h", "/api/{c.ruta}/:id", { id: "7" }, "?x=1&y=2");
  assert.deepEqual(r.missing, ["c.ruta"]);
  assert.equal(r.url, "http://h/api/{c.ruta}/7?x=1&y=2");
  assert.equal(L.buildUrl("http://h", "/a", {}, "").url, "http://h/a");
  assert.equal(L.buildUrl("http://h", "a", {}, "").url, "http://h/a");
});

test("authValue: bare token gets Bearer, an explicit scheme stays, empty is none", () => {
  assert.equal(L.authValue("abc"), "Bearer abc");
  assert.equal(L.authValue("  Bearer abc "), "Bearer abc");
  assert.equal(L.authValue("Basic dXNlcg=="), "Basic dXNlcg==");
  assert.equal(L.authValue("   "), null);
});

test("buildRequest: token header, content-type for a body, no body for GET, headers parsed", () => {
  const post = L.buildRequest({ method: "post", baseUrl: "http://h", path: "/a", values: {}, query: "", headersTextValue: "X-One: 1\n# c\n\nbad line\nX-Two:  two ", token: "tok", body: "{\"a\":1}" });
  assert.equal(post.method, "POST");
  assert.deepEqual(post.headers.map((h) => [h.name, h.value]), [["X-One", "1"], ["X-Two", "two"], ["Authorization", "Bearer tok"], ["Content-Type", "application/json"]]);
  assert.equal(post.body, "{\"a\":1}");
  const get = L.buildRequest({ method: "GET", baseUrl: "http://h", path: "/a", values: {}, headersTextValue: "", token: "", body: "{\"ignored\":1}" });
  assert.equal(get.body, null);
  assert.deepEqual(get.headers, []);
  // the token field wins over an Authorization line in the headers box
  const both = L.buildRequest({ method: "GET", baseUrl: "http://h", path: "/a", values: {}, headersTextValue: "Authorization: Bearer old", token: "new", body: "" });
  assert.deepEqual(both.headers.map((h) => h.value), ["Bearer new"]);
});

test("curlOf: the token value is left out unless includeToken; secret-looking headers too; quotes are escaped", () => {
  const req = L.buildRequest({ method: "POST", baseUrl: "http://localhost:3010", path: "/api/x", values: {}, query: "", headersTextValue: "X-Api-Key: k-123\nAccept: application/json", token: "s3cr3t-token", body: "{\"n\":\"it's\"}" });
  const safe = L.curlOf(req);
  assert.ok(!safe.includes("s3cr3t-token"));
  assert.ok(!safe.includes("k-123"));
  assert.ok(safe.includes("-H 'Authorization: Bearer <token>'"));
  assert.ok(safe.includes("-H 'X-Api-Key: <secreto>'"));
  assert.ok(safe.includes("-H 'Accept: application/json'"));
  assert.ok(safe.startsWith("curl -X POST 'http://localhost:3010/api/x'"));
  assert.ok(safe.includes("--data-raw '{\"n\":\"it'\\''s\"}'"));
  const full = L.curlOf(req, { includeToken: true });
  assert.ok(full.includes("Authorization: Bearer s3cr3t-token"));
  assert.ok(full.includes("X-Api-Key: k-123"));
  // GET: no -X, no body
  const get = L.curlOf(L.buildRequest({ method: "GET", baseUrl: "http://h", path: "/p", values: {}, headersTextValue: "", token: "", body: "" }));
  assert.equal(get, "curl 'http://h/p'");
});

test("prettyBody: JSON is indented, anything else is kept as is", () => {
  assert.deepEqual(L.prettyBody("{\"a\":[1,2],\"b\":{\"c\":null}}"), { text: JSON.stringify({ a: [1, 2], b: { c: null } }, null, 2), json: true });
  assert.deepEqual(L.prettyBody("<html>"), { text: "<html>", json: false });
  assert.deepEqual(L.prettyBody("{broken"), { text: "{broken", json: false });
  assert.deepEqual(L.prettyBody(""), { text: "", json: false });
});

test("tones and formats", () => {
  assert.equal(L.statusTone(200), "ok");
  assert.equal(L.statusTone(404), "warn");
  assert.equal(L.statusTone(500), "err");
  assert.equal(L.methodTone("get"), "info");
  assert.equal(L.methodTone("DELETE"), "err");
  assert.equal(L.elapsedText(42.4), "42 ms");
  assert.equal(L.elapsedText(1500), "1.50 s");
  assert.equal(L.sizeText(900), "900 B");
  assert.equal(L.sizeText(2048), "2.0 KB");
  assert.equal(L.defaultBody({ body: "{\"x\":1}" }, "POST"), "{\"x\":1}");
  assert.equal(L.defaultBody({}, "POST"), "{}");
  assert.equal(L.defaultBody({}, "GET"), "");
});

test("memory: only baseUrl and non-secret headers are written; an Authorization header never is", () => {
  const text = L.memoryText({ baseUrl: " http://localhost:3010 ", headersTextValue: "Accept: application/json\nAuthorization: Bearer SECRET-1\nCookie: sid=SECRET-2\nX-Api-Key: SECRET-3\nX-Trace: 1" });
  assert.ok(!/SECRET/.test(text), text);
  const j = JSON.parse(text);
  assert.deepEqual(Object.keys(j).sort(), ["baseUrl", "headers"]);
  assert.equal(j.baseUrl, "http://localhost:3010");
  assert.deepEqual(j.headers, [{ name: "Accept", value: "application/json" }, { name: "X-Trace", value: "1" }]);
});

test("memory: reading drops a secret header someone wrote by hand and survives garbage", () => {
  assert.deepEqual(L.parseMemory(JSON.stringify({ baseUrl: "http://a", headers: [{ name: "Authorization", value: "x" }, { name: "Accept", value: "y" }, { nope: 1 }] })), { baseUrl: "http://a", headers: [{ name: "Accept", value: "y" }] });
  assert.deepEqual(L.parseMemory("not json"), { baseUrl: "", headers: [] });
  assert.deepEqual(L.parseMemory(null), { baseUrl: "", headers: [] });
});

test("main.js: the token is never part of what saveMemory writes (static guard)", async () => {
  const src = await fs.readFile(path.join(mods, "main.js"), "utf8");
  const save = /saveMemory\(cx[^)]*\) \{[\s\S]*?\n  \}\n/.exec(src)?.[0] ?? "";
  assert.ok(save.includes("memoryText("), "saveMemory builds the file with memoryText");
  assert.ok(!/token/i.test(save), "saveMemory never touches the token");
  // the only writes to disk are in saveMemory
  assert.equal((src.match(/writeFile\(/g) ?? []).length, 1);
  assert.equal((src.match(/localStorage|setShared|writeTextFile/g) ?? []).length, 0);
});

// ---- rb6 (B-M6, B-L5) ----------------------------------------------------------------------------------

test("B-M6: SECRET_HEADER matches every credential-looking header name (case-insensitive) and no ordinary one", () => {
  const secret = ["Authorization", "authorization", "Proxy-Authorization", "Cookie", "COOKIE", "Set-Cookie", "Ocp-Apim-Subscription-Key", "X-Auth", "X-Session-Id", "jwt", "X-Jwt-Assertion", "X-Signature", "X-Hub-Signature-256", "X-Credential", "X-Api-Key", "X-Access-Token", "X-Secret", "Password", "Subscription-Id", "Apim-Trace-Key"];
  for (const n of secret) assert.ok(L.SECRET_HEADER.test(n), `${n} must be secret`);
  const plain = ["Accept", "Content-Type", "Accept-Language", "X-Trace", "User-Agent", "X-Request-Id", "Cache-Control", "Keep-Alive"];
  for (const n of plain) assert.ok(!L.SECRET_HEADER.test(n), `${n} must not be secret`);
});

test("B-M6: secret headers are never written to the memory file and are left out of curl by default", () => {
  const lines = ["Ocp-Apim-Subscription-Key: K-1", "X-Auth: K-2", "X-Session-Id: K-3", "jwt: K-4", "X-Signature: K-5", "Accept: application/json"];
  const text = L.memoryText({ baseUrl: "http://h", headersTextValue: lines.join("\n") });
  assert.ok(!/K-\d/.test(text), text);
  assert.deepEqual(JSON.parse(text).headers, [{ name: "Accept", value: "application/json" }]);
  const parsed = L.parseMemory(JSON.stringify({ baseUrl: "", headers: lines.map((l) => ({ name: l.split(":")[0], value: l.split(": ")[1] })) }));
  assert.deepEqual(parsed.headers, [{ name: "Accept", value: "application/json" }]);
  const req = L.buildRequest({ method: "GET", baseUrl: "http://h", path: "/a", values: {}, headersTextValue: lines.join("\n"), token: "", body: "" });
  const safe = L.curlOf(req);
  assert.ok(!/K-\d/.test(safe), safe);
  assert.ok(safe.includes("-H 'Ocp-Apim-Subscription-Key: <secreto>'"));
  assert.ok(safe.includes("-H 'Accept: application/json'"));
  const full = L.curlOf(req, { includeToken: true });
  assert.ok(full.includes("Ocp-Apim-Subscription-Key: K-1"));
});

test("B-L5: sameRoot compares project roots ignoring slash style, trailing slash and case", () => {
  assert.equal(L.sameRoot("C:\\Work\\Api", "c:/work/api/"), true);
  assert.equal(L.sameRoot("C:/Work/A", "C:/Work/B"), false);
  assert.equal(L.sameRoot("", "C:/Work/A"), false);
  assert.equal(L.sameRoot("", ""), true);
  assert.equal(L.sameRoot(null, undefined), true);
});

test("B-L5: canSaveMemory only for the root whose memory is loaded, and drops a save scheduled for another root", () => {
  assert.equal(L.canSaveMemory({ loadedRoot: "C:/A", root: "C:/A", scheduledRoot: "C:/A" }), true);
  assert.equal(L.canSaveMemory({ loadedRoot: "C:/A", root: "c:\\a", scheduledRoot: "C:/A" }), true);
  assert.equal(L.canSaveMemory({ loadedRoot: "", root: "C:/A", scheduledRoot: "C:/A" }), false); // memory not loaded
  assert.equal(L.canSaveMemory({ loadedRoot: "C:/A", root: "C:/B", scheduledRoot: "C:/B" }), false); // B not loaded yet
  assert.equal(L.canSaveMemory({ loadedRoot: "C:/B", root: "C:/B", scheduledRoot: "C:/A" }), false); // scheduled for A, now B
  assert.equal(L.canSaveMemory({ loadedRoot: "C:/A", root: "", scheduledRoot: "" }), false); // no project
});

test("B-L5: main.js clears the token on a root change and saveMemory is gated and root-captured (static guard)", async () => {
  const src = await fs.readFile(path.join(mods, "main.js"), "utf8");
  const reset = /rootChanged\(\) \{[\s\S]*?\n  \}\n/.exec(src)?.[0] ?? "";
  assert.ok(/this\.token\.set_value\(""\)/.test(reset), "rootChanged clears the token");
  assert.ok(/this\.memoryLoadedRoot = ""/.test(reset), "rootChanged forgets the loaded memory");
  assert.ok(/this\.saveSeq\+\+/.test(reset), "rootChanged cancels a pending save");
  const setRoot = /setRoot\(root, cx\) \{[\s\S]*?\n  \}\n/.exec(src)?.[0] ?? "";
  assert.ok(setRoot.includes("rootChanged()"), "setRoot resets on a different root");
  const adopt = /adoptRoot\(cx\) \{[\s\S]*?\n  \}\n/.exec(src)?.[0] ?? "";
  assert.ok(adopt.includes("rootChanged()"), "adoptRoot resets on a different root");
  const sched = /scheduleSave\(cx\) \{[\s\S]*?\n  \}\n/.exec(src)?.[0] ?? "";
  assert.ok(sched.includes("const root = this.root"), "scheduleSave captures the root");
  const save = /saveMemory\(cx[^)]*\) \{[\s\S]*?\n  \}\n/.exec(src)?.[0] ?? "";
  assert.ok(save.includes("canSaveMemory("), "saveMemory is gated");
  assert.ok(!/token/i.test(save), "saveMemory never touches the token");
});
