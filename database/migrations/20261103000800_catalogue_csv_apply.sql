-- Atomic owner-only creation of reviewed catalogue rows. No stock is created.
CREATE TABLE auth.catalogue_csv_batches (
  tenant_id uuid NOT NULL, batch_id uuid NOT NULL, shop_id uuid NOT NULL, branch_id uuid,
  actor_id uuid NOT NULL, fingerprint text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  styles integer NOT NULL CHECK (styles BETWEEN 1 AND 100),
  variants integer NOT NULL CHECK (variants BETWEEN styles AND 100),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY(tenant_id,batch_id),
  FOREIGN KEY(tenant_id,shop_id) REFERENCES public.shops(tenant_id,id),
  FOREIGN KEY(tenant_id,shop_id,branch_id) REFERENCES public.branches(tenant_id,shop_id,id),
  FOREIGN KEY(tenant_id,actor_id) REFERENCES public.memberships(tenant_id,id)
);
CREATE FUNCTION auth.catalogue_csv_apply(p_tenant uuid,p_batch uuid,p_products jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE shop uuid := nullif(current_setting('app.catalogue_shop_id',true),'')::uuid;
        branch uuid := nullif(current_setting('app.catalogue_branch_id',true),'')::uuid;
        actor uuid; digest text; prior auth.catalogue_csv_batches%ROWTYPE;
        item jsonb; variant jsonb; result jsonb; new_id uuid; count_variants integer:=0;
BEGIN
  IF NOT auth.is_owner(p_tenant) OR NOT auth.catalogue_scope(p_tenant)
  THEN RAISE EXCEPTION 'Owner access required' USING ERRCODE='42501'; END IF;
  IF p_batch IS NULL OR jsonb_typeof(p_products) IS DISTINCT FROM 'array' OR octet_length(p_products::text)>90_000
  THEN RAISE EXCEPTION 'Invalid catalogue batch' USING ERRCODE='22023'; END IF;
  IF jsonb_array_length(p_products) NOT BETWEEN 1 AND 100
  THEN RAISE EXCEPTION 'Invalid catalogue batch' USING ERRCODE='22023'; END IF;
  PERFORM 1 FROM public.tenants WHERE id=p_tenant FOR UPDATE;
  IF NOT auth.is_owner(p_tenant) OR NOT auth.catalogue_scope(p_tenant)
  THEN RAISE EXCEPTION 'Owner access required' USING ERRCODE='42501'; END IF;
  digest:=encode(sha256(convert_to(p_products::text,'UTF8')),'hex');
  actor:=current_setting('app.membership_id')::uuid;
  SELECT * INTO prior FROM auth.catalogue_csv_batches b WHERE b.tenant_id=p_tenant AND b.batch_id=p_batch;
  IF FOUND THEN
    IF (prior.shop_id,prior.branch_id,prior.actor_id,prior.fingerprint) IS DISTINCT FROM (shop,branch,actor,digest)
    THEN RAISE EXCEPTION 'CSV batch already used' USING ERRCODE='23505'; END IF;
    RETURN jsonb_build_object('saved',true,'styles',prior.styles,'variants',prior.variants,'replayed',true);
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_products) LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR NOT item ?& ARRAY['styleCode','name','variants']
      OR jsonb_typeof(item->'variants') IS DISTINCT FROM 'array'
    THEN RAISE EXCEPTION 'Invalid catalogue style' USING ERRCODE='22023'; END IF;
    IF jsonb_array_length(item->'variants') NOT BETWEEN 1 AND 50 OR EXISTS(
      SELECT 1 FROM jsonb_object_keys(item) AS k WHERE k NOT IN ('styleCode','name','variants'))
    THEN RAISE EXCEPTION 'Invalid catalogue variants' USING ERRCODE='22023'; END IF;
    count_variants:=count_variants+jsonb_array_length(item->'variants');
    IF count_variants>100 THEN RAISE EXCEPTION 'Too many catalogue variants' USING ERRCODE='22023'; END IF;
    result:=auth.catalogue_save(p_tenant,'product',NULL,jsonb_build_object('styleCode',item->'styleCode','name',item->'name',
      'description','','categoryId',NULL,'brandId',NULL,'hsnCode','','active',true,'shopIds',jsonb_build_array(shop),'version',NULL));
    new_id:=(result->>'id')::uuid;
    FOR variant IN SELECT value FROM jsonb_array_elements(item->'variants') LOOP
      IF jsonb_typeof(variant) IS DISTINCT FROM 'object' OR variant ?| ARRAY['productId','version','active']
      THEN RAISE EXCEPTION 'Invalid catalogue variant' USING ERRCODE='22023'; END IF;
      PERFORM auth.catalogue_save(p_tenant,'variant',NULL,
        variant||jsonb_build_object('productId',new_id,'version',NULL,'active',true));
    END LOOP;
  END LOOP;
  INSERT INTO auth.catalogue_csv_batches(tenant_id,batch_id,shop_id,branch_id,actor_id,fingerprint,styles,variants)
    VALUES(p_tenant,p_batch,shop,branch,actor,digest,jsonb_array_length(p_products),count_variants);
  RETURN jsonb_build_object('saved',true,'styles',jsonb_array_length(p_products),'variants',count_variants,'replayed',false);
END $$;

DO $$
DECLARE runtime_name text:=current_database()||'_runtime'; migrator_name text:=current_database()||'_migrator';
BEGIN
  IF current_user<>migrator_name THEN RAISE EXCEPTION 'Dedicated migrator required'; END IF;
  ALTER TABLE auth.catalogue_csv_batches ENABLE ROW LEVEL SECURITY;
  ALTER TABLE auth.catalogue_csv_batches FORCE ROW LEVEL SECURITY;
  EXECUTE format('CREATE POLICY migration_access ON auth.catalogue_csv_batches TO %I USING(true) WITH CHECK(true)',migrator_name);
  EXECUTE format('CREATE POLICY runtime_read ON auth.catalogue_csv_batches FOR SELECT TO %I USING(false)',runtime_name);
  REVOKE ALL ON FUNCTION auth.catalogue_csv_apply(uuid,uuid,jsonb) FROM PUBLIC;
  EXECUTE format('GRANT EXECUTE ON FUNCTION auth.catalogue_csv_apply(uuid,uuid,jsonb) TO %I',runtime_name);
END $$;
