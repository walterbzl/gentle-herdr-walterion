# Formato del documento ODD (Gentle AI)

Un trabajo grande tiene **un** documento: `odd/tasks/<feature>.md`. Es la fuente de verdad: lo leen el orquestador, los workers y Herdr. Una tarea = una línea; sin tablas.

## Estructura (orden fijo)

1. **Cabecera** (2–3 líneas): `# <feature>`, objetivo, rama, estrategia de entrega y comando de pruebas.
2. **`## Specs`**: `- **S1** <título>`, debajo las citas literales del usuario `  > «…»` y, si hace falta, sub-viñetas `  - …` (criterios, supuestos marcados como tales). Las citas no se resumen ni se reescriben.
3. **`## Tasks`**: exactamente una línea por tarea:

   `- [ ] T# [S#,S#] <título> — route: <ruta> — commit: <hash|n/a>`

   - `- [x]` = hecha. Pendiente = `- [ ]` sin más.
   - Si no es pendiente ni hecha, se añade al final `— status: in_progress`, `— status: blocked (espera X)` o `— status: dropped (motivo)`.
   - Lo que no cabe (aviso corto) va en `— nota: …`. Listas largas de commits y evidencias van al `## Log`, nunca en la línea.
4. **`## Log`**: `- L# (AAAA-MM-DD): …`. **L1 = el pedido original del usuario, literal.** Después: correcciones del usuario (literales y con fecha), análisis, evidencias de pruebas y siguiente paso.

## Ejemplo completo

```markdown
# exportar-informe
Botón «Exportar informe» en la pantalla de resultados. Rama feat/exportar-informe · entrega: ask-on-risk · pruebas: npm test.

## Specs
- **S1** Exportar a CSV
  > «quiero bajar los resultados filtrados a un CSV»
  - Respeta los filtros activos; separador `;`.
- **S2** Sin datos no exporta
  > «si no hay filas que el botón quede desactivado»

## Tasks
- [x] T1 [S1] caso de uso ExportarInforme con repositorio en memoria — route: writer — commit: 7fb679e
- [ ] T2 [S1] endpoint GET /informes/export — route: writer — commit: n/a — status: in_progress
- [ ] T3 [S2] botón desactivado sin filas — route: writer — commit: n/a — status: blocked (espera el diseño del estado vacío)
- [ ] T4 [S1] exportar a XLSX — route: writer — commit: n/a — status: dropped (el usuario lo descartó, L4)

## Log
- L1 (2026-03-02): «quiero bajar los resultados filtrados a un CSV y si no hay filas que el botón quede desactivado»
- L2 (2026-03-02): Análisis: el filtro ya vive en el repositorio; no hace falta tocar la vista.
- L3 (2026-03-03): T1 en verde (4 pruebas); commits 7fb679e, a91c0d2, c3d4e5f.
- L4 (2026-03-03): Usuario: «XLSX no, solo CSV». T4 descartada.
```

## Pasar la tarea a un worker

Una línea con el documento y los IDs: `Spec: odd/tasks/<feature>.md, T2, S3`. El worker lee el documento hasta `## Log` antes de editar.

## OpenSpec y Codely

- `plan.md` (Codely/OpenSpec) conserva **Goal, Decisions, Contracts y Tests**. Sus casillas de fase **referencian** las tareas ODD: `- [ ] T3 …`.
- El documento ODD es la **única lista de tareas**. No se mantiene otra en `plan.md` ni un `tasks.md` aparte; si existe, se convierte (ver abajo).

## Herramientas (en `<herdr home>/flujo/odd/`)

- `node ver.mjs <doc> [--todo|--abiertas] [--log] [--sin-color]`: lo muestra legible en la terminal (también documentos heredados).
- `node convertir.mjs <doc> [--escribir]`: pasa un documento heredado (tablas, viñetas, `1.2` de OpenSpec) a este formato. Sin `--escribir` solo muestra el resultado; con él crea `<doc>.bak-<fecha>` y reescribe. No pierde datos: lo que sobra va a `— nota:` o al Log.
