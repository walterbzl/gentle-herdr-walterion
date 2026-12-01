# PLANTILLA DE TAREA — guardar como `.agents/tasks/<ISSUE>.md`

# <ISSUE> — <título>

## Spec (copiada TEXTUAL del issue, no parafrasear)
> <pegar aquí el texto exacto de Linear>

## Criterios de aceptación
- [ ] AC1:
- [ ] AC2:

## Contrato de la API
- Método y ruta:
- Request:
- Response OK:
- Errores:

## Tarea BE
- Objetivo:
- Archivos probables:
- Esfuerzo: HIGH / MEDIUM
- Tests: unit / integration / acceptance

## Tarea FE
- Objetivo:
- Archivos probables:
- Depende de: <endpoint>
- Esfuerzo: HIGH / MEDIUM

## Log de comunicación
| Hora | De → Para | Tipo | Resumen |
|---|---|---|---|

## Estado
- BE: pendiente / en curso / entregado
- FE: pendiente / en curso / entregado
- Review final: pendiente / aprobada

---

# EJEMPLO ILUSTRATIVO — CRS-142
(Los textos de spec y criterios son de ejemplo; reemplazar por los reales de `linear get_issue CRS-142`.)

# CRS-142 — Publicar reviews de cursos

## Spec (textual del issue)
> <texto exacto obtenido con linear get_issue CRS-142>

## Criterios de aceptación
- [ ] AC1: <criterio real del issue>
- [ ] AC2: <criterio real del issue>

## Contrato de la API
- Método y ruta: <definido por el ORQUESTADOR>
- Request: <campos>
- Response OK: <código + body>
- Errores: <códigos + mensajes exactos>

## Tarea BE
- Objetivo: implementar la publicación de la review en el dominio y persistirla.
- Archivos probables: src/courses/Courses.ts, CourseReviewPublisher.ts, CourseRepository
- Review: Codegraph → Grep "CourseRepository" → Read src/courses/Courses.ts → Edit CourseReviewPublisher.ts
- Esfuerzo: HIGH (dominio + persistencia)
- Tests:
  - Unit: caso de uso de publicar review
  - Integration: CourseRepository contra BD
  - Acceptance: endpoint de publicación

## Tarea FE
- Objetivo: formulario/acción para publicar la review consumiendo el endpoint.
- Depende de: endpoint de publicación (BE)
- Esfuerzo: MEDIUM

## Log de comunicación
| Hora | De → Para | Tipo | Resumen |
|---|---|---|---|
| 10:00 | ORQUESTADOR → AGENTE_BE_SQL | ASIGNACION | Ref: #tarea-be |
| 10:01 | AGENTE_BE_SQL → ORQUESTADOR | ACK | Recibido |
| 10:02 | ORQUESTADOR → AGENTE_FE | ASIGNACION | Ref: #tarea-fe |
