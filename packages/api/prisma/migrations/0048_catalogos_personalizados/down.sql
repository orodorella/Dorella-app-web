-- Reversión de 0048 (solo si la migración se aplicó y hay que deshacerla; borra las reglas de precio).
DROP TABLE IF EXISTS "catalogo_precio_reglas";
ALTER TABLE "catalogo_productos" DROP COLUMN IF EXISTS "visible";
