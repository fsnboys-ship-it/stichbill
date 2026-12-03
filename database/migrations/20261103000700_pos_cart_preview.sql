-- Read-only catalogue prices and stock snapshots for the POS preview.
CREATE FUNCTION auth.pos_preview_variants(p_tenant uuid,p_code text,p_variants uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE branch uuid:=nullif(current_setting('app.catalogue_branch_id',true),'')::uuid;
        shop uuid:=nullif(current_setting('app.catalogue_shop_id',true),'')::uuid;
        result jsonb;
BEGIN
  IF branch IS NULL OR shop IS NULL OR NOT auth.catalogue_scope(p_tenant)
  THEN RAISE EXCEPTION 'POS branch unavailable' USING ERRCODE='42501'; END IF;
  IF (p_code IS NULL)=(p_variants IS NULL) OR
     (p_code IS NOT NULL AND (p_code<>btrim(p_code) OR p_code !~ '^[!-~]{1,64}$')) OR
     (p_variants IS NOT NULL AND (cardinality(p_variants)>100 OR array_position(p_variants,NULL) IS NOT NULL))
  THEN RAISE EXCEPTION 'Invalid cart selection' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'variantId',v.id,'sku',v.sku,'name',v.name,'size',v.size,'colour',v.colour,
    'unitPrice',v.selling_price::text,'available',v.quantity
  ) ORDER BY v.sku),'[]'::jsonb) INTO result
  FROM (
    SELECT pv.id,pv.sku,p.name,pv.size,pv.colour,pr.selling_price,bs.quantity
    FROM public.product_variants pv
    JOIN public.products p ON (p.tenant_id,p.id)=(pv.tenant_id,pv.product_id)
    JOIN public.catalogue_prices pr ON (pr.tenant_id,pr.variant_id)=(pv.tenant_id,pv.id)
    LEFT JOIN auth.branch_stock bs ON bs.tenant_id=pv.tenant_id AND bs.shop_id=shop AND
      bs.branch_id=branch AND bs.product_id=pv.product_id AND bs.variant_id=pv.id
    WHERE pv.tenant_id=p_tenant AND pv.active AND p.active AND auth.catalogue_scope(p_tenant,p.id)
      AND (
        (p_variants IS NOT NULL AND pv.id=any(p_variants)) OR
        (p_code IS NOT NULL AND (pv.sku=upper(p_code) OR EXISTS(
          SELECT 1 FROM public.variant_barcodes b
          WHERE b.tenant_id=p_tenant AND b.variant_id=pv.id AND b.barcode=p_code AND b.active)))
      )
    ORDER BY pv.sku LIMIT CASE WHEN p_code IS NOT NULL THEN 3 ELSE 100 END
  ) v;
  RETURN result;
END $$;

DO $$
DECLARE runtime_name text:=current_database()||'_runtime'; migrator_name text:=current_database()||'_migrator';
BEGIN
  IF current_user<>migrator_name THEN RAISE EXCEPTION 'Dedicated migrator required'; END IF;
  REVOKE ALL ON FUNCTION auth.pos_preview_variants(uuid,text,uuid[]) FROM PUBLIC;
  EXECUTE format('GRANT EXECUTE ON FUNCTION auth.pos_preview_variants(uuid,text,uuid[]) TO %I',runtime_name);
END $$;
