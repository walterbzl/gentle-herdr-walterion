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
