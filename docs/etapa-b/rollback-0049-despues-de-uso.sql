-- ROLLBACK de 0049 (productos ensamblados) DESPUÉS de que ya existan ensamblajes reales.
-- Úselo SOLO si hay que volver al código anterior (sin etapa B) y ya se ensamblaron productos.
--
-- Por qué hace falta: PostgreSQL no permite quitar valores de un ENUM. 0049 agregó 'ensamble' a LotType y
-- 'ensamble_salida' | 'ensamble_entrada' | 'ensamble_reversion' a MovementType. Si quedan filas con esos valores, el cliente
-- Prisma ANTIGUO falla al leer inventory_lots / inventory_movements (valor de enum desconocido) y el inventario no abre.
--
-- Qué hace: cambia solo la ETIQUETA de esas filas a valores que el código anterior conoce, sin tocar cantidades, costos ni stock:
--   lote 'ensamble'            -> 'compra'  (capa de costo FIFO con su costo histórico; queda anotado en observaciones)
--   movimiento 'ensamble_*'    -> 'ajuste'  (y se desvincula assembly_id)
-- Efecto a conocer: los reportes que separan «compras» y «ajustes» incluirán estas filas como tales. El stock total y el valor del
-- inventario NO cambian (el ensayo lo comprueba con totales antes/después). Luego elimina las tablas de 0049 (down.sql).
-- Ejecutar completo, en UNA transacción, con la API detenida o en mantenimiento y con respaldo verificado.
BEGIN;

UPDATE inventory_movements SET assembly_id = NULL WHERE assembly_id IS NOT NULL;
UPDATE inventory_movements SET tipo = 'ajuste',
       motivo = left(coalesce(motivo || ' | ', '') || 'etiqueta original: ' || tipo::text, 500)
 WHERE tipo IN ('ensamble_salida', 'ensamble_entrada', 'ensamble_reversion');
UPDATE inventory_lots SET tipo = 'compra',
       observaciones = coalesce(observaciones || ' | ', '') || 'Origen: ensamble (etiqueta restaurada al revertir 0049)'
 WHERE tipo = 'ensamble';

-- Seguro: no debe quedar ninguna fila con los valores nuevos.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM inventory_lots WHERE tipo::text = 'ensamble')
     OR EXISTS (SELECT 1 FROM inventory_movements WHERE tipo::text LIKE 'ensamble%' OR assembly_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Quedan filas con valores de 0049: abortando (no se aplica nada)';
  END IF;
END $$;

-- Mismo contenido que 0049_productos_ensamblados/down.sql
ALTER TABLE "inventory_movements" DROP COLUMN IF EXISTS "assembly_id";
DROP TABLE IF EXISTS "assembly_consumptions";
DROP TABLE IF EXISTS "assembly_runs";
DROP TABLE IF EXISTS "product_recipe_items";
DROP TABLE IF EXISTS "product_recipes";
DROP TYPE IF EXISTS "AssemblyStatus";

COMMIT;
