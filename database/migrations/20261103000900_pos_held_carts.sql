-- Held carts are checkout drafts, not reservations, payments or invoices.
CREATE TABLE auth.pos_held_carts (
  tenant_id uuid NOT NULL, id uuid NOT NULL, shop_id uuid NOT NULL, branch_id uuid NOT NULL,
  created_by uuid NOT NULL, updated_by uuid NOT NULL,
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 80),
  items jsonb NOT NULL CHECK (jsonb_typeof(items)='array' AND jsonb_array_length(items) BETWEEN 1 AND 100),
  status text NOT NULL CHECK (status IN ('held','discarded')),
  version integer NOT NULL CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY(tenant_id,id),
  UNIQUE(tenant_id,shop_id,branch_id,id),
  FOREIGN KEY(tenant_id,shop_id,branch_id) REFERENCES public.branches(tenant_id,shop_id,id),
  FOREIGN KEY(tenant_id,created_by) REFERENCES public.memberships(tenant_id,id),
  FOREIGN KEY(tenant_id,updated_by) REFERENCES public.memberships(tenant_id,id)
);
CREATE INDEX pos_held_carts_recent ON auth.pos_held_carts(tenant_id,shop_id,branch_id,updated_at DESC,id) WHERE status='held';

CREATE TABLE auth.pos_hold_events (
  tenant_id uuid NOT NULL, request_id uuid NOT NULL, shop_id uuid NOT NULL, branch_id uuid NOT NULL,
  hold_id uuid NOT NULL, actor_id uuid NOT NULL, fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
  status text NOT NULL CHECK(status IN ('held','discarded')), version integer NOT NULL CHECK(version>0),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY(tenant_id,request_id),
  FOREIGN KEY(tenant_id,shop_id,branch_id,hold_id) REFERENCES auth.pos_held_carts(tenant_id,shop_id,branch_id,id),
  FOREIGN KEY(tenant_id,actor_id) REFERENCES public.memberships(tenant_id,id)
);

CREATE FUNCTION auth.pos_held_read(p_tenant uuid,p_hold uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE branch uuid:=nullif(current_setting('app.catalogue_branch_id',true),'')::uuid;
        shop uuid:=nullif(current_setting('app.catalogue_shop_id',true),'')::uuid;
        actor uuid; owner_ok boolean; row_data auth.pos_held_carts%ROWTYPE;
        result jsonb; ids uuid[];
BEGIN
  IF branch IS NULL OR shop IS NULL OR NOT auth.catalogue_scope(p_tenant)
  THEN RAISE EXCEPTION 'Branch unavailable' USING ERRCODE='42501'; END IF;
  actor:=current_setting('app.membership_id')::uuid;
  owner_ok:=auth.is_owner(p_tenant);
  IF p_hold IS NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id',h.id,'label',h.label,'version',h.version,
      'lineCount',jsonb_array_length(h.items),'updatedAt',h.updated_at) ORDER BY h.updated_at DESC,h.id),'[]'::jsonb) INTO result
    FROM (SELECT c.* FROM auth.pos_held_carts c WHERE c.tenant_id=p_tenant AND c.shop_id=shop AND c.branch_id=branch
      AND c.status='held' AND (owner_ok OR c.created_by=actor) ORDER BY c.updated_at DESC,c.id LIMIT 30) h;
    RETURN jsonb_build_object('holds',result);
  END IF;
  SELECT * INTO row_data FROM auth.pos_held_carts c WHERE c.tenant_id=p_tenant AND c.id=p_hold AND c.shop_id=shop AND c.branch_id=branch
    AND c.status='held' AND (owner_ok OR c.created_by=actor);
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT array_agg((x->>'variantId')::uuid) INTO ids FROM jsonb_array_elements(row_data.items) AS x;
  RETURN jsonb_build_object('id',row_data.id,'label',row_data.label,'version',row_data.version,
    'items',row_data.items,'variants',auth.pos_preview_variants(p_tenant,NULL,ids));
END $$;

CREATE FUNCTION auth.pos_held_command(p_tenant uuid,p_request uuid,p_hold uuid,p_action text,p_version integer,p_label text,p_items jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE branch uuid:=nullif(current_setting('app.catalogue_branch_id',true),'')::uuid;
        shop uuid:=nullif(current_setting('app.catalogue_shop_id',true),'')::uuid;
        actor uuid; digest text; old auth.pos_held_carts%ROWTYPE; prior auth.pos_hold_events%ROWTYPE;
        item jsonb; ids uuid[]; next_status text; result_id uuid; next_version integer;
BEGIN
  IF branch IS NULL OR shop IS NULL OR NOT auth.catalogue_scope(p_tenant)
  THEN RAISE EXCEPTION 'Branch unavailable' USING ERRCODE='42501'; END IF;
  IF p_request IS NULL OR p_action IS NULL OR p_action NOT IN ('save','discard') OR p_version IS NULL OR p_version<0
  THEN RAISE EXCEPTION 'Invalid checkout draft' USING ERRCODE='22023'; END IF;
  IF p_action='save' THEN
    IF p_label IS NULL OR length(btrim(p_label)) NOT BETWEEN 1 AND 80 OR jsonb_typeof(p_items) IS DISTINCT FROM 'array'
      OR octet_length(p_items::text)>20_000 OR (p_hold IS NULL AND p_version<>0)
    THEN RAISE EXCEPTION 'Invalid checkout draft' USING ERRCODE='22023'; END IF;
    IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Invalid checkout items' USING ERRCODE='22023'; END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
      IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR NOT item ?& ARRAY['variantId','quantity']
      THEN RAISE EXCEPTION 'Invalid checkout item' USING ERRCODE='22023'; END IF;
      IF EXISTS(SELECT 1 FROM jsonb_object_keys(item) k WHERE k NOT IN ('variantId','quantity'))
        OR jsonb_typeof(item->'variantId') IS DISTINCT FROM 'string'
        OR jsonb_typeof(item->'quantity') IS DISTINCT FROM 'number'
        OR (item->>'quantity') !~ '^[1-9][0-9]{0,9}$' OR (item->>'quantity')::bigint>2147483647
      THEN RAISE EXCEPTION 'Invalid checkout item' USING ERRCODE='22023'; END IF;
    END LOOP;
    SELECT array_agg((v->>'variantId')::uuid) INTO ids FROM jsonb_array_elements(p_items) v;
    IF (SELECT count(DISTINCT value) FROM unnest(ids) AS value)<>cardinality(ids)
    THEN RAISE EXCEPTION 'Duplicate checkout item' USING ERRCODE='22023'; END IF;
  ELSIF p_hold IS NULL OR p_label IS NOT NULL OR p_items IS NOT NULL
  THEN RAISE EXCEPTION 'Invalid discard' USING ERRCODE='22023'; END IF;

  PERFORM 1 FROM public.tenants WHERE id=p_tenant FOR UPDATE;
  IF NOT auth.catalogue_scope(p_tenant) THEN RAISE EXCEPTION 'Branch unavailable' USING ERRCODE='42501'; END IF;
  actor:=current_setting('app.membership_id')::uuid;
  digest:=encode(sha256(convert_to(jsonb_build_array(shop,branch,p_hold,p_action,p_version,btrim(p_label),p_items)::text,'UTF8')),'hex');
  SELECT * INTO prior FROM auth.pos_hold_events e WHERE e.tenant_id=p_tenant AND e.request_id=p_request;
  IF FOUND THEN
    IF (prior.shop_id,prior.branch_id,prior.actor_id,prior.fingerprint) IS DISTINCT FROM (shop,branch,actor,digest)
    THEN RAISE EXCEPTION 'Checkout request already used' USING ERRCODE='23505'; END IF;
    RETURN jsonb_build_object('id',prior.hold_id,'version',prior.version,'status',prior.status,'replayed',true);
  END IF;
  next_status:=CASE WHEN p_action='discard' THEN 'discarded' ELSE 'held' END;
  IF p_hold IS NOT NULL THEN
    SELECT * INTO old FROM auth.pos_held_carts c WHERE c.tenant_id=p_tenant AND c.id=p_hold
      AND c.shop_id=shop AND c.branch_id=branch AND (auth.is_owner(p_tenant) OR c.created_by=actor);
    IF NOT FOUND THEN RAISE EXCEPTION 'Checkout draft unavailable' USING ERRCODE='42501'; END IF;
    IF old.version<>p_version OR old.status<>'held' OR old.version=2147483647
    THEN RAISE EXCEPTION 'Checkout draft changed' USING ERRCODE='40001'; END IF;
  END IF;
  IF p_action='save' AND jsonb_array_length(auth.pos_preview_variants(p_tenant,NULL,ids))<>cardinality(ids)
  THEN RAISE EXCEPTION 'A variant is no longer available' USING ERRCODE='40001'; END IF;
  result_id:=coalesce(p_hold,gen_random_uuid());next_version:=p_version+1;
  IF p_hold IS NULL THEN
    INSERT INTO auth.pos_held_carts(tenant_id,id,shop_id,branch_id,created_by,updated_by,label,items,status,version)
      VALUES(p_tenant,result_id,shop,branch,actor,actor,btrim(p_label),p_items,next_status,next_version);
  ELSE
    UPDATE auth.pos_held_carts SET status=next_status,version=next_version,updated_by=actor,updated_at=statement_timestamp(),
      label=CASE WHEN p_action='save' THEN btrim(p_label) ELSE label END,
      items=CASE WHEN p_action='save' THEN p_items ELSE items END WHERE tenant_id=p_tenant AND id=p_hold;
  END IF;
  INSERT INTO auth.pos_hold_events(tenant_id,request_id,shop_id,branch_id,hold_id,actor_id,fingerprint,status,version)
    VALUES(p_tenant,p_request,shop,branch,result_id,actor,digest,next_status,next_version);
  RETURN jsonb_build_object('id',result_id,'version',next_version,'status',next_status,'replayed',false);
END $$;

DO $$
DECLARE runtime_name text:=current_database()||'_runtime'; migrator_name text:=current_database()||'_migrator'; obj text;
BEGIN
  IF current_user<>migrator_name THEN RAISE EXCEPTION 'Dedicated migrator required'; END IF;
  FOREACH obj IN ARRAY ARRAY['pos_held_carts','pos_hold_events'] LOOP
    EXECUTE format('ALTER TABLE auth.%I ENABLE ROW LEVEL SECURITY',obj);
    EXECUTE format('ALTER TABLE auth.%I FORCE ROW LEVEL SECURITY',obj);
    EXECUTE format('CREATE POLICY migration_access ON auth.%I TO %I USING(true) WITH CHECK(true)',obj,migrator_name);
    EXECUTE format('CREATE POLICY runtime_read ON auth.%I FOR SELECT TO %I USING(false)',obj,runtime_name);
  END LOOP;
  FOREACH obj IN ARRAY ARRAY['pos_held_read(uuid,uuid)','pos_held_command(uuid,uuid,uuid,text,integer,text,jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION auth.%s FROM PUBLIC',obj);
    EXECUTE format('GRANT EXECUTE ON FUNCTION auth.%s TO %I',obj,runtime_name);
  END LOOP;
END $$;
