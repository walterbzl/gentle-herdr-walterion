# Ajustes de tamaño: app, terminal e interfaz

Ventana flotante para cambiar **por separado** el zoom de la app, el tamaño del texto de las terminales y el tamaño de la interfaz (incluido el panel de 8 pestañas). Los cambios se aplican al instante (vista previa en vivo) y se guardan en `settings.json` de la carpeta de Herdr (`~/.config/herdr-app`).

## Cómo abrirla

- Paleta de comandos (`Ctrl+K`): **Ajustes de tamaño (app / terminal / interfaz)**.
- Atajo: **`Ctrl+Shift+J`** (ya viene asignado en la sección `layout:herdr-funky-es` de `keys.json`: `"ctrl-shift-j": "mod.open:flujo-ajustes"`; cámbialo ahí si prefieres otro). Comando: `mod.open:flujo-ajustes`; desde una terminal: `herdr-app do mod.open --name flujo-ajustes`. Repetirlo la cierra.
- Se cierra con `Esc` o con la ✕. La ventana se puede arrastrar.

## Los controles

Cada uno tiene **−**, el valor, **+** y **Restablecer**. Un botón gris es que ya no se puede avanzar en ese sentido (al pulsarlo se explica por qué).

| Control | Qué cambia | Clave en `settings.json` | Rango / paso |
| --- | --- | --- | --- |
| **Zoom de la app** | Todo a la vez: terminales, paneles y textos. | `zoom` | 50–300 %, pasos de 5 % |
| **Tamaño de la terminal** | Solo el texto de las terminales (también la vista previa de Archivos y el diff de Cambios). No mueve la interfaz. | `font_size` | 8–32 px, pasos de 0,5 px; se muestra en % (100 % = 14 px) |
| **Tamaño de la interfaz** | Solo paneles, barras y mods; la terminal no se mueve. | `zoom` **y** `font_size` (compensado) | 50–300 % de zoom, pasos de 5 % |
| **Interlineado de la terminal** | Altura de fila de las terminales. | `terminal_line_height` | 80–200 %, pasos de 10 % |

*Restablecer*: zoom → 100 %; terminal → borra `font_size` (vuelve al valor de Herdr, 14 px); interlineado → borra `terminal_line_height` (100 %); interfaz → vuelve a 100 % de zoom conservando el tamaño de la terminal en pantalla.

## Limitación (importante)

Herdr **no tiene** un zoom solo para las terminales ni un tamaño de letra solo para la interfaz:

- `zoom` es **uno solo para toda la app** (no hay zoom por layout ni por terminal).
- El tamaño de la interfaz no es una opción: `ui_font_size` que muestra `herdr-app status` es un valor **derivado** (13 px × zoom) y escribirlo en `settings.json` se ignora (probado).

Por eso:

- «Tamaño de la terminal» es el **tamaño de fuente** (`font_size`, px a zoom 100 %) mostrado como porcentaje de 14 px. En pantalla ocupa `font_size × zoom` px; el panel lo indica (p. ej. «10 px a zoom 100 % · en pantalla 9 px»).
- «Tamaño de la interfaz» cambia el `zoom` y **reescala `font_size` en sentido contrario** para que la terminal conserve su tamaño en pantalla. Si la compensación sacaría la fuente de 8–32 px, el botón se desactiva y el panel lo explica; usa entonces «Tamaño de la terminal» o «Zoom de la app».
- Con pasos repetidos de ida y vuelta puede quedar una diferencia de centésimas en `font_size` por el redondeo; «Restablecer» la elimina.
- Si el layout activo define su propio `font_size` o interlineado en su raíz, ese valor **gana** sobre `settings.json`: el panel avisa de que el cambio se guarda pero se verá en otros layouts.

## Qué escribe

Solo las claves que tocas (`zoom`, `font_size`, `terminal_line_height`); el resto de `settings.json` se conserva tal cual. Se lee y se reescribe solo si nadie lo modificó entretanto (si cambió, se vuelve a leer y se repite, como la pantalla Settings de Herdr). Si el archivo no es JSON válido no se toca y el panel lo dice. Los cambios hechos fuera (teclas de zoom, la pantalla Settings de Herdr) aparecen en la ventana en menos de un segundo.

Si prefieres una copia antes de empezar, guarda tú `settings.json` aparte: la ventana no crea respaldos propios.

## Para desarrolladores

- Mod: `mods/flujo-ajustes/` (`ajustes.js` lógica pura; `main.js` vista; `mod.json` ventana + entrada de paleta).
- Pruebas: `node --test flujo/tests/ajustes/` (rangos y recortes, % ↔ tamaño, compensación de la interfaz, fusión de `settings.json` conservando las demás claves).
- Validación: `herdr-app check mods/flujo-ajustes`.
- Ver también: [README](../README.md) (atajos) y [DESARROLLO](DESARROLLO.md) (todas las pruebas).
