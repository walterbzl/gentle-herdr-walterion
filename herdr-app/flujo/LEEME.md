# Herdr alrededor de una sola sesión de Gentle Shell — guía rápida

Trabajas con **una sesión de Gentle Shell por proyecto**; Herdr la rodea con un panel lateral de 8 pestañas que muestra lo que hacen tu sesión y tus subagentes. Nada de varias terminales ni roles: simple. Todo es **por proyecto** y de **solo lectura**.

Carpeta base: `~/.config/herdr-app` (no es un repo git). Versión del producto: **1.2.0** (ver `CHANGELOG.md` del repositorio).

## 1. Qué hace cada cosa

### La barra de pestañas

| Botón | Qué abre |
|---|---|
| Bigote (**Gentle Shell**) | Una sesión de Gentle Shell en la carpeta del proyecto (usa el `gentle-shell.cmd` de `%LOCALAPPDATA%\gentle-shell\bin`, tu instalación con tus modelos y tema). |
| **Claude** | Una terminal con Claude Code. |
| **+** | Una terminal de PowerShell (nada más). |

### El panel lateral (columna derecha)

Franja de 42 px, `Ctrl+Shift+1` … `8`. Grupo de trabajo, separador y `Docs y Reglas` · `Notas`. La activa lleva un subrayado carmesí; cada cabecera dice `<Pestaña> · <Proyecto>` con ↻. Solo muestra y abre cosas: **nunca escribe** en tus repos.

| # | Pestaña | Qué muestra |
|---|---|---|
| 1 | **Cambios** | Por repositorio y worktree: árbol de archivos por carpeta, grafo de los últimos 30 commits y marca **RDD ✓** (aproximada, ver «Límites»). `Abrir en lazygit` abre una pestaña de lazygit en ese repo; `Ver diferencias` abre el visor. Un filtro `worker-N ×` limita a un worker. |
| 2 | **Workers** | `JOBS`, `AGENTES` (subagentes: nombre, rama, tarea, tiempo y acción actual) y `FINALIZADOS`. `Abrir terminal` / `Ver` abre su salida en una ventana flotante (la misma que `Ver` de un servidor). Al final, plegadas: `ACTIVIDAD` (Read, Grep, Edit, `linear get_issue`, «task · N subagentes en paralelo») y `MÉTRICAS`. Elegir un worker filtra `Cambios` y `Todos`. |
| 3 | **Todos** | Los documentos ODD (`odd/tasks/*.md`) y los todos vivos de la sesión: filtros pendientes · en curso · terminadas, `Plan d/t`, chip `OpenSpec: …` / `ODD: …`, y al expandir la `DESCRIPCIÓN` y el `CODELY MÍNIMO` (tests de aceptación, nombres expresivos, sin lógica en el controlador, validación de inputs; «no verificable» si no aplica). Aquí vive lo que antes era `Cumplimiento`. |
| 4 | **Auditorías** | Reportes de `agentes/auditorias/` (estado, alcance, resumen) y, al expandir, la tabla ID · Hallazgo · Severidad · Estado · Commit. `Abrir reporte`, `Copiar prompt`, y `Auditar` / `Revisar` que copian el prompt de la skill `auditor` / `revisor`. |
| 5 | **Servidores** | Un bloque por servidor (BE / FE: tecnología, URL, estado; `Copiar URL`, `Ver`, `Detener`, `Reiniciar`) y `LOGS` con `Todos · BE · FE`, nivel (`ERROR` / `WARN` / `INFO`) y texto o `/regex/`. Muestra el `cache N%`, sin más estadísticas. |
| 6 | **Proyecto** | Por **componente**: tecnologías, dependencias (versión actual y última; «N · M desactualizadas», plegado) y skills sugeridas (instaladas o `falta`). |
| 7 | **Docs y Reglas** | Reglas legibles (OpenSpec, ODD, PR, issues, BD, filosofía de código): las del producto y las de `equipo/reglas/*.md`, cada una con su origen. |
| 8 | **Notas** | Notas `.md` por proyecto y globales, captura rápida, búsqueda y editor. `Ctrl+Shift+M` las muestra y vuelve al panel. Nunca se exportan. |

**Sigue a tu sesión, no a la carpeta.** Con varias sesiones, el panel sigue a la **enfocada**: `Workers` sale de su feed; `Todos`, de su lista y de los documentos ODD que nombra (`Spec:` en sus subagentes, archivos de `odd/tasks` que editó); `Cambios` y `Auditorías`, de los repos que tocó (rutas de Edit/Write → raíz del repo) cuando su carpeta no es un proyecto, por ejemplo tu carpeta de usuario.

### Otras ventanas

`Skills` · `API` · `SQL`: tres iconos en la fila de la marca de la barra lateral (`Ctrl+Shift+S` / `R` / `Q`). `Skills` busca, lee y copia skills (`Proyecto · <nombre>` y `Globales`); `API` muestra endpoints, probador, `Código` y `Formatos`; `SQL`, objetos y llamadas (nunca ejecuta nada). `Ctrl+Shift+G` abre los logs en vista completa y `Ctrl+Shift+J` los ajustes de tamaño (`docs/AJUSTES.md` del repositorio).

### Diseño simétrico y cómo restablecerlo

Los encabezados miden lo mismo: la fila de la marca de la barra lateral, la barra de pestañas y la franja del panel, **42 px**. La barra lateral y la columna derecha empiezan en 300 px. La columna derecha es una **pila** (`panel-views`) de dos paneles: el de las 8 pestañas y las notas.

Herdr guarda tus anchos y el panel que muestra la pila en `layouts/.state/herdr-funky-es.json`, y eso **gana sobre el layout** hasta que lo restableces. Tras actualizar, si ves anchos viejos o algo que no está donde dice esta guía, restablece el layout (el archivo anterior queda como `herdr-funky-es.json.old-<hora>`):

```powershell
herdr-app do layout.reset --name herdr-funky-es
```

Otra forma, con Herdr cerrado: mueve o borra `layouts\.state\herdr-funky-es.json`.

### Atajos

Todos viven en la sección `layout:herdr-funky-es` de `keys.json`.

| Atajo | Acción |
|---|---|
| `Ctrl+Shift+1` … `8` (`Cmd+Alt+1` … `8`) | Cambios · Workers · Todos · Auditorías · Servidores · Proyecto · Docs y Reglas · Notas (comandos `es-inspector.tab-<id>`) |
| `Ctrl+Shift+M` | Notas (muestra las notas / vuelve al panel) |
| `Ctrl+Shift+J` | Ajustes de tamaño |
| `Ctrl+Shift+S` · `Ctrl+Shift+R` · `Ctrl+Shift+Q` | Skills · API · SQL |
| `Ctrl+Shift+G` | Logs del proyecto (vista completa) |
| `Cmd+K` · `Cmd+J` · `Cmd+.` | Paleta · mostrar/ocultar estado · detener |
| `Ctrl+Shift+L` | Cambiar de layout (de Herdr) |

Las teclas antiguas `Ctrl+Shift+A` / `Ctrl+Shift+Y` (del flujo retirado, ver la sección 8) se retiran al actualizar si las puso el instalador.

### Proyecto: monorepo o repos separados

- **Monorepo**: un repo con las carpetas del backend y del frontend. Se detecta solo. Un **componente** es una carpeta con su propio manifiesto (`package.json`, `.csproj`, `pom.xml`, `go.mod`, `composer.json`, Python…); su rol sale de sus tecnologías y, si no se sabe, es `otro`.
- **Repos separados**: un `herdr-proyecto.json` en la raíz de uno de los repos (el «titular») agrupa los demás:

```json
{ "nombre": "Cursos", "repos": ["../cursos-backend", "../cursos-frontend"] }
```

Las rutas son relativas al titular y se usan los primeros 12 repos como máximo. Los paneles muestran los repos como un solo proyecto; si el archivo no es válido avisan y siguen con el repo solo. Un repo sin `.git` se muestra igual, con aviso.

### Paquete de equipo y skills

- **Equipo**: `.\instalar.ps1 -Equipo <carpeta o URL git>` instala reglas, skills y el perfil «Flujo» de tu empresa; `-ActualizarEquipo` lo actualiza. Copia del paquete en `<Herdr>\equipo\`; sus reglas de organización van a `flujo\auditor-reglas.local.json` (nunca se publica). Guía: `docs/EQUIPO.md` del repositorio.
- **Skills** (en `~\.agents\skills`): `estandar-logs` y `auditar-pruebas` (producto, con `-Skills`); `auditor` y `revisor` (equipo, los prompts de `Auditar` / `Revisar`).

### Cumplimiento del estándar OpenSpec (solo avisa)

Ya no es una pestaña: sus resultados se ven en `Todos` (chip `OpenSpec`, `ODD`, `CODELY MÍNIMO`); los ids antiguos (`cumplimiento`, `tareas`, `trabajo`…) abren la pestaña que corresponde. Cada proyecto se mide en niveles y el panel **avisa y propone; nunca crea archivos**.

| Nivel | Qué exige |
|---|---|
| 0 | `README.md` y `AGENTS.md` en la raíz del proyecto. |
| 1 | `openspec/config.yaml` con `schema: codely-spec-plan`, `openspec/schemas/codely-spec-plan/` (`schema.yaml`, `templates/spec.md`, `templates/plan.md`) y `openspec/specs/`. Instalar con `npx degit CodelyTV/agent-harness/openspec/schemas/codely-spec-plan openspec/schemas/codely-spec-plan`. |
| 2 (opcional) | Un bundle OKF del proyecto en `okfRoot` de `flujo/flujo.json`. |

### Límites conocidos (dichos con honestidad)

- **`RDD ✓` es aproximado**: se enlaza por tiempo con los registros de revisión (de 60 s antes a 10 min después); no prueba que ese commit se revisó.
- **`Abrir terminal` de un subagente** no es una terminal de Herdr: es una ventana de salida de su sesión.
- **El progreso de un job es indeterminado**: tiempo, no porcentaje.
- **`Cambios` es de solo lectura por decisión** («Solo mostrar»): no hay stage, commit ni amend; para eso, lazygit. Por worker solo es exacto con worktrees.
- **En `Todos`**, si una tarea sale en el documento y en la sesión, manda el estado del documento.
- **Perfil «Flujo»**: Gentle Shell no deja elegirlo al arrancar (ver la sección 7).

## 2. Qué proyecto es «el actual»

Una sola regla para todos los paneles:

1. **Pestaña de herramienta** (API, SQL, Logs): el proyecto con el que se abrió.
2. **Pestaña con terminales**: se parte de la carpeta de la terminal enfocada y se sube hasta tu carpeta de usuario (sin incluirla).
   - Gana el proyecto ya conocido por el flujo (sesiones guardadas o servidores vivos) más profundo que contenga esa carpeta.
   - Si no, la carpeta más externa con marca de proyecto: `.git`, `.bare`, `.agents`, `odd`, `REGLAS_AGENTES.md`, `CLAUDE.md` o `AGENTS.md`.
   - Si no, la carpeta más cercana con `package.json`.
3. **Si no hay ninguna**: el panel dice `Sin proyecto` y no muestra datos. La carpeta del «espacio» de Herdr nunca se usa, y ningún panel rellena con datos de otro proyecto.
4. **Una terminal de servidor con otra raíz no cuenta**: `flujo-server` rechaza cualquier terminal cuya etiqueta `flujo.root` sea de otro proyecto.

### Identidad del proyecto: `<carpeta>-<hash8>`

Dos proyectos con la misma carpeta final (`A\main` y `B\main`) nunca comparten datos: el nombre de archivo de cada proyecto es su **identidad** `<carpeta en minúsculas, máx. 20 caracteres>-<hash de 8 hex de la ruta normalizada>`, p. ej. `main-150a1e94` para `C:\A\main`. Se usa en `flujo/metricas/datos/`, `flujo/api/`, `flujo/logs/`, `data/notas/`, los servidores externos y los nombres de las terminales de servidor (`<identidad>-be`, `<identidad>-fe`). La calculan igual el JavaScript de los mods y PowerShell (`flujo-server`; una prueba compara los dos).

**Migración.** Los archivos con el nombre antiguo (solo la carpeta) se adoptan una vez, cuando son de ese proyecto: el original queda como `<nombre>.bak` (o `.bak-2`, …) y el archivo nuevo lleva la identidad. Si el archivo antiguo no se puede atribuir a un único proyecto, no se adivina: se deja sin tocar.

## 3. De dónde salen los datos y credenciales

Cada panel tiene un `ⓘ Origen de los datos` (cerrado por defecto) con esta misma información.

- **Servidores y Logs**: salida de las terminales que levantó `flujo-server`, leída a través de Herdr (`hc read`). No hay red. Los archivos de log son solo los que tú abres, en solo lectura; se guarda únicamente su ruta, por proyecto. Los servidores cargan su propio `.env` al arrancar; el panel nunca lo lee. `Copiar URL` copia `http://localhost:<puerto>`, nada más.
- **API**: el detector, `Código` y `Formatos` leen solo el código fuente del backend, nunca `.env*`. El probador envía HTTP desde Herdr a la URL base (por defecto `localhost` y el puerto que muestra el log del backend). El token lo escribes tú, vive solo en memoria, se borra al cambiar de proyecto y nunca se guarda; `Copiar como curl` lo excluye salvo que marques «incluir token». Se guarda por proyecto la URL base y los encabezados **sin** `Authorization` ni cabeceras con secretos.
- **SQL**: nunca se conecta a una base de datos. Lee los `.sql` de definición y el código que los usa. La línea `psql` sale del README (host, puerto, base de datos) sin usuario ni contraseña; cuando ejecutas `psql`, él maneja la autenticación (pregunta, `PGPASSWORD` o `pgpass`) y el panel no lee nada de eso.
- **Skills**: lee archivos de skills bajo tu carpeta de usuario, en solo lectura, y omite los archivos de entorno y secretos.
- **Proyecto**: lee los manifiestos del proyecto (`package.json` y sus lockfiles, `requirements`, `.csproj`, `pom.xml`, `go.mod`, `composer.json`…) y consulta el registro público de npm solo con nombres de paquetes; nunca envía tokens.
- **Cumplimiento OpenSpec**: solo comprueba si existen `README.md`, `AGENTS.md`, `openspec/` y, si configuraste `okfRoot`, el bundle en ese repositorio OKF (nombres de carpetas y `okf*.json`), en solo lectura. No lee archivos de entorno ni credenciales y no envía nada fuera del equipo.
- **Cambios**: comandos `git` de **lectura** (estado, log, diff) sobre los repos del proyecto y los que tocó tu sesión; nunca escribe en git.
- **Sesión (Workers, Todos)**: la instantánea de escritorio de Gentle Shell y el final del registro de la sesión (Pi), en solo lectura; cada sesión usa **tu** inicio de sesión y el panel nunca lee credenciales. Las **métricas** guardan contadores de la sesión en `flujo/metricas/datos/` (local, nunca se exporta).

## 4. Dónde se guarda cada cosa

Todo bajo `~/.config/herdr-app`, salvo lo que dice «en tu repo»:

| Ruta | Contenido |
|---|---|
| `flujo/flujo.json` | Configuración (`reglasDir`, `okfRoot`). |
| `flujo/metricas/datos/<identidad>.jsonl` | **Métricas** de la sesión del proyecto (muestras crudas, solo añadir; formato en `flujo/metricas/FORMATO.md`). Nunca se exportan. |
| `data/notas/<identidad>/`, `data/notas/_global/`, `data/notas/_papelera/` | **Notas** `.md` por proyecto y globales; eliminar mueve a la papelera. |
| `flujo/sesiones/<identidad>.json` · `<identidad>-externos.json` | Registro de sesión y servidores que corren fuera. |
| `flujo/api/<identidad>.json` · `flujo/logs/<identidad>.json` | URL base y encabezados sin `Authorization` · rutas de los logs abiertos. |
| `flujo/tabs.json` | Qué proyecto tiene cada pestaña de herramienta abierta. |
| `flujo/proyecto/skills-map.json` · `skills-map.local.json` | Mapa tecnología → skills sugeridas, y tus ampliaciones (los `*.local.json` nunca se publican). |
| `flujo/skills.json` | Fuentes de skills (editable). |
| `equipo/` · `flujo/auditor-reglas.local.json` | Copia del paquete de equipo · reglas de organización (nunca se publican). |
| `herdr-proyecto.json` (en tu repo) | Agrupa repos separados en un proyecto. |
| `agentes/auditorias/` (en tu repo) | Reportes de `Auditar` y `Revisar`. |
| `respaldos/flujo-3-terminales/` | Copia del flujo retirado (ver sección 8). |
| `layouts/.state/herdr-funky-es.json` | Lo que Herdr recuerda de tus clics en el layout (ver «Diseño simétrico»). |

**Publicador de logs.** El inspector (siempre montado) lee con `hc read` la salida de los servidores del proyecto y la publica como `flujo.logs` (solo las últimas 50 líneas de cada uno, y solo cuando cambian), solo mientras alguien la muestra y la ventana está visible.

`<identidad>` = `<carpeta en minúsculas, máx. 20 caracteres>-<hash8>` (ver «Identidad del proyecto»).

## 5. Cómo deshacer un cambio

Cada archivo existente que se modificó dejó una copia `<archivo>.bak-<motivo>` a su lado (por ejemplo `main.js.bak-before-t29`).

1. Cierra el panel afectado (o recarga Herdr).
2. Copia el `.bak-…` sobre el archivo original.
3. Comprueba con `herdr-app check mods/<mod>` y `herdr-app status` (campo `errors` vacío).

Las copias `.bak-*` nunca se borran solas.

## 6. Pruebas

Desde `~/.config/herdr-app`: `node --test flujo/tests/<carpeta>/` con `ajustes`, `api`, `auditorias`, `cambios`, `cards`, `inspector`, `logs`, `metricas`, `notas`, `origen`, `panel`, `project`, `proyecto`, `reglas`, `servers`, `skills`, `sql`, `tabs`, `trabajo` y `ui`. Normalizador de logs: `node --test flujo/lognorm/tests/`. `flujo-server`: `flujo/tests/server/flujo-server.tests.ps1` (necesita Herdr en marcha). Exportación: `flujo/tests/export/exportar.tests.ps1` y `exportar-perfil.tests.ps1`. Instalador (en el repositorio exportado): `tests\instalar.tests.ps1`. Validar mods: `herdr-app check mods/<mod>` y `herdr-app status` (campo `errors` vacío).

## 7. Perfil «Flujo» de Gentle Shell

- **Perfil `Flujo`** (en `profiles.json` de la carpeta de configuración de Gentle Shell, junto a `current`, sin tocar otros perfiles). Agente principal `claude-opus-5-5` `high`, modo orgánico. Subagentes: `gentle-ai-worker`, `jd-judge-a`, `jd-judge-b`, `jd-fix-agent` y `review-*` en `claude-sonnet-5-5` `high`; `gentle-ai-explore` en `claude-haiku-5-5` `low`; `gentle-ai-verify` en `claude-sonnet-5-5` `medium`. Con `-Equipo`, el paquete lo añade con un respaldo nuevo en cada instalación (`profiles.json.bak-before-gu7-<fecha>`) y nunca cambia el perfil activo.
- **Cómo se elige.** Gentle Shell no tiene variable de entorno ni opción de arranque para elegir perfil. Una sesión usa `Flujo` si: (a) ejecutas `/gentle:profiles` → `Flujo` → `Use in this session`, (b) es el perfil activo global (`Make default`) o (c) lo fijas en el repositorio (`Use in this repo`).
- **Sin permisos pre-aprobados.** Con el flujo anterior, Claude Code pre-aprobaba `flujo-server.ps1 *`; ya no: cada sesión pide los permisos que pide su programa.

## 8. Restaurar el flujo de 3 terminales (respaldo)

Se retiró en 1.2.0 (ORQUESTADOR + AGENTE_BE_SQL + AGENTE_FE, `flujo-start.ps1`, `flujo-msg.ps1`). **No se borró**: está en `~/.config/herdr-app/respaldos/flujo-3-terminales/`, con la misma ruta relativa que tenía. Para volver: copia cada archivo a su ruta (los marcados «antes del cambio» sustituyen a los actuales) y devuelve los `.bak-before-gu5` / `.bak-before-gu1` que quedaron junto a los archivos actuales (la lista exacta está en el `LEEME.md` de esa carpeta). Ese flujo **no** va en el repositorio público.