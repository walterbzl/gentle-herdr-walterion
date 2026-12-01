# Desarrollo y pruebas

## Estructura

```text
herdr-app\      espejo de la carpeta de Herdr: mods\, themes\, layouts\, flujo\, keys.herdr-funky-es.json
skills\         skills auditar-pruebas, auditor, revisor, tester y formato-odd (estandar-logs se añade al exportar)
pi\themes\      tema crimson-dark de Gentle Shell (paquete Pi)
package.json    manifiesto del paquete Pi: declara pi/themes/*.json y skills/ (ver docs\HUB.md)
docs\           INSTALACION, DESARROLLO, AJUSTES (ventana de tamaños, Ctrl+Shift+J), EQUIPO (paquete de equipo), PERFIL y HUB (cómo aparecer en Gentle Hub)
equipo-plantilla\  plantilla VACÍA del paquete de equipo (ver EQUIPO.md)
licencias\      textos de licencia de terceros
scripts\        código común del instalador (comun.ps1), del paquete de equipo (equipo.ps1), del perfil (perfil.ps1) y de la fuente y el lanzador (fuente.ps1)
tests\          pruebas del instalador (en carpetas temporales; no tocan tu Herdr)
MANIFIESTO.sha256   hash de cada archivo de la exportación
```

## Pruebas

| Qué | Comando (desde `herdr-app\`) |
|---|---|
| Panel, detectores, pestañas | `node --test flujo/tests/<carpeta>/` con `ajustes`, `api`, `auditorias`, `cambios`, `cards`, `core`, `github`, `inspector`, `logs`, `metricas`, `notas`, `odd`, `origen`, `panel`, `project`, `proyecto`, `servers`, `skills`, `sql`, `tabs`, `trabajo`, `ui`, `ver` |
| Normalizador de logs | `node --test flujo/lognorm/tests/` |
| `flujo-server` y normalizador en vivo | `powershell -NoProfile -ExecutionPolicy Bypass -File flujo\tests\server\flujo-server.tests.ps1`: **necesita Herdr en marcha** |
| Instalador | `powershell -NoProfile -ExecutionPolicy Bypass -File tests\instalar.tests.ps1` (desde la raíz del repositorio) |

Las pruebas que necesitan proyectos reales (`*.real.test.mjs`, `live.test.mjs`, las que usan datos de proyectos reales) y la evidencia de QA en vivo (`flujo/tests/qa-*/`) no se incluyen en este repositorio.

- `cambios`: árbol por repo y worktree, grafo de commits dibujado y marcas RDD (solo lectura). `github`: subpestañas PRs e Issues.
- `trabajo`: Workers (jobs, agentes, ventana de salida, `Ver todos` en columnas) y Todos (documentos ODD, todos vivos, lista Codely, aislamiento por sesión).
- `auditorias`: agentes Auditor / Revisor / Tester, ejecuciones y reportes.
- `proyecto` y `project`: monorepo, repos separados (`herdr-proyecto.json`), grupos de worktrees, componentes, dependencias y caché de la vista.
- `core`: la pestaña Core. `odd` y `ver`: formato ODD y visor de Markdown en terminal.
- `metricas`: muestras, agregados e informes.
- `tabs`: botones de la barra de pestañas (Gentle Shell, Claude, +) y su lanzamiento.
- `servers`: la pestaña Servidores y el publicador de logs (`flujo.logs`, lectura solo mientras alguien lo muestra).
- `ajustes`: la ventana de [AJUSTES](AJUSTES.md). `ui`: franja de 42 px (icono arriba, nombre abajo), iconos y que las copias de `tokens.js` sean idénticas.
- `cards`: tarjetas por proyecto con una fila por terminal y estados estáticos (la rosa conserva su pulso).

## Copias de módulos entre mods

Un mod solo puede importar archivos de su propia carpeta, así que `tokens.js`, `project.js`, `projectio.js`, `origen.js`, `snapshot.js`, `actions.js` y los módulos de logs existen una vez por mod y deben ser **idénticos byte a byte** (hay una prueba por cada uno; `es-inspector` es la fuente de `project.js`, `origen.js` y `servers-logic.js`, `es-tokens` la de `tokens.js`). Si cambias uno, cópialo a los demás y ejecuta las pruebas.

## Reglas locales (nunca se exportan)

Cualquier archivo `*.local.json` (por ejemplo `flujo/proyecto/skills-map.local.json`) es de cada usuario: el exportador lo omite en cualquier carpeta y la revisión de fugas protege lo demás. Las reglas de organización llegan por el [paquete de equipo](EQUIPO.md) y se copian a `flujo/auditor-reglas.local.json`, que tampoco se publica.

## Ediciones

Los `.ps1` se guardan en UTF-8 **con BOM** (Windows PowerShell 5.1 los necesita para leer los acentos). `.gitattributes` evita que git convierta los finales de línea.
