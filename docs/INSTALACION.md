# Instalación en detalle

`instalar.ps1` copia el producto a la carpeta de la app de Herdr, con respaldo y manifiesto. Es **idempotente** (puedes ejecutarlo otra vez para actualizar) y **reversible** (`desinstalar.ps1`).

## Qué toca y qué no

| Elemento | Qué hace el instalador |
|---|---|
| `mods\es-*`, `mods\flujo-*` | Copia los archivos. Si ya había uno distinto, lo respalda primero. No borra archivos que no sean suyos. |
| `themes\*.json` y `layouts\herdr-funky-es.json` | Igual. Tus otros temas y layouts no se tocan. |
| `keys.json` | **Se mezcla**: añade a la sección `layout:herdr-funky-es` las teclas que faltan. Una tecla tuya con otra acción se respeta y se avisa. Si el archivo no tiene la estructura esperada, no se modifica y se avisa. |
| `flujo\flujo-server.ps1`, `flujo\lognorm\`, `flujo\tests\` | Se copian. |
| `flujo\flujo.json` | Si no existe, se crea con las rutas que indiques (o los valores por omisión). Si existe, **se respeta**: solo se cambian las claves que pidas con `-ReglasDir` / `-OkfRoot` y se añade `okfRoot` si falta. |
| `flujo\reglas\`, `flujo\skills.json`, `flujo\proyecto\skills-map.json` | Son **tuyos**: solo se instalan si no existen. |
| `~\.claude\skills`, `~\.agents\skills`, `~\.gentle-shell\agent\themes` | Solo con `-Skills` (`estandar-logs`, `auditar-pruebas`, `auditor`, `revisor`, `tester`, `formato-odd`) / `-TemaPi` (o si lo aceptas cuando pregunta). |
| Fuente JetBrains Mono | Siempre se **comprueba** (registro de tu usuario y del equipo) y se avisa si falta. Solo con `-Fuente` (o si lo aceptas cuando pregunta) se copian los `JetBrainsMono-*.ttf` a `%LOCALAPPDATA%\Microsoft\Windows\Fonts`, se registran en `HKCU` (sin admin) y `settings.json` de Herdr pasa a `font_family: JetBrains Mono` (con respaldo). Origen: `-FuenteOrigen <carpeta o .zip>` o el `.zip` oficial de JetBrains (v2.304, SIL OFL 1.1). Una fuente que ya tenías no se toca. |
| `%LOCALAPPDATA%\Microsoft\WindowsApps\gentle-shell.cmd` | Solo con `-Lanzador`: abre el Gentle Shell empaquetado (`%LOCALAPPDATA%\gentle-shell\bin\gentle-shell.cmd`) y pone `PI_OFFLINE=1` si no lo defines (sin chequeos de red al iniciar). El anterior queda en respaldo. |
| Paquete de equipo | Solo con `-Equipo` / `-ActualizarEquipo`: ver [EQUIPO.md](EQUIPO.md). |

## Respaldo y manifiesto

Todo queda en `<Herdr>\gentle-herdr\`:

```text
gentle-herdr\
├─ instalacion.json      qué se instaló, con su hash, y dónde está el respaldo de cada archivo reemplazado
└─ respaldo\0001.bak …   copia de cada archivo tuyo que se reemplazó
```

`desinstalar.ps1` usa ese manifiesto: restaura lo que reemplazó, borra lo que era nuevo y quita solo las teclas que añadió. Un archivo que cambiaste después de instalar **se conserva** (con `-Forzar` se trata igual que los demás).

## Carpeta de Herdr

Por omisión `~\.config\herdr-app`. Para otra, usa `-HerdrHome` (o la variable `HERDR_APP_HOME`). Los mods asumen la carpeta por omisión para localizar `flujo\`: si usas otra, comprueba que los paneles encuentran sus archivos.

## Comprobaciones previas

| Comprobación | Si falla |
|---|---|
| Herdr (`herdr-app.exe` en el `PATH` o en `%LOCALAPPDATA%\Programs\herdr-app`) | Error: instala Herdr y ábrelo una vez. |
| Carpeta de la app de Herdr | Error: ábrelo una vez para que se cree. |
| Gentle Shell (`gentle-shell` o `~\.gentle-shell`) | Aviso: el botón de Claude funciona sin él. |
| Fuente JetBrains Mono | Aviso: instálala con `-Fuente` (la app se ve con otra fuente mientras tanto). |

`-OmitirComprobaciones` las salta (carpetas de prueba).

## Todas las opciones

| Opción | Detalle |
|---|---|
| `-HerdrHome`, `-UserHome` | Carpetas de Herdr y de usuario. |
| `-ReglasDir`, `-OkfRoot` | Rutas de `flujo.json`. |
| `-Skills`, `-TemaPi` | Copias opcionales. |
| `-Fuente`, `-FuenteOrigen` | Fuente JetBrains Mono por usuario (ver arriba). |
| `-Lanzador` | Lanzador `gentle-shell` de WindowsApps con `PI_OFFLINE=1`. |
| `-LocalAppData` | Otra carpeta LocalAppData (pruebas). |
| `-Equipo`, `-ActualizarEquipo`, `-Forzar` | Paquete de equipo de tu empresa: ver [EQUIPO.md](EQUIPO.md). |
| `-Perfil`, `-Proyectos` (`-RaizProyectos`), `-InstalarTerceros`, `-EjecutarHooks` | Perfil personal (carpeta `perfil\` de este repositorio o la tuya): ver [PERFIL.md](PERFIL.md). |
| `-NoInteractivo` | No pregunta. |
| `-OmitirComprobaciones` | No exige Herdr ni Gentle Shell. |

## Actualizar desde una versión anterior

- Vuelve a ejecutar `instalar.ps1`: reemplaza lo que cambió (con respaldo), quita los archivos que la versión nueva ya no trae (si los habías editado, tu versión se guarda antes) y respeta tus `flujo.json`, reglas y `*.local.json`.
- **Layout.** Herdr recuerda tus anchos y el panel de la columna derecha en `layouts\.state\herdr-funky-es.json`, y eso gana sobre el layout instalado. Si después de actualizar ves tamaños viejos o la franja de notas del borde derecho de versiones anteriores, restablece el layout: `herdr-app do layout.reset --name herdr-funky-es` (deja el archivo anterior como `herdr-funky-es.json.old-<hora>`), o con Herdr cerrado mueve o borra ese archivo de estado.
- **Identidad de proyecto.** Los archivos por proyecto (`flujo\sesiones`, `api`, `logs`, `data\notas`) pasan a llamarse `<carpeta>-<hash8>`; los antiguos se adoptan solos la primera vez y el original queda como `<nombre>.bak`.
- El mod `es-servers` ya no existe (su publicador de logs vive en `es-inspector`); el instalador lo quita si lo trajo una versión anterior.
- **Desde la 1.1.0 (con el flujo anterior).** El flujo, sus botones y sus prompts se retiran: se quitan los archivos que la 1.1.0 instaló y la 1.2.0 ya no trae (si los habías editado, tu versión se guarda antes) y las teclas `Ctrl+Shift+A` / `Ctrl+Shift+Y` que había puesto el instalador (si las cambiaste tú, se respetan). Tras actualizar, restablece el layout (ver arriba): la barra de pestañas trae ahora los botones de Gentle Shell, Claude y `+` (PowerShell).
- Teclas nuevas en `keys.json`: `Ctrl+Shift+1` … `8` (pestañas del panel: Cambios, Workers, Todos, Auditorías, Servidores, Proyecto, Notas, Core) y `Cmd+Alt+1` … `8`; `Ctrl+Shift+J` (ajustes de tamaño) y `Ctrl+Shift+M` (Notas) siguen igual. `Ver todos` no tiene tecla: está en la paleta. Se añaden si faltan (y se actualizan las que puso el instalador); si una tecla tuya tiene otra acción, se respeta y se avisa.

## Siguiente paso

Abre Herdr, elige el layout **herdr-funky-es** (`Ctrl+Shift+L`) y sigue la sección *Uso* del [README](../README.md): pulsa el bigote de la barra de pestañas para abrir tu sesión de Gentle Shell.
