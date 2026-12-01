-- Primera versión de dos funciones y una vista.
CREATE OR REPLACE FUNCTION public.rc_proc_c_get_algo(p_id integer)
RETURNS TABLE("ID" integer, "NOMBRE" character varying)
LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY SELECT 1, 'v1'::varchar;
END;
$function$;

CREATE OR REPLACE FUNCTION public.rc_proc_c_get_otro(p_a character varying, "P_B" timestamp without time zone DEFAULT NULL::timestamp without time zone, integer)
RETURNS integer
LANGUAGE sql
AS $$ SELECT 1 $$;

CREATE OR REPLACE VIEW public.vista_algo AS
SELECT 1 AS uno;

CREATE TABLE ignorada (id integer);
