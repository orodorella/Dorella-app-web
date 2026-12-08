/**
 * Productos ensamblados contra Postgres REAL y desechable (transacciones, bloqueos, concurrencia, reversión).
 * Se omite sin TEST_DATABASE_URL y se niega a correr fuera de una base local cuyo nombre contenga "test".
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (TEST_DATABASE_URL) {
  const url = new URL(TEST_DATABASE_URL);
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('TEST_DATABASE_URL debe apuntar a una BD local desechable');
  if (!/test/i.test(url.pathname)) throw new Error('El nombre de la base de pruebas debe contener "test"');
}

describe.skipIf(!TEST_DATABASE_URL)('productos ensamblados contra Postgres real', () => {
  let prisma: PrismaClient;
  let svc: typeof import('../services/assembly.service.js');
  let lots: typeof import('../services/lot.service.js');
  let orders: typeof import('../services/order.service.js');
  let categoryId: string;
  let adminId: string;
  let app: express.Express;
  const tag = randomUUID().slice(0, 8);
  const actors: Record<string, { id: string; role: string; tier: string } | null> = {};
  const comprador = { nombre: 'Prueba', apellido: 'Ensamble', telefono: '3001234567', ciudad: 'Cali', direccion: 'Calle 1', informacionEntrega: '', correo: null };

  const newProduct = (stock = 0, precioBase = 100_000) => prisma.product.create({ data: { sku: `ENS-${tag}-${randomUUID().slice(0, 8)}`, nombre: 'Producto ensamble', precioBase, categoryId, stock }, select: { id: true, sku: true } });
  const buy = (productId: string, cantidad: number, costoUnitario: number, fecha = '2026-11-01') => lots.registerPurchase({ productId, cantidad, costoUnitario, fechaCompra: fecha, actorId: adminId });
  const snap = async (id: string) => prisma.product.findUniqueOrThrow({ where: { id }, select: { stock: true, stockReservado: true } });
  const lotsOf = (productId: string) => prisma.inventoryLot.findMany({ where: { productId }, orderBy: [{ fechaCompra: 'asc' }, { createdAt: 'asc' }] });
  const code = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return (e as { code?: string }).code ?? 'ERR'; } };

  /** Componentes A(20: 10@100 + 10@200) y B(10@50); salida O; receta 2A + 1B, mano de obra 30. */
  async function scenario() {
    const A = await newProduct(0); await buy(A.id, 10, 100); await buy(A.id, 10, 200, '2026-11-02');
    const B = await newProduct(0); await buy(B.id, 10, 50);
    const O = await newProduct(0);
    const r = await svc.createRecipe({ productId: O.id, items: [{ componentProductId: A.id, cantidad: 2 }, { componentProductId: B.id, cantidad: 1 }], manoObraUnitaria: 30, actorId: adminId });
    return { A, B, O, recipeId: r.id };
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    ({ prisma } = await import('../config/db.js'));
    svc = await import('../services/assembly.service.js');
    lots = await import('../services/lot.service.js');
    orders = await import('../services/order.service.js');
    categoryId = (await prisma.category.create({ data: { nombre: 'Ensambles', slug: `ens-${tag}` } })).id;
    for (const role of ['admin', 'bodega', 'comercial', 'cliente'] as const) {
      const u = await prisma.user.create({ data: { email: `${role}-${tag}@test.local`, nombre: role, apellido: 'T', passwordHash: 'x', role }, select: { id: true } });
      actors[role] = { id: u.id, role, tier: 'detal' };
    }
    adminId = actors.admin!.id;
    const routes = (await import('../routes/admin/assembly.routes.js')).default;
    const { errorHandler } = await import('../middleware/errorHandler.js');
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => { const k = req.header('x-actor'); (req as any).user = k ? actors[k] : null; next(); });
    app.use('/api/admin/ensamblados', routes);
    app.use(errorHandler);
  });
  afterAll(async () => { await prisma?.$disconnect(); });

  it('ensambla: descuenta componentes por FIFO, crea el lote resultante con costo real y deja trazabilidad', async () => {
    const { A, B, O, recipeId } = await scenario();
    const { run, duplicate } = await svc.assemble(recipeId, { cantidad: 7, actorId: adminId });
    expect(duplicate).toBe(false);
    // A: 14 unidades = 10@100 + 4@200 = 1800; B: 7@50 = 350; mano de obra 7×30 = 210
    expect(Number(run.costoComponentes)).toBe(2150);
    expect(Number(run.manoObraTotal)).toBe(210);
    expect(Number(run.costoTotal)).toBe(2360);
    expect(Number(run.costoUnitario)).toBeCloseTo(337.1429, 4);
    expect(await snap(A.id)).toEqual({ stock: 6, stockReservado: 0 });
    expect(await snap(B.id)).toEqual({ stock: 3, stockReservado: 0 });
    expect(await snap(O.id)).toEqual({ stock: 7, stockReservado: 0 });
    expect((await lotsOf(A.id)).map((l) => l.cantidadRestante)).toEqual([0, 6]);
    const outLots = await lotsOf(O.id);
    expect(outLots).toHaveLength(1);
    expect(outLots[0]).toMatchObject({ tipo: 'ensamble', cantidad: 7, cantidadRestante: 7 });
    expect(Number(outLots[0].costoUnitarioEfectivo)).toBeCloseTo(337.1429, 4);
    const moves = await prisma.inventoryMovement.findMany({ where: { assemblyId: run.id } });
    expect(moves.filter((m) => m.tipo === 'ensamble_salida').reduce((a, m) => a + m.cantidad, 0)).toBe(-21);
    expect(moves.filter((m) => m.tipo === 'ensamble_entrada').reduce((a, m) => a + m.cantidad, 0)).toBe(7);
    const detail = await svc.getRun(run.id);
    expect(detail.consumos).toHaveLength(3);
    expect(detail.movimientos).toHaveLength(4);
    // no se mezcla con las compras del periodo ni se crea inventario paralelo
    expect(await prisma.inventoryLot.count({ where: { productId: O.id, tipo: 'compra' } })).toBe(0);
  });

  it('la estimación coincide con el costo real del ensamble y respeta los precios por nivel', async () => {
    const { O, recipeId } = await scenario();
    await prisma.product.update({ where: { id: O.id }, data: { precioBase: 1000 } });
    const est = await svc.estimateAssembly(recipeId, 7, 30);
    expect(est.completo).toBe(true);
    expect(est.costoTotal).toBe(2360);
    expect(est.niveles.map((n) => n.precio)).toEqual([1000, 625, 500]); // 0 %, 37,5 %, 50 %
    expect(est.niveles[2].margenPct).toBeLessThan(est.niveles[0].margenPct!);
    // precio sugerido: con 30 % de margen incluso en el nivel de mayor descuento
    expect(est.precioBaseSugerido).toBe(Math.ceil(337.1429 / (0.7 * 0.5)));
    const { run } = await svc.assemble(recipeId, { cantidad: 7, actorId: adminId });
    expect(Number(run.costoTotal)).toBe(est.costoTotal);
    // la estimación no modificó nada
    expect(await prisma.assemblyRun.count({ where: { recipeId } })).toBe(1);
  });

  it('existencias insuficientes: rechaza sin tocar nada (considera lo reservado)', async () => {
    const { A, B, O, recipeId } = await scenario();
    expect(await code(svc.assemble(recipeId, { cantidad: 11, actorId: adminId }))).toBe('INSUFFICIENT_STOCK'); // A alcanza para 10
    await prisma.$executeRaw`UPDATE products SET stock_reservado = 15 WHERE id = ${A.id}::uuid`;
    expect(await code(svc.assemble(recipeId, { cantidad: 3, actorId: adminId }))).toBe('INSUFFICIENT_STOCK'); // quedan 5 libres → 2 ensambles
    expect((await svc.assemble(recipeId, { cantidad: 2, actorId: adminId })).run.cantidad).toBe(2);
    expect(await snap(A.id)).toEqual({ stock: 16, stockReservado: 15 });
    expect(await snap(B.id)).toEqual({ stock: 8, stockReservado: 0 });
    expect((await snap(O.id)).stock).toBe(2);
    const rec = await svc.getRecipe(recipeId);
    expect(rec.maxEnsamblable).toBe(0); // A: 16 − 15 = 1 libre → 0 ensambles de 2
    expect(rec.limitante).toBe((await prisma.product.findUniqueOrThrow({ where: { id: A.id } })).sku);
  });

  it('componentes sin lotes valorados no se ensamblan con costo 0: nada cambia', async () => {
    const A = await newProduct(10); // stock sin lotes
    const O = await newProduct(0);
    const r = await svc.createRecipe({ productId: O.id, items: [{ componentProductId: A.id, cantidad: 1 }], manoObraUnitaria: 0, actorId: adminId });
    expect(await code(svc.assemble(r.id, { cantidad: 2, actorId: adminId }))).toBe('COMPONENT_COST_MISSING');
    expect(await snap(A.id)).toEqual({ stock: 10, stockReservado: 0 });
    expect(await prisma.assemblyRun.count({ where: { recipeId: r.id } })).toBe(0);
    expect(await prisma.inventoryLot.count({ where: { productId: O.id } })).toBe(0);
    // con valoración inicial sí
    await lots.registerPurchase({ productId: A.id, tipo: 'valoracion_inicial', cantidad: 10, costoUnitario: 40, actorId: adminId });
    expect(Number((await svc.assemble(r.id, { cantidad: 2, actorId: adminId })).run.costoUnitario)).toBe(40);
  });

  it('componente inactivo o receta desactivada: se rechaza', async () => {
    const { A, recipeId } = await scenario();
    await prisma.product.update({ where: { id: A.id }, data: { isActive: false } });
    expect(await code(svc.assemble(recipeId, { cantidad: 1, actorId: adminId }))).toBe('COMPONENT_INACTIVE');
    await prisma.product.update({ where: { id: A.id }, data: { isActive: true } });
    await svc.updateRecipe(recipeId, { isActive: false, actorId: adminId });
    expect(await code(svc.assemble(recipeId, { cantidad: 1, actorId: adminId }))).toBe('RECIPE_INACTIVE');
  });

  it('concurrencia: nunca se sobreconsume. 6 ensambles simultáneos de 4 con stock para 10 → exactamente 2 aplican', async () => {
    const { A, B, O, recipeId } = await scenario(); // A=20 → 10 ensambles
    const results = await Promise.all(Array.from({ length: 6 }, () => code(svc.assemble(recipeId, { cantidad: 4, idempotencyKey: `c-${randomUUID()}`, actorId: adminId }))));
    expect(results.filter((r) => r === null)).toHaveLength(2);
    expect(results.filter((r) => r === 'INSUFFICIENT_STOCK')).toHaveLength(4);
    expect(await snap(A.id)).toEqual({ stock: 4, stockReservado: 0 });
    expect(await snap(B.id)).toEqual({ stock: 2, stockReservado: 0 });
    expect((await snap(O.id)).stock).toBe(8);
    const restantes = (await lotsOf(A.id)).reduce((a, l) => a + l.cantidadRestante, 0);
    expect(restantes).toBe(4); // lotes y stock siempre coinciden
  });

  it('concurrencia con ventas: ensamble y pedido compiten por el mismo componente sin dejar stock negativo', async () => {
    const { A, recipeId } = await scenario();
    const O2 = await newProduct(0);
    await buy(O2.id, 100, 10);
    const sell = () => code(orders.createManualOrder(adminId, { comprador, items: [{ productId: A.id, cantidad: 12, descuentoAdicional: 0 }], notas: '' }, 'admin'));
    const results = await Promise.all([sell(), code(svc.assemble(recipeId, { cantidad: 5, idempotencyKey: `m-${randomUUID()}`, actorId: adminId })), sell()]);
    const s = await snap(A.id);
    expect(s.stock).toBeGreaterThanOrEqual(0);
    expect(s.stockReservado).toBeLessThanOrEqual(s.stock);
    expect(results.filter((r) => r === null).length).toBeGreaterThanOrEqual(1);
    expect(results.filter((r) => r === null).length).toBeLessThanOrEqual(2); // 20 unidades no alcanzan para 12 + 10 + 12
  });

  it('idempotencia: la misma clave (secuencial o simultánea) ensambla una sola vez', async () => {
    const { A, recipeId } = await scenario();
    const key = `idem-${randomUUID()}`;
    const first = await svc.assemble(recipeId, { cantidad: 2, idempotencyKey: key, actorId: adminId });
    const second = await svc.assemble(recipeId, { cantidad: 2, idempotencyKey: key, actorId: adminId });
    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(second.run.id).toBe(first.run.id);
    const key2 = `idem-${randomUUID()}`;
    const par = await Promise.all([1, 2, 3].map(() => svc.assemble(recipeId, { cantidad: 1, idempotencyKey: key2, actorId: adminId })));
    expect(new Set(par.map((p) => p.run.id)).size).toBe(1);
    expect(await prisma.assemblyRun.count({ where: { recipeId } })).toBe(2);
    expect((await snap(A.id)).stock).toBe(20 - 4 - 2);
  });

  it('reversión: restituye stock y lotes, anula el lote resultante y no se puede repetir (ni en paralelo)', async () => {
    const { A, B, O, recipeId } = await scenario();
    const { run } = await svc.assemble(recipeId, { cantidad: 7, actorId: adminId });
    const outcomes = await Promise.all([1, 2, 3].map(() => code(svc.revertAssembly(run.id, { motivo: 'Error de conteo', actorId: adminId }))));
    expect(outcomes.filter((o) => o === null)).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'ALREADY_REVERTED')).toHaveLength(2);
    expect(await snap(A.id)).toEqual({ stock: 20, stockReservado: 0 });
    expect(await snap(B.id)).toEqual({ stock: 10, stockReservado: 0 });
    expect(await snap(O.id)).toEqual({ stock: 0, stockReservado: 0 });
    expect((await lotsOf(A.id)).map((l) => l.cantidadRestante)).toEqual([10, 10]);
    expect((await lotsOf(B.id)).map((l) => l.cantidadRestante)).toEqual([10]);
    expect((await lotsOf(O.id)).map((l) => l.cantidadRestante)).toEqual([0]);
    const detail = await svc.getRun(run.id);
    expect(detail.estado).toBe('revertido');
    expect(detail.movimientos.filter((m) => m.tipo === 'ensamble_reversion')).toHaveLength(4);
    // tras revertir, el mismo inventario vuelve a alcanzar para ensamblar todo de nuevo
    expect((await svc.assemble(recipeId, { cantidad: 10, actorId: adminId })).run.cantidad).toBe(10);
  });

  it('reversión bloqueada si las unidades ya se reservaron o vendieron (y no cambia nada)', async () => {
    const { A, O, recipeId } = await scenario();
    const { run } = await svc.assemble(recipeId, { cantidad: 6, actorId: adminId });
    await prisma.product.update({ where: { id: O.id }, data: { precioBase: 5000 } });
    // reservado por un pedido
    const order = await orders.createManualOrder(adminId, { comprador, items: [{ productId: O.id, cantidad: 4, descuentoAdicional: 0 }], notas: '' }, 'admin');
    expect(await code(svc.revertAssembly(run.id, { motivo: 'prueba', actorId: adminId }))).toBe('OUTPUT_RESERVED');
    // vendido y costeado por FIFO desde el lote del ensamble
    const paid = await orders.markOrderPaidManually(order.id, adminId);
    expect(paid.outcome).toBe('paid');
    await lots.syncFifoCosts();
    const item = await prisma.orderItem.findFirstOrThrow({ where: { orderId: order.id } });
    expect(item.costoMetodo).toBe('fifo');
    expect(Number(item.costoUnitarioSnapshot)).toBeCloseTo(Number(run.costoUnitario), 2); // el costo del producto vendido es el del ensamble
    expect(await code(svc.revertAssembly(run.id, { motivo: 'prueba', actorId: adminId }))).toBe('OUTPUT_ALREADY_USED');
    expect(await prisma.assemblyRun.findUniqueOrThrow({ where: { id: run.id } }).then((r) => r.estado)).toBe('aplicado');
    expect((await snap(A.id)).stock).toBe(20 - 12);
  });

  it('validación de recetas: sin autorreferencia, sin anidación, sin duplicados, borrado solo sin historial', async () => {
    const { A, O, recipeId } = await scenario();
    const X = await newProduct(0);
    expect(await code(svc.createRecipe({ productId: X.id, items: [{ componentProductId: X.id, cantidad: 1 }], manoObraUnitaria: 0, actorId: adminId }))).toBe('RECIPE_SELF_REFERENCE');
    expect(await code(svc.createRecipe({ productId: X.id, items: [{ componentProductId: O.id, cantidad: 1 }], manoObraUnitaria: 0, actorId: adminId }))).toBe('NESTED_ASSEMBLY'); // O es ensamblado
    expect(await code(svc.createRecipe({ productId: A.id, items: [{ componentProductId: X.id, cantidad: 1 }], manoObraUnitaria: 0, actorId: adminId }))).toBe('NESTED_ASSEMBLY'); // A es componente de otra receta
    expect(await code(svc.createRecipe({ productId: O.id, items: [{ componentProductId: X.id, cantidad: 1 }], manoObraUnitaria: 0, actorId: adminId }))).toBe('RECIPE_EXISTS');
    expect(await code(svc.createRecipe({ productId: randomUUID(), items: [{ componentProductId: X.id, cantidad: 1 }], manoObraUnitaria: 0, actorId: adminId }))).toBe('NOT_FOUND');
    await svc.assemble(recipeId, { cantidad: 1, actorId: adminId });
    expect(await code(svc.deleteRecipe(recipeId, adminId))).toBe('RECIPE_HAS_HISTORY');
    const lonely = await newProduct(0);
    const r2 = await svc.createRecipe({ productId: lonely.id, items: [{ componentProductId: X.id, cantidad: 3 }], manoObraUnitaria: 5, actorId: adminId });
    await svc.updateRecipe(r2.id, { items: [{ componentProductId: X.id, cantidad: 1 }], manoObraUnitaria: 9, actorId: adminId });
    expect((await svc.getRecipe(r2.id)).componentes[0].cantidad).toBe(1);
    await svc.deleteRecipe(r2.id, adminId);
    expect(await prisma.productRecipe.count({ where: { id: r2.id } })).toBe(0);
  });

  it('editar la receta no altera ensambles ya hechos (snapshot de costos y consumos)', async () => {
    const { B, recipeId } = await scenario();
    const { run } = await svc.assemble(recipeId, { cantidad: 2, actorId: adminId });
    await svc.updateRecipe(recipeId, { items: [{ componentProductId: B.id, cantidad: 5 }], manoObraUnitaria: 999, actorId: adminId });
    const detail = await svc.getRun(run.id);
    expect(detail.costoTotal).toBe(2 * 2 * 100 + 2 * 50 + 60 - 0); // 400 + 100 + 60 = 560
    expect(await svc.revertAssembly(run.id, { motivo: 'receta cambió', actorId: adminId })).toMatchObject({ estado: 'revertido' });
  });

  describe('correcciones de la revisión independiente', () => {
    it('idempotencia revalidada tras el bloqueo: envíos simultáneos con stock justo reciben el mismo ensamble, no un falso error', async () => {
      const { recipeId } = await scenario(); // A=20 → exactamente 10 ensambles
      const key = `race-${randomUUID()}`;
      const results = await Promise.all([1, 2, 3, 4].map(() => svc.assemble(recipeId, { cantidad: 10, idempotencyKey: key, actorId: adminId }).then((r) => r.run.id, (e) => e.code)));
      expect(new Set(results).size).toBe(1);
      expect(String(results[0])).toMatch(/^[0-9a-f-]{36}$/);
      expect(await prisma.assemblyRun.count({ where: { recipeId } })).toBe(1);
    });

    it('una clave de idempotencia no se puede reutilizar para otra cantidad u otra receta', async () => {
      const { recipeId } = await scenario();
      const key = `reuse-${randomUUID()}`;
      await svc.assemble(recipeId, { cantidad: 2, idempotencyKey: key, actorId: adminId });
      expect(await code(svc.assemble(recipeId, { cantidad: 3, idempotencyKey: key, actorId: adminId }))).toBe('IDEMPOTENCY_KEY_REUSED');
      const other = await scenario();
      expect(await code(svc.assemble(other.recipeId, { cantidad: 2, idempotencyKey: key, actorId: adminId }))).toBe('IDEMPOTENCY_KEY_REUSED');
    });

    it('no se revierte si hay ventas pagadas del producto aún sin costear', async () => {
      const { A, O, recipeId } = await scenario();
      const { run } = await svc.assemble(recipeId, { cantidad: 5, actorId: adminId });
      const order = await orders.createManualOrder(adminId, { comprador, items: [{ productId: O.id, cantidad: 5, descuentoAdicional: 0 }], notas: '' }, 'admin');
      await prisma.$executeRaw`UPDATE orders SET payment_status = 'approved' WHERE id = ${order.id}::uuid`; // pagada, costeo FIFO pendiente
      expect(await code(svc.revertAssembly(run.id, { motivo: 'prueba', actorId: adminId }))).toBe('OUTPUT_COSTING_PENDING');
      expect(await prisma.assemblyRun.findUniqueOrThrow({ where: { id: run.id } }).then((r) => r.estado)).toBe('aplicado');
      expect((await snap(A.id)).stock).toBe(10);
    });

    it('adjustLot no permite revalorizar unidades consumidas por un ensamble ni aumentar lotes de ensambles revertidos', async () => {
      const { A, O, recipeId } = await scenario();
      const { run } = await svc.assemble(recipeId, { cantidad: 10, actorId: adminId });
      const lotA = (await lotsOf(A.id))[0]; // 10 compradas, 0 restantes (consumidas por el ensamble)
      expect(lotA.cantidadRestante).toBe(0);
      expect(await code(lots.adjustLot(lotA.id, { cantidadRestante: 10, motivo: 'intento duplicar', actorId: adminId }))).toBe('VALIDATION_ERROR');
      await svc.revertAssembly(run.id, { motivo: 'prueba', actorId: adminId });
      const outLot = (await lotsOf(O.id))[0];
      expect(outLot.cantidadRestante).toBe(0);
      expect(await code(lots.adjustLot(outLot.id, { cantidadRestante: 10, motivo: 'intento inflar', actorId: adminId }))).toBe('VALIDATION_ERROR');
      expect((await lotsOf(O.id))[0].cantidadRestante).toBe(0);
    });

    it('adjustLot y ensamblar simultáneos no se interbloquean (sin errores 40P01/P2010)', async () => {
      for (let i = 0; i < 4; i++) {
        const { A, recipeId } = await scenario();
        const lotA = (await lotsOf(A.id))[1];
        const outcomes = await Promise.all([
          code(svc.assemble(recipeId, { cantidad: 3, actorId: adminId })),
          code(lots.adjustLot(lotA.id, { cantidadRestante: 9, motivo: 'merma de prueba', actorId: adminId })),
          code(svc.assemble(recipeId, { cantidad: 2, actorId: adminId })),
        ]);
        for (const o of outcomes) expect([null, 'VALIDATION_ERROR', 'INSUFFICIENT_STOCK', 'COMPONENT_COST_MISSING', 'CONFLICT']).toContain(o);
      }
    });

    it('altas de recetas simultáneas no pueden crear anidación (X con Y e Y con Z)', async () => {
      for (let i = 0; i < 4; i++) {
        const [X, Y, Z] = [await newProduct(0), await newProduct(0), await newProduct(0)];
        const results = await Promise.all([
          code(svc.createRecipe({ productId: X.id, items: [{ componentProductId: Y.id, cantidad: 1 }], manoObraUnitaria: 0, actorId: adminId })),
          code(svc.createRecipe({ productId: Y.id, items: [{ componentProductId: Z.id, cantidad: 1 }], manoObraUnitaria: 0, actorId: adminId })),
        ]);
        expect(results.filter((r) => r === null)).toHaveLength(1);
        expect(results.filter((r) => r === 'NESTED_ASSEMBLY')).toHaveLength(1);
      }
    });

    it('la estimación informa receta/producto inactivos', async () => {
      const { O, recipeId } = await scenario();
      expect((await svc.estimateAssembly(recipeId, 1)).productoActivo).toBe(true);
      await prisma.product.update({ where: { id: O.id }, data: { isActive: false } });
      expect((await svc.estimateAssembly(recipeId, 1)).productoActivo).toBe(false);
      await svc.updateRecipe(recipeId, { isActive: false, actorId: adminId });
      expect((await svc.estimateAssembly(recipeId, 1)).recetaActiva).toBe(false);
    });

    it('HTTP: números no numéricos (null, cadena, arreglo) y mano de obra desmedida → 400, nunca 500', async () => {
      const A = await newProduct(0); await buy(A.id, 5, 100);
      const O = await newProduct(0);
      const post = (body: unknown, url = '/api/admin/ensamblados/recetas') => request(app).post(url).set({ 'x-actor': 'admin' }).send(body as object);
      const items = [{ componentProductId: A.id, cantidad: 1 }];
      for (const bad of [1e9, -1, 'abc', null, [5], 10.123]) expect((await post({ productId: O.id, items, manoObraUnitaria: bad })).status, JSON.stringify(bad)).toBe(400);
      expect((await post({ productId: O.id, items: [{ componentProductId: A.id, cantidad: '2' }] })).status).toBe(400);
      const ok = await post({ productId: O.id, items, manoObraUnitaria: 99_999_999 });
      expect(ok.status).toBe(201);
      for (const bad of [null, '5', [5], true, 0, 1.5]) expect((await post({ cantidad: bad }, `/api/admin/ensamblados/recetas/${ok.body.data.id}/ensamblar`)).status, JSON.stringify(bad)).toBe(400);
    });
  });

  describe('rutas HTTP y permisos', () => {
    const as = (k: string) => (k === 'anon' ? {} : { 'x-actor': k });
    it('solo admin; el resto 401/403 y sin efectos', async () => {
      const { O, recipeId } = await scenario();
      for (const [actor, status] of [['anon', 401], ['cliente', 403], ['comercial', 403], ['bodega', 403]] as const) {
        expect((await request(app).get('/api/admin/ensamblados/recetas').set(as(actor))).status, actor).toBe(status);
        expect((await request(app).post(`/api/admin/ensamblados/recetas/${recipeId}/ensamblar`).set(as(actor)).send({ cantidad: 1 })).status, actor).toBe(status);
      }
      expect(await prisma.assemblyRun.count({ where: { recipeId } })).toBe(0);
      expect((await snap(O.id)).stock).toBe(0);
    });

    it('flujo completo por HTTP: crear, estimar, ensamblar, historial, revertir; entradas inválidas → 400/404', async () => {
      const A = await newProduct(0); await buy(A.id, 5, 100);
      const O = await newProduct(0);
      const created = await request(app).post('/api/admin/ensamblados/recetas').set(as('admin')).send({ productId: O.id, items: [{ componentProductId: A.id, cantidad: 1 }], manoObraUnitaria: 50 });
      expect(created.status).toBe(201);
      const rid = created.body.data.id;
      expect(created.body.data.maxEnsamblable).toBe(5);
      const est = await request(app).get(`/api/admin/ensamblados/recetas/${rid}/estimacion?cantidad=2&margen=40`).set(as('admin'));
      expect(est.status).toBe(200);
      expect(est.body.data.costoUnitario).toBe(150);
      const key = `http-${randomUUID()}`;
      const a1 = await request(app).post(`/api/admin/ensamblados/recetas/${rid}/ensamblar`).set(as('admin')).send({ cantidad: 2, idempotencyKey: key });
      const a2 = await request(app).post(`/api/admin/ensamblados/recetas/${rid}/ensamblar`).set(as('admin')).send({ cantidad: 2, idempotencyKey: key });
      expect([a1.status, a2.status, a2.body.data.duplicado]).toEqual([201, 200, true]);
      expect((await request(app).post(`/api/admin/ensamblados/recetas/${rid}/ensamblar`).set(as('admin')).send({ cantidad: 99 })).status).toBe(409);
      expect((await request(app).post(`/api/admin/ensamblados/recetas/${rid}/ensamblar`).set(as('admin')).send({ cantidad: 0 })).status).toBe(400);
      expect((await request(app).post(`/api/admin/ensamblados/recetas/${rid}/ensamblar`).set(as('admin')).send({ cantidad: 1.5 })).status).toBe(400);
      expect((await request(app).post('/api/admin/ensamblados/recetas').set(as('admin')).send({ productId: O.id, items: [] })).status).toBe(400);
      expect((await request(app).get('/api/admin/ensamblados/recetas/no-uuid').set(as('admin'))).status).toBe(400);
      expect((await request(app).get(`/api/admin/ensamblados/recetas/${randomUUID()}`).set(as('admin'))).status).toBe(404);
      const hist = await request(app).get(`/api/admin/ensamblados/ensamblajes?productId=${O.id}`).set(as('admin'));
      expect(hist.body.data).toHaveLength(1);
      const noReason = await request(app).post(`/api/admin/ensamblados/ensamblajes/${a1.body.data.id}/revertir`).set(as('admin')).send({});
      expect(noReason.status).toBe(400);
      const rev = await request(app).post(`/api/admin/ensamblados/ensamblajes/${a1.body.data.id}/revertir`).set(as('admin')).send({ motivo: 'prueba HTTP' });
      expect(rev.status).toBe(200);
      expect((await request(app).post(`/api/admin/ensamblados/ensamblajes/${a1.body.data.id}/revertir`).set(as('admin')).send({ motivo: 'otra vez' })).status).toBe(409);
      expect(await snap(A.id)).toEqual({ stock: 5, stockReservado: 0 });
      expect(JSON.stringify(created.body)).not.toContain('costoUnitarioEfectivo');
    });
  });
});
