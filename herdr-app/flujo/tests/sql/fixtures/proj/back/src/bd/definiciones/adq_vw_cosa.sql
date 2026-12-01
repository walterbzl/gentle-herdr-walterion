/*
 * adq_vw_cosa
 * Descripción: las cosas activas.
 * Creado: 2026-01-01 · alguien · primera versión
 * Última edición: 2026-01-01 · alguien · primera versión
 * Prueba: SELECT * FROM adq_vw_cosa LIMIT 5;
 */
CREATE VIEW adq_vw_cosa AS
SELECT c.id, c.nombre FROM cosas c WHERE c.est = 1;
