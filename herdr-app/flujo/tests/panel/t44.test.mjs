// T44 (S39): the servers zone lives inside the inspector's Logs tab, and the inspector has no `Sesión` tab.
// Pure parts (serverPort + the byte-identical servers-logic.js copy), the layout (no separate Servidores block; the publisher
// runs inside es-inspector since RB-12f), the tab list, and the ServersSection actions run for real under node with the host stubbed
// (tabs/_host-stub.mjs): Detener only asks, its confirm runs `flujo-server.ps1 stop`, Reiniciar runs `restart` at once.
// Run:  node --test flujo/tests/panel/        (from the Herdr home)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { installHostStubs } from "../tabs/_host-stub.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const home = path.join(here, "..", "..", "..");
const mods = path.join(home, "mods");
const read = (...p) => fs.readFileSync(path.join(mods, ...p), "utf8");
const url = (rel) => pathToFileURL(path.join(mods, rel)).href;
const code = (s) => s.replace(/\/\/.*$/gm, "");
installHostStubs();
const L = await import(url("es-inspector/servers-logic.js"));
const root = "C:\\x\\AppAlfa";
const term = (name, role, state = "live", extra = {}) => ({ address: `t-${name}`, name, state, cwd: root, labels: { "flujo.role": role, "flujo.root": root }, ...extra });

// ---- the shared logic copy -------------------------------------------------------------------------------------------
test("serverPort: the command line first, then the last listening line of the output; null when neither says", () => {
  assert.equal(L.serverPort({ labels: { "flujo.cmd": "ng serve --port 4200" } }, "localhost:1"), 4200);
  assert.equal(L.serverPort({ labels: { "flujo.cmd": "node server.js --listen=8080" } }, ""), 8080);
  assert.equal(L.serverPort({ labels: { "flujo.cmd": "cross-env PORT=3001 node x.js" } }, ""), 3001);
  assert.equal(L.serverPort({}, "Backend escuchando en :9802\n      puerto: 9802"), 9802);
  assert.equal(L.serverPort({}, "  ➜  Local:   http://localhost:5173/\n  ➜  Network: http://0.0.0.0:5174/"), 5174, "the last one wins");
  assert.equal(L.serverPort({}, "\u001b[32mlistening on 3000\u001b[0m"), 3000);
  assert.equal(L.serverPort({}, "Server running, port 4000"), 4000);
  assert.equal(L.serverPort({ labels: { "flujo.cmd": "npm run dev" } }, "compiled in 120 ms"), null);
  assert.equal(L.serverPort({ labels: { "flujo.cmd": "x --port 99999" } }, ""), null, "not a port");
  assert.equal(L.serverPort(null, null), null);
});

// ---- the layout ------------------------------------------------------------------------------------------------------
const nodes = (n) => [n, ...(n.children ?? []).flatMap(nodes)];
test("layout: the right column is the `panel-views` stack (inspector | notas); no Servidores block and no es-servers mount (RB-12f)", () => {
  const lay = JSON.parse(fs.readFileSync(path.join(home, "layouts", "herdr-funky-es.json"), "utf8"));
  const panel = nodes(lay).find((n) => n.id === "panel");
  assert.deepEqual(panel.children.map((n) => n.id), ["panel-views"]);
  const stack = panel.children[0];
  assert.equal(stack.type, "stack");
  assert.deepEqual(stack.children.map((n) => n.id), ["inspector", "notas"]);
  assert.equal(stack.active, "inspector");
  assert.equal(stack.children[0].content.mod, "es-inspector");
  assert.deepEqual(nodes(lay).filter((n) => n.id === "servers" || n.content?.mod === "es-servers"), [], "no zero-size servers block");
});

test("the publisher draws nothing and keeps flujo.logs, flujo.logs.readAt and the poll; es-inspector starts it (RB-12f)", () => {
  const s = code(read("es-inspector", "publisher.js"));
  for (const word of ["btn(", "Detener", "Reiniciar", "Iniciar flujo", "layout.resize", "nextCommand", "render("]) assert.ok(!s.includes(word), `publisher.js has no ${word}`);
  const main = code(read("es-inspector", "main.js"));
  assert.match(main, /new ServersPublisher\(\)/);
  assert.match(main, /this\.publisher\.start\(cx\)/);
  assert.match(s, /setShared\("flujo\.logs", value\)/);
  assert.match(s, /setShared\("flujo\.logs\.readAt", at\.value\)/);
  assert.match(s, /cx\.timer\.every\(POLL_MS/);
});

// ---- the tabs --------------------------------------------------------------------------------------------------------
// RB-12g (S5, design 04): six panels (Cambios, Trabajo, Tareas, Cumplimiento, Logs, Proyecto) and Notas; the merged Auditor is gone.
test("inspector tabs (T10): Cambios, Workers, Todos, Auditorías, Servidores, Docs y Reglas, Notas (no Sesión: tab, count, panel or key)", () => {
  const src = read("es-inspector", "main.js");
  const tabs = [...src.matchAll(/\{ id: "(\w+)", label: "([^"]+)", icon:/g)].map((m) => [m[1], m[2]]);
  // the strip's Notas entry (NOTAS_TAB) selects the notes in the layout stack; it is not an inspector panel
  assert.deepEqual(tabs, [["changes", "Cambios"], ["workers", "Workers"], ["todos", "Todos"], ["auditorias", "Auditorías"], ["servidores", "Servidores"], ["proyecto", "Proyecto"], ["notas", "Notas"], ["core", "Core"]]); // T20: Core joins the secondary group after Notas
  const c = code(src);
  assert.ok(!/id: "session"/.test(c) && !/Sesión/.test(c) && !/^  session\(c, f\)/m.test(c) && !/session: \[/.test(c));
  assert.ok(!read("es-inspector", "main.js").includes("tab-session"));
});

test("keys (T10): ctrl-shift-1..8 and cmd-alt-1..8 select the strip in order (6 = Proyecto, 7 = Notas, 8 = Core (T21)); 9 is not bound, Notas keeps ctrl-shift-m, nothing targets tab-session", () => {
  // the shipped layout keys (keys.herdr-funky-es.json, what a fresh clone has); the Herdr home's own keys.json only when that file is absent
  const shipped = path.join(home, "keys.herdr-funky-es.json");
  const keys = JSON.parse(fs.readFileSync(fs.existsSync(shipped) ? shipped : path.join(home, "keys.json"), "utf8"));
  const f = keys["layout:herdr-funky-es"];
  ["changes", "workers", "todos", "auditorias", "servidores", "proyecto", "notas"].forEach((id, i) => {
    assert.equal(f[`ctrl-shift-${i + 1}`], `es-inspector.tab-${id}`);
    assert.equal(f[`cmd-alt-${i + 1}`], `es-inspector.tab-${id}`);
  });
  assert.equal(f["ctrl-shift-8"], "es-inspector.tab-core", "ctrl-shift-8"); // T20: Core is the ninth
  assert.equal(f["cmd-alt-8"], "es-inspector.tab-core", "cmd-alt-8");
  assert.equal(f["ctrl-shift-m"], "flujo-notas.toggle");
  assert.ok(!Object.values(f).includes("es-inspector.tab-session"));
});

// ---- the Logs tab wiring ---------------------------------------------------------------------------------------------
test("logs-tab.js draws the servers section above the source chips and polls the external servers only from its own chain", () => {
  const s = code(read("es-inspector", "logs-tab.js"));
  const at = (needle) => { const i = s.indexOf(needle); assert.ok(i > 0, needle); return i; };
  assert.ok(at(".child(this.servers.view(c, this.root, terminals()") < at("children(sources.map"), "servers above the list controls");
  assert.ok(at("this.servers.view(") > at(".child(origen)"));
  assert.match(s, /this\.servers\.refreshExt\(cx, this\.root\);[^\n]*\n\s*this\.arm\(cx, showing\);/, "inside the 2 s chain that ends when another tab shows");
  assert.match(s, /this\.servers\.reset\(\);/);
});

test("servers-section.js: Detener asks first (es-confirm), Reiniciar does not; the empty state shows a neutral hint; same scripts as before", () => {
  const s = code(read("es-inspector", "servers-section.js"));
  assert.match(s, /onClick: \(\) => this\.askStop\(s\)/);
  assert.ok(!/onClick: \(_e, cx\) => this\.act\(s, "stop", cx\)/.test(s));
  assert.match(s, /confirm\("es-inspector",[\s\S]*?stopTitle[\s\S]*?confirmLabel: "Detener"[\s\S]*?\(cx\) => this\.act\(s, "stop", cx\)\)/);
  assert.match(s, /onClick: \(_e, cx\) => this\.act\(s, "restart", cx\)/);
  assert.match(s, /run\("terminal\.peek", \{ terminal: address \}\)/);
  assert.ok(!/Iniciar flujo|es-tabs.flujo/.test(s), "no flow launch in servers-section");
  assert.match(s, /SERVERS_HINT/);
  assert.match(s, /"Sin servidor"/);
  assert.match(s, /flujo\/flujo-server\.ps1/);
  const a = read("es-inspector", "actions.js");
  assert.match(a, /export function confirm\(mod, \{ title, detail, height = 200, confirmLabel \}, onConfirm\)/);
  assert.match(a, /props: \{ title, detail, confirmLabel,/);
  assert.match(a, /pending\.clear\(\); \/\/ only the newest dialog can confirm/);
  assert.match(a, /command\.startsWith\("cancel-"\)/);
});

// ---- ServersSection under node ---------------------------------------------------------------------------------------
const { ServersSection } = await import(url("es-inspector/servers-section.js"));
const { confirmed } = await import(url("es-inspector/actions.js"));
const tick = () => new Promise((r) => setTimeout(r, 5));
function host(extra = {}) {
  const h = { execs: [], overlays: [], runs: [], notifies: 0 };
  globalThis.__host = {
    exec: async (cmd, args) => { h.execs.push([cmd, args]); return (extra.exec ?? (() => ({ code: 0, stdout: "", stderr: "" })))(cmd, args); },
    openOverlay: (o) => { h.overlays.push(o); },
    run: (name, args) => { h.runs.push([name, args]); },
    appHome: () => "C:\\H",
    home: () => "C:\\x\\home",
    readTextFile: async (p) => (extra.files ?? {})[p] ?? null,
  };
  h.cx = { notify: () => { h.notifies++; }, spawn: (f) => f(h.cx) };
  return h;
}

test("Detener only opens the confirm dialog; its confirm (and only that) runs flujo-server stop with the role and root", async () => {
  const h = host();
  const sv = new ServersSection();
  const s = { role: "BE", term: term("app-be", "BE") };
  sv.askStop(s);
  assert.equal(h.execs.length, 0, "asking stops nothing");
  assert.equal(h.overlays.length, 1);
  const o = h.overlays[0];
  assert.equal(o.mod, "es-confirm");
  assert.equal(o.props.title, "Detener servidor BE");
  assert.equal(o.props.confirmLabel, "Detener");
  assert.match(o.props.detail, /^Servidor: BE · app-be\nProyecto: AppAlfa\n/);
  const confirmName = o.props.command.name; // es-inspector.confirm-<nonce>
  assert.match(confirmName, /^es-inspector\.confirm-[0-9a-f]{32}$/);
  assert.match(o.props.cancel.name, /^es-inspector\.cancel-[0-9a-f]{32}$/);
  // cancel: nothing runs
  assert.equal(confirmed(o.props.cancel.name.replace("es-inspector.", ""), h.cx), true);
  assert.equal(confirmed(confirmName.replace("es-inspector.", ""), h.cx), true);
  await tick();
  assert.equal(h.execs.length, 0, "a cancelled dialog's nonce is forgotten");
  // confirm: runs the script
  sv.askStop(s);
  const name = h.overlays[1].props.command.name.replace("es-inspector.", "");
  assert.equal(confirmed(name, h.cx), true);
  await tick();
  assert.equal(h.execs.length, 1);
  const [cmd, args] = h.execs[0];
  assert.equal(cmd, "powershell");
  assert.deepEqual(args, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "C:/H/flujo/flujo-server.ps1", "stop", "-Role", "BE", "-Root", root]);
  assert.equal(sv.busy.size, 0);
  assert.equal(sv.error, null);
});

test("Reiniciar runs flujo-server restart at once, shows Reiniciando… meanwhile, and a failure is reported", async () => {
  const h = host({ exec: () => ({ code: 3, stdout: "", stderr: "ERROR: no arranca\nmás" }) });
  const sv = new ServersSection();
  const s = { role: "FE", term: term("app-fe", "FE") };
  sv.act(s, "restart", h.cx);
  assert.equal(sv.busy.get("t-app-fe"), "Reiniciando…");
  sv.act(s, "restart", h.cx); // a second click while busy does nothing
  await tick();
  assert.equal(h.execs.length, 1);
  assert.deepEqual(h.execs[0][1].slice(5), ["restart", "-Role", "FE", "-Root", root]);
  assert.equal(sv.error, "ERROR: no arranca");
  assert.equal(sv.busy.size, 0);
  assert.equal(h.overlays.length, 0, "no dialog for Reiniciar");
});

test("refreshExt keeps the external server of the project whose pid is alive, and drops a dead one", async () => {
  const projectRoot = "C:\\x\\proj\\AppAlfa";
  const file = `C:/H/flujo/sesiones/appalfa-externos.json`;
  const externos = JSON.stringify({ FE: { role: "FE", port: 3003, pid: 4242, process: "node", cwd: projectRoot, root: projectRoot }, BE: { role: "BE", port: 5000, pid: 4343, process: "dotnet", cwd: projectRoot, root: projectRoot } });
  const h = host({
    files: { [file]: externos },
    exec: (cmd, args) => (args[1] === "PID eq 4242" ? { code: 0, stdout: '"node.exe","4242","Console","1","50,000 K"\n', stderr: "" } : { code: 0, stdout: "INFORMACIÓN: no hay tareas\n", stderr: "" }),
  });
  const sv = new ServersSection();
  sv.refreshExt(h.cx, projectRoot);
  await tick(); await tick();
  assert.deepEqual(Object.keys(sv.ext.byRole), ["FE"]);
  assert.equal(sv.ext.byRole.FE.port, 3003);
  assert.equal(sv.ext.key, projectRoot);
  assert.ok(h.notifies >= 1);
  sv.reset();
  assert.equal(sv.ext, null, "a different project starts clean");
});

test("view: no project -> nothing; a project builds with servers, with an external one and with none (port is remembered)", () => {
  host();
  const c = new Proxy({}, { get: () => "#ffffff" });
  const sv = new ServersSection();
  const raw = () => "Backend escuchando en :9802";
  assert.equal(sv.view(c, "", [], raw), null);
  assert.ok(sv.view(c, root, [], raw), "none: compact line + hint");
  const be = term("app-be", "BE");
  assert.ok(sv.view(c, root, [be, term("app-fe", "FE", "exited", { exit_code: 1 })], raw));
  assert.equal(sv.ports.get("t-app-be"), 9802);
  assert.ok(sv.view(c, root, [be], () => ""));
  assert.equal(sv.ports.get("t-app-be"), 9802, "kept once the line scrolled out of the log window");
  sv.ext = { key: root, byRole: { FE: { role: "FE", port: 3003, pid: 1, process: "node" } } };
  assert.ok(sv.view(c, root, [be], raw), "BE flujo server + FE external");
});
