/*
 * adq_fn_listar_cosas
 * Descripción: una página de cosas con cursor.
 *   Sigue en la segunda línea.
 * Creado: 2026-01-01 · alguien · primera versión
 * Última edición: 2026-01-02 · alguien · agrega p_limite
 * Prueba: SELECT * FROM adq_fn_listar_cosas(1, 'todas', p_limite => 5);
 */
CREATE FUNCTION adq_fn_listar_cosas(
  p_usuario_id integer,
  p_bandeja text, -- la bandeja; no es un DEFAULT 'x'
  p_filtros jsonb DEFAULT '{}',
  p_descendente boolean DEFAULT false,
  p_cursor_id integer DEFAULT NULL,
  p_limite integer DEFAULT 50
)
RETURNS TABLE (id integer, valor text)
LANGUAGE sql
STABLE
AS $$
  SELECT 1, 'LANGUAGE plpgsql; CREATE FUNCTION no_soy_real()' FROM adq_vw_cosa;
$$;
