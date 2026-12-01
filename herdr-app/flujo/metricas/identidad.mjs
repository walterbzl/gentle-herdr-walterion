// Identidad de proyecto `<hoja>-<hash8>`: COPIA IDENTICA del algoritmo de mods/es-inspector/project.js (B-M2) para que
// este modulo no dependa de nada. flujo/tests/metricas/identidad.test.mjs compara ambas con una lista de raices.
// Si cambia project.js, cambia aqui tambien (la prueba falla si divergen).

// La raiz normalizada: `/` -> `\`, rachas de `\` colapsadas (un `\\` inicial UNC se conserva), sin `\` final,
// solo A-Z ASCII en minusculas.
export function rootKey(root) {
  let s = String(root ?? "").replace(/\//g, "\\");
  const unc = s.startsWith("\\\\");
  s = s.replace(/\\+/g, "\\");
  if (unc) s = `\\${s}`;
  return s.replace(/\\+$/, "").replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
}

// Bytes UTF-8 de una cadena.
function utf8Bytes(str) {
  const out = [];
  for (const ch of String(str)) {
    let c = ch.codePointAt(0);
    if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd; // un sustituto suelto
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

// FNV-1a de 32 bits sobre los bytes UTF-8 de la clave, 8 digitos hexadecimales en minuscula.
export function rootHash(root) {
  let h = 0x811c9dc5;
  for (const b of utf8Bytes(rootKey(root))) h = Math.imul(h ^ b, 16777619) >>> 0;
  return h.toString(16).padStart(8, "0");
}

// La hoja legible: hoja de la carpeta, rachas de no [a-z0-9] -> "-", recortada, como mucho `max` caracteres, `proyecto` si no queda nada.
function leafSlug(root, max) {
  const key = rootKey(root);
  const name = key.split("\\").pop() || key;
  let s = name.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (s.length > max) s = s.slice(0, max).replace(/-+$/g, "");
  return s || "proyecto";
}

// La identidad: `<hoja de 20 caracteres como mucho>-<hash8>`, p. ej. `main-150a1e94` para `C:\A\main`.
export const slugOf = (root) => `${leafSlug(root, 20)}-${rootHash(root)}`;
