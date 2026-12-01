# Perfil personal: llevar mi espacio de trabajo a otro equipo

Hay dos repositorios que no se mezclan:

- **El producto** (este repositorio: `herdr-app/`, `skills/`, `pi/`, `instalar.ps1`…): genérico, sin rutas, nombres de proyectos ni datos personales. Su revisión de fugas es estricta y falla si encuentra una carpeta `perfil/` con datos personales dentro.
- **El perfil** (un repositorio aparte, por ejemplo [`gentle-herdr-walterion-perfil`](https://github.com/walterbzl/gentle-herdr-walterion-perfil)): el espacio de trabajo de quien lo publica —su configuración del flujo, sus reglas, sus skills propias y sus temas—, listo para instalarse en otro equipo con un solo comando. Es **público y genérico**: cualquiera puede clonarlo sin credenciales, y por eso nunca contiene nombres de empresa, de proyectos ni de personas, skills confidenciales, el usuario real de Windows, rutas absolutas del equipo de origen, secretos ni notas. Su exportación falla si encuentra alguno de esos nombres.

```powershell
# en el equipo nuevo: 1) instala el producto, 2) aplica el perfil (carpeta clonada o .zip) con la carpeta donde clonarás tus proyectos
git clone https://github.com/walterbzl/gentle-herdr-walterion-perfil C:\perfiles\mi-perfil
.\instalar.ps1 -Perfil C:\perfiles\mi-perfil -Proyectos D:\proyectos
```

`-Perfil` acepta la carpeta del repositorio de perfil (con `perfil.json` en su raíz), un `.zip` de esa carpeta y también el `.zip` que descarga GitHub (trae una sola carpeta dentro: se entra sola). El README, el manifiesto y `.git` del repositorio de perfil se ignoran.

> **Seguridad.** El instalador **nunca aplica** secretos ni estado aunque vengan en el perfil: `.env*`, `auth.json`, `shared.json`, claves (`*.pem`, `*.key`, `id_rsa*`), telemetría, `tabs.json`, `view.json` y `window(s).json`. Las **notas no viajan nunca**: son personales de cada equipo y el instalador las ignora aunque aparezcan (`data\notas`).

## Quick path

1. Instala el producto y aplica el perfil: `.\instalar.ps1 -Perfil <carpeta del perfil> -Proyectos D:\proyectos` (si omites `-Proyectos` te pregunta; con `-NoInteractivo` usa `<usuario>\Proyectos`).
2. Lee la lista de **skills de terceros** que imprime al final y reinstálalas: a mano o con `-InstalarTerceros`.
3. Comprueba: `flujo\flujo.json` tiene tus valores con las rutas nuevas, tus reglas están en `flujo\reglas` y las skills propias en `~\.claude\skills` y `~\.agents\skills`.

## Qué trae el repositorio de perfil

```text
<repositorio de perfil>/
├─ README.md                      qué es: un perfil público y genérico para `instalar.ps1 -Perfil`
├─ MANIFIESTO.sha256              hash de cada archivo
├─ perfil.json                    versión y variables
├─ REVISION-SKILLS.md             cada hallazgo de la revisión de sensibilidad (archivo:línea, categoría, acción)
├─ skills-terceros.json           skills y plugins de otros autores: origen y cómo reinstalarlos (nunca su contenido)
├─ flujo/
│  ├─ flujo.json                  mis valores, con las rutas como variables
│  ├─ reglas/                     mis reglas vivas (el contenido de reglasDir)
│  └─ proyecto/skills-map.local.json   mis skills sugeridas por tecnología
├─ settings.json                  solo la elección de tema, apariencia y fuente (font_family) de Herdr
├─ themes/                        el tema elegido en Herdr, solo si el producto no lo trae
├─ gentle-shell/
│  ├─ settings.json               solo la clave `theme` de Gentle Shell
│  └─ themes/                     mis temas personalizados de Gentle Shell (solo archivos de tema)
└─ skills/<nombre>/               skills propias y genéricas, ya revisadas (van a las dos carpetas de skills)
```

Lo que **nunca** entra: notas (`data\notas`), `auth.json`, credenciales, `.env*`, sesiones, cachés, telemetría, `shared.json`, claves, ni nada de `models` / `providers` de Gentle Shell.

### Variables de ruta

Las rutas de `flujo.json` no llevan la carpeta real del equipo de origen: llevan variables que `instalar.ps1` traduce al equipo nuevo.

| Variable | Significa | Se traduce a |
|---|---|---|
| `%USERPROFILE%` | La carpeta de usuario | La del equipo nuevo (`-UserHome`, por omisión `$env:USERPROFILE`) |
| `{{PROYECTOS}}` | La raíz donde se clonan los proyectos: el **padre común** de las carpetas de proyecto del equipo de origen | `-Proyectos` / `-RaizProyectos` (te pregunta si falta) |
| `{{HERDR_HOME}}` | La carpeta de Herdr | La del equipo nuevo (`-HerdrHome` o `HERDR_APP_HOME`) |
| `{{HOME}}` | Igual que `%USERPROFILE%` | Igual |

`reglasDir` apunta a `{{HERDR_HOME}}\flujo\reglas`, porque las reglas viajan dentro del perfil. Las variables se resuelven sin distinguir mayúsculas y valen en cualquier texto de `flujo.json`, `skills.json` y `settings.json`. Si una ruta resuelta (por ejemplo `okfRoot`) todavía no existe en el equipo nuevo, el instalador lo avisa para que clones esa carpeta.

### Skills propias: revisión de sensibilidad

`skills/<nombre>/` contiene copias **revisadas**. Antes de copiarlas se buscan, línea por línea:

| Categoría | Qué busca | Acción típica |
|---|---|---|
| secreto | contraseñas, tokens, claves de API, cabeceras `Authorization`, cadenas largas de alta entropía | redactado (lo dudoso también) |
| cadena de conexión | `postgresql://…`, JDBC, ADO con usuario o clave | redactado |
| usuario/clave de BD | `PGUSER`, `DB_PASSWORD`, `User Id=`, `psql -U …` con valores reales | redactado |
| IP | direcciones IPv4 que no son locales ni de documentación | redactado |
| host interno | `*.local`, `*.internal`, `*.corp`, `*.lan`… y los nombres que listes | redactado |
| URL interna / URL | enlaces a hosts internos (redactado), locales o públicos (conservado) | según el host |
| correo, teléfono, dato personal (RUT) | direcciones de correo, números de teléfono, RUT | redactado |
| ruta de usuario, nombre de usuario | `C:\Users\<nombre>`, el nombre de usuario real | redactado (`%USERPROFILE%`) |
| persona, cliente | nombres que ningún patrón adivina: los lista `flujo\perfil-revision.json` | redactado |
| clave privada, archivo de secretos, archivo no revisable | bloques `PRIVATE KEY`, `.env*`, `*.pem`, binarios | eliminado |
| término prohibido | nombres de empresa, de proyectos y de personas de la lista `prohibidos` (palabra completa, sin distinguir mayúsculas; también en nombres de archivo) | **la exportación falla**: no se publica |

Las skills confidenciales de la empresa (`skillsExcluir` en `flujo\perfil-revision.json`) **no se copian**, no figuran en `skills-terceros.json` y se quitan de `skills-map.local.json`; un `okfRoot` que nombre a la empresa se exporta vacío. Después de escribir el perfil, la revisión de fugas **falla (exit 1)** con cualquier término de `prohibidos` en el contenido o en un nombre de archivo, y esa carpeta no debe publicarse.

Las redacciones ocurren **solo en la copia exportada**: tus carpetas de skills originales no se tocan. `REVISION-SKILLS.md` lista cada hallazgo con `archivo:línea`, la categoría y la acción (**conservado**, **redactado** o **eliminado**) y **nunca reproduce un valor redactado**: solo una máscara (primer carácter y largo) o `(valor oculto)`. Las líneas se redactan sin borrarlas, así que `archivo:línea` vale para el original y para la copia.

### Skills de empresa (equipo propio)

El perfil público no trae las skills de la empresa. En tu propio equipo siguen haciendo falta —el estándar de código y de base de datos/Docker, la auditoría de SQL y la wiki OKF—: reinstálalas desde una **fuente privada** (el repositorio interno de la empresa o una copia de seguridad privada, copiándolas a `~\.claude\skills` y `~\.agents\skills`), **nunca desde este repositorio**. Quien publica su perfil mantiene esa lista en `skillsExcluir` y los nombres que no deben salir en `prohibidos` de `flujo\perfil-revision.json` (archivo personal, no se exporta).

### Skills de terceros

Todas las demás skills (`~\.claude\skills`, `~\.claude\skills\synced`, `~\.agents\skills`) y los plugins de Claude Code instalados se **listan, no se copian**, en `skills-terceros.json`:

```json
{
  "version": 1,
  "total": 76,
  "skills": 74,
  "plugins": 2,
  "elementos": [
    {
      "tipo": "skill",
      "nombre": "vue",
      "donde": ["~/.claude/skills", "~/.agents/skills"],
      "origen": { "fuente": "skill-lock", "repo": "antfu/skills", "url": "https://github.com/antfu/skills.git", "ruta": "skills/vue/SKILL.md", "autor": "Anthony Fu", "version": "2026.9.25" },
      "instalar": { "pista": "npx skills add antfu/skills --skill vue", "comandos": [["npx", "skills", "add", "antfu/skills", "--skill", "vue"]] }
    },
    {
      "tipo": "plugin",
      "nombre": "postman",
      "donde": ["~/.claude/plugins"],
      "origen": { "fuente": "plugin", "marketplace": "claude-plugins-official", "repo": "anthropics/claude-plugins-official", "version": "2.5.0" },
      "instalar": { "pista": "/plugin marketplace add anthropics/claude-plugins-official ; /plugin install postman@claude-plugins-official", "comandos": [["claude", "plugin", "marketplace", "add", "anthropics/claude-plugins-official"], ["claude", "plugin", "install", "postman@claude-plugins-official"]] }
    }
  ]
}
```

- `origen.fuente`: `skill-lock` (lo registró `npx skills add`), `frontmatter` (autor, versión o repositorio que declara la propia skill), `claude-sync` (skill de la nube de tu cuenta de Claude: se sincroniza sola) o `plugin` (marketplace + plugin + versión + commit).
- `instalar.pista` es lo que se imprime (`npx skills add …`, `/plugin install …`, `git: <url>` o `manual`); `instalar.comandos` es lo que ejecuta `-InstalarTerceros`.

El instalador imprime siempre la lista (marcando las que ya están instaladas). Con **`-InstalarTerceros`** ejecuta los comandos, y solo `npx`, `claude` y `git` con argumentos simples (letras, números y `@ / _ . : # = + ~ , -`); cualquier otra cosa se rechaza y se avisa. Un comando que falla no detiene el resto.

## Cómo se aplica (`instalar.ps1 -Perfil`)

| Del perfil | Va a | Cómo |
|---|---|---|
| `flujo\flujo.json` | `<Herdr>\flujo\flujo.json` | Mezcla por claves: mandan los del perfil; variables traducidas |
| `flujo\reglas\` | `<Herdr>\flujo\reglas\` | Reemplaza el ejemplo (respaldo previo) |
| `flujo\proyecto\skills-map.local.json` | `<Herdr>\flujo\proyecto\` | Se suma al mapa compartido |
| `settings.json` | `<Herdr>\settings.json` | Mezcla por claves (tema, apariencia y `font_family`) |
| `themes\` | `<Herdr>\themes\` | Copia |
| `gentle-shell\settings.json` | `~\.gentle-shell\agent\settings.json` | **Solo** la clave `theme`; el resto de tu archivo queda igual |
| `gentle-shell\themes\` | `~\.gentle-shell\agent\themes\` | Copia |
| `skills\<nombre>\` | `~\.claude\skills\<nombre>` **y** `~\.agents\skills\<nombre>` | Copia (respaldo si ya existía) |
| `skills-terceros.json` | — | Lista; con `-InstalarTerceros` ejecuta los comandos |

Todo archivo que el perfil reemplaza se **respalda** y queda en el manifiesto: `desinstalar.ps1` lo restaura; los archivos nuevos se borran al desinstalar salvo que los hayas cambiado después.

## Hacer tu propio perfil

La herramienta que genera el repositorio de perfil (`flujo\exportar-perfil.ps1 -Destino <carpeta>`, en cualquier carpeta; `-Forzar` para regenerarla) vive en la carpeta de Herdr del autor y no forma parte del producto. Tu perfil puede ser una carpeta (o un `.zip` con ella) con el mismo formato; todo es opcional y solo se aplica lo que exista. Además de lo de arriba, admite estas piezas:

```text
mi-perfil/
├─ flujo/skills.json                fuentes de skills propias (mezcla por claves)
├─ skills/claude/<skill>/...        van solo a ~\.claude\skills
├─ skills/agents/<skill>/...        van solo a ~\.agents\skills
├─ keys.extra.json                  teclas extra: { "<sección>": { "<tecla>": "<acción>" } } (se mezclan sin pisar las tuyas)
└─ hooks/post-instalar.ps1          gancho opcional (solo con -EjecutarHooks)
```

### Formato con traducciones (`perfil.json`)

Si tu perfil trae rutas reales del equipo viejo en lugar de variables, descríbelas en `perfil.json`:

```json
{
  "version": 1,
  "nombre": "Portátil de la oficina",
  "origen": {
    "home": "C:\\Users\\viejo",
    "proyectos": "C:\\Users\\viejo\\Desktop\\Proyectos",
    "herdrHome": "C:\\Users\\viejo\\.config\\herdr-app"
  },
  "traducciones": [
    { "de": "D:\\trabajo\\okf", "a": "{PROYECTOS}\\okf" }
  ]
}
```

| Regla | De → A |
|---|---|
| `origen.herdrHome` | → la carpeta de Herdr de este equipo (`-HerdrHome`) |
| `origen.proyectos` | → `-RaizProyectos` |
| `origen.home` | → la carpeta de usuario de este equipo |
| `traducciones[]` | → lo que pongas en `a`; admite `{HOME}`, `{HERDR_HOME}` y `{PROYECTOS}` |

Se aplica primero la regla más larga; una ruta que no coincide con ninguna no se toca. **Un perfil con rutas reales no es genérico: no lo publiques.** El que genera `exportar-perfil.ps1` usa variables y excluye lo confidencial precisamente para poder publicarse.

**Gancho opcional.** `hooks\post-instalar.ps1` recibe `-HerdrHome`, `-UserHome` y `-RaizProyectos`. Por seguridad **no se ejecuta** salvo con `-EjecutarHooks`; revisa su contenido antes.

## Checklist

- [ ] El repositorio de perfil no contiene el usuario real, rutas absolutas del equipo de origen ni secretos, ni nombres de empresa, de proyectos o de personas (la revisión de fugas de la exportación lo comprueba y falla si no).
- [ ] `REVISION-SKILLS.md` está revisado: lo dudoso quedó redactado.
- [ ] En el equipo nuevo: `-Proyectos` es la carpeta donde clonarás tus proyectos.
- [ ] Tras instalar, `flujo\flujo.json` apunta a rutas que existen (el instalador avisa de las que no).
- [ ] Reinstalaste las skills de terceros (`-InstalarTerceros` o a mano).
