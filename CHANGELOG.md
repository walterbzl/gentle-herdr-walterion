# Changelog

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/). Versionado [SemVer](https://semver.org/lang/es/).

## [Sin publicar]

## [1.2.0] — 2026-12-01

Herdr gira ahora en torno a **una sola sesión de Gentle Shell por proyecto** (sin flujo de varias terminales): el panel lateral la sigue a ella primero y al proyecto después, todo en JetBrains Mono, con bordes cuadrados y sin animaciones continuas salvo la rosa.

### Añadido

- **Panel lateral de 8 pestañas**: `Cambios` · `Workers` · `Todos` · `Auditorías` · `Servidores` · `Proyecto` | `Notas` · `Core` (`Ctrl+Shift+1` … `8`, `Cmd+Alt+1` … `8`). Cada pestaña de la franja lleva **icono arriba y nombre abajo** (siempre), repartidas a lo ancho, con su contador junto al nombre en tono aviso/info. Cada cabecera dice `<Pestaña> · <Proyecto>` con ↻.
- **`Cambios`**: árbol por repositorio y worktree, **grafo de commits dibujado** (carriles), botones de rama alineados en la cabecera y marca **RDD ✓** (aproximada). Subpestañas **`Cambios n | PRs n | Issues n`**: los pull requests y issues de GitHub de los repos del proyecto (con la cuenta activa de `gh`, solo lectura, caché de 120 s).
- **`Workers`**: `JOBS`, `AGENTES`, `ACTIVIDAD` (Read, Grep, Edit, `linear get_issue`, «task · N subagentes en paralelo») y `FINALIZADOS` de tu sesión. `Ver salida` abre la salida de un job (o de un subagente) en una ventana flotante con aspecto de terminal; **`Ver todos`** (también en la paleta: `es-inspector.ver-todos`) abre una ventana centrada con una fila de columnas por job y otra por worker, cada una con el estilo de texto y código de Gentle Shell (cabecera atenuada, `Thinking`, `Tool · nombre · estado`, `Output` en mono, logs con color por nivel).
- **`Todos`**: documentos ODD (formato canónico: [docs/FORMATO-ODD.md](docs/FORMATO-ODD.md)) y todos vivos de la sesión con filtros pendientes · en curso · terminadas, chip `OpenSpec`, `ODD` y la lista `CODELY MÍNIMO`. Solo los documentos de **tu** sesión (los de otra sesión ya no se cuelan).
- **`Auditorías`**: subpestañas `Auditor` · `Revisor` · `Tester`; cada agente se lanza en una sesión nueva de Gentle Shell con su prompt y sus `Ejecuciones` | `Correcciones` muestran estado en vivo y enlace al informe. Skills `auditor`, `revisor` y `tester` (con `-Skills`).
- **`Servidores`**: los servidores de `flujo-server.ps1` **y los que tu sesión levanta como job** (`bash_background`): tarjeta con chip del job, `Copiar URL`, `Ver salida` y `Detener`. El visor `LOGS` (`Todos · BE · FE`, niveles, fecha y cola) lee también la salida de esos jobs (`job-N.log`, últimos 256 KiB), y la cabecera nombra el proyecto, no el worktree. `Expandir` (y `Ctrl+Shift+G`) abre los logs en una **ventana flotante** centrada, sin pestaña nueva ni cambio de foco.
- **`Proyecto`**: por componente (monorepo o repos separados con `herdr-proyecto.json`), tecnologías, dependencias y skills sugeridas. La última vista se guarda por proyecto: al volver se pinta al instante (con «actualizado hace …») y el registro de npm solo se consulta si cambian los manifiestos o pasan 6 h.
- **`Core`** (`Ctrl+Shift+8`): solo los datos importantes de Engram (observaciones del proyecto), GGA, skill registry, Gentle AI y Gentle Shell.
- **Notas** como pestaña del panel (`Ctrl+Shift+7`; `Ctrl+Shift+M` sigue funcionando). Nunca se exportan.
- **Tarjetas de agentes por proyecto**: una tarjeta por proyecto (rosa + nombre + «N terminales» + estado) y **una fila por terminal**, agrupadas por pestaña: icono del programa (bigote de Gentle Shell, Claude, pi) + nombre de la pestaña + `⎇` rama/worktree + estado. Un clic enfoca esa terminal.
- **Grupos de worktrees**: una carpeta con dos o más clones o worktrees (`<Proyecto>\main`, `<Proyecto>\qa`) es un solo proyecto; la sesión de un worktree se atribuye a su proyecto.
- **Seguimiento centrado en la sesión**: el panel sigue a la sesión enfocada (su feed, sus todos, los documentos ODD que usa y los repos que tocó), también cuando su carpeta es la de usuario.
- **Ventanas de herramientas**: `SQL`, `API`, `Skills` y `Ajustes` se abren como ventanas flotantes **centradas** (botones al pie del panel); los documentos se abren dentro de Herdr con un visor de Markdown y código en terminal (`flujo/ver`), nunca en otra app.
- **Instalador**: `-Fuente` instala **JetBrains Mono** para tu usuario (sin admin; desde `-FuenteOrigen` o la descarga oficial) y pone `font_family` en el `settings.json` de Herdr; sin `-Fuente` solo comprueba y avisa. `-Lanzador` escribe el `gentle-shell.cmd` de WindowsApps que abre el Gentle Shell empaquetado y pone `PI_OFFLINE=1` si no lo defines (unos 14 s menos al arrancar). `desinstalar.ps1` deshace ambos.
- **Paquete de equipo**: `instalar.ps1 -Equipo <carpeta o URL git>` y `-ActualizarEquipo` (reglas, skills y perfil «Flujo» de Gentle Shell); plantilla vacía en `equipo-plantilla/` y guía `docs/EQUIPO.md`.
- **Skills**: `auditar-pruebas`, `auditor`, `revisor`, `tester` y `formato-odd` (con `-Skills`).
- **Barra de pestañas**: botones del bigote (sesión de Gentle Shell) y de Claude; `+` abre PowerShell.
- **Métricas** de la sesión (`flujo/metricas`): muestras con `mode: una-terminal` e informes por tarea.

### Cambiado

- **Una sola fuente**: toda la app (terminal y mods) usa **JetBrains Mono**; los iconos de glifo siguen en Segoe UI Symbol.
- **Bordes cuadrados** y simétricos en marcos, pestañas, ventanas y la fila del proyecto seleccionado (la rosa conserva su marco redondeado).
- **Velocidad al estilo de Gentle Shell Desktop**: nada se anima en bucle mientras un agente trabaja (la píldora `Working…`, el spinner de subagente y el punto del carril son ahora punto estático + palabra; **la rosa conserva su pulso**). El panel solo dibuja en `render()` (el trabajo se hace al cambiar los datos), sin temporizadores fijos en notas, publicador y ajustes, y `setShared` solo cuando algo cambia. Listas largas con `Ver más (n)`; el visor de logs guarda 100 filas.
- **Pulido visual**: escala tipográfica cerrada (10.5 / 11 / 12 / 12.5 / 13), contadores en tono aviso/info, estados vacíos y de error como título + nota (con `Reintentar`), avisos de 2 s y 5 s, textos de la paleta y de Agentes en español («Agentes · N activos»).
- La rosa de Gentle Shell deriva su estado del feed de la sesión: trabaja si hay turno, subagente o job en marcha; bloqueado manda; 4 s de calma.
- `Cumplimiento` pasa a `Todos`, `Logs` a `Servidores`, `Trabajo` y `Tareas` a `Workers` y `Todos`; `Proyecto` es su propia pestaña. Los ids antiguos abren la pestaña que corresponde.
- La sesión de Gentle Shell se abre con el `gentle-shell.cmd` de `%LOCALAPPDATA%\gentle-shell\bin` en la carpeta del proyecto.
- Con el proveedor `claude-bridge`, el medidor de uso del plan explica que el dato llega con la próxima respuesta de Claude (vía claude-bridge) en vez de quedar vacío.
- El respaldo de `profiles.json` de Gentle Shell es nuevo en cada instalación de equipo (`profiles.json.bak-before-gu7-<fecha>`) y al desinstalar se quita el perfil por nombre.

### Quitado

- **El flujo de 3 terminales** (ORQUESTADOR + AGENTE_BE_SQL + AGENTE_FE): botones *Flujo Gentle* y *Flujo Claude*, `flujo-start`, `flujo-msg` (buzón y ACK), prompts y reglas del flujo, tarjetas agrupadas ORQ / BE / FE y el diálogo de inicio. Al actualizar se retiran sus archivos y las teclas `Ctrl+Shift+A` / `Ctrl+Shift+Y`. Una copia queda solo en tu carpeta local `respaldos/flujo-3-terminales/`, no en este repositorio.
- La pestaña **`Docs y Reglas`** (por ahora no aportaba): `Notas` pasa a `Ctrl+Shift+7` y `Core` ocupa `Ctrl+Shift+8`.
- El botón **`Abrir en lazygit`** de `Cambios` (y su enlace de stashes); `Ver diferencias` sigue.
- Las animaciones en bucle de las tarjetas (`.frames` de la píldora, `.spin` del subagente, `.loop` del carril).
- La pre-aprobación de `flujo-server.ps1 *` y `flujo-msg.ps1 *` de Claude Code.

### Corregido

- Las rosas de las tarjetas no reflejaban bien el estado cuando había subagentes o jobs en segundo plano.
- Un proyecto cuya sesión vive en un worktree llamado `main` ya no aparece como «main»: el panel y la tarjeta muestran el proyecto.
- `Servidores`: el FE ya no dice «sin salida» ni el BE «0» mientras se lee un log grande (cada fuente se actualiza sola); los logs de vite, prisma y servidores sencillos se leen con nivel y hora.
- `Ver todos` se abre centrado y cabe en la ventana de Herdr; nunca se abre vacío. `Ver salida` cierra su terminal `less` al cerrar la ventana (ya no quedan terminales sueltas).
- `Todos` ya no muestra `~~` ni píldoras vacías; `Cambios` cuenta sus archivos aunque la pestaña no esté visible; `Notas` con 0 no pinta un contador rojo; las filas de commit recortan bien el mensaje.
- `SQL` avisa mientras carga, `API` nombra cada subpestaña por su grupo y `Skills` abre arriba de la lista.
- `Servidores` ya no se interrumpe al analizar un log enorme: la búsqueda de la URL está acotada y en caché.
- Actualizar: las teclas antiguas del instalador se retiran; `profiles.json` ya no reutiliza un respaldo viejo; el paquete de equipo se valida en una copia temporal antes de aplicarse; las URL con usuario (Azure `https://org@host`) se aceptan y las que llevan token se rechazan.

### Límites conocidos

- `RDD ✓` es aproximado (de 60 s antes a 10 min después). El progreso de un job es indeterminado. `Cambios` es de solo lectura y por worker solo es exacto con worktrees. En `Todos`, el estado del documento gana al de la sesión. `PRs` e `Issues` necesitan `gh` con sesión iniciada. Herdr no permite cerrar con `Esc` las ventanas flotantes (usa ✕). La fuente nueva se ve tras reiniciar Herdr.

## [1.1.0] — 2026-11-29

### Añadido

- **El inspector captura todo el flujo**: en una pestaña de flujo (2 o más agentes ORQUESTADOR / AGENTE_BE_SQL / AGENTE_FE), `Cambios` muestra los datos de los tres agentes a la vez, cada elemento con su etiqueta `ORQ` / `BE` / `FE`, más una fila de filtros `Todos · ORQ · BE · FE`. Fuera de un flujo muestra la sesión de la pestaña enfocada (una pestaña sin sesión dice «Sin sesión en esta pestaña», nunca la de otro proyecto). Reutiliza las mismas instantáneas (sin lecturas ni temporizadores nuevos).
- **Rediseño del inspector (6 + 1 pestañas, simetría)**: `Cambios`, `Trabajo`, `Tareas`, `Cumplimiento`, `Logs`, `Proyecto` y `Notas` en una franja calmada de **42 px** (la misma altura que la marca de la barra lateral y la barra de pestañas): una pestaña inactiva es su icono con un contador neutro y la activa muestra su nombre. `Trabajo` es el árbol de trabajo (ORQUESTADOR → AGENTE_BE_SQL / AGENTE_FE) con los bloques del panel de Gentle Shell de cada agente; `Tareas` lista los documentos ODD con sus `T#` y las tareas vivas; `Cumplimiento` audita OpenSpec, ODD, RDD, el estándar de Gentle Shell y las reglas locales de tu organización, con la acción exacta de cada fallo para copiar. Los ids antiguos (`auditor`, `agentes`, `trabajos`, `revision`) abren la pestaña que corresponde.
- **`Notas` es la quinta pestaña del inspector**: la columna derecha es ahora una pila (`panel-views`) de inspector y notas, y la franja `NOTAS` del borde derecho de la ventana desapareció. `Ctrl+Shift+M` sigue mostrándolas y el `‹` de su cabecera vuelve al inspector. Las notas siguen siendo por proyecto y nunca se exportan.
- **Barra `Servidores`** en la pestaña `Logs`: una tarjeta igual para BE y FE (estado, puerto, `Copiar URL`, `Ver`, `Detener`, `Reiniciar`) y el botón `Ver todos` que muestra los logs de BE y FE juntos. `Copiar URL` copia la URL del servidor (por ejemplo la del FE). El puerto se toma de la última línea de escucha del log.
- **Botones de icono** `SQL`, `API` y `Skills` en la fila de la marca de la barra lateral (sin texto; el cursor muestra el nombre y el atajo). Sin la fila de herramientas.
- **Diseño simétrico**: encabezados de 42 px, barra lateral y columna derecha de 300 px, ORQUESTADOR arriba y BE | FE debajo; sin bloque de servidores de 0 px (su publicador de logs `flujo.logs` vive ahora en `es-inspector`; solo lee mientras alguien lo muestra y publica las últimas 50 líneas). Herdr recuerda tus anchos en `layouts/.state/herdr-funky-es.json`: para ver el diseño nuevo tras actualizar, `herdr-app do layout.reset --name herdr-funky-es` (ver `docs/INSTALACION.md`).
- **Detector único de manifiestos** en `Proyecto`: npm (con las versiones de sus lockfiles), Python, .NET, Java, Go y PHP, hasta 5 niveles, en `main/` y `.worktrees/`.
- **Identidad de proyecto** `<carpeta>-<hash8>` para sesiones, API, logs, notas, servidores externos y nombres de terminales de servidor, con migración automática de los archivos antiguos (el original queda como `.bak`): dos proyectos con la misma carpeta final ya no comparten datos, y `flujo-server` rechaza terminales de otra raíz.
- **Ajustes de tamaño** (`flujo-ajustes`): ventana con zoom de la app, tamaño de la terminal e interfaz por separado, atajo **`Ctrl+Shift+J`** (ver `docs/AJUSTES.md`).
- **Atajos del inspector**: `Ctrl+Shift+1` … `6` (`Cmd+Alt+1` … `6`) para Cambios, Trabajo, Tareas, Cumplimiento, Logs y Proyecto; `Ctrl+Shift+M` sigue abriendo Notas.
- **Perfil «Flujo» de Gentle Shell** (orquestador `claude-opus-5-5` `high`, modo orgánico; BE y FE `claude-sonnet-5-5` `high`; subagentes permitidos): se elige por terminal con `/gentle:profiles`. Los lanzamientos fijan el modelo; Gentle Shell no admite elegir el perfil al arrancar.
- **Pruebas nuevas**: carpetas `ajustes`, `inspector`, `servers` y `ui` (incluye que todas las copias de `tokens.js` sean idénticas) y `flujo\tests\msg\flujo-msg.tests.ps1`.
- **Listo para Gentle Hub**: README con la insignia *Built with Gentle-AI*, el aviso «Solo Windows (PowerShell 5.1)», el aviso «proyecto no oficial, no afiliado a Gentle AI / Gentle Shell; compatible con Gentle Shell y Herdr» y un resumen en inglés; `docs/HUB.md` con los topics (`gentle-shell-package`, `gentle-shell-extension`, `gentle-shell-theme`, `herdr`, `pi-package`), la descripción sugerida y la política de marca.
- **Paquete Pi** (`package.json`, clave `pi`): `gentle-shell install git:github.com/walterbzl/gentle-herdr-walterion` instala solo el tema `crimson-dark` (`pi/themes/`) y la skill `estandar-logs` (`skills/`), sin mods de Herdr ni extensiones. El exportador comprueba que el manifiesto coincide con este changelog y que las rutas declaradas existen.
- La interfaz muestra la marca **«WalteriON · para Gentle Shell»** (antes «Gentle Shell - WalteriON»).
- **Perfil en su propio repositorio**: el README del perfil acredita los temas `funky-dark-prototype` y `funky-darker-prototype` (MaxGB23, MIT) y lleva su propio `LICENSE` MIT © walterbzl.
- **Llevar mi espacio a otro equipo**: `instalar.ps1 -Perfil` aplica un perfil personal que vive en **su propio repositorio** (`gentle-herdr-walterion-perfil`; carpeta, `.zip` o el `.zip` de GitHub). Traduce las variables `%USERPROFILE%`, `{{PROYECTOS}}` y `{{HERDR_HOME}}`, instala las skills propias y de empresa en `~\.claude\skills` y `~\.agents\skills` (con respaldo), aplica el tema de Herdr y de Gentle Shell (solo la clave `theme` y sus temas) y lista las skills y plugins de terceros con su origen; `-InstalarTerceros` ejecuta su reinstalación (solo `npx`, `claude` y `git`). Opciones nuevas: `-Proyectos` (alias de `-RaizProyectos`) e `-InstalarTerceros`.

### Cambiado

- El bloque `Cumplimiento` salió de la pestaña `Proyecto` (que conserva `Stack`, `Skills sugeridas` y `Dependencias`) y ahora tiene su propia pestaña, `Cumplimiento`. El tamaño por omisión de la barra lateral pasa de 251 a 300 px y el de la columna derecha de 372 a 300 px.
- **Claude Code**: el flujo sigue pre-aprobando `flujo-server.ps1 *` y `flujo-msg.ps1 *` (cualquier argumento, sin pedir permiso). Es un **riesgo aceptado por el usuario** y está documentado en `herdr-app/flujo/LEEME.md`.
- Las notas del perfil **nunca** se aplican (antes se copiaban si faltaban): son personales de cada equipo.

### Corregido

- **Servidores de otro proyecto**: `flujo-server start -Port <n>` ya no registra como servidor externo del proyecto un puerto ocupado por un proceso de otro proyecto (por ejemplo, un `vite` de otro proyecto en el puerto 3003 aparecía como `SV FE` del proyecto actual). Ahora falla con `el puerto <n> lo ocupa otro proyecto (<Proyecto>), pid <pid>` y no anota nada; un proceso cuyas rutas no indican proyecto se sigue tratando como antes.
- El inspector mostraba solo la sesión enfocada: en un flujo de tres agentes los cambios, tareas, agentes, trabajos y revisiones de los otros dos no aparecían hasta enfocar su terminal.
- **Mensajería segura**: `flujo-msg` ya no escribe el aviso en una terminal que espera un permiso o una respuesta (solo deja el mensaje en el buzón).
- **Credenciales de la API**: se reconocen más cabeceras con secretos, el token se borra al cambiar de proyecto y no se guarda nada si la raíz no coincide; `shared.json` ya no guarda líneas de log ni claves de depuración.
- El visor de logs ya no sondea todos los archivos a la vez (solo el activo con frecuencia) y el inspector solo lee los servidores mientras se muestran.
- Al traducir rutas de un perfil, una lista JSON de un solo elemento ya no se convertía en cadena.
- **Una instalación interrumpida ya no pierde tus originales**: el manifiesto se guarda antes de reemplazar cada archivo tuyo y al salir (también si falla una escritura); los archivos que ya estaban idénticos también se anotan, así `desinstalar.ps1` los conoce.
- `desinstalar.ps1` ya no borra tus versiones editadas (`respaldoNNNN-editado.bak`): las mueve a `<Herdr>gentle-herdr-editados` y dice dónde quedaron.
- Actualizar: una tecla de `keys.json` que puso el instalador y cuya acción cambia en una versión nueva se actualiza (antes se avisaba «ya es tuya»); si la cambiaste tú, se respeta.
- Actualizar: los archivos que una versión anterior instalaba y la nueva ya no trae se quitan (si los habías editado, tu versión se guarda antes; si reemplazaron un archivo tuyo, vuelve el original).
- `-Perfil` con un `.zip` rechaza (antes de extraer) las entradas con `..` o con ruta absoluta (zip-slip).

## [1.0.0] — 2026-11-28

Primera versión pública. Probada con Herdr app 0.1.15, gpui-shell 0.7.1 y Gentle Shell (gentle-pi) 5.1.0.

### Añadido

- **Flujo de agentes**: botones *Flujo Gentle* y *Flujo Claude* que hacen `git pull`, detectan backend y frontend y abren ORQUESTADOR + BE + FE con tus reglas; confirmación previa, una sola pestaña de flujo por proyecto y mensajería entre agentes (nativa en Gentle Shell, buzón + aviso en Claude Code).
- **Servidores** (`flujo-server`): levanta, detiene y reinicia los servidores BE/FE, detecta los que ya corren fuera del flujo y normaliza sus logs al formato canónico.
- **Paneles por proyecto**: Servidores, Logs (inspector y vista completa tipo LogScope), API (detector + probador + `Código` + `Formatos`), SQL (nunca se conecta), Skills (`Globales` / `Proyecto`), Proyecto (stack, skills sugeridas, dependencias, cumplimiento) y Notas (columna lateral).
- **Tarjetas de agentes agrupadas** (`flujo-agent-cards`, fork de Gentle Agent Cards) con la rosa animada 10 s al cambiar de estado.
- **Layout** `herdr-funky-es` y temas `crimson-dark`, `funky-dark`, `funky-darker`, `atom-one-dark`, `gentle-shell-dark`, `gentle-shell-light`; tema `crimson-dark` para Gentle Shell.
- **Cumplimiento OpenSpec** (solo avisa): niveles 0 y 1, y un nivel 2 opcional con tu repositorio OKF (`okfRoot` en `flujo.json`).
- **Skill `estandar-logs`** (MIT) para estandarizar el logger central de un proyecto.
- **Reglas de ejemplo** editables en `flujo\reglas`.
- **Instalador** `instalar.ps1`: respaldo, manifiesto, mezcla de `keys.json` sin pisar tus teclas, idempotente; `-Perfil` para aplicar un perfil personal privado. **Desinstalador** `desinstalar.ps1`.
- Este repositorio se genera desde una lista blanca con una revisión de fugas que impide publicar datos personales (rutas, nombres de proyectos, secretos).
