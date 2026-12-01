---
name: auditar-pruebas
description: "Trigger: auditar pruebas, auditar tests, estrategia TDD, tests frágiles, hotfix lento, vitest lento. Audita la estrategia de pruebas de un repo o componente (Vitest/TS/Vue/Pinia) y propone mejoras; solo lectura."
license: Apache-2.0
metadata:
  author: "walterbzl"
  version: "1.2"
---

## Activation Contract

Cárgala cuando el usuario quiera auditar su estrategia de pruebas (TDD) porque los cambios pequeños o hotfixes son lentos, o porque los tests se rompen con facilidad o piden mucho mantenimiento. Alcance: el repo o componente actual (carpeta con su propio `package.json`). El equipo la usa también desde el botón «Auditar pruebas» de Herdr, que copia el prompt `Usa la skill auditar-pruebas sobre <carpeta del componente>`; no adjunta archivos: la evidencia la eliges tú con la selección de abajo.

## Hard Rules

- Solo lectura por defecto: propone, no edita. Solo edita si el usuario lo pide de forma explícita ("aplícalo", "haz el refactor").
- Tú eliges la evidencia; no pidas al usuario que adjunte archivos.
- Cada hallazgo lleva evidencia `path:línea`. Sin evidencia no hay hallazgo.
- Directo y práctico: nada de teoría genérica, nada de definiciones de TDD.
- No leer `node_modules/`, `dist/`, `coverage/`, `.env*` ni credenciales.
- No ejecutar la suite completa sin que lo pidan. Medir el tiempo solo con un comando acotado que el usuario autorice.
- Responde en español.

## Decision Gates

| Situación | Acción |
|---|---|
| Monorepo o varios componentes | Por defecto auditar un componente (el que tenga más tests o más cambios recientes, y decirlo). Si piden "ambos" o "todo": un informe único, top 3 global, tabla de mínimos con una columna por componente, frontend primero |
| Backend sin capa de repositorios (SQL directo en servicios) | Tratar "servicio con SQL" como el equivalente de repositorio y decirlo |
| Tests que usan una DB real | Aplicar el chequeo de integración con base compartida (paso 2.6) |
| Sin `vitest.config.*` | Mirar el bloque `test` de `vite.config.*`; si no hay, reportar "sin config: valores por defecto" |
| Hay jest o playwright | Auditarlos igual (puntos 1, 2, 4) y marcar el runner en cada hallazgo |
| Menos de 3 archivos de test | Auditar los que haya y decirlo; no inventar hallazgos |
| Test sin código probado localizable | Descartarlo como muestra; elegir otro |
| El usuario pide aplicar cambios | Editar solo los archivos de test acordados; correr únicamente ese test |

## Execution Steps

### 1. Seleccionar la evidencia (en este orden)

1. `package.json`: scripts de test, `vitest`, `@vue/test-utils`, `msw`, `pinia`, `jest`, `playwright`, `typescript`.
2. `vitest.config.*` o `vite.config.*`, más `jest.config.*` y `playwright.config.*` si existen.
3. `tsconfig*.json`: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitAny`.
4. Estructura de tests: `git ls-files '*.test.*' '*.spec.*' '*/tests/*' '*/__tests__/*'` (o equivalente con `find`/`grep` si no hay shell) agrupado por carpeta (domain, use cases, repositories, api, components, stores, composables).
5. Muestra de 2 a 3 tests con el código que prueban. Señales para elegir, contadas con `git grep -c` o `grep -c` por archivo: `vi.mock`, selectores de clase CSS (`find('.`, `findAll('.`, `querySelector('.`), `mockResolvedValueOnce` encadenados; y el cambiado más recientemente (`git log -3 --name-only --format= -- <carpeta de tests>`, si hay git). Elegir el que más señales tenga, no solo el más mockeado. Leer cada test completo y su código.

### 2. Evaluar exactamente estos 5 puntos

1. **Acoplamiento a la implementación.** Buscar aserciones sobre estado interno (`wrapper.vm.<estado propio>`, nombres de `ref`, `setupState`; `wrapper.vm.$nextTick()` y otras APIs públicas de Vue NO cuentan), clases CSS o selectores estructurales, `toHaveBeenCalledWith` a métodos internos, `spy` sobre funciones privadas, snapshots grandes. Alternativa: probar por rol, texto o `data-testid` estable, y por entradas/salidas públicas.
2. **Exceso de `vi.mock()`.** Contar `vi.mock` por archivo y qué se mockea: servicios propios, composables, stores de Pinia (`createTestingPinia` con `stubActions` que ocultan lógica real). Alternativas: MSW en el borde HTTP, `createPinia()` real con la pieza real, repositorio en memoria (fake) para casos de uso, integración ligera. Mockear solo bordes que no se controlan (red, reloj, azar, correo).
3. **Solapamiento con TypeScript.** Tests que verifican tipo o forma que el compilador ya garantiza (`typeof x === 'string'`, "devuelve un array", campos requeridos presentes, props con tipo estricto, enums cerrados). Conservar los casos borde de runtime que los tipos no cubren (datos externos, parseo, límites). Indicar si `strict` está apagado: ahí el solapamiento no aplica.
4. **Configuración y rendimiento de Vitest.** Revisar `environment` global (`jsdom`/`happy-dom` sobre lógica pura), `globals`, `setupFiles` pesados, `pool`/`isolate`, `include`/`exclude`, `coverage` siempre activo en dev, carpetas que mezclan UI y lógica. Propuesta concreta: `environment: 'node'` por defecto y `jsdom` solo para componentes, con `environmentMatchGlobs` o `projects` (proyectos `unit-node` y `ui-dom`) según la versión de Vitest instalada. Si ya hay `projects`, auditar la mantenibilidad de sus listas `include`/`exclude` hechas a mano y los `testTimeout` altos que esconden tests lentos.
5. **Test-First vs Test-After por capa.** Mapear las carpetas reales del repo al mapa de abajo y señalar dónde hoy se hace lo contrario.
6. **Integración con base compartida** (cuando hay tests contra una DB real). Buscar: `describe.skipIf`/`it.skipIf` según una variable de entorno (falso verde si falta), uso de la misma base que el servidor de desarrollo, DDL o bloqueos (`ALTER`, `RENAME`, `LOCK`, `pg_advisory_*`), `COMMIT` real con limpieza manual en `afterAll`, timeouts largos en `beforeAll`, y si la integración corre dentro del `npm test` por defecto. Propuesta: base o esquema dedicado (o contenedor), script `test:integracion` que falla si falta la variable en vez de saltarse, proyecto de Vitest aparte con `fileParallelism: false`.

### 3. Mínimo de pruebas del equipo (por componente)

Verificar cada una y reportar **presente / falta** con ruta:

| # | Prueba | Qué buscar |
|---|---|---|
| 1 | Unitaria de caso de uso | Test del caso de uso con repositorio en memoria o fake, sin HTTP ni DB |
| 2 | Integración de repositorio | Test del repositorio contra DB real o de prueba (o contenedor), sin mockear el cliente DB |
| 3 | Aceptación de la API | Test que llama el endpoint real (supertest/fetch contra la app) con servicio y DB reales (de prueba), y valida status y cuerpo. HTTP real con controllers o pool mockeados cuenta como **parcial**, no presente |

Si falta alguna, dar la ruta propuesta del archivo y el primer caso a cubrir. Un componente frontend sin API: marcar 3 como "n/a" y decir por qué.

### 4. Mapa TDD estricto vs test-after por capa

| Capa | Enfoque | Por qué |
|---|---|---|
| Dominio y casos de uso | TDD estricto | Lógica pura, rápida en `node`, contrato estable |
| Repositorios y adaptadores (DB, HTTP, colas) | Test-after con integración ligera | El valor está en hablar con el borde real; el diseño cambia al descubrirlo |
| Componentes UI y composables | Test-after o integración ligera (rol/texto, MSW) | La interfaz cambia a diario; probar comportamiento visible |
| Stores de Pinia | Probar a través del componente o del caso de uso; unitario solo si tiene lógica propia | Evita duplicar |
| Ruta de hotfix | Reproducir con UN test de aceptación o integración que falle, luego arreglar | Prueba el bug real sin reescribir tests de implementación |

Ajustar el mapa a la arquitectura real encontrada; no copiarlo tal cual si el repo usa otras carpetas.

## Output Contract

Entrega exactamente estas secciones, en este orden:

1. **Evidencia usada**: lista corta de archivos leídos y qué muestra se eligió y por qué.
2. **Los 3 mayores puntos de fricción**: ordenados por impacto en hotfixes. Cada uno: título, `path:línea` de evidencia (varios si aplica), por qué frena un cambio pequeño, arreglo en 1–2 líneas. Cubrir los 5 puntos en el diagnóstico; los que no entren al top 3 van en 1 línea bajo "Otros hallazgos (puntos 1–5)".
3. **Antes vs. Después**: UN archivo de test real de la muestra, el que mejor ilustre el problema. Bloque "Antes" (extracto fiel con `path:línea`) y bloque "Después" (versión refactorizada aplicando las recomendaciones), más 2–4 viñetas de qué cambió y por qué es más rápido de mantener.
4. **Mínimo del equipo**: tabla de 3 filas, presente / falta, con rutas.
5. **Mapa TDD estricto vs test-after**: tabla corta por capa, adaptada al repo.
6. **Siguiente paso**: una línea. Ofrecer aplicar el refactor, pero no hacerlo sin pedido explícito.

Si no hay evidencia suficiente, decirlo en "Evidencia usada" y reportar solo lo comprobable.

## Cómo invocarla

- Con el comando: `/skill auditar-pruebas`
- O pidiéndolo en texto: "audita mis pruebas", "mis tests son frágiles", "los hotfixes son lentos por los tests", "vitest está lento".
- Desde Herdr: el botón «Auditar pruebas» (pestaña Cumplimiento) copia el prompt `Usa la skill auditar-pruebas sobre <carpeta del componente>` al portapapeles; pégalo en la sesión de Gentle Shell. No adjunta ni elige archivos.
- Para aplicar cambios, pedirlo después de ver el informe: "aplica el refactor del punto 3".

## References

- `references/` no es necesario: toda la guía vive en este archivo.
- Complementa las skills `vitest`, `vue-pinia-best-practices` y `typescript-advanced-types`; si faltan, igual funciona.
