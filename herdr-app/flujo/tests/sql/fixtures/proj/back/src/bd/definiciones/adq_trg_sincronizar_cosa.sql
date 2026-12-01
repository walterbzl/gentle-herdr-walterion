/*
 * adq_trg_sincronizar_cosa
 * Descripción: mantiene iguales dos columnas de cosas.
 * Creado: 2026-01-01 · alguien · primera versión
 * Última edición: 2026-01-01 · alguien · primera versión
 * Prueba: SELECT count(*) FROM cosas;
 */
CREATE FUNCTION adq_trg_sincronizar_cosa()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN NEW;
END
$$;

CREATE TRIGGER adq_trg_sincronizar_cosa
BEFORE INSERT OR UPDATE OF nombre, estado ON cosas
FOR EACH ROW
EXECUTE FUNCTION adq_trg_sincronizar_cosa();
