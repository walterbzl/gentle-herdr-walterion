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

## Tarea backend
- Objetivo:
- Archivos probables:
- Esfuerzo: HIGH / MEDIUM
- Tests: unit / integration / acceptance

## Tarea frontend
- Objetivo:
- Archivos probables:
- Depende de: <endpoint>
- Esfuerzo: HIGH / MEDIUM

## Registro de avances
| Hora | Quién | Tipo | Resumen |
|---|---|---|---|

## Estado
- Backend: pendiente / en curso / terminado
- Frontend: pendiente / en curso / terminado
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
- Método y ruta: <definido en esta tarea antes de implementar>
- Request: <campos>
- Response OK: <código + body>
- Errores: <códigos + mensajes exactos>

## Tarea backend
- Objetivo: implementar la publicación de la review en el dominio y persistirla.
- Archivos probables: src/courses/Courses.ts, CourseReviewPublisher.ts, CourseRepository
- Review: Codegraph → Grep "CourseRepository" → Read src/courses/Courses.ts → Edit CourseReviewPublisher.ts
- Esfuerzo: HIGH (dominio + persistencia)
- Tests:
  - Unit: caso de uso de publicar review
  - Integration: CourseRepository contra BD
  - Acceptance: endpoint de publicación

## Tarea frontend
- Objetivo: formulario/acción para publicar la review consumiendo el endpoint.
- Depende de: endpoint de publicación (backend)
- Esfuerzo: MEDIUM

## Registro de avances
| Hora | Quién | Tipo | Resumen |
|---|---|---|---|
| 10:00 | sesión | AVANCE | Contrato del endpoint definido |
| 10:01 | sesión | AVANCE | Caso de uso de publicar review con su test unitario |
| 10:02 | sesión | PENDIENTE | Formulario del frontend, depende del endpoint |
