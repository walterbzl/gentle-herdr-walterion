# Desarrollo y pruebas

## Flujo de trabajo (carpeta oficial única)

Este repositorio es la única carpeta oficial: se edita **aquí** y se lleva a Herdr con un comando. No edites los mods directamente en la carpeta de Herdr (la próxima sincronización los reemplaza, con respaldo).

1. **Edita en el repositorio** (`herdr-app\`, `perfil\`, `docs\`, `scripts\`…).
2. **Revisa fugas**: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\revisar-fugas.ps1` → debe terminar con `0 coincidencias` (código 0). Revisa todo lo que git va a versionar —también `perfil\` y los archivos nuevos— con las reglas estrictas del exportador; los nombres de empresa, proyectos y personas que busca **no están en el repositorio**: los lee de `flujo\exportar.ps1` en tu carpeta de Herdr (`-Reglas` para otra ruta). Código 1 = fugas (no hagas commit), 2 = no pudo revisar.
3. **Sincroniza a Herdr**: primero `.\sincronizar.ps1 -WhatIf` (lista `NUEVO` / `ACTUALIZAR` / `PROTEGIDO` y el resumen sin escribir nada) y después `.\sincronizar.ps1`. Copia los mods `es-*` y `flujo-*`, temas, layouts y `flujo\`; mezcla la sección `layout:herdr-funky-es` de los atajos en `keys.json`; conserva tus `reglasDir` y `okfRoot` de `flujo\flujo.json`. Respalda lo que reemplaza en `<Herdr>\respaldos\sincronizar-<fecha>\` y **nunca borra** nada. Nunca toca lo privado: `equipo\`, `data\` (notas), `odd\`, `flujo\metricas\datos\`, `flujo\tests\qa-*`, las pruebas con proyectos reales, cualquier `*.local.json` (como `flujo\auditor-reglas.local.json`), `windows.json`, `settings.json`, `shared.json`, `view.json` y las copias `*.bak*`.
4. **Prueba** (abajo) y haz **commit / push**.

`local\` es privado (capturas, evidencia de QA): está en `.gitignore` y `revisar-fugas.ps1` falla si git llegara a versionar algo de ahí. `flujo\exportar.ps1 -Forzar` ya **no** se usa sobre esta carpeta: regeneraba el destino desde la carpeta de Herdr borrando todo menos `.git` (también `perfil\` y `local\`); su marca `.gentle-herdr-export` está apartada en `local\` para que se niegue a hacerlo.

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
perfil\         perfil personal público y genérico para instalar.ps1 -Perfil (ver PERFIL.md)
local\          privado de este equipo (capturas...): ignorado por git, nunca se publica
sincronizar.ps1     copia el código del repositorio a tu Herdr (flujo de trabajo de arriba)
scripts\revisar-fugas.ps1   revisión de fugas antes de cada commit
MANIFIESTO.sha256   hash de cada archivo versionado (perfil\ lleva el suyo)
```

## Pruebas

| Qué | Comando (desde `herdr-app\`) |
|---|---|
| Panel, detectores, pestañas | `node --test flujo/tests/<carpeta>/` con `ajustes`, `api`, `auditorias`, `cambios`, `cards`, `core`, `github`, `inspector`, `logs`, `metricas`, `notas`, `odd`, `origen`, `panel`, `project`, `proyecto`, `servers`, `skills`, `sql`, `tabs`, `trabajo`, `ui`, `ver` |
| Normalizador de logs | `node --test flujo/lognorm/tests/` |
| `flujo-server` y normalizador en vivo | `powershell -NoProfile -ExecutionPolicy Bypass -File flujo\tests\server\flujo-server.tests.ps1`: **necesita Herdr en marcha** |
| Instalador | `powershell -NoProfile -ExecutionPolicy Bypass -File tests\instalar.tests.ps1` (desde la raíz del repositorio) |
| Sincronizar | `powershell -NoProfile -ExecutionPolicy Bypass -File tests\sincronizar.tests.ps1` (desde la raíz; usa una carpeta de Herdr temporal) |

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
