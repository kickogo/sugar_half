CREATE OR REPLACE FUNCTION sugar_half.field_expr(k text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF k IS NULL OR k !~ '^[a-zA-Z_][a-zA-Z0-9_]{0,63}$' THEN RAISE EXCEPTION 'Invalid field'; END IF;
  RETURN CASE WHEN k='_id' THEN 'id' ELSE format('(body->%L)', k) END;
END $function$;
