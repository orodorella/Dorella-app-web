#!/usr/bin/env bash
# ENSAYO LOCAL de la etapa B (solo un contenedor Postgres local desechable, base dorella_b_ens; NUNCA toca Supabase ni producción).
#  1. Estado de PRODUCCIÓN: migraciones ≤0046 de origin/main con el cliente Prisma de main (el código que corre hoy).
#  2. Datos sintéticos con el cliente de main.
#  3. 0048, 0049, 0050 UNA A UNA con psql en una transacción (como el SQL Editor), ON_ERROR_STOP; tras cada una: verificación SQL,
#     lectura completa con el cliente antiguo y comparación de datos existentes (conteos + checksums).
#  4. USO REAL simulado con el cliente nuevo (receta, ensamblajes, reversión, catálogo con reglas, blog) y totales de inventario.
#  5. Rollback SIN uso previo no aplica; aquí: rollback DESPUÉS de uso: (a) el cliente antiguo FALLA al leer (enums), (b) se aplica
#     ../rollback-0049-despues-de-uso.sql, (c) el cliente antiguo vuelve a leer todo y los totales de inventario son idénticos.
#  6. down.sql de 0050 y 0048 y comparación de esquema con el de partida (solo deben quedar los valores de ENUM).
set -e
cd "$(dirname "$0")"
ROOT=$(pwd)
B1=${B1:-$(git -C "$ROOT" rev-parse --show-toplevel)}   # raíz del repositorio (rama B1 o la fusión B1+B2)
API=$B1/packages/api
# Contenedor Postgres LOCAL y DESECHABLE (nunca producción). Puerto 55601 evita el rango reservado por Windows (55452–55551).
PGC=${PGC:-dorella-b-pg}; PGPORT_LOCAL=${PGPORT_LOCAL:-55601}
PSQL="docker exec -i $PGC psql -U dorella_local"
DB=dorella_b_ens
T=$API/.tmp-prev
export DATABASE_URL="postgresql://dorella_local:local-ficticia-no-es-secreto@127.0.0.1:$PGPORT_LOCAL/$DB"; export DIRECT_URL="$DATABASE_URL"
case "$DATABASE_URL" in *127.0.0.1:*) ;; *) echo "ABORTA: la base no es la local"; exit 2;; esac
LOGS=${LOGS:-${TMPDIR:-/tmp}/ensayo-b-logs}; mkdir -p "$LOGS"   # los registros NO se escriben en el repositorio
trap 'rm -rf "$T"' EXIT
rm -rf $T && mkdir -p $T/prisma
( cd $B1 && git show origin/main:packages/api/prisma/schema.prisma > $T/prisma/schema.prisma
  git archive origin/main packages/api/prisma/migrations | tar -x -C $T && mv $T/packages/api/prisma/migrations $T/prisma/migrations && rm -rf $T/packages )
sed -i 's|provider = "prisma-client-js"|provider = "prisma-client-js"\n  output   = "../client"|' $T/prisma/schema.prisma
cp "$ROOT/ensayo-cliente-antiguo.cjs" $T/ens.cjs

echo "== 1. Esquema de producción (≤0046, código de origin/main)"
$PSQL -d postgres -q -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" -c "CREATE DATABASE $DB"
$PSQL -d $DB -q -c "CREATE EXTENSION IF NOT EXISTS pg_trgm" -c "CREATE EXTENSION IF NOT EXISTS pgcrypto"
$PSQL -d $DB -q -c "ALTER DEFAULT PRIVILEGES FOR ROLE dorella_local IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated" 2>/dev/null || {
  $PSQL -d postgres -q -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF; IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF; END \$\$"
  $PSQL -d $DB -q -c "ALTER DEFAULT PRIVILEGES FOR ROLE dorella_local IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated"; }
( cd $API
  pnpm exec prisma migrate deploy --schema .tmp-prev/prisma/schema.prisma >/dev/null 2>&1 || true
  $PSQL -d $DB -q < .tmp-prev/prisma/migrations/0030_restore_products_search_trgm_idx/migration.sql
  pnpm exec prisma migrate resolve --applied 0030_restore_products_search_trgm_idx --schema .tmp-prev/prisma/schema.prisma >/dev/null
  pnpm exec prisma migrate deploy --schema .tmp-prev/prisma/schema.prisma 2>&1 | tail -1
  pnpm exec prisma generate --schema .tmp-prev/prisma/schema.prisma 2>&1 | grep -i "generated" | head -1 )
LAST=$($PSQL -d $DB -tAc "select max(migration_name) from _prisma_migrations")
echo "última migración: $LAST"
[ "$LAST" = "0046_auth_identity_verification" ] || { echo "ABORTA: la base de partida no es 0046"; exit 2; }

echo "== 2. Datos sintéticos (cliente de main)"
node $T/ens.cjs seed
node $T/ens.cjs smoke "base ≤0046 (producción hoy)"
SNAP="select 'users',count(*),md5(string_agg(id::text||email||role::text||tier::text||coalesce(password_hash,'-'),',' order by id)) from users union all select 'products',count(*),md5(string_agg(id::text||sku||precio_base::text||stock::text,',' order by id)) from products union all select 'orders',count(*),md5(string_agg(id::text||order_number||status::text||total::text,',' order by id)) from orders union all select 'order_items',count(*),md5(string_agg(id::text||cantidad::text,',' order by id)) from order_items union all select 'catalogos',count(*),md5(string_agg(id::text||slug,',' order by id)) from catalogos union all select 'catalogo_productos',count(*),md5(string_agg(id::text||product_id::text,',' order by id)) from catalogo_productos"
$PSQL -d $DB -tA -c "$SNAP" > $LOGS/snap-antes.txt
$PSQL -d $DB -tA -c "SELECT string_agg(attrelid::regclass::text||'.'||attname, ',' order by attrelid::regclass::text, attnum) FROM pg_attribute WHERE attnum > 0 AND NOT attisdropped AND attrelid IN (SELECT oid FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r')" > $LOGS/cols-antes.txt
docker exec $PGC pg_dump -U dorella_local -s $DB > $LOGS/schema-0046.sql

echo "== 3. 0048 → 0049 → 0050, una a una (psql -1, ON_ERROR_STOP)"
FALLAS=0
for m in 0048_catalogos_personalizados 0049_productos_ensamblados 0050_blog_seo_geo; do
  n=${m%%_*}
  echo "--- aplicando $m"
  $PSQL -d $DB -v ON_ERROR_STOP=1 -q -1 < $API/prisma/migrations/$m/migration.sql
  $PSQL -d $DB -tA -F'|' < ../verificacion-post-migracion.sql > $LOGS/verif-$n.txt
  TOT=0; BAD=0
  for a in $(echo "0046 0048 0049 0050" | tr ' ' '\n' | awk -v n=$n '$1<=n'); do
    t=$(grep -c "^$a|" $LOGS/verif-$n.txt || true); b=$(grep "^$a|" $LOGS/verif-$n.txt | grep -c '|FALLA$' || true)
    TOT=$((TOT+t)); BAD=$((BAD+b)); [ "$b" != 0 ] && grep "^$a|" $LOGS/verif-$n.txt | grep '|FALLA$' | head -5 || true
  done
  echo "   verificación SQL (migraciones aplicadas hasta ahora): $TOT comprobaciones, FALLA: $BAD"
  FALLAS=$((FALLAS+BAD))
  node $T/ens.cjs smoke "cliente de main tras $n"
  $PSQL -d $DB -tA -c "$SNAP" > $LOGS/snap-$n.txt
  diff -q $LOGS/snap-antes.txt $LOGS/snap-$n.txt >/dev/null && echo "   datos existentes IDÉNTICOS (conteos+checksums de 6 tablas)" || { echo "   ¡DATOS CAMBIARON!"; diff $LOGS/snap-antes.txt $LOGS/snap-$n.txt; FALLAS=$((FALLAS+1)); }
done
echo "== verificación SQL acumulada: FALLAS = $FALLAS"

echo "== 4. USO REAL con el cliente nuevo (B1)"
node "$ROOT/ensayo-b-uso.cjs" $API totales > $LOGS/totales-0.json
node "$ROOT/ensayo-b-uso.cjs" $API usar | tee $LOGS/uso.txt | tail -2
tail -1 $LOGS/uso.txt > $LOGS/totales-uso.json
echo "   enums en uso: lotes ensamble=$($PSQL -d $DB -tAc "select count(*) from inventory_lots where tipo::text='ensamble'") movimientos ensamble_*=$($PSQL -d $DB -tAc "select count(*) from inventory_movements where tipo::text like 'ensamble%'")"

echo "== 5. ROLLBACK DESPUÉS DE USO"
echo "   (a) el cliente de main (código antiguo) ANTES del rollback, leyendo lotes y movimientos con valores nuevos:"
set +e
node $T/ens.cjs smoke "cliente de main con filas de ensamble" > $LOGS/antiguo-con-enums.txt 2>&1; RC=$?
set -e
[ $RC -ne 0 ] && echo "      FALLA como se esperaba: $(grep -m1 -iE 'enum|not found|Value' $LOGS/antiguo-con-enums.txt | cut -c1-170)" || echo "      (inesperado) el cliente antiguo pudo leer"
echo "   (b) se aplica ../rollback-0049-despues-de-uso.sql"
$PSQL -d $DB -v ON_ERROR_STOP=1 -q < ../rollback-0049-despues-de-uso.sql
node "$ROOT/ensayo-b-uso.cjs" $API totales > $LOGS/totales-rollback.json 2>/dev/null || true
echo "   (c) el cliente de main vuelve a leer todo:"
node $T/ens.cjs smoke "cliente de main tras rollback de 0049"
echo "   totales de inventario (stock, lotes, valor, movimientos) antes→después del rollback:"
echo "      antes : $(cat $LOGS/totales-uso.json)"
echo "      despu : $(tail -1 $LOGS/totales-rollback.json 2>/dev/null)"

echo "== 6. down.sql de 0050 y 0048 y esquema final"
for m in 0050_blog_seo_geo 0048_catalogos_personalizados; do
  $PSQL -d $DB -v ON_ERROR_STOP=1 -q -1 < $API/prisma/migrations/$m/down.sql && echo "   down $m: OK"
done
docker exec $PGC pg_dump -U dorella_local -s $DB > $LOGS/schema-final.sql
node $T/ens.cjs smoke "cliente de main tras bajar todo (≤0046 + valores de ENUM)"
echo "   diferencias de esquema vs ≤0046 (solo deben ser valores de ENUM, que PostgreSQL no permite quitar):"
diff <(grep -v '^--' $LOGS/schema-0046.sql | grep -v '^$') <(grep -v '^--' $LOGS/schema-final.sql | grep -v '^$') | grep '^[<>]' | head -20 || true
echo "== FIN"
