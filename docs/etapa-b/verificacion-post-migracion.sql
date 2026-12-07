-- VERIFICACIÓN POSTERIOR A CADA MIGRACIÓN (0046, 0048, 0049, 0050). SOLO LECTURA: únicamente SELECT.
-- Generado por gen-verificacion-sql.py a partir de las migraciones; no se edita a mano.
-- Cómo usarlo (Supabase → SQL Editor, tras aplicar UNA migración): copia solo el bloque de esa migración, o el archivo entero:
-- las filas de migraciones que aún no aplicaste mostrarán FALLA y es lo esperado; las de las ya aplicadas deben ser OK.
-- Criterio de parada: cualquier FALLA en el bloque de la migración recién aplicada.
-- Nota: «vacía justo tras migrar» y las dos últimas filas de 0046 solo valen inmediatamente después de aplicar la migración.
WITH r(migracion, comprobacion, esperado, actual) AS (
-- ===== 0046_auth_identity_verification =====
SELECT '0046', 'tabla existe: email_verification_tokens', 'true', (to_regclass('public.email_verification_tokens') IS NOT NULL)::text
UNION ALL
SELECT '0046', 'RLS activada: email_verification_tokens', 'true', COALESCE((SELECT relrowsecurity::text FROM pg_class WHERE oid = to_regclass('public.email_verification_tokens')), 'n/a')
UNION ALL
SELECT '0046', 'sin permisos para anon/authenticated/PUBLIC: email_verification_tokens', '0', COALESCE((SELECT count(*)::text FROM pg_class c, LATERAL aclexplode(c.relacl) a WHERE c.oid = to_regclass('public.email_verification_tokens') AND (a.grantee = 0 OR a.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated')))), '0')
UNION ALL
SELECT '0046', 'propietario o BYPASSRLS puede leerla (rol que ejecuta): email_verification_tokens', 'true', COALESCE((SELECT (c.relowner = r.oid OR r.rolbypassrls OR r.rolsuper)::text FROM pg_class c, pg_roles r WHERE c.oid = to_regclass('public.email_verification_tokens') AND r.rolname = current_user), 'n/a')
UNION ALL
SELECT '0046', 'vacía justo tras migrar: email_verification_tokens', '0', CASE WHEN to_regclass('public.email_verification_tokens') IS NULL THEN 'n/a' ELSE (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM public.email_verification_tokens', false, true, '')))[1]::text END
UNION ALL
SELECT '0046', 'columna existe: users.email_verified_at', 'true', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='users' AND column_name='email_verified_at')::text
UNION ALL
SELECT '0046', 'columna existe: users.session_version', 'true', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='users' AND column_name='session_version')::text
UNION ALL
SELECT '0046', 'columna existe: password_reset_tokens.account_email', 'true', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='password_reset_tokens' AND column_name='account_email')::text
UNION ALL
SELECT '0046', 'columna existe: email_verification_tokens.account_email', 'true', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='email_verification_tokens' AND column_name='account_email')::text
UNION ALL
SELECT '0046', 'índice válido: email_verification_tokens_token_hash_key', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'email_verification_tokens_token_hash_key' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0046', 'índice válido: email_verification_tokens_user_id_idx', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'email_verification_tokens_user_id_idx' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0046', 'restricción validada: email_verification_tokens_user_id_fkey', 'true', COALESCE((SELECT convalidated::text FROM pg_constraint WHERE conname = 'email_verification_tokens_user_id_fkey' LIMIT 1), 'false')
UNION ALL
SELECT '0046', 'users.session_version NOT NULL con valor por defecto 0', 'NO|0', (SELECT is_nullable || '|' || COALESCE(regexp_replace(column_default, '[^0-9]', '', 'g'), 'sin') FROM information_schema.columns WHERE table_schema='public' AND table_name='users' AND column_name='session_version')
UNION ALL
SELECT '0046', 'disparador users_clear_email_verification_trg habilitado', '1', (SELECT count(*)::text FROM pg_trigger WHERE tgname = 'users_clear_email_verification_trg' AND tgenabled = 'O' AND NOT tgisinternal)
UNION ALL
SELECT '0046', 'función del disparador con search_path fijado', '1', (SELECT count(*)::text FROM pg_proc WHERE proname = 'users_clear_email_verification' AND proconfig IS NOT NULL AND array_to_string(proconfig, ',') ILIKE '%search_path%')
UNION ALL
SELECT '0046', 'función del disparador sin EXECUTE para anon/authenticated/PUBLIC', '0', (SELECT count(*)::text FROM pg_proc p, LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a WHERE p.proname = 'users_clear_email_verification' AND a.privilege_type = 'EXECUTE' AND (a.grantee = 0 OR a.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated'))))
UNION ALL
SELECT '0046', '(solo justo tras migrar) cuentas verificadas', '0', (SELECT count(*)::text FROM users WHERE email_verified_at IS NOT NULL)
UNION ALL
SELECT '0046', '(solo justo tras migrar) session_version distinto de 0', '0', (SELECT count(*)::text FROM users WHERE session_version <> 0)
UNION ALL
-- ===== 0048_catalogos_personalizados =====
SELECT '0048', 'tabla existe: catalogo_precio_reglas', 'true', (to_regclass('public.catalogo_precio_reglas') IS NOT NULL)::text
UNION ALL
SELECT '0048', 'RLS activada: catalogo_precio_reglas', 'true', COALESCE((SELECT relrowsecurity::text FROM pg_class WHERE oid = to_regclass('public.catalogo_precio_reglas')), 'n/a')
UNION ALL
SELECT '0048', 'sin permisos para anon/authenticated/PUBLIC: catalogo_precio_reglas', '0', COALESCE((SELECT count(*)::text FROM pg_class c, LATERAL aclexplode(c.relacl) a WHERE c.oid = to_regclass('public.catalogo_precio_reglas') AND (a.grantee = 0 OR a.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated')))), '0')
UNION ALL
SELECT '0048', 'propietario o BYPASSRLS puede leerla (rol que ejecuta): catalogo_precio_reglas', 'true', COALESCE((SELECT (c.relowner = r.oid OR r.rolbypassrls OR r.rolsuper)::text FROM pg_class c, pg_roles r WHERE c.oid = to_regclass('public.catalogo_precio_reglas') AND r.rolname = current_user), 'n/a')
UNION ALL
SELECT '0048', 'vacía justo tras migrar: catalogo_precio_reglas', '0', CASE WHEN to_regclass('public.catalogo_precio_reglas') IS NULL THEN 'n/a' ELSE (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM public.catalogo_precio_reglas', false, true, '')))[1]::text END
UNION ALL
SELECT '0048', 'columna existe: catalogo_productos.visible', 'true', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='catalogo_productos' AND column_name='visible')::text
UNION ALL
SELECT '0048', 'índice válido: catalogo_precio_reglas_catalogo_id_alcance_ref_id_key', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'catalogo_precio_reglas_catalogo_id_alcance_ref_id_key' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0048', 'restricción validada: catalogo_precio_reglas_catalogo_id_fkey', 'true', COALESCE((SELECT convalidated::text FROM pg_constraint WHERE conname = 'catalogo_precio_reglas_catalogo_id_fkey' LIMIT 1), 'false')
UNION ALL
-- ===== 0049_productos_ensamblados =====
SELECT '0049', 'tabla existe: product_recipes', 'true', (to_regclass('public.product_recipes') IS NOT NULL)::text
UNION ALL
SELECT '0049', 'RLS activada: product_recipes', 'true', COALESCE((SELECT relrowsecurity::text FROM pg_class WHERE oid = to_regclass('public.product_recipes')), 'n/a')
UNION ALL
SELECT '0049', 'sin permisos para anon/authenticated/PUBLIC: product_recipes', '0', COALESCE((SELECT count(*)::text FROM pg_class c, LATERAL aclexplode(c.relacl) a WHERE c.oid = to_regclass('public.product_recipes') AND (a.grantee = 0 OR a.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated')))), '0')
UNION ALL
SELECT '0049', 'propietario o BYPASSRLS puede leerla (rol que ejecuta): product_recipes', 'true', COALESCE((SELECT (c.relowner = r.oid OR r.rolbypassrls OR r.rolsuper)::text FROM pg_class c, pg_roles r WHERE c.oid = to_regclass('public.product_recipes') AND r.rolname = current_user), 'n/a')
UNION ALL
SELECT '0049', 'vacía justo tras migrar: product_recipes', '0', CASE WHEN to_regclass('public.product_recipes') IS NULL THEN 'n/a' ELSE (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM public.product_recipes', false, true, '')))[1]::text END
UNION ALL
SELECT '0049', 'tabla existe: product_recipe_items', 'true', (to_regclass('public.product_recipe_items') IS NOT NULL)::text
UNION ALL
SELECT '0049', 'RLS activada: product_recipe_items', 'true', COALESCE((SELECT relrowsecurity::text FROM pg_class WHERE oid = to_regclass('public.product_recipe_items')), 'n/a')
UNION ALL
SELECT '0049', 'sin permisos para anon/authenticated/PUBLIC: product_recipe_items', '0', COALESCE((SELECT count(*)::text FROM pg_class c, LATERAL aclexplode(c.relacl) a WHERE c.oid = to_regclass('public.product_recipe_items') AND (a.grantee = 0 OR a.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated')))), '0')
UNION ALL
SELECT '0049', 'propietario o BYPASSRLS puede leerla (rol que ejecuta): product_recipe_items', 'true', COALESCE((SELECT (c.relowner = r.oid OR r.rolbypassrls OR r.rolsuper)::text FROM pg_class c, pg_roles r WHERE c.oid = to_regclass('public.product_recipe_items') AND r.rolname = current_user), 'n/a')
UNION ALL
SELECT '0049', 'vacía justo tras migrar: product_recipe_items', '0', CASE WHEN to_regclass('public.product_recipe_items') IS NULL THEN 'n/a' ELSE (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM public.product_recipe_items', false, true, '')))[1]::text END
UNION ALL
SELECT '0049', 'tabla existe: assembly_runs', 'true', (to_regclass('public.assembly_runs') IS NOT NULL)::text
UNION ALL
SELECT '0049', 'RLS activada: assembly_runs', 'true', COALESCE((SELECT relrowsecurity::text FROM pg_class WHERE oid = to_regclass('public.assembly_runs')), 'n/a')
UNION ALL
SELECT '0049', 'sin permisos para anon/authenticated/PUBLIC: assembly_runs', '0', COALESCE((SELECT count(*)::text FROM pg_class c, LATERAL aclexplode(c.relacl) a WHERE c.oid = to_regclass('public.assembly_runs') AND (a.grantee = 0 OR a.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated')))), '0')
UNION ALL
SELECT '0049', 'propietario o BYPASSRLS puede leerla (rol que ejecuta): assembly_runs', 'true', COALESCE((SELECT (c.relowner = r.oid OR r.rolbypassrls OR r.rolsuper)::text FROM pg_class c, pg_roles r WHERE c.oid = to_regclass('public.assembly_runs') AND r.rolname = current_user), 'n/a')
UNION ALL
SELECT '0049', 'vacía justo tras migrar: assembly_runs', '0', CASE WHEN to_regclass('public.assembly_runs') IS NULL THEN 'n/a' ELSE (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM public.assembly_runs', false, true, '')))[1]::text END
UNION ALL
SELECT '0049', 'tabla existe: assembly_consumptions', 'true', (to_regclass('public.assembly_consumptions') IS NOT NULL)::text
UNION ALL
SELECT '0049', 'RLS activada: assembly_consumptions', 'true', COALESCE((SELECT relrowsecurity::text FROM pg_class WHERE oid = to_regclass('public.assembly_consumptions')), 'n/a')
UNION ALL
SELECT '0049', 'sin permisos para anon/authenticated/PUBLIC: assembly_consumptions', '0', COALESCE((SELECT count(*)::text FROM pg_class c, LATERAL aclexplode(c.relacl) a WHERE c.oid = to_regclass('public.assembly_consumptions') AND (a.grantee = 0 OR a.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated')))), '0')
UNION ALL
SELECT '0049', 'propietario o BYPASSRLS puede leerla (rol que ejecuta): assembly_consumptions', 'true', COALESCE((SELECT (c.relowner = r.oid OR r.rolbypassrls OR r.rolsuper)::text FROM pg_class c, pg_roles r WHERE c.oid = to_regclass('public.assembly_consumptions') AND r.rolname = current_user), 'n/a')
UNION ALL
SELECT '0049', 'vacía justo tras migrar: assembly_consumptions', '0', CASE WHEN to_regclass('public.assembly_consumptions') IS NULL THEN 'n/a' ELSE (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM public.assembly_consumptions', false, true, '')))[1]::text END
UNION ALL
SELECT '0049', 'columna existe: inventory_movements.assembly_id', 'true', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='inventory_movements' AND column_name='assembly_id')::text
UNION ALL
SELECT '0049', 'índice válido: product_recipes_product_id_key', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'product_recipes_product_id_key' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0049', 'índice válido: product_recipe_items_recipe_id_component_product_id_key', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'product_recipe_items_recipe_id_component_product_id_key' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0049', 'índice válido: product_recipe_items_component_product_id_idx', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'product_recipe_items_component_product_id_idx' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0049', 'índice válido: assembly_runs_clave_idempotencia_key', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'assembly_runs_clave_idempotencia_key' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0049', 'índice válido: assembly_runs_output_lot_id_key', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'assembly_runs_output_lot_id_key' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0049', 'índice válido: assembly_runs_product_id_created_at_idx', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'assembly_runs_product_id_created_at_idx' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0049', 'índice válido: assembly_runs_recipe_id_idx', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'assembly_runs_recipe_id_idx' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0049', 'índice válido: assembly_consumptions_assembly_id_lot_id_key', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'assembly_consumptions_assembly_id_lot_id_key' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0049', 'índice válido: assembly_consumptions_lot_id_idx', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'assembly_consumptions_lot_id_idx' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0049', 'índice válido: inventory_movements_assembly_id_idx', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'inventory_movements_assembly_id_idx' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0049', 'restricción validada: product_recipes_product_id_fkey', 'true', COALESCE((SELECT convalidated::text FROM pg_constraint WHERE conname = 'product_recipes_product_id_fkey' LIMIT 1), 'false')
UNION ALL
SELECT '0049', 'restricción validada: product_recipe_items_recipe_id_fkey', 'true', COALESCE((SELECT convalidated::text FROM pg_constraint WHERE conname = 'product_recipe_items_recipe_id_fkey' LIMIT 1), 'false')
UNION ALL
SELECT '0049', 'restricción validada: product_recipe_items_component_product_id_fkey', 'true', COALESCE((SELECT convalidated::text FROM pg_constraint WHERE conname = 'product_recipe_items_component_product_id_fkey' LIMIT 1), 'false')
UNION ALL
SELECT '0049', 'restricción validada: assembly_runs_recipe_id_fkey', 'true', COALESCE((SELECT convalidated::text FROM pg_constraint WHERE conname = 'assembly_runs_recipe_id_fkey' LIMIT 1), 'false')
UNION ALL
SELECT '0049', 'restricción validada: assembly_runs_product_id_fkey', 'true', COALESCE((SELECT convalidated::text FROM pg_constraint WHERE conname = 'assembly_runs_product_id_fkey' LIMIT 1), 'false')
UNION ALL
SELECT '0049', 'restricción validada: assembly_runs_output_lot_id_fkey', 'true', COALESCE((SELECT convalidated::text FROM pg_constraint WHERE conname = 'assembly_runs_output_lot_id_fkey' LIMIT 1), 'false')
UNION ALL
SELECT '0049', 'restricción validada: assembly_consumptions_assembly_id_fkey', 'true', COALESCE((SELECT convalidated::text FROM pg_constraint WHERE conname = 'assembly_consumptions_assembly_id_fkey' LIMIT 1), 'false')
UNION ALL
SELECT '0049', 'restricción validada: assembly_consumptions_lot_id_fkey', 'true', COALESCE((SELECT convalidated::text FROM pg_constraint WHERE conname = 'assembly_consumptions_lot_id_fkey' LIMIT 1), 'false')
UNION ALL
SELECT '0049', 'restricción validada: assembly_consumptions_component_product_id_fkey', 'true', COALESCE((SELECT convalidated::text FROM pg_constraint WHERE conname = 'assembly_consumptions_component_product_id_fkey' LIMIT 1), 'false')
UNION ALL
SELECT '0049', 'restricción validada: inventory_movements_assembly_id_fkey', 'true', COALESCE((SELECT convalidated::text FROM pg_constraint WHERE conname = 'inventory_movements_assembly_id_fkey' LIMIT 1), 'false')
UNION ALL
SELECT '0049', 'valor de ENUM LotType: ensamble', 'true', EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type ty ON ty.oid = e.enumtypid WHERE ty.typname = 'LotType' AND e.enumlabel = 'ensamble')::text
UNION ALL
SELECT '0049', 'valor de ENUM MovementType: ensamble_salida', 'true', EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type ty ON ty.oid = e.enumtypid WHERE ty.typname = 'MovementType' AND e.enumlabel = 'ensamble_salida')::text
UNION ALL
SELECT '0049', 'valor de ENUM MovementType: ensamble_entrada', 'true', EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type ty ON ty.oid = e.enumtypid WHERE ty.typname = 'MovementType' AND e.enumlabel = 'ensamble_entrada')::text
UNION ALL
SELECT '0049', 'valor de ENUM MovementType: ensamble_reversion', 'true', EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type ty ON ty.oid = e.enumtypid WHERE ty.typname = 'MovementType' AND e.enumlabel = 'ensamble_reversion')::text
UNION ALL
SELECT '0049', 'tipo ENUM existe: AssemblyStatus', 'true', EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AssemblyStatus')::text
UNION ALL
-- ===== 0050_blog_seo_geo =====
SELECT '0050', 'tabla existe: blog_categories', 'true', (to_regclass('public.blog_categories') IS NOT NULL)::text
UNION ALL
SELECT '0050', 'RLS activada: blog_categories', 'true', COALESCE((SELECT relrowsecurity::text FROM pg_class WHERE oid = to_regclass('public.blog_categories')), 'n/a')
UNION ALL
SELECT '0050', 'sin permisos para anon/authenticated/PUBLIC: blog_categories', '0', COALESCE((SELECT count(*)::text FROM pg_class c, LATERAL aclexplode(c.relacl) a WHERE c.oid = to_regclass('public.blog_categories') AND (a.grantee = 0 OR a.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated')))), '0')
UNION ALL
SELECT '0050', 'propietario o BYPASSRLS puede leerla (rol que ejecuta): blog_categories', 'true', COALESCE((SELECT (c.relowner = r.oid OR r.rolbypassrls OR r.rolsuper)::text FROM pg_class c, pg_roles r WHERE c.oid = to_regclass('public.blog_categories') AND r.rolname = current_user), 'n/a')
UNION ALL
SELECT '0050', 'vacía justo tras migrar: blog_categories', '0', CASE WHEN to_regclass('public.blog_categories') IS NULL THEN 'n/a' ELSE (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM public.blog_categories', false, true, '')))[1]::text END
UNION ALL
SELECT '0050', 'tabla existe: blog_articles', 'true', (to_regclass('public.blog_articles') IS NOT NULL)::text
UNION ALL
SELECT '0050', 'RLS activada: blog_articles', 'true', COALESCE((SELECT relrowsecurity::text FROM pg_class WHERE oid = to_regclass('public.blog_articles')), 'n/a')
UNION ALL
SELECT '0050', 'sin permisos para anon/authenticated/PUBLIC: blog_articles', '0', COALESCE((SELECT count(*)::text FROM pg_class c, LATERAL aclexplode(c.relacl) a WHERE c.oid = to_regclass('public.blog_articles') AND (a.grantee = 0 OR a.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated')))), '0')
UNION ALL
SELECT '0050', 'propietario o BYPASSRLS puede leerla (rol que ejecuta): blog_articles', 'true', COALESCE((SELECT (c.relowner = r.oid OR r.rolbypassrls OR r.rolsuper)::text FROM pg_class c, pg_roles r WHERE c.oid = to_regclass('public.blog_articles') AND r.rolname = current_user), 'n/a')
UNION ALL
SELECT '0050', 'vacía justo tras migrar: blog_articles', '0', CASE WHEN to_regclass('public.blog_articles') IS NULL THEN 'n/a' ELSE (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM public.blog_articles', false, true, '')))[1]::text END
UNION ALL
SELECT '0050', 'tabla existe: blog_article_events', 'true', (to_regclass('public.blog_article_events') IS NOT NULL)::text
UNION ALL
SELECT '0050', 'RLS activada: blog_article_events', 'true', COALESCE((SELECT relrowsecurity::text FROM pg_class WHERE oid = to_regclass('public.blog_article_events')), 'n/a')
UNION ALL
SELECT '0050', 'sin permisos para anon/authenticated/PUBLIC: blog_article_events', '0', COALESCE((SELECT count(*)::text FROM pg_class c, LATERAL aclexplode(c.relacl) a WHERE c.oid = to_regclass('public.blog_article_events') AND (a.grantee = 0 OR a.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated')))), '0')
UNION ALL
SELECT '0050', 'propietario o BYPASSRLS puede leerla (rol que ejecuta): blog_article_events', 'true', COALESCE((SELECT (c.relowner = r.oid OR r.rolbypassrls OR r.rolsuper)::text FROM pg_class c, pg_roles r WHERE c.oid = to_regclass('public.blog_article_events') AND r.rolname = current_user), 'n/a')
UNION ALL
SELECT '0050', 'vacía justo tras migrar: blog_article_events', '0', CASE WHEN to_regclass('public.blog_article_events') IS NULL THEN 'n/a' ELSE (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM public.blog_article_events', false, true, '')))[1]::text END
UNION ALL
SELECT '0050', 'tabla existe: blog_topics', 'true', (to_regclass('public.blog_topics') IS NOT NULL)::text
UNION ALL
SELECT '0050', 'RLS activada: blog_topics', 'true', COALESCE((SELECT relrowsecurity::text FROM pg_class WHERE oid = to_regclass('public.blog_topics')), 'n/a')
UNION ALL
SELECT '0050', 'sin permisos para anon/authenticated/PUBLIC: blog_topics', '0', COALESCE((SELECT count(*)::text FROM pg_class c, LATERAL aclexplode(c.relacl) a WHERE c.oid = to_regclass('public.blog_topics') AND (a.grantee = 0 OR a.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated')))), '0')
UNION ALL
SELECT '0050', 'propietario o BYPASSRLS puede leerla (rol que ejecuta): blog_topics', 'true', COALESCE((SELECT (c.relowner = r.oid OR r.rolbypassrls OR r.rolsuper)::text FROM pg_class c, pg_roles r WHERE c.oid = to_regclass('public.blog_topics') AND r.rolname = current_user), 'n/a')
UNION ALL
SELECT '0050', 'vacía justo tras migrar: blog_topics', '0', CASE WHEN to_regclass('public.blog_topics') IS NULL THEN 'n/a' ELSE (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM public.blog_topics', false, true, '')))[1]::text END
UNION ALL
SELECT '0050', 'tabla existe: blog_generation_runs', 'true', (to_regclass('public.blog_generation_runs') IS NOT NULL)::text
UNION ALL
SELECT '0050', 'RLS activada: blog_generation_runs', 'true', COALESCE((SELECT relrowsecurity::text FROM pg_class WHERE oid = to_regclass('public.blog_generation_runs')), 'n/a')
UNION ALL
SELECT '0050', 'sin permisos para anon/authenticated/PUBLIC: blog_generation_runs', '0', COALESCE((SELECT count(*)::text FROM pg_class c, LATERAL aclexplode(c.relacl) a WHERE c.oid = to_regclass('public.blog_generation_runs') AND (a.grantee = 0 OR a.grantee IN (SELECT oid FROM pg_roles WHERE rolname IN ('anon','authenticated')))), '0')
UNION ALL
SELECT '0050', 'propietario o BYPASSRLS puede leerla (rol que ejecuta): blog_generation_runs', 'true', COALESCE((SELECT (c.relowner = r.oid OR r.rolbypassrls OR r.rolsuper)::text FROM pg_class c, pg_roles r WHERE c.oid = to_regclass('public.blog_generation_runs') AND r.rolname = current_user), 'n/a')
UNION ALL
SELECT '0050', 'vacía justo tras migrar: blog_generation_runs', '0', CASE WHEN to_regclass('public.blog_generation_runs') IS NULL THEN 'n/a' ELSE (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM public.blog_generation_runs', false, true, '')))[1]::text END
UNION ALL
SELECT '0050', 'índice válido: blog_categories_slug_key', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'blog_categories_slug_key' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0050', 'índice válido: blog_articles_slug_key', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'blog_articles_slug_key' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0050', 'índice válido: blog_articles_estado_published_at_idx', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'blog_articles_estado_published_at_idx' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0050', 'índice válido: blog_articles_category_id_idx', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'blog_articles_category_id_idx' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0050', 'índice válido: blog_article_events_article_id_created_at_idx', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'blog_article_events_article_id_created_at_idx' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0050', 'índice válido: blog_generation_runs_clave_ejecucion_key', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'blog_generation_runs_clave_ejecucion_key' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0050', 'índice válido: blog_generation_runs_started_at_idx', 'true', COALESCE((SELECT ix.indisvalid::text FROM pg_class c JOIN pg_index ix ON ix.indexrelid = c.oid WHERE c.relname = 'blog_generation_runs_started_at_idx' AND c.relnamespace = 'public'::regnamespace), 'false')
UNION ALL
SELECT '0050', 'restricción validada: blog_articles_category_id_fkey', 'true', COALESCE((SELECT convalidated::text FROM pg_constraint WHERE conname = 'blog_articles_category_id_fkey' LIMIT 1), 'false')
UNION ALL
SELECT '0050', 'restricción validada: blog_article_events_article_id_fkey', 'true', COALESCE((SELECT convalidated::text FROM pg_constraint WHERE conname = 'blog_article_events_article_id_fkey' LIMIT 1), 'false')
UNION ALL
SELECT '0050', 'restricción validada: blog_topics_category_id_fkey', 'true', COALESCE((SELECT convalidated::text FROM pg_constraint WHERE conname = 'blog_topics_category_id_fkey' LIMIT 1), 'false')
UNION ALL
SELECT '0050', 'restricción validada: blog_generation_runs_topic_id_fkey', 'true', COALESCE((SELECT convalidated::text FROM pg_constraint WHERE conname = 'blog_generation_runs_topic_id_fkey' LIMIT 1), 'false')
UNION ALL
SELECT '0050', 'restricción validada: blog_generation_runs_article_id_fkey', 'true', COALESCE((SELECT convalidated::text FROM pg_constraint WHERE conname = 'blog_generation_runs_article_id_fkey' LIMIT 1), 'false')
)
SELECT migracion, comprobacion, esperado, actual, CASE WHEN actual = esperado THEN 'OK' ELSE 'FALLA' END AS resultado
FROM r
ORDER BY migracion, (CASE WHEN actual = esperado THEN 1 ELSE 0 END), comprobacion;
