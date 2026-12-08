// Ensayo etapa B (LOCAL, base dorella_b_ens). Simula USO REAL de 0048/0049/0050 con el cliente NUEVO (B1) y mide totales.
// Uso: node ensayo-b-uso.cjs <ruta-api-b1> usar|totales
const path = require('node:path');
const api = process.argv[2];
const mode = process.argv[3];
const { PrismaClient } = require(path.join(api, '../../node_modules/@prisma/client'));
const prisma = new PrismaClient();
const svc = (n) => require(path.join(api, 'dist/services', n));

async function totales() {
  const [p, l, m] = await Promise.all([
    prisma.$queryRawUnsafe(`select coalesce(sum(stock),0)::text s, count(*)::text n from products`),
    prisma.$queryRawUnsafe(`select coalesce(sum(cantidad_restante),0)::text r, coalesce(sum(cantidad),0)::text c, count(*)::text n, coalesce(sum(costo_unitario_efectivo*cantidad_restante),0)::numeric(18,2)::text valor from inventory_lots`),
    prisma.$queryRawUnsafe(`select count(*)::text n, coalesce(sum(cantidad),0)::text q from inventory_movements`),
  ]);
  return { stock_total: p[0].s, productos: p[0].n, lotes: l[0].n, lotes_cantidad_restante: l[0].r, lotes_cantidad: l[0].c, valor_inventario: l[0].valor, movimientos: m[0].n, movimientos_cantidad: m[0].q };
}

async function usar() {
  const admin = await prisma.user.findFirstOrThrow({ where: { role: 'admin' }, select: { id: true } });
  const prods = await prisma.product.findMany({ where: { sku: { in: ['ENS-1', 'ENS-2', 'ENS-3', 'ENS-4'] } }, orderBy: { sku: 'asc' } });
  const [a, b, , out] = prods;
  // Lotes valorados de los componentes (capa de costo FIFO); el stock de los productos ya existe (seed).
  for (const [prod, costo] of [[a, 100], [b, 250]]) {
    await prisma.inventoryLot.create({ data: { productId: prod.id, tipo: 'valoracion_inicial', cantidad: 50, cantidadRestante: 50, costoUnitario: costo, costoUnitarioEfectivo: costo, fechaCompra: new Date('2026-01-01') } });
  }
  const recipe = await svc('assembly.service.js').createRecipe({ productId: out.id, items: [{ componentProductId: a.id, cantidad: 2 }, { componentProductId: b.id, cantidad: 1 }], manoObraUnitaria: 30, actorId: admin.id });
  const run1 = await svc('assembly.service.js').assemble(recipe.id, { cantidad: 4, actorId: admin.id, idempotencyKey: 'ens-b-1' });
  const run2 = await svc('assembly.service.js').assemble(recipe.id, { cantidad: 3, actorId: admin.id, idempotencyKey: 'ens-b-2' });
  await svc('assembly.service.js').revertAssembly(run2.run?.id ?? run2.id, { motivo: 'ensayo de reversión', actorId: admin.id });
  // Catálogo con reglas de precio (0048) y artículo de blog (0050).
  const cat = await prisma.catalogo.create({ data: { userId: admin.id, nombre: 'Cat uso b', slug: 'cat-uso-b', configuracion: {} } });
  await prisma.catalogoProducto.create({ data: { catalogoId: cat.id, productId: a.id, visible: true } });
  await prisma.catalogoPrecioRegla.create({ data: { catalogoId: cat.id, alcance: 'catalogo', refId: cat.id, tipo: 'porcentaje', valor: -10 } });
  await prisma.blogArticle.create({ data: { slug: 'ensayo-b', titulo: 'Artículo de ensayo de la etapa B', resumen: 'r'.repeat(60), contenido: 'c'.repeat(400), estado: 'borrador', origen: 'manual' } });
  console.log('uso real simulado: receta, 2 ensamblajes (1 revertido), catálogo con regla, artículo de blog');
}

(async () => {
  if (mode === 'usar') await usar();
  console.log(JSON.stringify(await totales()));
  await prisma.$disconnect();
})().catch((e) => { console.error('ERROR del ensayo:', e.message); process.exit(1); });
