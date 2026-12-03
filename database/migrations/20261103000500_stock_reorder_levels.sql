-- Optional owner-configured low-stock levels; no stock or monetary posting.
CREATE TABLE auth.stock_reorder_levels (
  tenant_id uuid NOT NULL, shop_id uuid NOT NULL, branch_id uuid NOT NULL,
  product_id uuid NOT NULL, variant_id uuid NOT NULL,
  level integer CHECK (level >= 0), version integer NOT NULL CHECK (version > 0),
  updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (tenant_id, branch_id, variant_id),
  FOREIGN KEY (tenant_id,shop_id,branch_id) REFERENCES public.branches(tenant_id,shop_id,id),
  FOREIGN KEY (tenant_id,product_id,variant_id) REFERENCES public.product_variants(tenant_id,product_id,id),
  FOREIGN KEY (tenant_id,updated_by) REFERENCES public.memberships(tenant_id,id)
);
CREATE FUNCTION auth.stock_level_read(p_tenant uuid,p_product uuid,p_variant uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE snapshot jsonb; current_level integer; current_version integer;
BEGIN
  snapshot := auth.stock_read(p_tenant,p_product,p_variant);
  SELECT level,version INTO current_level,current_version FROM auth.stock_reorder_levels r
    WHERE r.tenant_id=p_tenant AND r.branch_id=nullif(current_setting('app.catalogue_branch_id',true),'')::uuid
      AND r.shop_id=nullif(current_setting('app.catalogue_shop_id',true),'')::uuid
      AND r.product_id=p_product AND r.variant_id=p_variant;
  RETURN snapshot || jsonb_build_object('reorderLevel',current_level,'reorderVersion',coalesce(current_version,0),
    'lowStock',coalesce((snapshot->>'version')::integer>0 AND (snapshot->>'quantity')::integer<=current_level,false));
END $$;
CREATE FUNCTION auth.stock_level_save(p_tenant uuid,p_product uuid,p_variant uuid,p_level integer,p_version integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE branch uuid := nullif(current_setting('app.catalogue_branch_id',true),'')::uuid;
        shop uuid := nullif(current_setting('app.catalogue_shop_id',true),'')::uuid; snapshot jsonb; v integer; actor uuid;
BEGIN
  IF NOT auth.is_owner(p_tenant) THEN RAISE EXCEPTION 'Owner access required' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.tenants WHERE id=p_tenant FOR UPDATE;
  IF NOT auth.is_owner(p_tenant) THEN RAISE EXCEPTION 'Owner access required' USING ERRCODE='42501'; END IF;
  snapshot := auth.stock_level_read(p_tenant,p_product,p_variant);
  IF p_version IS NULL OR p_version<0 OR p_level<0 THEN RAISE EXCEPTION 'Invalid reorder level' USING ERRCODE='22023'; END IF;
  v := (snapshot->>'reorderVersion')::integer;
  IF v<>p_version THEN RAISE EXCEPTION 'Reorder level changed' USING ERRCODE='40001'; END IF;
  IF p_level IS NOT DISTINCT FROM (snapshot->>'reorderLevel')::integer THEN RETURN snapshot; END IF;
  IF v=2147483647 THEN RAISE EXCEPTION 'Reorder version limit' USING ERRCODE='23514'; END IF;
  actor := current_setting('app.membership_id')::uuid;
  INSERT INTO auth.stock_reorder_levels(tenant_id,shop_id,branch_id,product_id,variant_id,level,version,updated_by)
    VALUES(p_tenant,shop,branch,p_product,p_variant,p_level,v+1,actor)
    ON CONFLICT(tenant_id,branch_id,variant_id) DO UPDATE SET level=excluded.level,version=excluded.version,
      updated_by=excluded.updated_by,updated_at=statement_timestamp();
  RETURN snapshot || jsonb_build_object('reorderLevel',p_level,'reorderVersion',v+1,
    'lowStock',coalesce((snapshot->>'version')::integer>0 AND (snapshot->>'quantity')::integer<=p_level,false));
END $$;

DO $body$
DECLARE runtime_name text:=current_database()||'_runtime'; migrator_name text:=current_database()||'_migrator'; f text;
BEGIN
  IF current_user<>migrator_name THEN RAISE EXCEPTION 'Dedicated migrator required'; END IF;
  ALTER TABLE auth.stock_reorder_levels ENABLE ROW LEVEL SECURITY;
  ALTER TABLE auth.stock_reorder_levels FORCE ROW LEVEL SECURITY;
  EXECUTE format('CREATE POLICY migration_access ON auth.stock_reorder_levels TO %I USING(true) WITH CHECK(true)',migrator_name);
  EXECUTE format('CREATE POLICY runtime_read ON auth.stock_reorder_levels FOR SELECT TO %I USING(false)',runtime_name);
  FOREACH f IN ARRAY ARRAY['stock_level_read(uuid,uuid,uuid)','stock_level_save(uuid,uuid,uuid,integer,integer)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION auth.%s FROM PUBLIC',f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION auth.%s TO %I',f,runtime_name);
  END LOOP;
END $body$;
