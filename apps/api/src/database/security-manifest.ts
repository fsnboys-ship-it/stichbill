// Reviewed function bodies from immutable access migration; update only with reviewed SQL.
export const functionHashes: Record<string,string> = {
  "resolve_context": "4993b69300429e2ca9b05d5f3dd6075073b0dcbf17e920e12a35bd8e5854c46d",
  "can_access": "d9c675fd265d9d98aade5f057500291660ecb5161f01df964f5b8f9d38075406",
  "is_owner": "f1b0b2c076d2094e1489af1025d3091af850bd199d42420bd400cbc56b466a5c"
};
export const accessMigrationChecksum = '825df8a98a1559978697ee64e423d7a87686d19686905532309674b67e07eb36';

export const authFunctions = {
  "throttle": {
    "args": "text, integer",
    "language": "plpgsql",
    "volatility": "v",
    "hash": "2228e946443823d657bb401d6d6e9b6fd3616a7e890e1bdc5b9e8f3bbce5c1c0"
  },
  "credentials": {
    "args": "text",
    "language": "sql",
    "volatility": "s",
    "hash": "7d49d86c7f13e9c335bef548c23a9ab5ebd74ceb00044c943f3b88860180b323"
  },
  "login": {
    "args": "text, text, text",
    "language": "plpgsql",
    "volatility": "v",
    "hash": "710d17624e6bfac1714646ab9260e0817e316178b6b0f794b19263e006cd23b6"
  },
  "register_owner": {
    "args": "text, text, text",
    "language": "plpgsql",
    "volatility": "v",
    "hash": "5020f44bff5f513f289e73498e3926d04fab60d4f7f5e725573b5b0710b498d4"
  },
  "session_info": {
    "args": "text",
    "language": "sql",
    "volatility": "s",
    "hash": "87a56a8a93dc16b399db319f8713dae1ad63b36df53956566e2a2593df3190a9"
  },
  "onboard": {
    "args": "text, text, text",
    "language": "plpgsql",
    "volatility": "v",
    "hash": "4c395d3c619c70fbfa334bffe2bd19c55dca793cadace6f2067cbd31ba5d9de5"
  },
  "logout": {
    "args": "text",
    "language": "sql",
    "volatility": "v",
    "hash": "2d338d332dac4836ff0bf1303321a92f76b340fa809a47bab8238e68438440e8"
  },
  "request_reset": {
    "args": "text, text",
    "language": "plpgsql",
    "volatility": "v",
    "hash": "7f95426a451496f065336acb9f19323f654f700b925880e9bf53df5438ec7f96"
  },
  "reset_password": {
    "args": "text, text",
    "language": "plpgsql",
    "volatility": "v",
    "hash": "9bca0d70a307c9bca8b47eeadecc0d6e45c45c67543ae5bff3ae222c308179a2"
  }
};

export const organisationFunctions = {
  "organisation_read": {
    "args": "uuid",
    "language": "plpgsql",
    "volatility": "s",
    "hash": "8dcc22c896657a7cf21a59cc4299f3e39ee1d872c6c383727a4fc468e65f398d"
  },
  "save_location": {
    "args": "uuid, text, uuid, uuid, text, text, text, text, boolean",
    "language": "plpgsql",
    "volatility": "v",
    "hash": "115da2941f846606ff0d96295f131b1cea0c2010166240a3efb73831d8b775b0"
  },
  "save_staff": {
    "args": "uuid, uuid, text, text, text, boolean, jsonb",
    "language": "plpgsql",
    "volatility": "v",
    "hash": "71b646440908a26017a10e5d0482b1d2c08be8c15c8583d53471531dfda134d1"
  }
};

// Task 004: explicit catalogue contracts; original function hashes remain unchanged.
export const catalogueFunctions = {
  "catalogue_scope": {
    "args": "uuid, uuid",
    "language": "sql",
    "volatility": "s",
    "hash": "b2dc089c2b1fedb19c61c1656b6efaec7754d0df966fd16e264fbc9e4c09039a"
  },
  "catalogue_read": {
    "args": "uuid, jsonb",
    "language": "plpgsql",
    "volatility": "s",
    "hash": "47592e0342ea10f4c9b4051292092e67ef6e5c71c8d2c02eb78395e3ca443272"
  },
  "catalogue_save": {
    "args": "uuid, text, uuid, jsonb",
    "language": "plpgsql",
    "volatility": "v",
    "hash": "63e4263c6bf27c7d835bbba43c1987fab18587d68576f9cce00cdcf4935fc926"
  }
};
export const catalogueTables: Record<string,{schema:string;policy:string;select:boolean}> = {
  "categories": {
    "schema": "public",
    "policy": "(auth.catalogue_scope(tenant_id) AND (active OR auth.is_owner(tenant_id)))",
    "select": true
  },
  "brands": {
    "schema": "public",
    "policy": "(auth.catalogue_scope(tenant_id) AND (active OR auth.is_owner(tenant_id)))",
    "select": true
  },
  "products": {
    "schema": "public",
    "policy": "auth.catalogue_scope(tenant_id, id)",
    "select": true
  },
  "product_shops": {
    "schema": "public",
    "policy": "(auth.catalogue_scope(tenant_id, product_id) AND ((shop_id)::text = current_setting('app.catalogue_shop_id'::text, true)) AND (active OR auth.is_owner(tenant_id)))",
    "select": true
  },
  "product_variants": {
    "schema": "public",
    "policy": "(auth.catalogue_scope(tenant_id, product_id) AND (active OR auth.is_owner(tenant_id)))",
    "select": true
  },
  "variant_barcodes": {
    "schema": "public",
    "policy": "(auth.catalogue_scope(tenant_id, product_id) AND (active OR auth.is_owner(tenant_id)) AND (EXISTS ( SELECT 1\n   FROM public.product_variants v\n  WHERE ((v.tenant_id = variant_barcodes.tenant_id) AND (v.id = variant_barcodes.variant_id)))))",
    "select": true
  },
  "catalogue_prices": {
    "schema": "public",
    "policy": "(auth.catalogue_scope(tenant_id, product_id) AND auth.is_owner(tenant_id))",
    "select": false
  },
  "product_images": {
    "schema": "public",
    "policy": "(auth.catalogue_scope(tenant_id, product_id) AND (EXISTS ( SELECT 1\n   FROM public.products p\n  WHERE ((p.tenant_id = product_images.tenant_id) AND (p.id = product_images.product_id) AND (p.image_id = product_images.id)))))",
    "select": true
  },
  "catalogue_events": {
    "schema": "auth",
    "policy": "false",
    "select": false
  }
};

export const stockFunctions = {
  stock_read: {args:'uuid, uuid, uuid', language:'plpgsql', volatility:'s', hash:'03df1e4f19dfd82cb6c154dbafa256aa5cb570b599b66648215d8ac829cde013'},
  stock_post: {args:'uuid, uuid, uuid, uuid, text, integer, integer, text', language:'plpgsql', volatility:'v', hash:'1a9887be701f36bf5cac5dfcf3c6acf7325adc2db0db08b3f0a61a8d7cc57813'},
};
export const stockTables = {
  branch_stock: {schema:'auth', select:false, policy:'false'},
  branch_stock_events: {schema:'auth', select:false, policy:'false'},
};

export const stockLevelFunctions = {
  stock_level_read: {args:'uuid, uuid, uuid', language:'plpgsql', volatility:'s', hash:'1a5a41c39e7db764534d5d8890939fdc2bdde35c5d3ae6442baebe4e9c31a3cf'},
  stock_level_save: {args:'uuid, uuid, uuid, integer, integer', language:'plpgsql', volatility:'v', hash:'aed7112cb2200f537bca4b7e0e9dfc3b118fa718653a34a26891b09c4216b640'},
};
export const stockLevelTables = {
  stock_reorder_levels: {schema:'auth', select:false, policy:'false'},
};

export const catalogueCsvFunctions = {
  catalogue_csv_conflicts: {args:'uuid, text[], text[], text[]', language:'plpgsql', volatility:'s', hash:'5ee1a7fba4c522920e126fe90cdfe3d4485365091b9e341cd9d16aeef9f2c6e1'},
};

export const posPreviewFunctions = {
  pos_preview_variants: {args:'uuid, text, uuid[]', language:'plpgsql', volatility:'s', hash:'f7d18f2a37b18be156a0a4f2e78e42d8ef895f5a2f04c03010b542f919be8ab4'},
};

export const catalogueCsvApplyFunctions = {
  catalogue_csv_apply: {args:'uuid, uuid, jsonb', language:'plpgsql', volatility:'v', hash:'4ccd059318a01b7964ad74e409a16d6ec2a9d4364de9617948435912fe11fd2c'},
};
export const catalogueCsvApplyTables = {
  catalogue_csv_batches: {schema:'auth', select:false, policy:'false'},
};

export const posHoldFunctions = {
  pos_held_read: {args:'uuid, uuid', language:'plpgsql', volatility:'s', hash:'82cb04764a41987eb0a2d068eceaa3de8c01e9fa42c2e698d53598a2c13cd0ac'},
  pos_held_command: {args:'uuid, uuid, uuid, text, integer, text, jsonb', language:'plpgsql', volatility:'v', hash:'dd38ca3c62ed0b3ee669148d6d376f769d2fb3179c91e3f05f882fcbde4d7335'},
};
export const posHoldTables = {
  pos_held_carts: {schema:'auth', select:false, policy:'false'},
  pos_hold_events: {schema:'auth', select:false, policy:'false'},
};
