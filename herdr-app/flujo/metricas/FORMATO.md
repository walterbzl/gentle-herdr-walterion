# Métricas por tarea: formato de las muestras y reglas de cálculo (S6)

Objetivo: registrar con datos propios cómo rinde cada tarea de tu sesión de Gentle Shell (tiempo, costo, esperas, intervenciones, retrabajo).
Se **registran muestras crudas** (append-only) y las métricas se **calculan después**: cambiar de idea sobre qué medir
nunca pierde historia. Todo es local; `flujo/metricas/datos/**` **nunca se exporta** (`exportar.ps1` lo excluye, y
también cualquier `*.jsonl`). El código y este documento sí se pueden publicar.

## Dónde

```
flujo/metricas/datos/<identidad>.jsonl        (+ <identidad>.jsonl.1, .2 ... los archivos rotados)
```

`<identidad>` = `<hoja>-<hash8>` de la raíz del proyecto: **el mismo algoritmo** que `mods/es-inspector/project.js`
(`slugOf`: hoja de la carpeta en minúsculas con `-`, 20 caracteres como mucho, y FNV-1a de 32 bits de la raíz
normalizada). `identidad.mjs` es una copia; `flujo/tests/metricas/identidad.test.mjs` comprueba que dan lo mismo.
Un archivo por proyecto: dos proyectos con la misma hoja (`A\main`, `B\main`) no se mezclan.

## Una línea = una muestra

JSONL (UTF-8, una línea JSON por muestra, sin saltos de línea dentro):

```json
{"v":2,"at":"2026-03-02T10:02:00.000Z","root":"C:\\Demo\\proyecto-alfa","mode":"una-terminal","session":"s1","role":null,
 "task":"entrega-semanal.md#T2","todo":{"done":0,"total":3},"state":"working","blockedKind":null,"costUsd":0.10,"tokensIn":500,"tokensOut":50,
 "cacheHitPct":90,"toolCalls":5,"toolFailed":1,"subagentsRunning":0,"changesFiles":["src/api.js"],"msgPendingAck":0}
```

| Campo | Tipo | Significado |
|---|---|---|
| `v` | entero | versión del formato (hoy `2`). Se sube solo si cambia el **significado** de un campo existente. **v:2** (RB-13b): `task` lleva el documento ODD (`doc#T#`); las muestras **v:1** se siguen leyendo |
| `at` | ISO 8601 | momento de la muestra (obligatorio) |
| `root` | texto | carpeta del proyecto (obligatorio) |
| `mode` | `una-terminal` \| `flujo-gentle` \| `flujo-claude` | cómo se trabajó. **Lo que escribe el inspector es siempre `una-terminal`** (una sesión de Gentle Shell); los otros dos valores quedan solo por el historial ya escrito y se siguen leyendo |
| `session` | texto | identificador de la sesión / terminal; los contadores son acumulados **de esa sesión** |
| `role` | texto \| `null` | campo de historial: lo que escribe hoy el inspector es `null`; las muestras antiguas pueden traer un rol de terminal |
| `task` | `"doc#T#"` \| `{doc, id}` \| `null` | la tarea ODD en progreso (la que está `in_progress` en el todo), si hay. **Su identidad es documento + T#** (p. ej. `entrega-semanal.md#T2`): todos los documentos ODD numeran desde T1. Sin documento (`"T2"`, muestras v:1, o un T# que ningún documento del proyecto contiene) es `?#T2` |
| `todo` | `{done, total}` | casillas del todo de esa sesión |
| `state` | `working` \| `blocked` \| `waiting` \| `idle` \| `done` | estado del agente |
| `blockedKind` | texto \| `null` | por qué está bloqueado: `permission`, `question` (cuentan como intervención humana); otros valores se guardan y no cuentan |
| `costUsd`, `tokensIn`, `tokensOut`, `toolCalls`, `toolFailed` | número | contadores acumulados de la sesión |
| `cacheHitPct` | 0–100 | acierto de caché de la sesión |
| `subagentsRunning` | entero | subagentes en marcha |
| `changesFiles` | lista de rutas | archivos con cambios en esa terminal (se guardan 200 como mucho; `changesFilesTotal` dice cuántos eran) |
| `msgPendingAck` | entero | campo de historial (0 hoy: ya no hay mensajes entre terminales; se conserva por compatibilidad) |

Opcionales para marcar el fin: `taskDone: "doc#T#"` o `tasksDone: ["doc#T#", ...]` (la tarea se terminó en esta muestra; también valen `{doc, id}` y un T# suelto, que es `?#T#`).

**Compatibilidad hacia delante:** se admiten campos desconocidos (se conservan y se ignoran), modos y estados nuevos, y
campos que falten o no sean números (no suman). Las líneas que no son JSON o no traen `at` / `root` se saltan y el
informe avisa de cuántas fueron.

## Escritura (`muestras.mjs`)

`appendSample(archivo, muestra, { maxBytes })`: valida (`at`, `root`), pone `v: 1` si falta, acota `changesFiles` y hace
**una** escritura de `línea\n` en modo append (una muestra no se mezcla con otra). Si el archivo terminara sin salto de
línea (escritura cortada) antepone uno. Al pasar `maxBytes` (por omisión **5 MB**) rota: `archivo` → `archivo.1`, y los
rotados anteriores se desplazan (`.1` → `.2`...). **No se borra nada.** `readSamples(archivo)` lee todos los archivos y
ordena por `at`.

## Reglas de cálculo (`agregar.mjs`, puro)

Una **tarea** existe cuando alguna muestra la trae en `task`; su clave es `doc#T#` (el T# solo no basta: dos documentos ODD tienen cada uno su T1). Por tarea y por modo:

- **Inicio**: primera muestra con esa `task`. **Fin** (la primera que ocurra): una muestra con `taskDone`/`tasksDone`
  que la nombra; una muestra con esa `task` y `state: "done"`; o la misma sesión deja la tarea y su `todo.done` sube
  (o la nueva muestra es `state: "done"`). Si no hay ninguna y se da la hora de su **commit** (ver retrabajo) y es
  posterior al inicio, el fin es el commit (`finFuente: "commit"`). Sin fin, la tarea queda `abierta` y no entra en
  las medianas. Dejar la tarea sin avanzar el todo **no** es terminarla.
- **Tiempo total (`wallMin`)**: fin − inicio.
- **Tiempo activo / de espera**: por sesión, entre muestras seguidas, el tramo se atribuye al estado de la muestra
  inicial: `working` → activo; `waiting` → espera; `blocked` → espera y bloqueado; `idle`/`done` → ocioso. **Los
  tramos de más de 5 minutos no se cuentan** (la muestra falló o el programa estuvo cerrado; exactamente 5 min sí).
    Son minutos-agente: con subagentes o sesiones en paralelo pueden sumar más que el tiempo total.
- **Costo y tokens**: por sesión, diferencia entre muestras seguidas, atribuida a la tarea en progreso al empezar el tramo
  (aquí los huecos grandes **sí** cuentan: el gasto es real). Si un contador **baja** es un reinicio y el tramo suma el
  valor nuevo. La primera muestra de una sesión es la base (no suma). Un valor ausente o no numérico suma 0.
- **Caché**: máximo, entre las sesiones de la tarea, del promedio de `cacheHitPct` de cada sesión.
- **Fallas de herramientas**: diferencia de `toolFailed` (misma regla de reinicio).
- **Intervenciones humanas**: veces que una sesión entra en `blocked` con `blockedKind` `permission` o `question`
  (seguir bloqueada con el mismo motivo no cuenta otra vez).
- **Conflictos**: archivos de `changesFiles` que, dentro de la ventana de la tarea, aparecen en **2 o más sesiones o roles**
  distintos (campo de historial; las rutas se normalizan: `/` y minúsculas; los roles `null` no cuentan).
- **Sesiones** que participaron en la ventana (y, en muestras antiguas, sus roles).
- Solo cuentan las muestras con esa `task` entre inicio y fin; lo que ocurre después del fin no se atribuye a la tarea.

Resumen por modo: solo tareas **hechas**; medianas de tiempo, costo y espera; promedios por tarea de intervenciones,
conflictos y retrabajo.

## Retrabajo (`retrabajo.mjs`)

El documento ODD (`odd/tasks/*.md`) puede traer en la lista `- [x] T# ... commit: <hash>` (7 a 40 hexadecimales; lo que
no es un hash, como `commit: (perfil, parent)`, se ignora). **Cada tarea toma el commit de la línea T# de SU documento** (`doc#T#`); una tarea sin documento (`?#T#`) usa el commit solo si exactamente un documento tiene ese T# (con dos es ambiguo y no se inventa). Para cada tarea hecha:

1. Se toman la **hora** y los **archivos** de ese commit (`git show`, `git diff-tree`).
2. Retrabajo = nº de commits cuyo asunto empieza por `fix`, `bugfix` o `hotfix` (con o sin ámbito, `fix(ui):`) en los
   **7 días siguientes** (`git log --since --until --name-only`) que tocan **alguno** de esos archivos. El propio
   commit y los merges no cuentan.
3. Sin hash en el ODD: se usa la ventana (desde el fin de la tarea, con los `changesFiles` de las muestras).
4. Sin repositorio, sin archivos o si git falla: retrabajo `null` con su motivo (`retrabajoNota`); no se inventa un 0.

`git` se inyecta (`run(args, {cwd})`), así las pruebas usan un git falso.

## Informe

```
node flujo/metricas/informe.mjs [--root <dir>] [--desde YYYY-MM-DD] [--json]
                                [--datos <dir>] [--odd <ruta>] [--repo <dir>] [--sin-git]
```

Tabla por modo (tareas, mediana de tiempo, costo mediano, esperas, intervenciones, conflictos, retrabajo), lista por
tarea y la decisión. `--desde` filtra por la fecha (UTC) en que empieza la tarea. Salida `0`; `2` si los argumentos
no son válidos.

**Regla de decisión (histórica, para comparar con muestras antiguas):** el modo `flujo-*` se justificaba si era ≥30% más rápido (mediana de tiempo total) sin más
retrabajo ni más intervenciones (promedios por tarea) que `una-terminal`. Con menos de 3 tareas hechas en cualquiera de
los dos modos el informe dice **datos insuficientes**. Si falta el dato de retrabajo, **no concluyente**.

Limitaciones conocidas: una tarea es única por documento + T# dentro del proyecto (el archivo es por proyecto); si la misma sesión no tiene una
muestra anterior al primer gasto de la tarea, ese primer tramo no se atribuye; `changesFiles` es una foto de lo que está
sin confirmar en cada terminal, no un historial.

## Captura (inspector)

`mods/es-inspector/metricas/` escribe las muestras (el inspector es el único que escribe; nada se escribe dentro del proyecto del usuario: los datos
van a `<carpeta de Herdr>/flujo/metricas/datos/`). Un mod no importa fuera de su carpeta: `agregar.js`, `formato.js` y `decision.js` son copias
de los `.mjs` de aquí y `muestras.js` es una versión mínima con el sistema de archivos inyectado (el fs del host no tiene appendFile, stat ni
rename: añadir = reescritura atómica con comparación del contenido anterior; rotar = copiar, a **512 KiB** porque el host lee 1 MiB como mucho);
`flujo/tests/inspector/metricas-copias.test.mjs` comprueba que dejan los mismos bytes.

- **Cuándo**: una muestra por sesión de Gentle Shell viva, sobre el temporizador que el inspector ya tiene (el sondeo de 2 s de `publisher.js`; no hay otro).
  Al verla por primera vez; **de inmediato** al cambiar la tarea en progreso, al empezar / cambiar / terminar un bloqueo (permiso, pregunta), al terminar
  todas las casillas del todo o moverse su contador; **cada 60 s** solo si algo además del tiempo cambió; y un **latido cada 4 min** mientras trabaja,
  bloqueada o esperando (el informe no cuenta tramos de más de 5 min). Una sesión inactiva y sin cambios no escribe.
- **Tarea**: el T# del primer ítem `in_progress` del todo + el documento ODD de la raíz del proyecto que contiene ese T# (si varios, el que lo tiene abierto y,
  entre ellos, el modificado más recientemente; empate o sin hora de modificación: `?`). Mientras el T# sigue en progreso su documento no cambia.
- **Raíz**: la regla de proyecto de la pestaña Proyecto (`project.js`); una sesión que trabaja desde la carpeta personal no tiene proyecto y no se muestrea.
- **Campos**: del feed de escritorio (estadísticas: tokens, caché, herramientas; costo; progreso del todo; permiso / pregunta; subagentes; archivos cambiados).
- **Vista**: sección plegada «MÉTRICAS» al final de la pestaña Workers del inspector: una fila por tarea (tiempo, costo, esperas, intervenciones) y «Copiar comando
  del informe»; sin comparación de modos (eso queda en `informe.mjs`).

## Pruebas

`node --test flujo/tests/metricas/` (muestras sintéticas con nombres ficticios en `flujo/tests/metricas/_fixtures.mjs`) y `node --test flujo/tests/inspector/` (captura, copias y vista del inspector).
