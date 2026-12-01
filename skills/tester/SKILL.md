---
name: tester
description: "Trigger: tester, probar la app, QA, pruebas de punta a punta, smoke test, regresión. Ejecuta las pruebas de la app (unitarias, integración, aceptación/e2e) con las reglas del equipo y guarda el informe en agentes/auditorias/; no cambia código salvo pedido explícito."
license: Apache-2.0
metadata:
  author: "walterbzl"
  version: "1.0"
---

## Activation Contract

Cárgala cuando el usuario pida probar la app, hacer QA, un smoke test, pruebas de punta a punta o una regresión ("tester", "probar la app", "QA", "smoke test", "regresión"). Alcance: el repo, componente o rama indicado; si no se indica, el repo actual (en monorepo, cada componente con su propio manifiesto). Para auditar la estrategia de pruebas (fragilidad, mocks) usa `auditar-pruebas`; para revisar código, `auditor`. El informe lo puede verificar después la skill `revisor`.

## Hard Rules

- Nunca cambies código, pruebas ni configuración salvo pedido explícito ("corrige", "aplícalo"). Tú ejecutas y reportas.
- Nunca pruebes contra producción. Si la configuración de pruebas apunta a una base o servicio compartido o de producción (host que no sea `localhost`, `127.0.0.1`, un contenedor local o una base claramente de prueba), NO ejecutes: muestra qué variable o archivo apunta ahí (sin imprimir credenciales) y pide un OK explícito del usuario. Sin OK, esa suite va a "Lo que no pude verificar".
- No leas `.env*`, credenciales ni `node_modules/`. Para detectar el destino usa nombres de variables, `.env.example`, `docker-compose*`, scripts y configs de prueba; nunca imprimas valores secretos.
- Ejecuta solo comandos de prueba del propio proyecto, de uno en uno, en primer plano y con tiempo máximo. No instales dependencias, no migres bases de datos ni borres datos sin pedido explícito.
- Cada hallazgo es un fallo o bug reproducido por ti, con pasos de reproducción y evidencia (salida del comando recortada, `archivo:línea`). Lo que no reproduces va a "Lo que no pude verificar", nunca a Hallazgos. Solo `{confianza: alta}`.
- Un test que falla por el entorno (servicio apagado, variable ausente) no es un bug del código: repórtalo como "no verificado" con el motivo.
- Usa el navegador solo si el usuario lo pide, con la skill de navegador disponible; sin ella, dilo y omite esa parte.
- El informe SIEMPRE se guarda en `agentes/auditorias/tester_<NNN>_<AAAAMMDD>.md`: `<NNN>` = siguiente número libre de 3 dígitos entre los archivos `tester_*` de esa carpeta, `<AAAAMMDD>` = fecha de hoy. Crea la carpeta si no existe. Es la única superficie de seguimiento.
- Responde en español.

## Decision Gates

| Situación | Acción |
|---|---|
| Entorno apunta a base compartida o producción | No ejecutar; pedir OK explícito; sin OK, anotarlo en "Lo que no pude verificar" |
| Sin scripts de prueba detectables | Reportarlo y proponer el comando; no inventar uno |
| Monorepo o repos separados | Una sección por componente en Resumen; backend y frontend se prueban cada uno con sus comandos |
| Falta una suite (p. ej. no hay e2e) | Anotarla como "no existe" en Resumen; no es hallazgo |
| Un test falla | Repetirlo una vez aislado; si falla otra vez, es hallazgo; si pasa, anotar "intermitente" en "Lo que no pude verificar" |
| Una suite supera el tiempo máximo | Cortarla, anotar tiempo y suite en "Lo que no pude verificar" |
| Piden probar la interfaz | Usar la skill de navegador; si no hay, anotarlo y seguir con las suites de código |
| Sin fallos | Hallazgos: "Sin fallos detectados en las suites ejecutadas."; el informe se guarda igual |
| Piden corregir | Corregir solo lo acordado y volver a correr únicamente esa prueba |

## Execution Steps

### 1. Detectar stack y comandos

1. Lista componentes (carpetas con manifiesto) y rama actual; `git status --short` para anotar si hay cambios sin confirmar.
2. Por componente, busca el comando de prueba: scripts de `package.json` (`test`, `test:unit`, `test:integracion`, `test:e2e`, `test:acceptance`), `dotnet test` (`*.sln`/`*.csproj`), `pytest`/`tox`, `go test ./...`, `mvn test`/`gradle test`, `Makefile`.
3. Confirma el destino del entorno (regla de producción) antes de ejecutar cualquier suite que toque DB o servicios.

### 2. Ejecutar por niveles

1. **Unitarias** → **integración** → **aceptación/e2e**, en ese orden y solo las que existan. Si un nivel falla, continúa con el siguiente solo si no depende de él; anótalo.
2. Registra por suite: comando, pasadas, falladas, omitidas y duración.
3. Para cada fallo: nombre del test, mensaje, `archivo:línea`, repetición aislada y pasos de reproducción.

### 3. Exploración de la interfaz (solo si se pide)

1. Levanta la app con el comando del proyecto (entorno local) y recorre los flujos pedidos con la skill de navegador.
2. Reproduce cada problema antes de reportarlo; anota URL, pasos, resultado esperado y obtenido, y captura o texto de evidencia.

### 4. Mínimo de pruebas del equipo (por componente)

Verifica y reporta **presente / parcial / falta / n/a** con ruta:

| # | Prueba | Qué buscar |
|---|---|---|
| 1 | Unitaria de caso de uso | Test con repositorio en memoria o fake, sin HTTP ni DB |
| 2 | Integración de repositorio | Contra DB real o de prueba, sin mockear el cliente |
| 3 | Aceptación de la API | Llama al endpoint real con servicio y DB de prueba y valida status y cuerpo; con controllers o pool mockeados es parcial |

Lo que falta es hallazgo `P-xx` 🟡 Medio solo si el componente tiene lógica que lo requiere (frontend sin API: 3 = n/a).

### 5. Informe

Asigna IDs `P-01`, `P-02`, … y guarda el archivo con el formato de Output Contract. Termina recomendando el siguiente paso.

## Output Contract

El archivo `agentes/auditorias/tester_<NNN>_<AAAAMMDD>.md` abre con la tabla Estado (la misma del Auditor) y sigue exactamente este formato:

```
## Reporte de Pruebas — [nombre]
**Fecha:** AAAA-MM-DD
**Alcance:** repo/componente/rama y entorno usado

### Estado
| ID | Hallazgo | Severidad | Estado | Commit |
|---|---|---|---|---|
| P-01 | <título corto> | 🟠 Alto | PENDIENTE | — |

### Resumen
Suites ejecutadas por componente (comando), pasadas / falladas / omitidas, duración total, y el mínimo del equipo (1 unitaria · 2 integración · 3 aceptación: presente/parcial/falta/n/a).

### Hallazgos

#### [🟠 Alto] P-01 — <Título> {confianza: alta}
**Ubicación:** archivo:línea
**Reproducción:** pasos o comando exacto.
**Evidencia:** salida recortada o resultado esperado vs obtenido.
**Sugerencia:** el cambio concreto, sin aplicarlo.

### Lo que no pude verificar
Suites no ejecutadas (entorno compartido sin OK, servicio apagado, tiempo agotado), pruebas intermitentes, interfaz no explorada.
```

Severidad: 🔴 Crítico (flujo principal roto, pérdida de datos), 🟠 Alto (fallo reproducible en funcionalidad), 🟡 Medio (prueba faltante o intermitente), 🟢 Bajo. Estado inicial `PENDIENTE`; Commit `—`.

Cierre en el chat: ruta del informe, conteo de fallos por severidad y recomendación: si hay hallazgos de código, "pasa al Auditor (`/skill auditor`) para analizar la causa"; tras correcciones, "pasa al Revisor (`/skill revisor`) para validar los IDs".

## Cómo invocarla

- Con el comando: `/skill tester`
- O en texto: "probar la app", "QA de <componente>", "smoke test", "regresión", "pruebas de punta a punta".
- Para la interfaz: "prueba también la UI en el navegador".

## References

- `../auditor/SKILL.md` — define la tabla Estado y la carpeta de informes.
- `../revisor/SKILL.md` — valida los IDs tras las correcciones.
- `../auditar-pruebas/SKILL.md` — mínimo de pruebas del equipo y auditoría de estrategia.
