# proyecto-alfa — módulo de facturación (feature)
Objetivo: emitir facturas desde el backend de ProyectoAlfa y mostrarlas en el frontend. Rama feat/facturas.
Pruebas: npm test (vitest). Entrega: ask-on-risk.

## Specs
- **S1 Emitir factura.** Usuario: "quiero emitir la factura desde la ficha del cliente" y "que quede guardada con su folio". Criterio: folio único.
- **S2 Listado.** Usuario: "necesito ver todas las facturas del mes". Filtro por mes y cliente.
- **S3 Anular.** Sin cita; criterio: la anulación deja rastro.

## Contract (decisiones técnicas compartidas)
- Folio = serie + correlativo de 6 dígitos.
- Moneda: siempre CLP.

## Tasks
| ID | Título | Specs | Owner | Estado | Commits | Evidencia | Findings | Riesgo |
|---|---|---|---|---|---|---|---|---|
| T1 | Caso de uso EmitirFactura | S1 | writer | hecha | 7fb679e | 6 pruebas verdes | — | bajo |
| T2 | Repositorio de facturas (SQL) | S1, S2 | writer (migración incluida) | en curso | — | — | revisar índice por folio | medio |
| T3 | Endpoint GET /facturas?mes= | S2 | writer | bloqueada | — | espera el esquema del cliente | — | — |
| T4 | Anular factura | S3 | parent | hecha | a91c0d2, b82e1f3, c3d4e5f | RED: 3 pruebas fallan sin la regla. GREEN: 3/3 verdes tras implementar anulación con rastro en la tabla de auditoría y notificación al contador. | — | alto |
| T5 | Pantalla de listado | S2 | writer | pendiente | — | — | — | — |
| T6 | Exportar a PDF | S1 | writer | descartada | — | el usuario lo quitó | — | — |

## Log
- L1 Usuario (literal): "quiero emitir la factura desde la ficha del cliente y ver todas las facturas del mes"
- L2 (2026-04-02) T1 hecha con 6 pruebas.
  Continuación: el repositorio usa el pool de pruebas.
- L3 Análisis: el folio se calcula en la base.
