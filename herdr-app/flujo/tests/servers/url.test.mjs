// T12b (S5 e/f): the pure rules of the Servidores bar: the URL a server answers on (copied with Copiar URL), and the one
// server per role the Logs tab reads (the same pickServers pool as the bar's rows, A-L6).
// Run:  node --test flujo/tests/servers/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods");
installHostStubs();
const L = await import(pathToFileURL(path.join(mods, "es-inspector", "servers-logic.js")).href);
const cmd = (c) => ({ labels: { "flujo.cmd": c } });

test("serverUrl: http://localhost:<port> by default (the port rule of serverPort)", () => {
  assert.equal(L.serverUrl(cmd("vite --port 5173"), ""), "http://localhost:5173");
  assert.equal(L.serverUrl({}, "Backend escuchando en :9802"), "http://localhost:9802");
  assert.equal(L.serverUrl({}, "listening on 3000"), "http://localhost:3000");
  assert.equal(L.serverUrl(cmd("npm run dev"), "compiled"), null, "no port known: no URL");
  assert.equal(L.serverUrl(null, null), null);
});

test("serverUrl: --host <h> in flujo.cmd names the host; a wildcard or a missing value stays localhost", () => {
  assert.equal(L.serverUrl(cmd("vite --host myhost.local --port 3000"), ""), "http://myhost.local:3000");
  assert.equal(L.serverUrl(cmd("vite --host=203.0.113.5 -p 8080"), ""), "http://203.0.113.5:8080");
  assert.equal(L.serverUrl(cmd("vite --host 0.0.0.0 --port 5173"), ""), "http://localhost:5173");
  assert.equal(L.serverUrl(cmd("vite --host --port 5173"), ""), "http://localhost:5173", "--host with no value");
  assert.equal(L.serverUrl(cmd('vite --host "a b;c" --port 5173'), ""), "http://localhost:5173", "an odd host is not copied");
});

test("serverUrl: the listening line of the log gives https and a non-local host; ANSI is ignored; only the chosen port counts", () => {
  assert.equal(L.serverUrl({}, "  ➜  Local:   https://localhost:5173/"), "https://localhost:5173");
  assert.equal(L.serverUrl({}, "listening on https://api.local:8443"), "https://api.local:8443");
  assert.equal(L.serverUrl({}, "\u001b[32mhttps://localhost:4000\u001b[0m"), "https://localhost:4000");
  assert.equal(L.serverUrl(cmd("ng serve --port 4200"), "ready https://localhost:4200\nother http://localhost:9999"), "https://localhost:4200");
  assert.equal(L.serverUrl(cmd("ng serve --port 4200"), "proxy http://localhost:9999"), "http://localhost:4200", "another port's line says nothing about this one");
  assert.equal(L.serverUrl({}, "http://0.0.0.0:5174/"), "http://localhost:5174", "a wildcard bind is reached on localhost");
  assert.equal(L.serverUrl({}, "Local: http://localhost:5173/\nNetwork: http://203.0.113.5:5173/"), "http://localhost:5173", "localhost preferred when both show");
  assert.equal(L.serverUrl(cmd("vite --port 5173"), "Network: http://203.0.113.5:5173/"), "http://203.0.113.5:5173");
  assert.equal(L.serverUrl({}, "http://[::1]:3000"), "http://[::1]:3000");
  assert.equal(L.serverUrl(cmd("vite --host dev.local --port 5173"), "Local: https://localhost:5173/"), "https://dev.local:5173", "the command's host wins, the log's scheme stays");
});

const A = "C:\\x\\AppAlfa";
const B = "C:\\x\\Other";
const term = (name, role, root, state = "live") => ({ address: `t-${name}`, name, state, cwd: root, labels: { "flujo.role": role, "flujo.root": root } });

test("pickByRole: one server per role out of pickServers (live first, then the newest address); other projects are never picked", () => {
  const terms = [term("a1-be", "BE", A, "exited"), term("a2-be", "BE", A), term("a-fe", "FE", A), term("b-be", "BE", B)];
  const r = L.pickByRole(terms, A);
  assert.equal(r.BE.address, "t-a2-be");
  assert.equal(r.FE.address, "t-a-fe");
  assert.equal(L.pickByRole(terms, "C:\\nothing").BE, null);
  assert.equal(L.pickByRole(terms, "C:\\nothing").FE, null);
  // the Logs tab and the bar's rows share the pool: every picked terminal is one of pickServers' rows
  const rows = L.pickServers(terms, A).map((s) => s.term.address);
  for (const t of Object.values(r)) assert.ok(rows.includes(t.address));
  // two roots both related to the candidate: pickServers picks ONE root, so does pickByRole (serversByRole would mix them)
  const mixed = [term("p-be", "BE", "C:\\x\\Proj", "exited"), term("q-be", "BE", "C:\\x\\Proj\\sub")];
  assert.deepEqual(L.pickServers(mixed, "C:\\x\\Proj\\sub").map((s) => s.term.address), [L.pickByRole(mixed, "C:\\x\\Proj\\sub").BE.address]);
});

// ---- the URL travels with the bounded tail (the listening line may be older than the 50 published lines) ----------------------
test("mergeLogs: an entry carries the url of its server (read from the full 300 lines) when one is known; none otherwise", () => {
  const t = term("a-fe", "FE", A);
  const raw = ["VITE v8 ready", "  ➜  Local:   https://localhost:5173/", ...Array.from({ length: 80 }, (_, i) => `req ${i}`)].join("\n");
  const first = L.mergeLogs(null, [t], new Map([["t-a-fe", raw]]), 1000);
  const e = first.value[A].FE;
  assert.equal(e.url, "https://localhost:5173");
  assert.equal(e.lines.length, L.PUBLISH_LINES);
  assert.ok(!e.lines.some((l) => l.includes("5173")), "the listening line is outside the published tail");
  const again = L.mergeLogs(first.value, [t], new Map([["t-a-fe", raw]]), 2000);
  assert.equal(again.changed, false, "nothing new, nothing published");
  const noUrl = L.mergeLogs(null, [term("a-be", "BE", A)], new Map([["t-a-be", "compiled\n"]]), 1000);
  assert.ok(!("url" in noUrl.value[A].BE));
});

test("publishedUrl: the url the publisher published for a project's role (same root matching as the lines); junk is ignored", () => {
  const v = { [A]: { BE: { name: "a-be", url: "http://localhost:9802" }, FE: { name: "a-fe", url: "javascript:alert(1)" } } };
  assert.equal(L.publishedUrl(v, A, "BE", "a-be"), "http://localhost:9802");
  assert.equal(L.publishedUrl(v, "c:/x/appalfa", "BE", ""), "http://localhost:9802");
  assert.equal(L.publishedUrl(v, A, "BE", "other-name"), null, "another terminal's url");
  assert.equal(L.publishedUrl(v, A, "FE", "a-fe"), null, "not an http(s) url");
  assert.equal(L.publishedUrl(v, B, "BE", ""), null);
  assert.equal(L.publishedUrl(null, A, "BE", ""), null);
  assert.equal(L.publishedUrl([], A, "BE", ""), null);
});

test("serverPort / serverUrl: a `listening` line beats other localhost mentions (a CORS origin printed after it is not the server's port)", () => {
  const raw = ["Backend escuchando en :9802", "  origin: \"http://localhost:3000\",", "  allowed: [\"http://localhost:9801\", \"http://localhost:4173\"]"].join("\n");
  assert.equal(L.serverPort({}, raw), 9802);
  assert.equal(L.serverUrl({}, raw), "http://localhost:9802");
  assert.equal(L.serverPort({}, "  ➜  Local:   http://localhost:5173/\n  ➜  Network: http://0.0.0.0:5174/"), 5174, "without a listening phrase the last localhost address still wins");
});
