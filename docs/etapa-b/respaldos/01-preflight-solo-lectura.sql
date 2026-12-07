-- PRE-VUELO DE RESPALDO — SOLO LECTURA (únicamente SELECT). Ejecutar en el SQL Editor de producción ANTES de respaldar.
-- Sirve para: saber la versión del servidor (el cliente pg_dump debe ser de la misma versión mayor o superior), cuánto pesa la
-- base (espacio y tiempo del respaldo), qué buckets de Storage existen y cuántos archivos, y cuántas conexiones hay.
-- No devuelve datos personales ni contraseñas.
SELECT 'version_servidor' AS dato, current_setting('server_version') AS valor
UNION ALL SELECT 'version_mayor', split_part(current_setting('server_version'), '.', 1)
UNION ALL SELECT 'tamano_base', pg_size_pretty(pg_database_size(current_database()))
UNION ALL SELECT 'conexiones_activas', count(*)::text FROM pg_stat_activity WHERE datname = current_database()
UNION ALL SELECT 'ultima_migracion', coalesce(max(migration_name) FILTER (WHERE finished_at IS NOT NULL), 'ninguna') FROM public._prisma_migrations
UNION ALL SELECT 'esquema_auth_existe', (to_regclass('auth.users') IS NOT NULL)::text
UNION ALL SELECT 'esquema_storage_existe', (to_regclass('storage.objects') IS NOT NULL)::text;

-- Las 15 tablas más pesadas de public (planifica espacio y tiempo)
SELECT c.relname AS tabla, pg_size_pretty(pg_total_relation_size(c.oid)) AS tamano_total, c.reltuples::bigint AS filas_aprox
FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 15;

-- Buckets de Storage y su contenido (solo conteos y tamaños; sin nombres de archivo). Requiere que el esquema storage exista.
SELECT b.name AS bucket, b.public AS publico,
       (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM storage.objects WHERE bucket_id = %L', b.id), false, true, '')))[1]::text AS objetos,
       pg_size_pretty(coalesce((xpath('/row/s/text()', query_to_xml(format('SELECT coalesce(sum((metadata->>''size'')::bigint),0) AS s FROM storage.objects WHERE bucket_id = %L', b.id), false, true, '')))[1]::text::bigint, 0)) AS tamano
FROM storage.buckets b ORDER BY b.name;
