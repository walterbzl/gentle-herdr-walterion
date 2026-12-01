---
name: formato-odd
description: "Trigger: crear documento ODD, actualizar tareas, formato ODD, odd/tasks, convertir documento ODD, plan.md OpenSpec. Crea, actualiza y convierte el documento ODD de Gentle AI en su formato legible (una línea por tarea, sin tablas)."
license: Apache-2.0
metadata:
  author: "walterbzl"
  version: "1.0"
---

## Activation Contract

Cárgala al crear o editar `odd/tasks/<feature>.md`, al marcar o añadir tareas, o al unificar un documento con tablas, `tasks.md` de OpenSpec o `plan.md` de Codely. Formato completo y ejemplo: `docs/FORMATO-ODD.md` del producto.

## Hard Rules

- Orden fijo: cabecera (2–3 líneas) → `## Specs` → `## Tasks` → `## Log`.
- Specs: `- **S1** <título>`, citas literales `  > «…»` (nunca resumidas), sub-viñetas opcionales.
- Tasks: UNA línea por tarea, sin tablas: `- [ ] T# [S#,S#] <título> — route: <ruta> — commit: <hash|n/a>`.
- Hecha = `- [x]`. Si no es pendiente ni hecha, añade al final `— status: in_progress|blocked|dropped (nota)`. `blocked` nombra qué espera.
- Avisos cortos en `— nota: …`. Listas largas de commits y toda evidencia van al `## Log`, nunca a la línea.
- Log: `- L# (AAAA-MM-DD): …`; L1 = pedido original literal; correcciones del usuario literales y con fecha.
- Edita con cambios puntuales (una línea, una entrada); no reescribas el documento entero.
- `plan.md` conserva Goal, Decisions, Contracts y Tests; sus casillas de fase referencian `T#` del ODD. El ODD es la única lista de tareas.
- Traspaso a un worker: `Spec: odd/tasks/<feature>.md, T2, S3`.
- Marca `[x]` solo con resultado observado.

## Decision Gates

| Situación | Acción |
|---|---|
| Documento con tablas, viñetas o `1.2` de OpenSpec | Convertir (paso 2) |
| Tarea ya no aplica | `— status: dropped (motivo)` y entrada en el Log; nunca `[x]` |
| Tarea espera a una persona o autorización | `— status: blocked (qué espera)` |
| Prerrequisito dentro del documento | Tarea nueva; la dependiente sigue pendiente |

## Execution Steps

1. Crear: lee el pedido, escribe cabecera, Specs con citas y Log con L1; añade las tareas en `## Tasks`.
2. Convertir: `node <herdr home>/flujo/odd/convertir.mjs <doc>` muestra el resultado sin escribir; revisa y repite con `--escribir` (deja `<doc>.bak-<fecha>`). Si falta algo, completa a mano: ruta, `S#`, citas.
3. Verificar: `node <herdr home>/flujo/odd/ver.mjs <doc> --abiertas` (también `--todo`, `--log`, `--sin-color`).

## Output Contract

Documento en el formato, con el progreso `hechas/total` coherente con sus casillas, y en una línea qué `T#`/`S#` cambiaron.

## References

- `docs/FORMATO-ODD.md`: formato, ejemplo completo y relación con OpenSpec/Codely.
