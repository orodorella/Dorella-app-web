-- Productos ensamblados (aditiva). Reutiliza products / inventory_lots / inventory_movements:
-- NO crea un inventario paralelo. Numerada 0049 (0046 = S3/S4, 0047 = A18, 0048 = catálogos).
ALTER TYPE "LotType" ADD VALUE IF NOT EXISTS 'ensamble';
ALTER TYPE "MovementType" ADD VALUE IF NOT EXISTS 'ensamble_salida';
ALTER TYPE "MovementType" ADD VALUE IF NOT EXISTS 'ensamble_entrada';
ALTER TYPE "MovementType" ADD VALUE IF NOT EXISTS 'ensamble_reversion';

DO $$ BEGIN
  CREATE TYPE "AssemblyStatus" AS ENUM ('aplicado', 'revertido');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "product_recipes" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "product_id" UUID NOT NULL,
  "mano_obra_unitaria" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "notas" VARCHAR(500),
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_by" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "product_recipes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "product_recipes_mano_obra_chk" CHECK ("mano_obra_unitaria" >= 0 AND "mano_obra_unitaria" <= 9999999999)
);
CREATE UNIQUE INDEX IF NOT EXISTS "product_recipes_product_id_key" ON "product_recipes"("product_id");

CREATE TABLE IF NOT EXISTS "product_recipe_items" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "recipe_id" UUID NOT NULL,
  "component_product_id" UUID NOT NULL,
  "cantidad" INTEGER NOT NULL,
  CONSTRAINT "product_recipe_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "product_recipe_items_cantidad_chk" CHECK ("cantidad" > 0 AND "cantidad" <= 100000)
);
CREATE UNIQUE INDEX IF NOT EXISTS "product_recipe_items_recipe_id_component_product_id_key" ON "product_recipe_items"("recipe_id", "component_product_id");
CREATE INDEX IF NOT EXISTS "product_recipe_items_component_product_id_idx" ON "product_recipe_items"("component_product_id");

CREATE TABLE IF NOT EXISTS "assembly_runs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "recipe_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "cantidad" INTEGER NOT NULL,
  "estado" "AssemblyStatus" NOT NULL DEFAULT 'aplicado',
  "mano_obra_unitaria" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "mano_obra_total" DECIMAL(15,2) NOT NULL DEFAULT 0,
  "costo_componentes" DECIMAL(15,2) NOT NULL,
  "costo_total" DECIMAL(15,2) NOT NULL,
  "costo_unitario" DECIMAL(14,4) NOT NULL,
  "output_lot_id" UUID,
  "receta_snapshot" JSONB NOT NULL DEFAULT '[]',
  "clave_idempotencia" VARCHAR(80),
  "notas" VARCHAR(500),
  "created_by" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reverted_at" TIMESTAMPTZ(3),
  "reverted_by" UUID,
  "motivo_reversion" VARCHAR(500),
  CONSTRAINT "assembly_runs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "assembly_runs_cantidad_chk" CHECK ("cantidad" > 0 AND "cantidad" <= 1000000),
  CONSTRAINT "assembly_runs_revert_chk" CHECK (("estado" = 'revertido') = ("reverted_at" IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS "assembly_runs_clave_idempotencia_key" ON "assembly_runs"("clave_idempotencia");
CREATE UNIQUE INDEX IF NOT EXISTS "assembly_runs_output_lot_id_key" ON "assembly_runs"("output_lot_id");
CREATE INDEX IF NOT EXISTS "assembly_runs_product_id_created_at_idx" ON "assembly_runs"("product_id", "created_at");
CREATE INDEX IF NOT EXISTS "assembly_runs_recipe_id_idx" ON "assembly_runs"("recipe_id");

CREATE TABLE IF NOT EXISTS "assembly_consumptions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "assembly_id" UUID NOT NULL,
  "component_product_id" UUID NOT NULL,
  "lot_id" UUID NOT NULL,
  "cantidad" INTEGER NOT NULL,
  "costo_unitario" DECIMAL(14,4) NOT NULL,
  "costo_total" DECIMAL(15,2) NOT NULL,
  CONSTRAINT "assembly_consumptions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "assembly_consumptions_cantidad_chk" CHECK ("cantidad" > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS "assembly_consumptions_assembly_id_lot_id_key" ON "assembly_consumptions"("assembly_id", "lot_id");
CREATE INDEX IF NOT EXISTS "assembly_consumptions_lot_id_idx" ON "assembly_consumptions"("lot_id");

ALTER TABLE "inventory_movements" ADD COLUMN IF NOT EXISTS "assembly_id" UUID;
CREATE INDEX IF NOT EXISTS "inventory_movements_assembly_id_idx" ON "inventory_movements"("assembly_id");

DO $$ BEGIN ALTER TABLE "product_recipes" ADD CONSTRAINT "product_recipes_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "product_recipe_items" ADD CONSTRAINT "product_recipe_items_recipe_id_fkey" FOREIGN KEY ("recipe_id") REFERENCES "product_recipes"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "product_recipe_items" ADD CONSTRAINT "product_recipe_items_component_product_id_fkey" FOREIGN KEY ("component_product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "assembly_runs" ADD CONSTRAINT "assembly_runs_recipe_id_fkey" FOREIGN KEY ("recipe_id") REFERENCES "product_recipes"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "assembly_runs" ADD CONSTRAINT "assembly_runs_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "assembly_runs" ADD CONSTRAINT "assembly_runs_output_lot_id_fkey" FOREIGN KEY ("output_lot_id") REFERENCES "inventory_lots"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "assembly_consumptions" ADD CONSTRAINT "assembly_consumptions_assembly_id_fkey" FOREIGN KEY ("assembly_id") REFERENCES "assembly_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "assembly_consumptions" ADD CONSTRAINT "assembly_consumptions_lot_id_fkey" FOREIGN KEY ("lot_id") REFERENCES "inventory_lots"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "assembly_consumptions" ADD CONSTRAINT "assembly_consumptions_component_product_id_fkey" FOREIGN KEY ("component_product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_assembly_id_fkey" FOREIGN KEY ("assembly_id") REFERENCES "assembly_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------------------------
-- Permisos mínimos (mismo patrón que 0046): estas tablas se administran EXCLUSIVAMENTE mediante la API Express
-- (rol de conexión de Prisma). Ni PUBLIC ni los roles de la API REST de Supabase (anon / authenticated) deben leer
-- ni escribir: se revoca todo y se activa RLS SIN políticas (defensa en profundidad: aunque un privilegio por defecto
-- futuro concediera acceso, RLS devolvería 0 filas). No se crean políticas públicas. No se usa FORCE: el dueño de la
-- tabla y los roles con BYPASSRLS (la API) siguen operando con normalidad. Idempotente.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['product_recipes','product_recipe_items','assembly_runs','assembly_consumptions'] LOOP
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
