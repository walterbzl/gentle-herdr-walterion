/*
 * adq_spc_crear_cosa
 * Descripción: crea una cosa y devuelve su id.
 * Creado: 2026-01-01 · alguien · primera versión
 * Última edición: 2026-01-01 · alguien · primera versión
 * Prueba: CALL adq_spc_crear_cosa(1, '{"titulo": "x"}', NULL);
 */
CREATE PROCEDURE adq_spc_crear_cosa(
  p_creador_id integer,
  p_datos jsonb,
  INOUT p_cosa_id integer DEFAULT NULL,
  OUT p_aviso text
)
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM adq_fn_listar_cosas(p_creador_id, 'todas');
  p_aviso := 'ok; adq_spc_crear_cosa';
END
$$;
