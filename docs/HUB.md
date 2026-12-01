# Aparecer en Gentle Hub

**Resumen:** Gentle Hub indexa repositorios **públicos de GitHub** por sus *topics*. Para listar este proyecto basta con publicarlo, ponerle los topics de abajo y una descripción. No hay formulario ni aprobación manual por tu parte.

Página de Gentle Hub: <https://gentlemanprogramming.com/gentle-hub/#join>

## Pasos (una sola vez, tras publicar el repositorio)

1. El repositorio debe ser **público** (`walterbzl/gentle-herdr-walterion`).
2. En GitHub → *About* (⚙) añade los **topics** de la tabla.
3. Pega la **descripción sugerida** en el mismo cuadro *About*.
4. Comprueba que el `README.md` muestra la insignia *Built with Gentle-AI* arriba y el aviso «no oficial».
5. Espera: la aparición en el Hub es **eventual** (el índice se actualiza por su cuenta; no hay un plazo garantizado).

## Topics de GitHub

| Topic | Para qué sirve |
|---|---|
| `gentle-shell-package` | Marca el repositorio como paquete para Gentle Shell (el que usa el Hub para listarlo) |
| `gentle-shell-extension` | Aporta extensiones/herramientas alrededor de Gentle Shell (panel de sesión y ventanas) |
| `gentle-shell-theme` | Trae un tema para Gentle Shell (`crimson-dark`) |
| `herdr` | Los mods, temas y el layout son para la app Herdr |
| `pi-package` | Es un paquete Pi (`package.json` con la clave `pi`): tema y skill instalables con `gentle-shell install` |

Opcional, desde tu terminal (lo ejecutas tú, con tu sesión de GitHub):

```powershell
gh repo edit walterbzl/gentle-herdr-walterion --add-topic gentle-shell-package --add-topic gentle-shell-extension --add-topic gentle-shell-theme --add-topic herdr --add-topic pi-package
```

## Descripción sugerida (≤ 350 caracteres)

```text
Herdr alrededor de una sola sesión de Gentle Shell por proyecto en Windows: panel lateral (cambios con PRs/issues, workers y jobs, todos, auditorías, servidores, proyecto, notas, core), tarjetas por proyecto y ventanas de API, SQL y skills. JetBrains Mono. No oficial. · Unofficial Herdr add-on + Pi package for Gentle Shell. Windows.
```

## Qué se instala desde el Hub

| Vía | Comando | Resultado |
|---|---|---|
| Paquete Pi (solo tema y skill) | `gentle-shell install git:github.com/walterbzl/gentle-herdr-walterion` | `crimson-dark` y `estandar-logs` en Gentle Shell |
| Todo el producto | `instalar.ps1` (ver [README](../README.md)) | Mods, layout, atajos y panel en Herdr |

El `package.json` de la raíz declara solo `pi/themes/*.json` y `skills/` (clave `pi`); no hay extensiones de Pi, así que el paquete no ejecuta código.

## Marca: qué se puede y qué no

Resumen de la política de marca de Gentle Shell / Gentle AI aplicada a este proyecto:

- **Nombre propio y distinto.** Un proyecto derivado no usa «Gentle Shell» ni «Gentle AI» como nombre principal. Aquí: `gentle-herdr-walterion` y, en pantalla, «WalteriON · para Gentle Shell».
- **Solo referencias nominativas.** Se permite decir «compatible con Gentle Shell» o «basado en…» para indicar la relación, nunca sugerir que es oficial, afiliado o respaldado.
- **Logos y marcas** (Gentle Shell™, el bigote, Gentle AI) son de sus dueños: se usan solo para identificar el programa, sin licencia sobre ellos.
- **Insignia** *Built with Gentle-AI*: solo con la imagen y el enlace exactos que publica Gentle AI.

## Correcciones y contacto

Si algo del listado o de los créditos es incorrecto, escribe a **gentlemanprogramming@gmail.com** o abre un issue en el repositorio y se corrige.

## Lista de comprobación

- [ ] Repositorio público con licencia MIT
- [ ] Los 5 topics puestos
- [ ] Descripción pegada (≤ 350 caracteres)
- [ ] README con insignia, «Solo Windows», «no oficial» y resumen en inglés
- [ ] `gentle-shell install git:github.com/walterbzl/gentle-herdr-walterion` probado en un equipo limpio
