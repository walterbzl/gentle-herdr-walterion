DROP FUNCTION IF EXISTS public.rc_proc_c_get_algo(integer);
DROP FUNCTION IF EXISTS public.rc_proc_c_get_otro(character varying, timestamp without time zone, integer), public.no_existe();

-- Segunda versión: cambia la firma.
CREATE FUNCTION public.rc_proc_c_get_algo(p_id integer, p_extra text DEFAULT 'x')
RETURNS TABLE("ID" integer, "NOMBRE" character varying, "EXTRA" text)
LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY SELECT 1, 'v2'::varchar, p_extra;
END;
$function$;

CREATE MATERIALIZED VIEW public.mv_resumen AS SELECT 1 AS n;

CREATE TRIGGER trg_auditar_algo AFTER DELETE ON public.cosas FOR EACH STATEMENT EXECUTE PROCEDURE public.auditar_algo();
