<p align="center"><img src="docs/media/banner-carmesi.jpg" alt="WalteriON · para Gentle Shell" width="100%"></p>

<div align="center">

# 🧰 gentle-herdr-walterion

**Tu Herdr, alrededor de una sola sesión de Gentle Shell por proyecto: un panel lateral de 8 pestañas (Cambios con PRs e Issues, Workers, Todos, Auditorías, Servidores, Proyecto · Notas, Core) te muestra lo que hacen tu sesión, sus subagentes y sus jobs, sin terminales extra. Todo en JetBrains Mono, rápido y sin animaciones que estorben.**

> ## ⚠️ Solo Windows (PowerShell 5.1)
> Este paquete se instala y se prueba **únicamente en Windows 10/11 con Windows PowerShell 5.1**. No hay versión para macOS ni Linux.

> **Proyecto no oficial, no afiliado a Gentle AI / Gentle Shell; compatible con Gentle Shell y Herdr.**
> En la interfaz verás la marca **«WalteriON · para Gentle Shell»**.

[![Licencia MIT](https://img.shields.io/badge/licencia-MIT-F095C8?style=for-the-badge&labelColor=1A1218)](LICENSE)
[![Herdr](https://img.shields.io/badge/Herdr-0.1.15-9ABFFF?style=for-the-badge&labelColor=1A1218)](https://github.com/herdrdev/herdr-app)
[![Gentle Shell](https://img.shields.io/badge/Gentle%20Shell-5.1.0-C792EA?style=for-the-badge&labelColor=1A1218)](https://github.com/Gentleman-Programming/gentle-shell)
[![PowerShell](https://img.shields.io/badge/PowerShell-5.1-96E7FF?style=for-the-badge&labelColor=1A1218)](#-requisitos)

[Instalar](#-instalación-en-un-paso) · [English](#english-summary) · [Qué trae](#-qué-trae) · [Atajos](#-atajos) · [Datos y credenciales](#-de-dónde-salen-los-datos-y-credenciales) · [Créditos](#-créditos) · [Licencia](#-licencia)

</div>

---

## ¿Qué es?

Un paquete de mods, temas y scripts para la app de escritorio **[Herdr](https://github.com/herdrdev/herdr-app)**, hecho para trabajar cada día con **una sola sesión de [Gentle Shell](https://github.com/Gentleman-Programming/gentle-shell)** por proyecto. Abres la sesión con un botón de la barra de pestañas y el **panel lateral** la sigue a ella primero (qué hace, qué subagentes y jobs corren, qué tareas lleva, qué repos tocó, qué servidores levantó) y al proyecto después. Las **tarjetas de agentes** se agrupan por proyecto con una fila por terminal, y `SQL`, `API`, `Skills` y los logs se abren en ventanas flotantes centradas. Se instala en un paso, se desinstala en un paso y nunca pisa tu configuración sin dejar respaldo.

Pensado para equipos: un **paquete de equipo** privado (reglas, skills y perfil de modelos) hace que todos sigan la misma línea de trabajo ([docs/EQUIPO.md](docs/EQUIPO.md)).

> **Es un proyecto de la comunidad, no oficial.** Ver el [aviso de marca](#-aviso-de-marca).

## English summary

**gentle-herdr-walterion** is an *unofficial*, community add-on for the [Herdr](https://github.com/herdrdev/herdr-app) desktop app, compatible with [Gentle Shell](https://github.com/Gentleman-Programming/gentle-shell). It is not affiliated with Gentle AI or Gentle Shell.
- **Windows only** (Windows PowerShell 5.1); tested with Herdr 0.1.15 and Gentle Shell 5.1.0.
- One Gentle Shell session per project, tracked by an eight-tab side panel (Changes with PRs/Issues, Workers with a job/worker "see all" view, Todos, Audits, Servers incl. servers started as background jobs and their logs, Project · Notes, Core) plus per-project agent cards (one row per terminal) and floating API, SQL and Skills windows. JetBrains Mono everywhere, square borders, no looping animations while agents work. Works with monorepos, worktree folders and separate backend/frontend repos (`herdr-proyecto.json`).
- Install everything with `instalar.ps1` (backups included; `desinstalar.ps1` reverts it).
- Only want the Pi theme and skill? `gentle-shell install git:github.com/walterbzl/gentle-herdr-walterion` installs `crimson-dark` and `estandar-logs` as a [Pi package](#-paquete-pi-solo-el-tema-y-la-skill).
- MIT licensed; third-party credits in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The docs are in Spanish.

## 🚀 Instalación en un paso

```powershell
git clone https://github.com/walterbzl/gentle-herdr-walterion.git
cd gentle-herdr-walterion
powershell -NoProfile -ExecutionPolicy Bypass -File .\instalar.ps1
```

El instalador:

1. Comprueba que Herdr y Gentle Shell están instalados.
2. Hace **respaldo** de todo lo que va a reemplazar (`<Herdr>\gentle-herdr\respaldo`).
3. Copia mods, temas, el layout `herdr-funky-es` y los scripts (servidores, normalizador de logs, métricas).
4. **Mezcla** `keys.json`: solo añade las teclas que faltan; las tuyas se respetan.
5. Pregunta dos rutas opcionales (tus reglas y tu repositorio OKF). Con `Enter` usa los valores por omisión.

**Después:** en Herdr abre el selector de layouts (`Ctrl+Shift+L`) y elige **herdr-funky-es**. Los mods se cargan solos; si algo no aparece, reinicia Herdr.

- [ ] El layout `herdr-funky-es` está activo y se ve la barra lateral con los tres iconos de `Skills`, `API` y `SQL` junto a la marca.
- [ ] En la barra de pestañas aparecen los botones del bigote (**Gentle Shell**) y de **Claude**; el **+** abre PowerShell.
- [ ] El panel derecho muestra las 8 pestañas, icono arriba y nombre abajo (`Ctrl+Shift+1` … `8`).
- [ ] Todo se ve en **JetBrains Mono** (si no la tienes, instálala con `-Fuente` y reinicia Herdr).

Opciones útiles (todas en `instalar.ps1`, ver [docs/INSTALACION.md](docs/INSTALACION.md)):

| Opción | Qué hace |
|---|---|
| `-ReglasDir <carpeta>` | Anota en `flujo.json` la carpeta de tus reglas (por omisión `flujo\reglas`, con la plantilla de tarea). Las reglas de equipo van mejor con `-Equipo`. |
| `-OkfRoot <carpeta>` | Activa el nivel 2 de cumplimiento con tu repositorio OKF. Vacío = apagado. |
| `-Skills` | Copia las skills `estandar-logs`, `auditar-pruebas`, `auditor`, `revisor`, `tester` y `formato-odd` a `~\.claude\skills` y `~\.agents\skills`. |
| `-TemaPi` | Copia el tema `crimson-dark` a Gentle Shell. |
| `-Fuente` | Instala **JetBrains Mono** para tu usuario (sin admin) y la pone como fuente de la terminal en el `settings.json` de Herdr. Sin `-Fuente` solo comprueba y avisa. `-FuenteOrigen <carpeta o .zip>` usa tus archivos en vez de la descarga oficial. |
| `-Lanzador` | Escribe el `gentle-shell.cmd` de WindowsApps: abre el Gentle Shell empaquetado y pone `PI_OFFLINE=1` si no lo defines (arranque unos 14 s más rápido, sin chequeos de red). Respalda el anterior. |
| `-Perfil <carpeta o .zip>` | Aplica un **perfil personal** encima (el de este repositorio está en `perfil\`; ver [Llevar mi espacio a otro equipo](#-llevar-mi-espacio-a-otro-equipo)). |
| `-Proyectos <carpeta>` | La carpeta donde clonas tus proyectos en este equipo (traduce `{{PROYECTOS}}` del perfil; si falta, pregunta). |
| `-InstalarTerceros` | Con `-Perfil`: reinstala las skills y plugins de terceros que lista el perfil (`npx skills add`, `claude plugin install`). |
| `-Equipo <carpeta o URL git>` | Además del producto, instala el **paquete de equipo** de tu empresa (reglas, skills, perfil «Flujo»). Ver [docs/EQUIPO.md](docs/EQUIPO.md). |
| `-ActualizarEquipo` | Trae la última versión del paquete ya instalado y la reaplica. |
| `-NoInteractivo` | No pregunta nada. |

## 📦 Paquete Pi: solo el tema y la skill

Este repositorio también es un **paquete Pi** (`package.json`, clave `pi`). Si solo quieres el tema `crimson-dark` y la skill `estandar-logs` en Gentle Shell, **sin instalar los mods de Herdr**:

```powershell
gentle-shell install git:github.com/walterbzl/gentle-herdr-walterion
```

| Qué instala | Dónde queda declarado |
|---|---|
| Tema `crimson-dark` | `pi/themes/*.json` |
| Skill `estandar-logs` | `skills/` |

No se instalan mods de Herdr, scripts ni layouts: eso lo hace `instalar.ps1`. Para quitarlo: `gentle-shell remove git:github.com/walterbzl/gentle-herdr-walterion`. Cómo aparecer en Gentle Hub: [docs/HUB.md](docs/HUB.md).

## ✨ Qué trae

### El panel lateral: 8 pestañas

Una franja de 42 px: primero el grupo de trabajo y, tras un separador, `Notas` y `Core`. Cada pestaña lleva **icono arriba y nombre abajo**, repartidas a lo ancho, con su contador junto al nombre; la activa lleva un subrayado carmesí y cada cabecera dice `<Pestaña> · <Proyecto>` con un botón ↻. Todo es de **solo lectura**.

| # | Pestaña | Qué muestra |
|---|---|---|
| 1 | **Cambios** | Subpestañas `Cambios n | PRs n | Issues n`. Los archivos modificados por repositorio y worktree, en árbol por carpeta, con el **grafo de commits dibujado** y la marca **RDD ✓** de los que pasaron revisión (`Ver diferencias` abre el diff). `PRs` e `Issues` listan los de GitHub de los repos del proyecto con tu cuenta activa de `gh`. |
| 2 | **Workers** | `JOBS`, `AGENTES` (tus subagentes, con su acción actual), `ACTIVIDAD` (Read, Grep, Edit, `linear get_issue`…) y `FINALIZADOS`. `Ver salida` abre la salida en una ventana flotante; **`Ver todos`** abre una ventana con una columna por job y otra por worker, con el estilo de texto y código de Gentle Shell. |
| 3 | **Todos** | Los documentos ODD (`odd/tasks/*.md`, [formato](docs/FORMATO-ODD.md)) y los todos vivos de tu sesión, con filtros pendientes · en curso · terminadas, chip OpenSpec y la lista Codely mínima. |
| 4 | **Auditorías** | `Auditor` · `Revisor` · `Tester`: lanza cada agente en una sesión nueva de Gentle Shell con su prompt; `Ejecuciones` y `Correcciones` muestran su estado en vivo y el informe (`agentes/auditorias/`). |
| 5 | **Servidores** | Los servidores de `flujo-server.ps1` **y los que tu sesión levanta como job** (`Copiar URL`, `Ver salida`, `Detener`), con el visor `LOGS` (`Todos · BE · FE`, niveles, fecha, cola) que lee también la salida de esos jobs. `Expandir` abre los logs en una ventana flotante. |
| 6 | **Proyecto** | Por componente (carpeta con su propio manifiesto): tecnologías, dependencias (estilo VersionLens) y skills sugeridas. Se pinta al instante desde la última vista guardada. |
| 7 | **Notas** | Tus notas `.md` por proyecto y globales, con captura rápida. Nunca se exportan. |
| 8 | **Core** | Solo lo importante de Engram, GGA, skill registry, Gentle AI y Gentle Shell. |

**Sigue a tu sesión.** El panel parte de la sesión enfocada, no de la carpeta: `Workers` sale de su feed, `Todos` de su lista y de los documentos ODD que usa, y `Cambios` y `Auditorías` de los repos que tocó (aunque la sesión esté en tu carpeta de usuario).

### Barra de pestañas

| Botón | Qué abre |
|---|---|
| Bigote (**Gentle Shell**) | Una sesión de Gentle Shell en la carpeta del proyecto. |
| **Claude** | Una terminal con Claude Code. |
| **+** | Una terminal de PowerShell. |

### Otras piezas

| Pieza | Qué hace | Cómo se abre |
|---|---|---|
| **Tarjetas de agentes** | Una tarjeta por proyecto (rosa + nombre + «N terminales» + estado) y **una fila por terminal**, agrupadas por pestaña: icono del programa (bigote de Gentle Shell, Claude) + nombre de la pestaña + `⎇` rama/worktree + estado. Las carpetas de worktrees (`<Proyecto>\main`, `<Proyecto>\qa`) cuentan como un proyecto. La rosa refleja el estado también con subagentes o jobs y conserva su pulso; lo demás es punto estático + palabra. | Barra lateral |
| **API** | Detecta los endpoints del código (Express, Hono, Postman) y trae un probador con `Código` y `Formatos`. Ventana flotante centrada. | Pie del panel · `Ctrl+Shift+R` |
| **SQL** | Funciones, procedimientos, vistas y triggers: dónde se usan, su definición y la llamada lista para copiar. **Nunca se conecta a una base de datos.** Ventana flotante centrada. | Pie del panel · `Ctrl+Shift+Q` |
| **Skills** | Busca, lee y copia las skills de tu equipo, separadas en `Globales` y `Proyecto`. | Pie del panel · `Ctrl+Shift+S` |
| **Documentos** | Los `.md` y el código se abren dentro de Herdr, en un visor de terminal (`flujo/ver`), nunca en otra app. | Clic en un documento |
| **Ajustes de tamaño** | Zoom de la app, tamaño de la terminal e interfaz por separado. Ver [docs/AJUSTES.md](docs/AJUSTES.md). | `Ctrl+Shift+J` · paleta |
| **Fuente** | Toda la app (terminal y paneles) usa **JetBrains Mono**; `instalar.ps1 -Fuente` la instala para tu usuario. | Automático |
| **Normalizador de logs** | `flujo-server` entrega los logs de cualquier servidor en un formato canónico y la skill `estandar-logs` lo aplica al logger del proyecto. | Automático |
| **Métricas** | Guarda muestras de tu sesión (tiempo, costo, esperas) y calcula informes por tarea. Local: nunca se exporta. | `flujo/metricas/informe.mjs` |
| **Temas** | `crimson-dark`, `funky-dark`, `funky-darker`, `atom-one-dark`, `gentle-shell-dark`, `gentle-shell-light`. | Ajustes de Herdr |

Guía completa y dónde vive cada dato: [herdr-app/flujo/LEEME.md](herdr-app/flujo/LEEME.md).

## 🧩 Proyecto, equipo y skills

### Proyecto: monorepo o repos separados

- **Monorepo** (un repo con `backend/` y `frontend/`): se detecta solo. Cada carpeta con su propio manifiesto (`package.json`, `.csproj`, `pom.xml`, `go.mod`…) es un **componente**; su rol (backend / frontend) sale de sus tecnologías y, si no se sabe, es `otro`.
- **Repos separados** (uno para el backend y otro para el frontend): pon un `herdr-proyecto.json` en la raíz de **uno** de los repos y lista los demás con rutas relativas:

```json
{ "nombre": "Cursos", "repos": ["../cursos-backend", "../cursos-frontend"] }
```

Los paneles juntan esos repos como **un solo proyecto**. Si el archivo está mal escrito, el panel lo avisa y sigue con el repo solo.

### Paquete de equipo

Una carpeta (o repositorio **privado**) de tu empresa con reglas, skills y el perfil de modelos «Flujo». Una persona nueva lo instala todo con un comando: `.\instalar.ps1 -Equipo <carpeta o URL git>`; para actualizar, `-ActualizarEquipo`. El producto público solo trae la plantilla **vacía**. Detalle: [docs/EQUIPO.md](docs/EQUIPO.md).

### Skills

| Skill | Para qué | Cómo llega |
|---|---|---|
| `estandar-logs` | Estandariza el logger central de un proyecto. | `-Skills` · paquete Pi |
| `auditar-pruebas` | Audita tu estrategia de pruebas (acoplamiento, mocks, TypeScript, Vitest, test-first) y propone un «Antes / Después». La invoca el botón `Auditar pruebas`. | `-Skills` · paquete Pi |
| `auditor` · `revisor` · `tester` | Los agentes de la pestaña Auditorías; dejan sus informes en `agentes/auditorias/`. | `-Skills` · paquete de equipo (`skills/`) |
| `formato-odd` | Escribe y convierte documentos al formato ODD canónico ([docs/FORMATO-ODD.md](docs/FORMATO-ODD.md)). | `-Skills` |

## 🧭 Uso

1. Abre Herdr en tu proyecto y pulsa el **bigote** de la barra de pestañas: se abre tu sesión de Gentle Shell.
2. Trabaja con ella. El panel derecho la sigue: subagentes y jobs en `Workers` (`Ver todos` para verlos juntos), tareas en `Todos`, archivos, PRs e issues en `Cambios`.
3. Los servidores que levantas con `flujo-server.ps1` o que tu sesión arranca como job salen en `Servidores`, con sus logs.
4. Para auditar, revisar o probar, abre `Auditorías` y lanza `Auditor`, `Revisor` o `Tester`: cada uno corre en su propia sesión de Gentle Shell.

## ⌨️ Atajos

Todos viven en la sección `layout:herdr-funky-es` de `keys.json` (cámbialos ahí).

| Atajo | Acción |
|---|---|
| `Ctrl+Shift+1` … `8` (`Cmd+Alt+1` … `8`) | Pestañas del panel: Cambios, Workers, Todos, Auditorías, Servidores, Proyecto, Notas, Core |
| `Ctrl+Shift+M` | Notas (abre o vuelve de la pestaña Notas) |
| `Ctrl+Shift+J` | Ajustes de tamaño ([docs/AJUSTES.md](docs/AJUSTES.md)) |
| `Ctrl+Shift+S` | Skills (buscar, leer, copiar) |
| `Ctrl+Shift+R` | API: endpoints y probador |
| `Ctrl+Shift+Q` | SQL: objetos y llamadas |
| `Ctrl+Shift+G` | Logs del proyecto en una ventana flotante (sin pestaña nueva) |
| Paleta → `Ver todos` | Jobs y workers de tu sesión en columnas (`es-inspector.ver-todos`; sin tecla) |
| `Cmd+K` · `Cmd+J` · `Cmd+.` | Paleta · mostrar/ocultar estado · detener |
| `Ctrl+Shift+L` | Cambiar de layout (de Herdr) |

Al actualizar desde la 1.1.0 se retiran las teclas antiguas `Ctrl+Shift+A` y `Ctrl+Shift+Y` (las que puso el instalador), y `Ctrl+Shift+7` / `8` pasan a Notas / Core (la pestaña Docs y Reglas se retiró).

## ⚠️ Límites conocidos

- **`RDD ✓` es aproximado.** Se enlaza por tiempo (de 60 s antes a 10 min después) con los registros de revisión: indica «probablemente revisado», no lo prueba.
- **`Ver salida` de un subagente** no abre una terminal de Herdr: abre una ventana flotante con la salida de su sesión.
- **El progreso de un job es indeterminado**: se muestra el tiempo, no un porcentaje.
- **`Cambios` es de solo lectura por decisión**: no hace stage, commit ni amend (usa tu sesión o tu cliente de git). `PRs` e `Issues` necesitan `gh` con sesión iniciada.
- **Las ventanas flotantes se cierran con ✕**: Herdr no permite cerrarlas con `Esc`.
- **Por worker, `Cambios` es exacto solo con worktrees**; en un mismo árbol los archivos no se pueden atribuir a un worker.
- **En `Todos`**, si una tarea aparece en el documento y en la sesión, manda el estado del documento.
- **Gentle Shell no permite elegir perfil al arrancar**: el perfil «Flujo» se activa con `/gentle:profiles`.

## 🔐 De dónde salen los datos y credenciales

Cada panel tiene un **ⓘ Origen de los datos** con el detalle. Resumen:

| Panel | De dónde lee | Qué guarda y dónde | Credenciales |
|---|---|---|---|
| Servidores y Logs | La salida de las terminales de `flujo-server` (vía Herdr) y los archivos de log que **tú** abres, en solo lectura | Solo las rutas de los archivos, por proyecto | No hay red. No lee `.env*` |
| API | El código fuente del backend; el probador envía HTTP a la URL base | URL base y encabezados **sin** `Authorization` | El token lo escribes tú y vive solo en memoria |
| SQL | Archivos `.sql` y el código que los usa | Nada | No se conecta a ninguna base de datos; el `psql` lo manejas tú |
| Skills | Archivos de skills bajo tu carpeta de usuario | Nada | Omite `.env` y secretos |
| Proyecto | Los manifiestos del proyecto (`package.json` y lockfiles, Python, .NET, Java, Go, PHP); el registro público de npm (solo nombres de paquetes) | Caché del registro (6 h) | Nunca envía tokens |
| Cumplimiento (en Todos) | Comprueba si existen `README.md`, `AGENTS.md`, `openspec/` y, si lo configuras, el bundle OKF (solo lectura) | Nada | No hay red. No lee `.env*` ni credenciales |
| Cambios | Comandos `git` de **lectura** sobre los repos del proyecto y los que tocó tu sesión | Nada | Nunca escribe en git; no lee `.env*` |
| PRs e Issues | `gh` (lectura) sobre los repos de GitHub del proyecto | Caché en memoria (120 s) | Usa **tu** sesión de `gh`; el panel nunca lee tokens |
| Servidores de jobs | Los puertos en escucha de los jobs de tu sesión y su `job-N.log` (solo lectura, últimos 256 KiB) | Nada | No lee `.env*` |
| Core | La API local de Engram (`127.0.0.1:7437`: estado, versión y `/stats` del proyecto) y las versiones y estado de `gga`, el skill registry, `gentle-ai` y `gentle-shell` | Nada; solo `Refrescar registry` reescribe el registro de skills (`gentle-ai skill-registry refresh`) | De la respuesta de Engram solo se guardan estado y versión |
| Sesión (Workers, Todos) | La instantánea de Gentle Shell y el final del registro de la sesión, en solo lectura | Muestras de métricas en `flujo/metricas/datos` (nunca se exportan) | Usa **tu** inicio de sesión; el panel nunca lee credenciales |

Regla general: **nada de esto lee `.env*`, `auth.json` ni secretos**, y nada sale de tu equipo salvo lo que indica la tabla.

## 🪟 Diseño simétrico y cómo restablecerlo

Los encabezados miden lo mismo (**42 px**: la marca de la barra lateral, la barra de pestañas y la franja del panel); la barra lateral y la columna derecha empiezan en 300 px. La columna derecha es el panel de las 8 pestañas (las notas son una de ellas). Todos los marcos son **cuadrados** y simétricos, como Gentle Shell en la terminal; solo la rosa conserva su marco redondeado.

Herdr recuerda tus anchos y el panel que muestra la columna derecha en `layouts/.state/herdr-funky-es.json`, y eso gana sobre el layout. Tras actualizar, si ves tamaños viejos o algo que no está donde dice esta guía, restablece el layout (el archivo anterior queda como `herdr-funky-es.json.old-<hora>`):

```powershell
herdr-app do layout.reset --name herdr-funky-es
```

O, con Herdr cerrado, mueve o borra `layouts\.state\herdr-funky-es.json`.

## 🪪 Identidad de proyecto

Cada proyecto se identifica por `<carpeta>-<hash8>` (carpeta en minúsculas, máx. 20 caracteres, y 8 hex de la ruta normalizada; p. ej. `main-150a1e94` para `C:\A\main`), así `A\main` y `B\main` nunca comparten sesiones, API, logs, notas ni servidores. Los archivos con el nombre antiguo se adoptan una vez: el original queda como `<nombre>.bak`. Detalle en [herdr-app/flujo/LEEME.md](herdr-app/flujo/LEEME.md).

## 🧠 Perfil «Flujo» de Gentle Shell

El perfil **«Flujo»** (en el paquete de equipo, `perfil-gentle.json`) fija los modelos de tu sesión y de sus subagentes: agente principal `claude-opus-5-5` `high`; subagentes en Sonnet o Haiku según su rol. Gentle Shell **no permite elegir perfil al arrancar**: se activa con **`/gentle:profiles`** → `Flujo` → `Use in this session`, como perfil por omisión (`Make default`) o fijado en el repositorio (`Use in this repo`). El instalador de equipo solo **añade** el perfil: no cambia el activo ni pisa uno tuyo con el mismo nombre sin `-Forzar`.

## 🧳 Llevar mi espacio a otro equipo

El producto no trae rutas, reglas de empresa, notas ni ajustes personales. Mi espacio de trabajo —configuración de Herdr, reglas, skills propias (revisadas), temas y la lista de skills de terceros— vive en la carpeta [`perfil/`](perfil/) de este mismo repositorio, que es **pública y genérica**: no lleva nombres de empresa ni de proyectos, ni skills confidenciales. Se aplica **encima** del producto con un solo comando, desde la carpeta del repositorio clonado:

```powershell
.\instalar.ps1 -Perfil .\perfil -Proyectos D:\proyectos
```

`-Perfil` acepta una carpeta de perfil (como `perfil\`) o un `.zip` con ella. `-Proyectos` es la carpeta donde clonarás tus proyectos en el equipo nuevo.

- Las rutas del perfil son variables (`%USERPROFILE%`, `{{PROYECTOS}}`, `{{HERDR_HOME}}`) y se **traducen** al equipo nuevo.
- Instala las skills propias en `~\.claude\skills` y `~\.agents\skills` (con respaldo de lo que ya tenías) y aplica el tema de Herdr y de Gentle Shell (solo la clave `theme`).
- Las skills de **terceros** no se copian: el instalador imprime la lista con su origen y cómo reinstalarlas; con `-InstalarTerceros` ejecuta esos comandos (solo `npx`, `claude` y `git`).
- Las skills de una empresa **no viajan** en `perfil/`: se reinstalan en el equipo propio desde una fuente privada (ver [docs/PERFIL.md](docs/PERFIL.md)).
- **Las notas nunca viajan** (son de cada equipo), ni credenciales, sesiones, cachés o telemetría.
- Todo se respalda y `desinstalar.ps1` lo deshace.

Formato, revisión de sensibilidad de las skills y reglas de seguridad: [docs/PERFIL.md](docs/PERFIL.md). Si clonas este producto para ti, **no apliques mi perfil**: úsalo como ejemplo y haz el tuyo.

> **`local/` es privado.** La carpeta `local/` del repositorio (capturas de pantalla, evidencia de QA, apuntes de este equipo) está en `.gitignore`: **nunca se versiona ni se publica**. El flujo de trabajo del autor (editar aquí → `scripts\revisar-fugas.ps1` → `sincronizar.ps1` → commit) está en [docs/DESARROLLO.md](docs/DESARROLLO.md).

## 🧹 Desinstalar

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\desinstalar.ps1
```

Restaura lo que reemplazó, borra solo lo que instaló y quita solo las teclas que añadió. Lo que cambiaste a mano después de instalar se conserva (usa `-Forzar` para quitarlo también).

## ✅ Requisitos

| Requisito | Detalle |
|---|---|
| Sistema | **Solo Windows**: Windows 10/11 con Windows PowerShell 5.1 |
| Herdr | App de escritorio **0.1.15** (probado). Debe haberse abierto una vez |
| Gentle Shell | **5.1.0** (gentle-pi) para el botón del bigote y las tarjetas |
| Claude Code | Opcional, para el botón de Claude |
| Node.js | En el `PATH`: lo usan los escáneres (API, SQL, dependencias) y las pruebas |
| Git | Para `Cambios`, la identidad de proyecto y el paquete de equipo por URL |
| GitHub CLI (`gh`) | Opcional, para las subpestañas `PRs` e `Issues` de `Cambios` |
| JetBrains Mono | La fuente de toda la app: `instalar.ps1 -Fuente` la instala para tu usuario |

## 🔄 Compatibilidad

| Componente | Versión probada |
|---|---|
| Herdr app | 0.1.15 |
| gpui-shell | 0.7.1 |
| Gentle Shell (gentle-pi) | 5.1.0 |

Otras versiones pueden funcionar, pero no están probadas. Los mods usan las API de mods de Herdr; si Herdr cambia esa API, algún panel puede necesitar ajustes.

## 🧪 Pruebas

Desde la carpeta de Herdr (o desde `herdr-app\` en este repositorio):

```powershell
node --test flujo/tests/ajustes/ flujo/tests/api/ flujo/tests/auditorias/ flujo/tests/cambios/ flujo/tests/cards/ flujo/tests/core/ flujo/tests/github/ flujo/tests/inspector/ flujo/tests/logs/
node --test flujo/tests/metricas/ flujo/tests/notas/ flujo/tests/odd/ flujo/tests/origen/ flujo/tests/panel/ flujo/tests/project/ flujo/tests/proyecto/ flujo/tests/ver/
node --test flujo/tests/servers/ flujo/tests/skills/ flujo/tests/sql/ flujo/tests/tabs/ flujo/tests/trabajo/ flujo/tests/ui/
node --test flujo/lognorm/tests/
powershell -NoProfile -ExecutionPolicy Bypass -File flujo\tests\server\flujo-server.tests.ps1   # necesita Herdr en marcha
powershell -NoProfile -ExecutionPolicy Bypass -File tests\instalar.tests.ps1      # instalador, en carpetas temporales
powershell -NoProfile -ExecutionPolicy Bypass -File tests\sincronizar.tests.ps1   # sincronizar.ps1, en una carpeta temporal
```

`flujo-server` necesita Herdr en marcha (usa su `hc` real). Las pruebas que necesitan proyectos reales no se incluyen. Por carpeta: `cambios` (árbol, grafo, marcas RDD), `github` (PRs e Issues), `trabajo` (Workers, Ver todos y Todos), `auditorias` (agentes y ejecuciones), `proyecto` y `project` (monorepo, repos separados, grupos de worktrees, caché de la vista), `core` (pestaña Core), `odd` y `ver` (formato ODD y visor), `metricas` (muestras e informes), `tabs` (botones, lanzamiento y ventanas), `servers` (Servidores, jobs y publicador de logs) y `ui` (franja, iconos, copias de `tokens.js`).

## 🖼️ Galería

<p align="center"><img src="docs/media/banner-rosa.jpg" alt="WalteriON · para Gentle Shell (versión rosa)" width="100%"></p>

## 🙏 Créditos

Este proyecto se apoya en el trabajo de otras personas. Los detalles y licencias completas están en [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

| Pieza | Origen | Licencia |
|---|---|---|
| Mods `es-*` (derivados de los mods que trae Herdr) y `atom-one-dark` | [Herdr](https://github.com/herdrdev/herdr-app) | Apache-2.0 |
| Mods `es-*` y temas `gentle-shell-*` (derivados de los `gentle-*`) | [Gentle Shell](https://github.com/Gentleman-Programming/gentle-shell) | MIT |
| `flujo-agent-cards` | Fork de [Gentle Agent Cards](https://github.com/Pacoaldev/gentle-agent-cards) © 2026 Paco Lopez Alarte | MIT |
| Temas `funky-dark` y `funky-darker` | Paleta de [Funky Theme TUI](https://github.com/MaxGB23/funky-theme-tui) © 2026 MaxGB23 | MIT |
| Visor de logs | Ideas y formato de [LogScope](https://github.com/killo3967/LogScope) | MIT |
| Cumplimiento OpenSpec | [OpenSpec](https://github.com/Fission-AI/OpenSpec) y las plantillas de [CodelyTV/agent-harness](https://github.com/CodelyTV/agent-harness) (referencia; se instalan con `npx degit`, no se copian) | MIT |
| Notas | Ideas de [NoteFlow](https://github.com/yagoid/noteflow) (**sin copiar código**, es GPL-3.0) | — |
| Iconos | Lucide (ISC), LobeHub (MIT), Simple Icons (CC0) | ver avisos |

## ™ Aviso de marca

**Gentle Shell™ y su logo pertenecen a Alan Buscaglia; este proyecto es compatible pero no oficial ni respaldado.** Claude, Claude Code y su logo son marcas de Anthropic; Pi y Herdr son de sus respectivos autores. Los logos se usan solo para identificar el programa que abre cada botón. Ninguna licencia de este repositorio concede derechos sobre esas marcas. Este proyecto usa un nombre propio («WalteriON · para Gentle Shell»): las referencias a Gentle AI y Gentle Shell son solo nominativas («compatible con»). La insignia *Built with Gentle-AI* del pie de página es la que ofrece el proyecto Gentle AI; no implica respaldo.

## 📄 Licencia

[MIT](LICENSE) © 2026 walterbzl. Los componentes de terceros conservan sus licencias (ver [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)).

---

<div align="center">

**Siguiente paso:** [instala](#-instalación-en-un-paso), abre el layout `herdr-funky-es` y pulsa el bigote en uno de tus proyectos.

</div>

<p align="center"><a href="https://github.com/Gentleman-Programming/gentle-ai"><img width="220" src="https://raw.githubusercontent.com/Gentleman-Programming/gentle-ai/main/docs/assets/brand/built-with-gentle-ai.png" alt="Built with Gentle-AI" /></a></p>
