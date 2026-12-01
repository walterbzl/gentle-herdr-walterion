# Perfil personal para gentle-herdr-walterion

> **Es la carpeta `perfil/` de [`walterbzl/gentle-herdr-walterion`](https://github.com/walterbzl/gentle-herdr-walterion): un perfil personal para `instalar.ps1 -Perfil`.** No es el producto ni está afiliado a Gentle AI / Gentle Shell.

> **Esta carpeta es pública y genérica**: no lleva nombres de empresa ni de proyectos, ni skills confidenciales.

Mi espacio de trabajo genérico (reglas del flujo, skills propias revisadas, temas y la lista de skills de terceros) para aplicarlo **encima** del producto:

```powershell
# desde la carpeta del repositorio: 1. instala el producto y 2. aplica este perfil
.\instalar.ps1 -Perfil .\perfil -Proyectos D:\proyectos
```

- Las rutas son variables (`%USERPROFILE%`, `{{PROYECTOS}}`, `{{HERDR_HOME}}`) y se traducen al equipo nuevo; `-Proyectos` es la carpeta donde clonas tus proyectos.
- `REVISION-SKILLS.md` lista lo que se revisó y redactó en las skills propias (archivo:línea, categoría y acción).
- **Las skills de empresa no viajan en esta carpeta**: se reinstalan en el equipo propio desde una fuente privada, nunca desde aquí.
- `skills-terceros.json` solo lista las skills y plugins de otros autores y cómo reinstalarlos (`-InstalarTerceros`); su contenido no viaja.
- **Las notas nunca viajan** (son de cada equipo); tampoco credenciales, sesiones, cachés ni telemetría.
- Formato y reglas de seguridad: `docs/PERFIL.md` del producto. Úsalo como ejemplo y haz el tuyo.

## Licencia y créditos

Los archivos propios de esta carpeta son [MIT](LICENSE) © 2026 walterbzl. Lo que no es mío conserva su licencia:

| Archivo | Origen | Licencia |
|---|---|---|
| `gentle-shell/themes/funky-darker-prototype.json` | Tema **Funky Theme TUI** de [MaxGB23](https://github.com/MaxGB23/funky-theme-tui) | MIT © 2026 MaxGB23 |
| `gentle-shell/themes/funky-dark-prototype.json` | Tema **Funky Theme TUI** de [MaxGB23](https://github.com/MaxGB23/funky-theme-tui) | MIT © 2026 MaxGB23 |

Los temas `funky-dark-prototype` y `funky-darker-prototype` se incluyen tal cual para poder aplicarlos con `instalar.ps1 -Perfil`; los derechos son de su autor.

Skills y plugins de otros autores: ver `skills-terceros.json` (solo la lista, con su origen).
