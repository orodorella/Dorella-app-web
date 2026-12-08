// Ensayo con el CLIENTE PRISMA DEL CÓDIGO ACTUAL DE PRODUCCIÓN (f00ed8f). Se ejecuta tras cada migración.
// Uso: node ensayo-cliente-antiguo.cjs seed|smoke   (DATABASE_URL local; cliente generado en ./client)
const { PrismaClient, Prisma } = require('./client');
const prisma = new PrismaClient();
const ROLLBACK = new Error('ROLLBACK_ENSAYO');

async function seed() {
  const cat = await prisma.category.create({ data: { nombre: 'Sintética', slug: 'sintetica' } });
  const prods = [];
  for (let i = 1; i <= 4; i++) {
    prods.push(await prisma.product.create({ data: { sku: `ENS-${i}`, nombre: `Producto ${i}`, precioBase: 10000 * i, categoryId: cat.id, stock: 50 } }));
  }
  const mk = (email, extra = {}) => prisma.user.create({ data: { email, nombre: 'N', apellido: 'A', passwordHash: 'x', ...extra } });
  const admin = await mk('admin@ens.test', { role: 'admin' });
  const cli = await mk('cliente@ens.test');
  const goog = await mk('google@ens.test', { passwordHash: null, provider: 'google', tier: 'por_mayor' });
  const both = await mk('ambos@ens.test', { provider: 'google', tier: 'gran_mayor' });
  for (const [n, u] of [[1, cli], [2, both]]) {
    const o = await prisma.order.create({ data: {
      orderNumber: `ENS-${n}`, userId: u.id, status: n === 1 ? 'pending' : 'confirmed', tierAtPurchase: u.tier, descuentoAplicado: 0, subtotal: 30000, total: 30000,
      direccionEnvio: { calle: 'x' }, compradorNombre: 'N', compradorApellido: 'A', compradorTelefono: '300',
      items: { create: [{ productId: prods[0].id, sku: prods[0].sku, nombreProducto: prods[0].nombre, cantidad: 3, precioUnitario: 10000, precioBaseSnapshot: 10000, subtotal: 30000 }] },
    } });
    if (n === 2) await prisma.paymentAttempt.create({ data: { orderId: o.id, attemptNumber: 1, externalReference: 'REF-ENS-2', expiresAt: new Date(Date.now() + 3600e3) } });
  }
  await prisma.refreshToken.create({ data: { userId: cli.id, token: 'rt-ens', expiresAt: new Date(Date.now() + 3600e3) } });
  await prisma.passwordResetToken.create({ data: { userId: cli.id, tokenHash: 'h-ens', expiresAt: new Date(Date.now() + 3600e3) } });
  const cat2 = await prisma.catalogo.create({ data: { userId: both.id, nombre: 'Cat ens', slug: 'cat-ens' } });
  await prisma.catalogoProducto.create({ data: { catalogoId: cat2.id, productId: prods[1].id, precioPersonalizado: 12345 } });
  console.log('semilla OK: 4 usuarios, 4 productos, 2 pedidos, 1 intento de pago, 1 catálogo');
}

async function smoke(label) {
  const modelos = Object.keys(prisma).filter((k) => !k.startsWith('_') && !k.startsWith('$') && prisma[k] && typeof prisma[k].findFirst === 'function');
  let leidos = 0;
  for (const m of modelos) { await prisma[m].findFirst(); leidos++; }           // el cliente antiguo selecciona TODAS sus columnas
  // Flujos de escritura del código anterior (login, refresh, recuperación, pedido, stock, catálogo): se revierten al final.
  let flujos = 0;
  try {
    await prisma.$transaction(async (tx) => {
      const u = await tx.user.create({ data: { email: `nuevo-${Date.now()}@ens.test`, nombre: 'N', apellido: 'A', passwordHash: 'x' } }); flujos++;
      await tx.user.update({ where: { id: u.id }, data: { email: `cambio-${Date.now()}@ens.test`, telefono: '300' } }); flujos++;   // dispara el disparador de 0046 si existe
      await tx.refreshToken.create({ data: { userId: u.id, token: `rt-${Date.now()}`, expiresAt: new Date(Date.now() + 1e6) } }); flujos++;
      await tx.passwordResetToken.create({ data: { userId: u.id, tokenHash: `h-${Date.now()}`, expiresAt: new Date(Date.now() + 1e6) } }); flujos++;
      const p = await tx.product.findFirst({ where: { sku: 'ENS-3' } });
      const o = await tx.order.create({ data: {
        orderNumber: `SMK-${Date.now()}`, userId: u.id, tierAtPurchase: 'detal', descuentoAplicado: 0, subtotal: 10000, total: 10000, direccionEnvio: {},
        compradorNombre: 'N', compradorApellido: 'A', compradorTelefono: '1',
        items: { create: [{ productId: p.id, sku: p.sku, nombreProducto: p.nombre, cantidad: 1, precioUnitario: 10000, precioBaseSnapshot: 10000, subtotal: 10000 }] },
      } }); flujos++;
      await tx.product.update({ where: { id: p.id }, data: { stockReservado: { increment: 1 } } }); flujos++;
      await tx.inventoryReservation.create({ data: { orderId: o.id, status: 'active', expiresAt: new Date(Date.now() + 1e6) } }); flujos++;
      await tx.paymentAttempt.create({ data: { orderId: o.id, attemptNumber: 1, externalReference: `R-${Date.now()}`, expiresAt: new Date(Date.now() + 1e6) } }); flujos++;
      await tx.order.update({ where: { id: o.id }, data: { status: 'confirmed', paidAt: new Date() } }); flujos++;
      const c = await tx.catalogo.create({ data: { userId: u.id, nombre: 'C', slug: `c-${Date.now()}` } });
      await tx.catalogoProducto.create({ data: { catalogoId: c.id, productId: p.id } }); flujos++;
      await tx.auditLog.create({ data: { actorId: u.id, action: 'ensayo', entityType: 'user', entityId: u.id } }); flujos++;
      throw ROLLBACK;
    });
  } catch (e) { if (e !== ROLLBACK) throw e; }
  console.log(`${label}: cliente antiguo OK → ${leidos} modelos legibles, ${flujos} operaciones de escritura (revertidas)`);
}

(async () => {
  const [, , modo, label] = process.argv;
  try { if (modo === 'seed') await seed(); else await smoke(label || ''); }
  catch (e) { console.error('FALLA del cliente antiguo:', (e.message || e).toString().split('\n').slice(-6).join(' | ')); process.exitCode = 1; }
  finally { await prisma.$disconnect(); }
})();
