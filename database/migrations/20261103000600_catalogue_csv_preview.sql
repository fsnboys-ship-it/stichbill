-- Owner-only read of conflicting identifiers, including inactive/reserved values.
CREATE FUNCTION auth.catalogue_csv_conflicts(p_tenant uuid,p_styles text[],p_skus text[],p_barcodes text[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF NOT auth.is_owner(p_tenant) OR NOT auth.catalogue_scope(p_tenant)
  THEN RAISE EXCEPTION 'Owner access required' USING ERRCODE='42501'; END IF;
  IF p_styles IS NULL OR p_skus IS NULL OR p_barcodes IS NULL OR
     cardinality(p_styles)>100 OR cardinality(p_skus)>100 OR cardinality(p_barcodes)>100 OR
     EXISTS(SELECT 1 FROM unnest(p_styles) x WHERE length(x)>40) OR
     EXISTS(SELECT 1 FROM unnest(p_skus||p_barcodes) x WHERE length(x)>64)
  THEN RAISE EXCEPTION 'Invalid CSV identifiers' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object(
    'styles',coalesce((SELECT jsonb_agg(p.style_code) FROM public.products p WHERE p.tenant_id=p_tenant AND p.style_code=any(p_styles)),'[]'::jsonb),
    'skus',coalesce((SELECT jsonb_agg(v.sku) FROM public.product_variants v WHERE v.tenant_id=p_tenant AND v.sku=any(p_skus)),'[]'::jsonb),
    'barcodes',coalesce((SELECT jsonb_agg(b.barcode) FROM public.variant_barcodes b WHERE b.tenant_id=p_tenant AND b.barcode=any(p_barcodes)),'[]'::jsonb));
END $$;

DO $$
DECLARE runtime_name text:=current_database()||'_runtime'; migrator_name text:=current_database()||'_migrator';
BEGIN
  IF current_user<>migrator_name THEN RAISE EXCEPTION 'Dedicated migrator required'; END IF;
  REVOKE ALL ON FUNCTION auth.catalogue_csv_conflicts(uuid,text[],text[],text[]) FROM PUBLIC;
  EXECUTE format('GRANT EXECUTE ON FUNCTION auth.catalogue_csv_conflicts(uuid,text[],text[],text[]) TO %I',runtime_name);
END $$;
