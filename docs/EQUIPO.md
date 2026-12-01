# Paquete de equipo

Para que todo tu equipo trabaje con la misma línea en su sesión de Gentle Shell: las mismas reglas, las mismas skills y el mismo perfil de modelos.

## Qué es

Una carpeta (o repositorio **privado**) de tu empresa con este formato. La plantilla vacía viene en `equipo-plantilla/`.

| Archivo | Qué hace al instalar |
| --- | --- |
| `equipo.json` | `nombre` y `version` (obligatorio). |
| `reglas/auditor-reglas.json` | Reglas de la organización: se copian a `<Herdr>\flujo\auditor-reglas.local.json`, que lee el panel (ítems de cumplimiento en `Todos`). |
| `reglas/*.md` | Reglas legibles para las personas del equipo: quedan en `<Herdr>\equipo\reglas\` (la pestaña `Docs y Reglas` se retiró en la 1.2.0; por ahora no se muestran en el panel). |
| `skills/<nombre>/SKILL.md` | Skills de la empresa (por ejemplo `auditor` y `revisor`, los prompts de `Auditar` / `Revisar`): se instalan en `~\.agents\skills\<nombre>\`. |
| `perfil-gentle.json` | Perfil de modelos «Flujo» de Gentle Shell: se mezcla en su `profiles.json`. Se activa con `/gentle:profiles`. |
| `herdr/keys.extra.json` | Atajos extra de Herdr (opcional). |

El producto público solo trae la plantilla **vacía**; nunca lleva el contenido de ningún equipo. La skill `auditar-pruebas` sí viaja con el producto (`.\instalar.ps1 -Skills`).

## Crear el repositorio privado de tu empresa

1. Crea un repositorio privado (por ejemplo en tu Git corporativo) y copia dentro el contenido de `equipo-plantilla/`.
2. Cambia `nombre` y `version` en `equipo.json`, escribe tus reglas en `reglas/auditor-reglas.json` y añade tus skills en `skills/`.
3. Sube los cambios. Nunca guardes credenciales ni `.env` en él.

## Una persona nueva del equipo

```powershell
.\instalar.ps1 -Equipo https://tu-git/empresa/equipo.git
```

(también vale una carpeta: `-Equipo D:\equipo`). Instala el producto y el paquete. Con una URL se usa `git clone` con **tus** credenciales de git; el instalador no las pide ni las guarda, y rechaza una URL con usuario y clave dentro.

Qué toca en tu equipo: `<Herdr>\equipo\` (copia del paquete), `~\.agents\skills\` (skills), el `profiles.json` de Gentle Shell (solo añade los perfiles del paquete; **cada instalación hace un respaldo nuevo**, `profiles.json.bak-before-gu7-<fecha>`; un perfil tuyo con el mismo nombre no se pisa sin `-Forzar`; el perfil activo no cambia), `<Herdr>\flujo\auditor-reglas.local.json` y `keys.json` (solo teclas que faltan). Todo lo que reemplaza queda respaldado y anotado en el manifiesto.

Si Gentle Shell aún no se ha abierto (no existe su `profiles.json`), se avisa: ábrelo una vez y repite con `-ActualizarEquipo`.

## Actualizar

```powershell
.\instalar.ps1 -ActualizarEquipo
```

Hace `git pull` (o vuelve a copiar la carpeta) y reaplica el paquete; lo que el paquete ya no trae se quita.

## Deshacer

`.\desinstalar.ps1` quita lo que anotó el manifiesto y devuelve lo tuyo que se había reemplazado: el perfil del paquete se quita **por nombre** de `profiles.json` y tus otros perfiles quedan intactos (los respaldos `profiles.json.bak-before-gu7-<fecha>` se conservan).
