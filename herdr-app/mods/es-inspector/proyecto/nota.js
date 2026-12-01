// proyecto/nota.js (flujo-agentes S25 / C31 applied to the Proyecto tab and, T45 / S40, to the Cumplimiento OpenSpec tab): the `ⓘ Origen de los datos` notes of both tabs.
// It lives here and not in ../origen.js on purpose: origen.js must stay byte-identical in every mod that carries it.
// Pure text; the tabs draw it with the label and tooltips exported by ../origen.js.

export const PROYECTO_NOTA = [
  "Stack y Skills sugeridas se calculan en tu equipo: leen los manifiestos del proyecto (package.json y sus lockfiles, pyproject.toml, requirements.txt, *.csproj, pom.xml, build.gradle, go.mod, composer.json; hasta 5 carpetas de profundidad, también main/ y .worktrees/*) y algunos archivos de configuración, y tus carpetas de skills. No usan la red. El recorrido se guarda mientras los archivos no cambien.",
  "Dependencias consulta el registro público de npm (o el registro que indique un .npmrc, buscado desde la carpeta del paquete hasta la raíz) y solo envía los nombres de los paquetes (Python, .NET, Java, Go y PHP no se consultan: se muestra la versión instalada o fijada, «sin consulta»): nunca un token, un archivo ni datos del proyecto. De los .npmrc solo se leen las líneas registry=; un registro privado que pide acceso se omite.",
  "La consulta la hace un proceso node aparte (flujo/proyecto/deps-refresh.mjs) para no frenar Herdr: la pestaña muestra al instante lo guardado y lo vuelve a leer al terminar. Cada respuesta se guarda en ~/.config/herdr-app/data/proyecto/registry/ durante 6 h; sin conexión se muestra esa copia, marcada «sin conexión».",
  "Nunca lee .env*, auth.json ni secretos.",
];

// T45 (S40): the Cumplimiento OpenSpec tab's own note (it used to be the 4th line of PROYECTO_NOTA).
export const CUMPLIMIENTO_NOTA = [
  "El cumplimiento es solo lectura y se calcula en tu equipo, sin red: revisa si existen README.md y AGENTS.md, la carpeta openspec/ (config.yaml con el schema codely-spec-plan, sus plantillas y specs/) y, si indicas okfRoot en flujo/flujo.json, el bundle del proyecto en ese repositorio OKF.",
  "Solo avisa qué falta y copia la acción sugerida cuando haces clic en ella: nunca crea archivos en el proyecto ni en el repositorio OKF, ni instala nada.",
  "Nunca lee .env*, auth.json ni secretos. No se guarda nada: el resultado se vuelve a calcular cada vez que abres la pestaña o pulsas ↻.",
];
