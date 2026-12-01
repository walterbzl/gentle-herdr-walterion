# REGLAS DE TRABAJO

## Terminales permitidas (HERDR)
Solo existen 3 terminales. No abrir otras.
1. ORQUESTADOR — Opus 5.5
2. AGENTE BE + SQL — Sonnet 5.5
3. AGENTE FE — Sonnet 5.5

## Ejecución
- Con Gentle Shell se PERMITEN los subagentes (gentle-ai-explore, gentle-ai-worker, gentle-ai-verify y los jueces jd-*/review-*) según la orquestación de Gentle Shell y el perfil «Flujo»; úsalos con criterio dentro de tu propia terminal.
- Los subagentes son internos de cada terminal: nunca abren terminales nuevas ni sustituyen la comunicación entre las 3 terminales (mensajes nativos o flujo-msg).
- Con Claude Code no existen esos subagentes: el trabajo es INLINE y SECUENCIAL dentro de la propia terminal.

## Comunicación entre agentes (dinámica)
Las 3 terminales son sesiones independientes. Se comunican SOLO por mensajes entre terminales; los subagentes de Gentle Shell no son un canal de comunicación.

Canal (en este orden de prioridad):
1. Comunicación NATIVA del entorno:
   - Gentle Shell: mensajes entre orquestadores/sesiones (tarjetas `🤖 Emisor → 🤖 Receptor`) dentro del mismo perfil local.
   - Claude Code: el mecanismo nativo de mensajería entre sesiones que tenga disponible tu versión.
2. Fallback (si no hay canal nativo): buzón en archivos `.agents/inbox/<AGENTE>.md` (append-only, nunca borrar mensajes).

Reglas:
- "Mensaje en cola" ≠ entregado ni leído. No asumir que el receptor lo vio: esperar ACK.
- Todo mensaje referencia el issue y el documento de la tarea; NO parafrasear la spec, apuntar a ella
  (los textos exactos, errores y ejemplos deben llegar intactos).
- Mensajes cortos: un objetivo por mensaje.
- Solo el ORQUESTADOR asigna trabajo. BE y FE se hablan directo solo para dudas del contrato de la API,
  con copia al ORQUESTADOR.
- Cualquier cambio de contrato de la API lo aprueba el ORQUESTADOR antes de implementarse.

Formato de mensaje:
[DE] → [PARA] | <ISSUE> | <TIPO: ASIGNACION | PREGUNTA | BLOQUEO | ENTREGA | ACK | CAMBIO_CONTRATO>
Ref: <ruta del documento de tarea / sección>
Mensaje: <1-3 líneas>
Necesito: <acción concreta o "nada">

Ejemplo:
ORQUESTADOR → AGENTE_BE_SQL | CRS-142 | ASIGNACION
Ref: .agents/tasks/CRS-142.md#tarea-be
Mensaje: Implementar publicación de reviews de cursos según la tarea BE.
Necesito: ACK y reporte de ENTREGA con resultado de los 3 tests.

## Protocolo de review (en este orden)
1. `linear get_issue <ID>` → leer criterios de aceptación antes de tocar código.
2. Codegraph (si es necesario) → ubicar dependencias e impacto sin leer archivos completos.
3. `Grep "<símbolo>"` → localizar usos concretos.
4. `Read <archivo>` → solo los archivos afectados.
5. `Edit <archivo>` → cambios puntuales, nunca reescribir archivos enteros sin motivo.
6. Review secuencial: dominio → persistencia/SQL → tests (NO en paralelo).

Ejemplo:
- linear get_issue CRS-142
- Codegraph: dependencias de CourseRepository
- Grep "CourseRepository"
- Read src/courses/Courses.ts
- Edit CourseReviewPublisher.ts

## Ahorro de tokens
- No releer el repo completo en cada review.
- No volver a leer archivos ya leídos en la sesión salvo que hayan cambiado.
- Respuestas y reportes breves: qué se cambió, dónde y por qué.

## Tests obligatorios
1. Unit — caso de uso
2. Integration — repositorio
3. Acceptance — API
Una tarea no está terminada si alguno de los 3 falla o falta.
