# Avisos de terceros

`gentle-herdr-walterion` es © 2026 walterbzl bajo licencia [MIT](LICENSE). Contiene, deriva de o hace referencia a las obras de terceros que se listan aquí, que **conservan sus propias licencias**. Si crees que falta un crédito o que alguno es incorrecto, abre un issue y se corrige.

## Resumen

| Componente en este repositorio | Origen | Licencia | Qué se hizo |
|---|---|---|---|
| Mods `es-agents`, `es-chat`, `es-confirm`, `es-diff`, `es-inspector`, `es-palette`, `es-pane`, `es-sidebar`, `es-spaces`, `es-status`, `es-tabs`, `es-tokens` | [Herdr](https://github.com/herdrdev/herdr-app) 0.1.15 (mods que trae la app) | Apache-2.0 | Derivados: los encabezados dicen «Cloned from Herdr 0.1.15's …». Modificados (español, paneles propios, flujo de agentes) |
| Mods `es-*` y temas `gentle-shell-dark`, `gentle-shell-light` | [Gentle Shell](https://github.com/Gentleman-Programming/gentle-shell) (mods `gentle-*` y temas) | MIT | Derivados y modificados |
| Tema `atom-one-dark` | Tema que trae Herdr | Apache-2.0 (Herdr). La paleta Atom One Dark nace en el editor Atom (MIT) | Copiado sin cambios |
| `flujo-agent-cards` | Fork de [Gentle Agent Cards](https://github.com/Pacoaldev/gentle-agent-cards) | MIT © 2026 Paco Lopez Alarte | Fork: tarjetas agrupadas por pestaña, rosa animada solo al cambiar de estado |
| Temas `funky-dark`, `funky-darker` | Paleta de [Funky Theme TUI](https://github.com/MaxGB23/funky-theme-tui) (tema `funky-dark-prototype` para Gentle Shell) | MIT © 2026 MaxGB23 | Adaptación de la paleta al formato de temas de Herdr |
| Visor de logs (`flujo-logs`, pestaña `Logs`, normalizador) | Ideas, columnas y formato de [LogScope](https://github.com/killo3967/LogScope) | MIT © 2026 killo3967 | Código propio; no se copió código |
| Cumplimiento OpenSpec | [OpenSpec](https://github.com/Fission-AI/OpenSpec) y las plantillas `codely-spec-plan` de [CodelyTV/agent-harness](https://github.com/CodelyTV/agent-harness) | OpenSpec: MIT © 2025 Fission AI Inc. Codely agent-harness: el repositorio no publica un archivo LICENSE | **Solo referencia**: las plantillas no se copian; el aviso sugiere instalarlas con `npx degit CodelyTV/agent-harness/openspec/schemas/codely-spec-plan openspec/schemas/codely-spec-plan` |
| Columna de notas (`flujo-notas`) | Ideas de [NoteFlow](https://github.com/yagoid/noteflow) | GPL-3.0 | **Solo ideas, ningún código copiado** |
| Iconos de glifos | [Lucide](https://lucide.dev) (y derivados de Feather) | ISC / MIT | Copiados; texto en `licencias/Lucide-ISC-y-Feather-MIT.txt` |
| Iconos de agentes (`claude.svg`, `pi.svg`) | [LobeHub Icons](https://github.com/lobehub/lobe-icons) y las marcas de cada programa | MIT © 2023 LobeHub | Copiados; texto en `licencias/LobeHub-MIT.txt`. Las marcas son de sus dueños |
| Iconos de marca | [Simple Icons](https://simpleicons.org) | CC0 1.0 | Dominio público; las marcas son de sus dueños |
| Logo de Gentle Shell (`mark.svg`, `gentle.svg`, `gentle-logo-rosa.svg`, `rose.png`) | Gentle Shell / Gentle Agent Cards | Marca de Alan Buscaglia / MIT (Gentle Agent Cards) | Se usan para identificar el programa; ver el aviso de marca |

## Temas `funky-dark` y `funky-darker`

Se investigó su origen: la paleta es la del tema **Funky Dark** de [MaxGB23/funky-theme-tui](https://github.com/MaxGB23/funky-theme-tui) («Funky Theme adaptado a agentes de IA populares como Claude Code, OpenCode y Pi / Gentle-Sh», MIT © 2026 MaxGB23; el mismo autor publica la versión para editores: [funky-theme](https://github.com/maxgb23/funky-theme)). Los dos archivos de este repositorio usan esa paleta (los colores coinciden con `funky-dark-prototype`) en el formato de temas de Herdr; `funky-darker` oscurece los fondos. **No son un tema que traiga Herdr.** Cuando el tema original deje de ser «prototype», conviene usar su versión estable.

El tema `crimson-dark` (Herdr y Gentle Shell) y `herdr-funky-es.json` son obra original de este repositorio.

## Aviso de marca

**Gentle Shell™ y su logo pertenecen a Alan Buscaglia; este proyecto es compatible pero no oficial ni respaldado.** Claude, Claude Code y sus logos son marcas de Anthropic. Pi, Herdr, Codely, OpenSpec y NoteFlow pertenecen a sus respectivos autores. Las licencias de código de este repositorio no conceden ningún derecho sobre esas marcas.

## Textos de licencia

### Apache License 2.0 (Herdr)

El texto completo está en [`licencias/Apache-2.0.txt`](licencias/Apache-2.0.txt). Se aplica a los archivos derivados de Herdr indicados arriba. Esos archivos fueron modificados por walterbzl y la modificación está indicada en su encabezado y en este documento.

### MIT — Gentle Shell (Copyright (c) 2025 Mario Zechner, según el LICENSE de su repositorio)

```
MIT License

Copyright (c) 2025 Mario Zechner

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### MIT — Gentle Agent Cards (Copyright (c) 2026 Paco Lopez Alarte)

```
MIT License

Copyright (c) 2026 Paco Lopez Alarte

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### MIT — Funky Theme TUI (Copyright (c) 2026 MaxGB23)

```
MIT License

Copyright (c) 2026 MaxGB23

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Otros

- **LogScope** — MIT, Copyright (c) 2026 killo3967. Solo ideas y formato; sin código copiado.
- **OpenSpec** — MIT, Copyright (c) 2025 FISSION AI INC. Solo referencia al estándar.
- **Lucide** — ISC (con derivados de Feather bajo MIT): [`licencias/Lucide-ISC-y-Feather-MIT.txt`](licencias/Lucide-ISC-y-Feather-MIT.txt).
- **LobeHub Icons** — MIT: [`licencias/LobeHub-MIT.txt`](licencias/LobeHub-MIT.txt).
- **Simple Icons** — CC0 1.0 Universal (dominio público): https://creativecommons.org/publicdomain/zero/1.0/
- **Codely agent-harness** — sin archivo LICENSE publicado al momento de escribir esto; por eso no se copia nada: el aviso del flujo solo muestra el comando `npx degit` para que cada persona obtenga las plantillas directamente del autor.
- **NoteFlow** — GPL-3.0. Este repositorio **no contiene código de NoteFlow**; solo se tomó la idea de una columna lateral de notas.
