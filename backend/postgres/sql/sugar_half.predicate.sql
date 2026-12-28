CREATE OR REPLACE FUNCTION sugar_half.predicate(f jsonb, depth integer)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  kind text := f->>0;
  k text := f->>1;
  expr text;
  part jsonb;
  terms text[] := '{}';
  sign text;
BEGIN
  IF depth>10 OR jsonb_typeof(f) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid filter'; END IF;
  IF kind IN ('and','or') THEN
    FOR part IN SELECT value FROM jsonb_array_elements(f->1) LOOP
      terms := array_append(terms, sugar_half.predicate(part,depth+1));
    END LOOP;
    IF cardinality(terms)=0 THEN RAISE EXCEPTION 'Empty filter'; END IF;
    RETURN '(' || array_to_string(terms, CASE WHEN kind='and' THEN ' AND ' ELSE ' OR ' END) || ')';
  END IF;
  expr := sugar_half.field_expr(k);
  IF f->2 IS NULL THEN RAISE EXCEPTION 'Missing argument'; END IF;
  IF kind='literal' AND k='searchText' THEN
    RETURN format('strpos(lower(body->>''searchText''),lower(%L)) > 0', f->>2);
  ELSIF kind='in' THEN
    FOR part IN SELECT value FROM jsonb_array_elements(f->2) LOOP
      terms := array_append(terms, sugar_half.predicate(jsonb_build_array('eq',k,part),depth+1));
    END LOOP;
    IF cardinality(terms)=0 THEN RETURN 'FALSE'; END IF;
    RETURN '(' || array_to_string(terms,' OR ') || ')';
  END IF;
  sign := CASE kind WHEN 'eq' THEN '=' WHEN 'gt' THEN '>' WHEN 'lt' THEN '<' WHEN 'lte' THEN '<=' END;
  IF sign IS NULL THEN RAISE EXCEPTION 'Invalid comparison'; END IF;
  RETURN expr || sign || CASE WHEN k='_id' THEN format('%L',f->>2) ELSE format('%L::jsonb', f->2) END;
END $function$;
