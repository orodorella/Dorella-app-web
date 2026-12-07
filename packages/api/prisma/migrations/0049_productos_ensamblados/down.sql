-- Reversión manual (los valores añadidos a los ENUM no se pueden quitar; quedan sin uso).
ALTER TABLE "inventory_movements" DROP COLUMN IF EXISTS "assembly_id";
DROP TABLE IF EXISTS "assembly_consumptions";
DROP TABLE IF EXISTS "assembly_runs";
DROP TABLE IF EXISTS "product_recipe_items";
DROP TABLE IF EXISTS "product_recipes";
DROP TYPE IF EXISTS "AssemblyStatus";
