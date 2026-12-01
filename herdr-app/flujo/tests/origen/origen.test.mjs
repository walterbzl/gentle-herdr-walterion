// Tests for origen.js (flujo-agentes S25 / C31): the `ⓘ Origen de los datos` note of each panel.
// Mods cannot import each other, so origen.js exists once per consumer mod; es-inspector holds the source copy.
// Run:  node --test flujo/tests/origen/        (from the Herdr home; exit code 0 = all pass)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const mods = path.join(here, "..", "..", "..", "mods");
const read = (mod, file) => fs.readFileSync(path.join(mods, mod, file), "utf8");
const O = await import(pathToFileURL(path.join(mods, "es-inspector", "origen.js")).href);

const CONSUMERS = ["es-inspector", "flujo-logs", "flujo-api", "flujo-sql", "flujo-skills"];
// Which file of each mod draws the note, and with which panel key.
const WIRING = [
  // T44 (S39): the servers zone moved into the inspector's Logs tab, which draws the "logs" note (it names the servers too);
  // The "servidores" text stays in origen.js.
  ["es-inspector", "logs-tab.js", "logs"],
  ["flujo-logs", "main.js", "logs"],
  ["flujo-api", "main.js", "api"],
  ["flujo-sql", "main.js", "sql"],
  ["flujo-skills", "main.js", "skills"],
];

for (const mod of CONSUMERS) {
  test(`origen.js is identical in es-inspector and ${mod}`, () => {
    assert.equal(read(mod, "origen.js"), read("es-inspector", "origen.js"));
  });
}

for (const [mod, file, key] of WIRING) {
  test(`${mod}/${file} draws the origin note for "${key}"`, () => {
    const src = read(mod, file);
    assert.match(src, /from "\.\/origen\.js"/);
    assert.match(src, new RegExp(`origenBlock\\([^)]*"${key}"`));
  });
}

const all = (key) => O.origenLines(key).join("\n");

test("the toggle label is the exact Spanish text", () => {
  assert.equal(O.ORIGEN_LABEL, "ⓘ Origen de los datos");
});

test("there is a note for each of the five panel keys and none for an unknown one", () => {
  assert.deepEqual(Object.keys(O.ORIGEN).sort(), ["api", "logs", "servidores", "skills", "sql"]);
  assert.deepEqual(O.origenLines("nada"), []);
  for (const k of Object.keys(O.ORIGEN)) assert.ok(O.origenLines(k).length >= 1);
});

test("servidores/logs: hc read of the flujo-server terminals, no network, .env never read", () => {
  for (const k of ["servidores", "logs"]) {
    assert.match(all(k), /flujo-server/);
    assert.match(all(k), /hc read/);
    assert.match(all(k), /No hay red/);
    assert.match(all(k), /cargan su propio \.env al arrancar; este panel nunca lo lee/);
  }
});

test("logs: files read-only, only the ones you open, only their paths are saved per project", () => {
  assert.match(all("logs"), /solo los que tú abres, en modo solo lectura/);
  assert.match(all("logs"), /solo se guarda la ruta, por proyecto/);
});

test("api: source code only, HTTP to the base URL, token memory only, what is saved", () => {
  const t = all("api");
  assert.match(t, /Código y Formatos leen solo el código fuente del backend, nunca los archivos \.env\*/);
  assert.match(t, /envía HTTP desde Herdr a la URL base/);
  assert.match(t, /localhost y el puerto que muestra el log del backend/);
  assert.match(t, /token lo escribes tú, vive solo en memoria y nunca se guarda/);
  assert.match(t, /«Copiar como curl» lo excluye salvo que marques «incluir token»/);
  assert.match(t, /URL base y los encabezados sin Authorization, en flujo\/api\/<proyecto>\.json/);
});

test("sql: never connects, README psql line without credentials, psql handles auth", () => {
  const t = all("sql");
  assert.match(t, /Nunca se conecta a una base de datos/);
  assert.match(t, /archivos de definición \.sql y el código que los usa/);
  assert.match(t, /README \(host, puerto y base de datos\), sin usuario ni contraseña/);
  assert.match(t, /autenticación la maneja psql \(pregunta, PGPASSWORD o pgpass\); el panel no lee nada de eso/);
});

test("skills: files under the home folder, read-only, skips .env and secrets", () => {
  assert.match(all("skills"), /bajo tu carpeta de usuario, en solo lectura, y omite \.env y los secretos/);
});

// A fake gpui element: records what was chained, enough to check structure.
function fakeKit() {
  const make = (kind) => {
    const raw = { kind, calls: [], kids: [], idv: null, clicked: null };
    const px = new Proxy(raw, {
      get(t, p) {
        if (p in t) return t[p];
        return (...a) => {
          if (p === "child") t.kids.push(a[0]);
          else if (p === "children") t.kids.push(...a[0]);
          else if (p === "id") t.idv = a[0];
          else if (p === "on_click") t.clicked = a[0];
          else t.calls.push([p, ...a]);
          return px;
        };
      },
    });
    return px;
  };
  return { div: () => make("div"), v_flex: () => make("v_flex") };
}
const C = { text: "T", muted: "M", line: "L", canvas: "K" };
const flat = (el) => (typeof el === "string" ? [el] : el.kids.flatMap(flat));

test("origenBlock collapsed shows only the toggle label, with muted text", () => {
  const el = O.origenBlock(fakeKit(), C, "api", false, () => {});
  assert.deepEqual(flat(el), ["ⓘ Origen de los datos"]);
  const toggle = el.kids[0];
  assert.equal(toggle.idv, "origen-api");
  assert.ok(toggle.calls.some(([n, v]) => n === "text_color" && v === "M"));
  assert.equal(typeof toggle.clicked, "function");
});

test("origenBlock open shows the label plus every line of the note", () => {
  const el = O.origenBlock(fakeKit(), C, "sql", true, () => {});
  assert.deepEqual(flat(el), ["ⓘ Origen de los datos", ...O.origenLines("sql")]);
});

test("origenBlock toggle calls onToggle with the click arguments", () => {
  let got = null;
  const el = O.origenBlock(fakeKit(), C, "logs", false, (...a) => { got = a; });
  el.kids[0].clicked("e", "cx");
  assert.deepEqual(got, ["e", "cx"]);
});
