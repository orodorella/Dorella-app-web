-- Registro de 0048, 0049 y 0050 en _prisma_migrations (SQL Editor de producción, DESPUÉS de aplicarlas y verificarlas).
-- Escritura mínima: 1 fila por migración, idempotente (WHERE NOT EXISTS), reversible con DELETE. NO ejecuta ninguna migración.
-- El checksum es el SHA-256 de los bytes (LF) de cada migration.sql del repositorio, igual que calcula Prisma
-- (git show <commit>:packages/api/prisma/migrations/<m>/migration.sql | sha256sum). Si el archivo cambiara, estos valores deben recalcularse.

INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count)
SELECT gen_random_uuid()::text, v.checksum, now(), v.nombre, NULL, NULL, now(), 1
FROM (VALUES
  ('0048_catalogos_personalizados', '3e91155a97f6309e73d18764bc29a6ee103626e527c309243f6cf87fb6c956c1'),
  ('0049_productos_ensamblados',    '2a31b7dfb3074b4f9beec321a3644db0b67db29b07c277c5960dc6bc5b3121e9'),
  ('0050_blog_seo_geo',             'aa5da9cef4a8a2ef0ba091969246184d1aecf2fb81091eb7ee662e6804afb190')
) AS v(nombre, checksum)
WHERE NOT EXISTS (SELECT 1 FROM _prisma_migrations m WHERE m.migration_name = v.nombre);
-- Esperado: INSERT 0 3 (0 si ya estaban registradas).

-- Verificación posterior (solo lectura). Esperado: 3 filas con checksum_ok, terminada y sin_revertir = true.
SELECT migration_name,
       checksum = CASE migration_name
         WHEN '0048_catalogos_personalizados' THEN '3e91155a97f6309e73d18764bc29a6ee103626e527c309243f6cf87fb6c956c1'
         WHEN '0049_productos_ensamblados'    THEN '2a31b7dfb3074b4f9beec321a3644db0b67db29b07c277c5960dc6bc5b3121e9'
         WHEN '0050_blog_seo_geo'             THEN 'aa5da9cef4a8a2ef0ba091969246184d1aecf2fb81091eb7ee662e6804afb190' END AS checksum_ok,
       finished_at IS NOT NULL AS terminada, rolled_back_at IS NULL AS sin_revertir
FROM _prisma_migrations WHERE migration_name IN ('0048_catalogos_personalizados','0049_productos_ensamblados','0050_blog_seo_geo') ORDER BY migration_name;
SELECT count(*) AS total_filas, count(*) FILTER (WHERE finished_at IS NULL) AS sin_terminar FROM _prisma_migrations;

-- Reversión del registro (no toca nada más):
-- DELETE FROM _prisma_migrations WHERE migration_name IN ('0048_catalogos_personalizados','0049_productos_ensamblados','0050_blog_seo_geo');
