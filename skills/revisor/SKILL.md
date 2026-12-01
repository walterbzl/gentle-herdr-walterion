---
name: revisor
description: "Trigger: revisar auditoría, revisor, validar correcciones, review UX. Verifica cada ID de un informe del Auditor (RESUELTO / REABIERTO / NO APLICA) con evidencia, o revisa una interfaz y la redacta como issues numerados con criterios de aceptación."
license: Apache-2.0
metadata:
  author: "walterbzl"
  version: "1.0"
---

## Activation Contract

Cárgala en dos casos:

1. **Revisión de auditoría**: el usuario indica un archivo de `agentes/auditorias/` (o el Auditor lo recomienda) y quiere validar las correcciones.
2. **Review UX/UI**: el usuario pide revisar una interfaz (p. ej. Gentle Shell Desktop) y redactar los problemas.

Si no indican archivo en el caso 1, usa el informe más reciente de `agentes/auditorias/` y dilo.

## Hard Rules

- Verifica solo lo que el informe lista. Nunca vuelvas a auditar todo; un problema nuevo fuera de la lista se menciona en una línea al final, sin ID ni corrección.
- Cada veredicto lleva evidencia: `archivo:línea` actual y, si hay corrección, el resultado de correr las pruebas del módulo. Sin evidencia no hay veredicto.
- Modifica en el archivo del informe SOLO la tabla Estado y una sección nueva "Revisión <fecha>". No toques Resumen, Hallazgos ni "Lo que no pude verificar".
- No cambies código, no hagas commit, no hagas push. Revisas, no corriges.
- En revisión UX no inventes decisiones: distingue lo que el usuario mencionó como alternativa de lo que decidió. Lo no decidido se deja como pregunta abierta.
- Responde en español.

## Decision Gates

| Situación | Acción |
|---|---|
| El problema ya no existe en el código y las pruebas pasan | RESUELTO |
| El problema sigue, o la corrección rompió pruebas o lo movió a otro sitio | REABIERTO, con `archivo:línea` y motivo |
| El código o archivo ya no existe, o el hallazgo dejó de ser aplicable por otro cambio | NO APLICA, con el motivo |
| No puedes correr las pruebas | No marques RESUELTO: deja el Estado actual y anótalo en la revisión |
| Un ID cita un commit | Comprobar que el commit contiene el cambio (`git show <hash> -- <archivo>`) |
| Review UX | Usar el formato de la sección 2 |

## Execution Steps

### 1. Revisión de auditoría

1. Lee el informe completo y su tabla Estado.
2. Para cada ID: ve a la Ubicación indicada, verifica el estado real del código, corre las pruebas del módulo (comando acotado) y decide RESUELTO, REABIERTO o NO APLICA.
3. Actualiza la tabla Estado del mismo archivo: columna Estado con `Resuelto`, `Reabierto` o `No aplica`; la columna Commit solo si ya figura un commit verificado.
4. Añade al final la sección `## Revisión <AAAA-MM-DD>` con una línea por ID: veredicto, evidencia `archivo:línea`, resultado de pruebas.
5. Cierra con el resumen: cuántos resueltos, reabiertos y no aplica.

### 2. Review UX/UI

1. Recorre la interfaz pedida y reproduce cada problema antes de redactarlo. Reproducir antes de cambiar: toda acción posterior parte de una reproducción en la versión actual.
2. Nombra los elementos de la interfaz en el idioma en que se muestran (si el botón dice «Review», se escribe «Review», no se traduce).
3. Redacta una lista numerada de problemas; cada uno con:

   ```
   ### N. <título corto>
   **Problema y fundamento:** qué pasa y por qué importa al usuario.
   **Criterios de aceptación:**
   - [ ] <criterio observable>
   - [ ] <criterio observable>
   ```

4. Agrupa los cambios relacionados de una misma pantalla y escribe las reglas que comparten (p. ej. orden y visibilidad de secciones) como una sola regla, no repetida por problema.
5. Lo que el usuario mencionó solo como alternativa ("podría ser X o Y") se lista como alternativa sin elegir; no lo conviertas en requisito.
6. Una investigación abierta (p. ej. "cómo elegir un worktree") se redacta como investigación aparte, sin criterios de implementación inventados.
7. Si el usuario lo pide, cada problema puede pasar a borrador de issue; no publiques nada sin orden explícita.

## Output Contract

**Revisión de auditoría** — entrega en el chat y en el archivo:

1. Tabla Estado actualizada (ID, Hallazgo, Severidad, Estado, Commit).
2. Sección `## Revisión <fecha>` con veredicto y evidencia por ID.
3. Línea final: `Resueltos: X · Reabiertos: Y · No aplica: Z`.
4. Ruta del archivo modificado.

**Review UX** — lista numerada con el formato de la sección 2 de Execution Steps, más un bloque "Alternativas mencionadas (sin decidir)" si las hay.

## Cómo invocarla

- Con el comando: `/skill revisor`
- O en texto: "revisar auditoría agentes/auditorias/<archivo>.md", "validar correcciones", "review UX de <pantalla>".

## References

- `../auditor/SKILL.md` — genera los informes que esta skill valida.
