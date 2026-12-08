-- DELTA DE PEDIDOS Y PAGOS POSTERIORES AL RESPALDO — SOLO LECTURA (únicamente SELECT/COPY hacia archivos LOCALES del cliente).
-- Úsalo SOLO si hubiera que restaurar (ver GUIA-OPERATIVA-RESPALDOS.md §9): exporta todo lo creado o modificado después de T0
-- para poder reaplicarlo tras la restauración y reconciliarlo con MercadoPago. No modifica la base.
-- Variable: t0 = hora UTC del respaldo (ej. 2026-12-10 14:05:00+00). Ejecutar con psql:
--   docker run --rm -e PGPASSWORD -e PGSSLMODE -v E:\respaldos\delta:/out -v <carpeta_sql>:/sql:ro postgres:17 \
--          psql -h <host> -p 5432 -U <usuario> -d postgres -X -v ON_ERROR_STOP=1 -v t0="'2026-12-10 14:05:00+00'" -f /sql/07-delta-pedidos-pagos.sql
-- (psql no interpola variables dentro de \copy, por eso se usa \pset format csv + \o.) Los CSV se escriben en la carpeta local montada (/out). Contienen datos personales: tratarlos como el respaldo.

\echo '== Resumen del delta (solo números)'
SELECT 'pedidos_nuevos_o_modificados' AS dato, count(*) FROM orders WHERE created_at >= :t0 OR updated_at >= :t0
UNION ALL SELECT 'pedidos_pagados_desde_t0', count(*) FROM orders WHERE paid_at >= :t0
UNION ALL SELECT 'intentos_de_pago_desde_t0', count(*) FROM payment_attempts WHERE created_at >= :t0 OR updated_at >= :t0
UNION ALL SELECT 'movimientos_inventario_desde_t0', count(*) FROM inventory_movements WHERE created_at >= :t0
UNION ALL SELECT 'reservas_desde_t0', count(*) FROM inventory_reservations WHERE created_at >= :t0 OR updated_at >= :t0
UNION ALL SELECT 'usuarios_nuevos_o_modificados', count(*) FROM users WHERE created_at >= :t0 OR updated_at >= :t0;

\echo '== Exportando a CSV (archivos locales en /out; cada \o redirige la salida de la consulta siguiente)'
\pset format csv
\pset footer off
\o /out/delta-orders.csv
SELECT * FROM orders WHERE created_at >= :t0 OR updated_at >= :t0 ORDER BY created_at;
\o /out/delta-order_items.csv
SELECT oi.* FROM order_items oi WHERE oi.order_id IN (SELECT id FROM orders WHERE created_at >= :t0 OR updated_at >= :t0);
\o /out/delta-payment_attempts.csv
SELECT * FROM payment_attempts WHERE created_at >= :t0 OR updated_at >= :t0 ORDER BY created_at;
\o /out/delta-inventory_movements.csv
SELECT * FROM inventory_movements WHERE created_at >= :t0 ORDER BY created_at;
\o /out/delta-inventory_reservations.csv
SELECT * FROM inventory_reservations WHERE created_at >= :t0 OR updated_at >= :t0 ORDER BY created_at;
\o /out/delta-users.csv
SELECT * FROM users WHERE created_at >= :t0 OR updated_at >= :t0 ORDER BY created_at;
\o
\pset format aligned
\pset footer on

\echo '== Para conciliar con MercadoPago: pagos aprobados desde T0 (identificadores, sin datos personales)'
SELECT pa.external_reference, pa.payment_id, pa.status, pa.paid_at, o.order_number, o.payment_status
FROM payment_attempts pa LEFT JOIN orders o ON o.id = pa.order_id
WHERE pa.paid_at >= :t0 OR (pa.status::text IN ('approved','paid') AND pa.updated_at >= :t0)
ORDER BY pa.paid_at NULLS LAST;
