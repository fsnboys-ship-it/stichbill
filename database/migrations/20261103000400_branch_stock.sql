-- Quantity-only, sellable garment stock. No valuation or fiscal posting.
CREATE TABLE auth.branch_stock (
  tenant_id uuid NOT NULL, shop_id uuid NOT NULL, branch_id uuid NOT NULL,
  product_id uuid NOT NULL, variant_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity >= 0), version integer NOT NULL CHECK (version > 0),
  PRIMARY KEY (tenant_id, branch_id, variant_id),
  UNIQUE (tenant_id, shop_id, branch_id, product_id, variant_id),
  FOREIGN KEY (tenant_id, shop_id, branch_id) REFERENCES public.branches(tenant_id, shop_id, id),
  FOREIGN KEY (tenant_id, product_id, variant_id) REFERENCES public.product_variants(tenant_id, product_id, id)
);

CREATE TABLE auth.branch_stock_events (
  tenant_id uuid NOT NULL, shop_id uuid NOT NULL, branch_id uuid NOT NULL,
  product_id uuid NOT NULL, variant_id uuid NOT NULL, request_id uuid NOT NULL, actor_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('opening','adjustment','count')), amount integer NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 240),
  expected_version integer NOT NULL CHECK (expected_version >= 0),
  version integer NOT NULL CHECK (version > 0 AND version::bigint = expected_version::bigint + 1),
  before_quantity integer NOT NULL CHECK (before_quantity >= 0),
  after_quantity integer NOT NULL CHECK (after_quantity >= 0),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (tenant_id, request_id),
  UNIQUE (tenant_id, branch_id, variant_id, version),
  FOREIGN KEY (tenant_id, shop_id, branch_id, product_id, variant_id)
    REFERENCES auth.branch_stock(tenant_id, shop_id, branch_id, product_id, variant_id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES public.memberships(tenant_id, id),
  CHECK (CASE kind
    WHEN 'opening' THEN expected_version = 0 AND before_quantity = 0 AND amount > 0 AND after_quantity = amount
    WHEN 'adjustment' THEN amount <> 0 AND after_quantity::bigint = before_quantity::bigint + amount
    WHEN 'count' THEN after_quantity = amount END)
);

CREATE FUNCTION auth.stock_read(p_tenant uuid,p_product uuid,p_variant uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE branch uuid := nullif(current_setting('app.catalogue_branch_id',true),'')::uuid;
        shop uuid := nullif(current_setting('app.catalogue_shop_id',true),'')::uuid;
        managing boolean; q integer; v integer; history jsonb;
BEGIN
  IF branch IS NULL OR shop IS NULL OR NOT auth.catalogue_scope(p_tenant,p_product) OR NOT EXISTS (
    SELECT 1 FROM public.product_variants pv JOIN public.products p ON p.tenant_id=pv.tenant_id AND p.id=pv.product_id
    WHERE pv.tenant_id=p_tenant AND pv.product_id=p_product AND pv.id=p_variant
      AND ((pv.active AND p.active) OR auth.is_owner(p_tenant))
  ) THEN RAISE EXCEPTION 'Stock unavailable' USING ERRCODE='42501'; END IF;
  managing := auth.is_owner(p_tenant);
  SELECT b.quantity,b.version INTO q,v FROM auth.branch_stock b
    WHERE b.tenant_id=p_tenant AND b.shop_id=shop AND b.branch_id=branch AND b.product_id=p_product AND b.variant_id=p_variant;
  IF managing THEN
    SELECT jsonb_agg(jsonb_build_object('kind',e.kind,'reason',e.reason,'quantity',e.after_quantity,
      'delta',e.after_quantity-e.before_quantity,'version',e.version,'at',e.created_at) ORDER BY e.version DESC) INTO history
    FROM (SELECT event.* FROM auth.branch_stock_events event
      WHERE event.tenant_id=p_tenant AND event.shop_id=shop AND event.branch_id=branch
        AND event.product_id=p_product AND event.variant_id=p_variant
      ORDER BY event.version DESC LIMIT 20) e;
  END IF;
  RETURN jsonb_build_object('quantity',coalesce(q,0),'version',coalesce(v,0),
    'canEdit',managing,'history',coalesce(history,'[]'::jsonb));
END $$;

CREATE FUNCTION auth.stock_post(p_tenant uuid,p_product uuid,p_variant uuid,p_request uuid,p_kind text,
  p_amount integer,p_version integer,p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE branch uuid := nullif(current_setting('app.catalogue_branch_id',true),'')::uuid;
        shop uuid := nullif(current_setting('app.catalogue_shop_id',true),'')::uuid;
        actor uuid; snapshot jsonb; q integer; v integer; next_q bigint; prior auth.branch_stock_events%ROWTYPE;
BEGIN
  IF NOT auth.is_owner(p_tenant) THEN RAISE EXCEPTION 'Owner access required' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.tenants WHERE id=p_tenant FOR UPDATE;
  IF NOT auth.is_owner(p_tenant) THEN RAISE EXCEPTION 'Owner access required' USING ERRCODE='42501'; END IF;
  snapshot := auth.stock_read(p_tenant,p_product,p_variant);
  IF p_request IS NULL OR p_kind IS NULL OR p_kind NOT IN ('opening','adjustment','count')
    OR p_amount IS NULL OR p_version IS NULL OR p_version < 0
    OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 240
  THEN RAISE EXCEPTION 'Invalid stock command' USING ERRCODE='22023'; END IF;
  actor := current_setting('app.membership_id')::uuid;
  SELECT * INTO prior FROM auth.branch_stock_events e WHERE e.tenant_id=p_tenant AND e.request_id=p_request;
  IF FOUND THEN
    IF (prior.shop_id,prior.branch_id,prior.product_id,prior.variant_id,prior.actor_id,prior.kind,
        prior.amount,prior.expected_version,prior.reason) IS DISTINCT FROM
       (shop,branch,p_product,p_variant,actor,p_kind,p_amount,p_version,btrim(p_reason))
    THEN RAISE EXCEPTION 'Stock request already used' USING ERRCODE='23505'; END IF;
    RETURN jsonb_build_object('requestId',p_request,'version',prior.version,'replayed',true);
  END IF;
  q := (snapshot->>'quantity')::integer;
  v := (snapshot->>'version')::integer;
  IF v <> p_version THEN RAISE EXCEPTION 'Stock changed' USING ERRCODE='40001'; END IF;
  IF v = 2147483647 THEN RAISE EXCEPTION 'Stock version limit' USING ERRCODE='23514'; END IF;
  IF (p_kind='opening' AND (v<>0 OR p_amount<=0)) OR (p_kind='adjustment' AND (p_amount=0 OR p_amount=-2147483648))
    OR (p_kind='count' AND p_amount<0)
  THEN RAISE EXCEPTION 'Invalid stock quantity' USING ERRCODE='22023'; END IF;
  next_q := CASE WHEN p_kind='adjustment' THEN q::bigint+p_amount ELSE p_amount END;
  IF next_q NOT BETWEEN 0 AND 2147483647 THEN RAISE EXCEPTION 'Stock quantity out of bounds' USING ERRCODE='23514'; END IF;
  INSERT INTO auth.branch_stock(tenant_id,shop_id,branch_id,product_id,variant_id,quantity,version)
    VALUES(p_tenant,shop,branch,p_product,p_variant,next_q::integer,v+1)
    ON CONFLICT(tenant_id,branch_id,variant_id) DO UPDATE SET quantity=excluded.quantity,version=excluded.version;
  INSERT INTO auth.branch_stock_events(tenant_id,shop_id,branch_id,product_id,variant_id,request_id,actor_id,
    kind,amount,reason,expected_version,version,before_quantity,after_quantity)
    VALUES(p_tenant,shop,branch,p_product,p_variant,p_request,actor,p_kind,p_amount,btrim(p_reason),v,v+1,q,next_q::integer);
  RETURN jsonb_build_object('requestId',p_request,'version',v+1,'replayed',false);
END $$;

DO $body$
DECLARE name text; runtime_name text:=current_database()||'_runtime'; migrator_name text:=current_database()||'_migrator';
BEGIN
  IF current_user<>migrator_name THEN RAISE EXCEPTION 'Dedicated migrator required'; END IF;
  FOREACH name IN ARRAY ARRAY['branch_stock','branch_stock_events'] LOOP
    EXECUTE format('ALTER TABLE auth.%I ENABLE ROW LEVEL SECURITY',name);
    EXECUTE format('ALTER TABLE auth.%I FORCE ROW LEVEL SECURITY',name);
    EXECUTE format('CREATE POLICY migration_access ON auth.%I TO %I USING(true) WITH CHECK(true)',name,migrator_name);
    EXECUTE format('CREATE POLICY runtime_read ON auth.%I FOR SELECT TO %I USING(false)',name,runtime_name);
  END LOOP;
  FOREACH name IN ARRAY ARRAY['stock_read(uuid,uuid,uuid)','stock_post(uuid,uuid,uuid,uuid,text,integer,integer,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION auth.%s FROM PUBLIC',name);
    EXECUTE format('GRANT EXECUTE ON FUNCTION auth.%s TO %I',name,runtime_name);
  END LOOP;
END $body$;
