-- MANIFIESTO DE CONTEOS — SOLO LECTURA (únicamente SELECT). Sirve en producción, en la base restaurada y en pruebas locales.
-- Salida «clave|valor» (usar: psql -X -A -t -F '|' -f 05-manifiesto.sql). Cuenta TODAS las tablas de public de forma dinámica,
-- así no depende de qué migraciones existan. No devuelve datos personales: solo números, un nombre de migración y una fecha.
SELECT 'tabla:' || table_name,
       (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
ORDER BY 1;

-- Metadatos de Supabase (solo si existen esos esquemas): conteos de filas de auth y storage
SELECT 'meta:' || n.nspname || '.' || c.relname,
       (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = 'r' AND (n.nspname, c.relname) IN (('auth', 'users'), ('auth', 'identities'), ('storage', 'buckets'), ('storage', 'objects'))
ORDER BY 1;

SELECT 'agg:stock_total', coalesce(sum(stock), 0)::text FROM public.products
UNION ALL SELECT 'agg:stock_reservado_total', coalesce(sum(stock_reservado), 0)::text FROM public.products
UNION ALL SELECT 'agg:pedidos_total_cop', coalesce(sum(total), 0)::text FROM public.orders
UNION ALL SELECT 'agg:ultimo_pedido', coalesce(max(created_at)::text, 'ninguno') FROM public.orders
UNION ALL SELECT 'agg:ultima_migracion', coalesce(max(migration_name) FILTER (WHERE finished_at IS NOT NULL), 'ninguna') FROM public._prisma_migrations
UNION ALL SELECT 'agg:migraciones_sin_terminar', count(*)::text FROM public._prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL;
