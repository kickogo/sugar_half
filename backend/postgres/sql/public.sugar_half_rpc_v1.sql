CREATE OR REPLACE FUNCTION public.sugar_half_rpc_v1(p_token text, p_batch jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  item jsonb;
  target text;
  action text;
  cond text;
  ordering text;
  pair jsonb;
  patch text;
  k text;
  delta bigint;
  cap int;
  n bigint;
  answer jsonb;
  results jsonb := '[]';
  expected jsonb := p_batch->'expected';
  preview boolean := (p_batch->>'preview')::boolean;
  idx int := 0;
BEGIN
  IF p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$' OR NOT EXISTS (
    SELECT FROM sugar_half.rpc_key WHERE digest=sha256(convert_to(p_token,'UTF8'))
  ) THEN RAISE EXCEPTION 'Denied' USING ERRCODE='42501'; END IF;
  IF preview IS NULL OR jsonb_typeof(p_batch->'ops') IS DISTINCT FROM 'array'
    OR jsonb_typeof(expected) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_batch->'ops') NOT BETWEEN 1 AND 128
    OR octet_length(p_batch::text)>2097152
  THEN RAISE EXCEPTION 'Invalid batch'; END IF;
  -- Only mini writers contend. Never wait on another mini batch.
  IF EXISTS (SELECT FROM jsonb_array_elements(p_batch->'ops') WHERE value->>'action'<>'get') THEN
    PERFORM 1 FROM sugar_half.rpc_key WHERE digest=sha256(convert_to(p_token,'UTF8')) FOR UPDATE NOWAIT;
    IF NOT FOUND THEN RAISE EXCEPTION 'Denied'; END IF;
  END IF;
  BEGIN
    FOR item IN SELECT value FROM jsonb_array_elements(p_batch->'ops') LOOP
      target := item->>'table';
      action := item->>'action';
      IF target IS NULL OR target NOT IN ('mp_account_deactivation_requests','mp_addresses','mp_admin_invites','mp_audit_events','mp_benefit_redemptions','mp_benefits','mp_cart','mp_goods','mp_idempotency_records','mp_licenses','mp_notices','mp_orders','mp_order_notifications','mp_outbox','mp_payment_attempts','mp_public_config','mp_refunds','mp_roles','mp_scores_log','mp_scores_store','mp_score_ledgers','mp_security_events','mp_store_configs','mp_users') THEN RAISE EXCEPTION 'Invalid table'; END IF;
      IF action IN ('add','set','update') AND jsonb_typeof(item->'body') IS DISTINCT FROM 'object'
        THEN RAISE EXCEPTION 'Invalid body'; END IF;
      IF action IN ('get','update','remove') THEN
        IF item ? 'where' THEN cond := sugar_half.predicate(item->'where',0);
        ELSIF action='get' THEN cond := 'TRUE';
        ELSE RAISE EXCEPTION 'Unsafe write'; END IF;
      END IF;
      IF action='get' THEN
        cap := coalesce((item->>'size')::int,1000);
        IF cap NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Invalid limit'; END IF;
        ordering := '';
        FOR pair IN SELECT value FROM jsonb_array_elements(item->'order') LOOP
          ordering := ordering || sugar_half.field_expr(pair->>0) ||
            CASE WHEN pair->>1='desc' THEN ' DESC NULLS LAST,' ELSE ' ASC,' END;
        END LOOP;
        EXECUTE format('SELECT coalesce(jsonb_agg(t.body || jsonb_build_object(''_id'',t.id)),''[]''::jsonb)
          FROM (SELECT id,body FROM sugar_half.%I WHERE %s ORDER BY %s id LIMIT %s) t',
          target,cond,ordering,cap) INTO answer;
      ELSIF action IN ('add','set') THEN
        EXECUTE format('INSERT INTO sugar_half.%I (id,body) VALUES ($1,$2)',target) ||
          CASE WHEN action='set' THEN ' ON CONFLICT (id) DO UPDATE SET body=excluded.body' ELSE '' END
          USING item->>'id',item->'body';
        answer := item->'id';
      ELSIF action='update' THEN
        patch := 'body || $1';
        FOR k,delta IN SELECT key,value::bigint FROM jsonb_each_text(item->'inc') LOOP
          PERFORM sugar_half.field_expr(k);
          patch := patch || format(' || jsonb_build_object(%L,coalesce((body->>%L)::bigint,0)+%L::bigint)',k,k,delta);
        END LOOP;
        EXECUTE format('UPDATE sugar_half.%I SET body=%s WHERE %s',target,patch,cond) USING item->'body';
        GET DIAGNOSTICS n=ROW_COUNT;
        answer := to_jsonb(n);
      ELSIF action='remove' THEN
        EXECUTE format('DELETE FROM sugar_half.%I WHERE %s',target,cond);
        GET DIAGNOSTICS n=ROW_COUNT;
        answer := to_jsonb(n);
      ELSE RAISE EXCEPTION 'Invalid action'; END IF;
      IF idx<jsonb_array_length(expected) AND expected->idx IS DISTINCT FROM answer THEN
        RAISE EXCEPTION 'Transaction conflict' USING ERRCODE='40001';
      END IF;
      results := results || jsonb_build_array(answer);
      idx := idx+1;
    END LOOP;
    IF preview THEN RAISE EXCEPTION 'Preview' USING ERRCODE='Z0001'; END IF;
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  RETURN results;
END $function$;
