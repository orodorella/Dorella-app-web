-- Catálogos personalizados (aditiva e idempotente; no modifica filas existentes).
-- Numerada 0048 porque S3/S4 usa 0046 y la corrección A18 propone 0047.
ALTER TABLE "catalogo_productos" ADD COLUMN IF NOT EXISTS "visible" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS "catalogo_precio_reglas" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "catalogo_id" UUID NOT NULL,
  "alcance" VARCHAR(10) NOT NULL,
  "ref_id" UUID NOT NULL,
  "tipo" VARCHAR(12) NOT NULL,
  "valor" DECIMAL(12,2) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "catalogo_precio_reglas_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "catalogo_precio_reglas_alcance_chk" CHECK ("alcance" IN ('catalogo','categoria','producto')),
  CONSTRAINT "catalogo_precio_reglas_tipo_chk" CHECK ("tipo" IN ('porcentaje','fijo')),
  CONSTRAINT "catalogo_precio_reglas_valor_chk" CHECK (("tipo" = 'porcentaje' AND "valor" > -100 AND "valor" <= 1000) OR ("tipo" = 'fijo' AND "valor" > 0))
);

CREATE UNIQUE INDEX IF NOT EXISTS "catalogo_precio_reglas_catalogo_id_alcance_ref_id_key" ON "catalogo_precio_reglas"("catalogo_id", "alcance", "ref_id");

DO $$ BEGIN
  ALTER TABLE "catalogo_precio_reglas" ADD CONSTRAINT "catalogo_precio_reglas_catalogo_id_fkey" FOREIGN KEY ("catalogo_id") REFERENCES "catalogos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------------------------
-- Permisos mínimos (mismo patrón que 0046): estas tablas se administran EXCLUSIVAMENTE mediante la API Express
-- (rol de conexión de Prisma). Ni PUBLIC ni los roles de la API REST de Supabase (anon / authenticated) deben leer
-- ni escribir: se revoca todo y se activa RLS SIN políticas (defensa en profundidad: aunque un privilegio por defecto
-- futuro concediera acceso, RLS devolvería 0 filas). No se crean políticas públicas. No se usa FORCE: el dueño de la
-- tabla y los roles con BYPASSRLS (la API) siguen operando con normalidad. Idempotente.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['catalogo_precio_reglas'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE %I FROM anon', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE %I FROM authenticated', t);
    END IF;
  END LOOP;
END $$;
