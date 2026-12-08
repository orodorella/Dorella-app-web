import { Prisma } from '@prisma/client';
import { TIER_CONFIG } from 'shared/src/constants/tiers.js';
import { prisma } from '../config/db.js';
import { recordAudit } from './audit.service.js';
import { applyInventoryDeltas } from './inventory-stock.js';
import { CommissionError, todayInBogota } from './commission.service.js';
import { COSTING_TX, effectiveUnitCost, lockCosting, planFifo, type FifoTake } from './lot.service.js';
import { calculatePrice } from './pricing.service.js';
import type { RecipeItemInput } from '../validators/assembly.schema.js';

/**
 * Productos ensamblados. NO hay inventario paralelo:
 * - El producto resultante es un Product normal; su stock es `products.stock` y se vende por los flujos de siempre.
 * - Ensamblar descuenta `stock` de los componentes (applyInventoryDeltas: nunca sobre lo reservado, nunca < 0),
 *   consume sus lotes FIFO (todo-o-nada por componente) y crea un lote 'ensamble' del resultado con costo =
 *   (componentes FIFO + mano de obra) / unidades. Ese lote es después costeado por el FIFO de ventas existente.
 * - Todo ocurre en UNA transacción bajo el mismo bloqueo consultivo de costeo y el mismo orden de bloqueo de
 *   filas (id ascendente) que el resto del sistema; los envíos repetidos usan clave de idempotencia.
 * - Reversión: solo si las unidades ensambladas siguen intactas (sin vender, sin reservar); restituye componentes
 *   y lotes y anula el lote resultante, dejando movimientos de reversión. Es idempotente (estado + UPDATE condicional).
 * - Sin anidación: un componente no puede ser a su vez un producto ensamblado (evita ciclos y costeo recursivo).
 */

const Decimal = Prisma.Decimal;
export class AssemblyError extends CommissionError {}

type Tx = Prisma.TransactionClient;
interface ProductRow { id: string; sku: string; nombre: string; stock: number; reservado: number; activo: boolean }
interface LotRow { id: string; restante: number; costo: unknown }

const money = (v: Prisma.Decimal.Value | null | undefined) => Number(new Decimal(v ?? 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP));
const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

async function lockProducts(tx: Tx, ids: string[]): Promise<Map<string, ProductRow>> {
  const unique = [...new Set(ids)].sort();
  const rows = await tx.$queryRaw<ProductRow[]>`
    SELECT id::text AS id, sku, nombre, stock, stock_reservado AS reservado, is_active AS activo
    FROM products WHERE id = ANY(${unique}::uuid[]) ORDER BY id FOR UPDATE`;
  return new Map(rows.map((r) => [r.id, r]));
}

// ------------------------------------------------------------------ recetas

async function assertRecipeShape(tx: Tx, productId: string, items: RecipeItemInput[], recipeId?: string) {
  if (items.some((i) => i.componentProductId === productId)) {
    throw new AssemblyError('RECIPE_SELF_REFERENCE', 'Un producto no puede ser componente de sí mismo', 409);
  }
  const ids = [productId, ...items.map((i) => i.componentProductId)];
  const found = await tx.product.findMany({ where: { id: { in: ids } }, select: { id: true, sku: true, recipe: { select: { id: true } } } });
  const byId = new Map(found.map((p) => [p.id, p]));
  if (!byId.has(productId)) throw new AssemblyError('NOT_FOUND', 'Producto a ensamblar no encontrado', 404);
  for (const item of items) {
    const comp = byId.get(item.componentProductId);
    if (!comp) throw new AssemblyError('COMPONENT_NOT_FOUND', 'Algún componente no existe', 404);
    if (comp.recipe) throw new AssemblyError('NESTED_ASSEMBLY', `El componente ${comp.sku} es un producto ensamblado; no se permiten ensambles anidados`, 409);
  }
  const usedAsComponent = await tx.productRecipeItem.count({ where: { componentProductId: productId, ...(recipeId ? { recipeId: { not: recipeId } } : {}) } });
  if (usedAsComponent > 0) throw new AssemblyError('NESTED_ASSEMBLY', 'Este producto ya es componente de otra receta; no se permiten ensambles anidados', 409);
}

export async function createRecipe(input: { productId: string; items: RecipeItemInput[]; manoObraUnitaria: number; notas?: string | null; actorId: string }) {
  try {
    return await prisma.$transaction(async (tx) => {
      // Serializa altas/ediciones: dos altas simultáneas no pueden crear recetas anidadas ni ciclos.
      await lockCosting(tx);
      await assertRecipeShape(tx, input.productId, input.items);
      if (await tx.productRecipe.findUnique({ where: { productId: input.productId }, select: { id: true } })) {
        throw new AssemblyError('RECIPE_EXISTS', 'Este producto ya tiene una receta', 409);
      }
      if (await tx.productRecipeItem.count({ where: { componentProductId: input.productId } })) {
        throw new AssemblyError('NESTED_ASSEMBLY', 'Este producto ya es componente de otra receta', 409);
      }
      const recipe = await tx.productRecipe.create({
        data: {
          productId: input.productId, manoObraUnitaria: input.manoObraUnitaria, notas: str(input.notas, 500), createdBy: input.actorId,
          items: { create: input.items.map((i) => ({ componentProductId: i.componentProductId, cantidad: i.cantidad })) },
        },
        select: { id: true },
      });
      await recordAudit({ actorId: input.actorId, action: 'assembly.recipe_created', entityType: 'product_recipe', entityId: recipe.id, after: { productId: input.productId, items: input.items, manoObraUnitaria: input.manoObraUnitaria } }, tx);
      return recipe;
    }, COSTING_TX);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new AssemblyError('RECIPE_EXISTS', 'Este producto ya tiene una receta', 409);
    throw err;
  }
}

export async function updateRecipe(recipeId: string, input: { items?: RecipeItemInput[]; manoObraUnitaria?: number; notas?: string | null; isActive?: boolean; actorId: string }) {
  return prisma.$transaction(async (tx) => {
    const recipe = await tx.productRecipe.findUnique({ where: { id: recipeId }, select: { id: true, productId: true } });
    if (!recipe) throw new AssemblyError('NOT_FOUND', 'Receta no encontrada', 404);
    // Mismo bloqueo que ensamblar: una edición no puede cruzarse con un ensamble en curso.
    await lockCosting(tx);
    if (input.items) {
      await assertRecipeShape(tx, recipe.productId, input.items, recipe.id);
      await tx.productRecipeItem.deleteMany({ where: { recipeId } });
      await tx.productRecipeItem.createMany({ data: input.items.map((i) => ({ recipeId, componentProductId: i.componentProductId, cantidad: i.cantidad })) });
    }
    await tx.productRecipe.update({
      where: { id: recipeId },
      data: {
        ...(input.manoObraUnitaria !== undefined ? { manoObraUnitaria: input.manoObraUnitaria } : {}),
        ...(input.notas !== undefined ? { notas: str(input.notas, 500) } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
    await recordAudit({ actorId: input.actorId, action: 'assembly.recipe_updated', entityType: 'product_recipe', entityId: recipeId, after: { items: input.items, manoObraUnitaria: input.manoObraUnitaria, isActive: input.isActive } }, tx);
    return { id: recipeId };
  }, COSTING_TX);
}

export async function deleteRecipe(recipeId: string, actorId: string) {
  return prisma.$transaction(async (tx) => {
    await lockCosting(tx);
    const recipe = await tx.productRecipe.findUnique({ where: { id: recipeId }, select: { id: true, productId: true } });
    if (!recipe) throw new AssemblyError('NOT_FOUND', 'Receta no encontrada', 404);
    if (await tx.assemblyRun.count({ where: { recipeId } })) {
      throw new AssemblyError('RECIPE_HAS_HISTORY', 'La receta ya tiene ensambles registrados: desactívala en lugar de eliminarla', 409);
    }
    await tx.productRecipe.delete({ where: { id: recipeId } });
    await recordAudit({ actorId, action: 'assembly.recipe_deleted', entityType: 'product_recipe', entityId: recipeId, before: { productId: recipe.productId } }, tx);
    return { id: recipeId };
  }, COSTING_TX);
}

const recipeInclude = {
  product: { select: { id: true, sku: true, nombre: true, stock: true, stockReservado: true, precioBase: true, isActive: true } },
  items: { include: { component: { select: { id: true, sku: true, nombre: true, stock: true, stockReservado: true, isActive: true } } }, orderBy: { componentProductId: 'asc' as const } },
} satisfies Prisma.ProductRecipeInclude;
type RecipeFull = Prisma.ProductRecipeGetPayload<{ include: typeof recipeInclude }>;

function availability(recipe: RecipeFull) {
  let max = Number.POSITIVE_INFINITY;
  let limitante: string | null = null;
  const componentes = recipe.items.map((it) => {
    const disponible = Math.max(0, it.component.stock - it.component.stockReservado);
    const posibles = it.component.isActive ? Math.floor(disponible / it.cantidad) : 0;
    if (posibles < max) { max = posibles; limitante = it.component.sku; }
    return { productId: it.component.id, sku: it.component.sku, nombre: it.component.nombre, cantidad: it.cantidad, stock: it.component.stock, reservado: it.component.stockReservado, disponible, activo: it.component.isActive, ensamblables: posibles };
  });
  return { maxEnsamblable: Number.isFinite(max) ? max : 0, limitante, componentes };
}

function serializeRecipe(r: RecipeFull) {
  const a = availability(r);
  return {
    id: r.id, isActive: r.isActive, manoObraUnitaria: money(r.manoObraUnitaria), notas: r.notas, updatedAt: r.updatedAt.toISOString(),
    producto: { id: r.product.id, sku: r.product.sku, nombre: r.product.nombre, stock: r.product.stock, reservado: r.product.stockReservado, precioBase: money(r.product.precioBase), activo: r.product.isActive },
    componentes: a.componentes, maxEnsamblable: a.maxEnsamblable, limitante: a.limitante,
  };
}

export async function listRecipes() {
  const rows = await prisma.productRecipe.findMany({ include: recipeInclude, orderBy: { updatedAt: 'desc' }, take: 300 });
  return rows.map(serializeRecipe);
}

export async function getRecipe(recipeId: string) {
  const r = await prisma.productRecipe.findUnique({ where: { id: recipeId }, include: recipeInclude });
  if (!r) throw new AssemblyError('NOT_FOUND', 'Receta no encontrada', 404);
  return serializeRecipe(r);
}

// --------------------------------------------------------------- estimación

async function lotsFor(db: Tx | typeof prisma, productId: string, lock: boolean): Promise<LotRow[]> {
  return lock
    ? (db as Tx).$queryRaw<LotRow[]>`
        SELECT id::text AS id, cantidad_restante AS restante, costo_unitario_efectivo AS costo FROM inventory_lots
        WHERE product_id = ${productId}::uuid AND cantidad_restante > 0
        ORDER BY fecha_compra ASC, created_at ASC, id ASC FOR UPDATE`
    : (db as Tx).$queryRaw<LotRow[]>`
        SELECT id::text AS id, cantidad_restante AS restante, costo_unitario_efectivo AS costo FROM inventory_lots
        WHERE product_id = ${productId}::uuid AND cantidad_restante > 0
        ORDER BY fecha_compra ASC, created_at ASC, id ASC`;
}

const planFor = (lots: LotRow[], need: number): FifoTake[] | null =>
  planFifo(lots.map((l) => ({ id: l.id, restante: l.restante, costo: new Decimal(String(l.costo)) })), need);

/** Costo proyectado (lectura): no reserva ni modifica nada. Respeta FIFO actual y las reglas de precio por nivel. */
export async function estimateAssembly(recipeId: string, cantidad: number, margen?: number) {
  const r = await prisma.productRecipe.findUnique({ where: { id: recipeId }, include: recipeInclude });
  if (!r) throw new AssemblyError('NOT_FOUND', 'Receta no encontrada', 404);
  let costoComponentes = new Decimal(0);
  let completo = true;
  const lineas = [];
  for (const it of r.items) {
    const need = it.cantidad * cantidad;
    const plan = planFor(await lotsFor(prisma, it.component.id, false), need);
    const disponible = Math.max(0, it.component.stock - it.component.stockReservado);
    const subtotal = plan ? plan.reduce((a, t) => a.add(t.costoTotal), new Decimal(0)) : null;
    if (subtotal) costoComponentes = costoComponentes.add(subtotal); else completo = false;
    lineas.push({
      productId: it.component.id, sku: it.component.sku, nombre: it.component.nombre, cantidadRequerida: need, disponible,
      stockSuficiente: it.component.isActive && disponible >= need, costoCubierto: !!plan, costoTotal: subtotal ? money(subtotal) : null,
    });
  }
  const manoObraTotal = new Decimal(r.manoObraUnitaria).mul(cantidad);
  const costoTotal = costoComponentes.add(manoObraTotal);
  const costoUnitario = completo ? costoTotal.div(cantidad).toDecimalPlaces(4, Decimal.ROUND_HALF_UP) : null;
  const precioBase = Number(r.product.precioBase);
  const niveles = (Object.keys(TIER_CONFIG) as Array<keyof typeof TIER_CONFIG>).map((tier) => {
    const precio = calculatePrice(precioBase, tier);
    return { nivel: tier, descuento: TIER_CONFIG[tier].descuento, precio, margenPct: costoUnitario && precio > 0 ? Number((((precio - Number(costoUnitario)) / precio) * 100).toFixed(2)) : null };
  });
  const maxDescuento = Math.max(...Object.values(TIER_CONFIG).map((t) => t.descuento));
  const sugerido = costoUnitario && margen !== undefined
    ? Math.ceil(Number(costoUnitario) / ((1 - margen / 100) * (1 - maxDescuento)))
    : null;
  return {
    recetaId: r.id, cantidad, completo, recetaActiva: r.isActive, productoActivo: r.product.isActive, lineas, costoComponentes: money(costoComponentes), manoObraTotal: money(manoObraTotal), costoTotal: money(costoTotal),
    costoUnitario: costoUnitario ? Number(costoUnitario) : null, precioBaseActual: precioBase, niveles,
    precioBaseSugerido: sugerido, margenObjetivo: margen ?? null,
    nota: 'Precios por nivel con las reglas vigentes (calculatePrice). El precio sugerido garantiza el margen objetivo incluso en el nivel con mayor descuento; no se aplica automáticamente.',
  };
}

// ---------------------------------------------------------------- ensamblar

/** La misma clave solo es un duplicado si repite la misma receta y cantidad; si no, es un uso indebido de la clave. */
function sameRequest<T extends { recipeId: string; cantidad: number }>(run: T, recipeId: string, cantidad: number) {
  if (run.recipeId !== recipeId || run.cantidad !== cantidad) {
    throw new AssemblyError('IDEMPOTENCY_KEY_REUSED', 'Esa clave de idempotencia ya se usó para otro ensamble distinto', 409);
  }
  return { run, duplicate: true as const };
}

export interface AssembleInput { cantidad: number; idempotencyKey?: string; notas?: string | null; actorId: string }

export async function assemble(recipeId: string, input: AssembleInput) {
  const key = input.idempotencyKey ?? null;
  const run = () => prisma.$transaction(async (tx) => {
    if (key) {
      const existing = await tx.assemblyRun.findUnique({ where: { claveIdempotencia: key } });
      if (existing) return sameRequest(existing, recipeId, input.cantidad);
    }
    await lockCosting(tx);
    if (key) {
      // Revalidar ya con el bloqueo tomado: un envío simultáneo con la misma clave recibe el ensamble ya hecho, no un falso error.
      const again = await tx.assemblyRun.findUnique({ where: { claveIdempotencia: key } });
      if (again) return sameRequest(again, recipeId, input.cantidad);
    }
    const recipe = await tx.productRecipe.findUnique({ where: { id: recipeId }, include: { items: true } });
    if (!recipe) throw new AssemblyError('NOT_FOUND', 'Receta no encontrada', 404);
    if (!recipe.isActive) throw new AssemblyError('RECIPE_INACTIVE', 'La receta está desactivada', 409);
    const items = [...recipe.items].sort((a, b) => a.componentProductId.localeCompare(b.componentProductId));
    const rows = await lockProducts(tx, [recipe.productId, ...items.map((i) => i.componentProductId)]);
    const output = rows.get(recipe.productId);
    if (!output || !output.activo) throw new AssemblyError('PRODUCT_INACTIVE', 'El producto a ensamblar no está activo', 409);

    // 1) Existencias reales (descontando lo reservado por pedidos) de TODOS los componentes, antes de tocar nada.
    const faltantes: Array<{ sku: string; requerido: number; disponible: number }> = [];
    for (const it of items) {
      const comp = rows.get(it.componentProductId);
      if (!comp || !comp.activo) throw new AssemblyError('COMPONENT_INACTIVE', `El componente ${comp?.sku ?? it.componentProductId} no está disponible`, 409);
      const need = it.cantidad * input.cantidad;
      const disponible = comp.stock - comp.reservado;
      if (need > disponible) faltantes.push({ sku: comp.sku, requerido: need, disponible: Math.max(0, disponible) });
    }
    if (faltantes.length) {
      const err = new AssemblyError('INSUFFICIENT_STOCK', `Existencias insuficientes: ${faltantes.map((f) => `${f.sku} (requiere ${f.requerido}, disponible ${f.disponible})`).join('; ')}`, 409);
      (err as AssemblyError & { details?: unknown }).details = faltantes;
      throw err;
    }

    // 2) Plan FIFO de cada componente (todo-o-nada): nunca se asume costo 0.
    const plans: Array<{ productId: string; need: number; takes: FifoTake[] }> = [];
    for (const it of items) {
      const need = it.cantidad * input.cantidad;
      const takes = planFor(await lotsFor(tx, it.componentProductId, true), need);
      if (!takes) {
        throw new AssemblyError('COMPONENT_COST_MISSING', `El componente ${rows.get(it.componentProductId)!.sku} no tiene lotes valorados suficientes para ${need} unidades; registra la compra o la valoración inicial primero`, 409);
      }
      plans.push({ productId: it.componentProductId, need, takes });
    }

    const costoComponentes = plans.flatMap((p) => p.takes).reduce((a, t) => a.add(t.costoTotal), new Decimal(0));
    const manoObraTotal = new Decimal(recipe.manoObraUnitaria).mul(input.cantidad).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const costoTotal = costoComponentes.add(manoObraTotal);
    const costoUnitario = costoTotal.div(input.cantidad).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
    if (costoTotal.gte(1e13)) throw new AssemblyError('VALIDATION_ERROR', 'El costo total del ensamble excede el máximo permitido; reduce la cantidad o la mano de obra');

    const created = await tx.assemblyRun.create({
      data: {
        recipeId, productId: recipe.productId, cantidad: input.cantidad, manoObraUnitaria: recipe.manoObraUnitaria, manoObraTotal,
        costoComponentes, costoTotal, costoUnitario, claveIdempotencia: key, notas: str(input.notas, 500), createdBy: input.actorId,
        recetaSnapshot: items.map((i) => ({ componentProductId: i.componentProductId, cantidad: i.cantidad })),
      },
    });

    // 3) Inventario: una sola sentencia (stock componentes −, stock resultado +). Falla si se violara algún CHECK.
    const ok = await applyInventoryDeltas(tx, [
      ...plans.map((p) => ({ productId: p.productId, stock: -p.need })),
      { productId: recipe.productId, stock: input.cantidad },
    ]);
    if (!ok) throw new AssemblyError('CONFLICT', 'Las existencias cambiaron durante el ensamble; reintenta', 409);

    // 4) Lotes consumidos (con guarda) + trazabilidad.
    for (const plan of plans) {
      for (const take of plan.takes) {
        const claimed = await tx.inventoryLot.updateMany({ where: { id: take.lotId, cantidadRestante: { gte: take.cantidad } }, data: { cantidadRestante: { decrement: take.cantidad } } });
        if (claimed.count !== 1) throw new AssemblyError('CONFLICT', 'Un lote cambió durante el ensamble; reintenta', 409);
        await tx.assemblyConsumption.create({ data: { assemblyId: created.id, componentProductId: plan.productId, lotId: take.lotId, cantidad: take.cantidad, costoUnitario: take.costoUnitario, costoTotal: take.costoTotal } });
        await tx.inventoryMovement.create({ data: { productId: plan.productId, lotId: take.lotId, assemblyId: created.id, tipo: 'ensamble_salida', cantidad: -take.cantidad, costoUnitario: take.costoUnitario, motivo: `Ensamble ${created.id.slice(0, 8)}`, createdBy: input.actorId } });
      }
    }

    // 5) Lote del producto ensamblado: entra al FIFO de ventas con su costo real.
    const efectivo = effectiveUnitCost(costoUnitario, 0, 1);
    const lot = await tx.inventoryLot.create({
      data: {
        productId: recipe.productId, tipo: 'ensamble', cantidad: input.cantidad, cantidadRestante: input.cantidad,
        costoUnitario: costoUnitario.toDecimalPlaces(2, Decimal.ROUND_HALF_UP), gastosAdicionales: 0, costoUnitarioEfectivo: efectivo,
        fechaCompra: new Date(`${todayInBogota()}T00:00:00Z`), referencia: `Ensamble ${created.id.slice(0, 8)}`, createdBy: input.actorId,
      },
    });
    await tx.inventoryMovement.create({ data: { productId: recipe.productId, lotId: lot.id, assemblyId: created.id, tipo: 'ensamble_entrada', cantidad: input.cantidad, costoUnitario: efectivo, motivo: lot.referencia, createdBy: input.actorId } });
    const done = await tx.assemblyRun.update({ where: { id: created.id }, data: { outputLotId: lot.id } });
    await recordAudit({ actorId: input.actorId, action: 'assembly.applied', entityType: 'assembly_run', entityId: created.id, after: { recipeId, productId: recipe.productId, cantidad: input.cantidad, costoTotal: costoTotal.toString(), costoUnitario: costoUnitario.toString() } }, tx);
    return { run: done, duplicate: false };
  }, COSTING_TX);

  try {
    return await run();
  } catch (err) {
    if (key && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const existing = await prisma.assemblyRun.findUnique({ where: { claveIdempotencia: key } });
      if (existing) return sameRequest(existing, recipeId, input.cantidad);
    }
    throw err;
  }
}

// ----------------------------------------------------------------- reversión

export async function revertAssembly(runId: string, input: { motivo: string; actorId: string }) {
  const motivo = str(input.motivo, 500);
  if (!motivo || motivo.length < 3) throw new AssemblyError('VALIDATION_ERROR', 'El motivo de la reversión es obligatorio');
  return prisma.$transaction(async (tx) => {
    await lockCosting(tx);
    const run = await tx.assemblyRun.findUnique({ where: { id: runId }, include: { consumptions: true } });
    if (!run) throw new AssemblyError('NOT_FOUND', 'Ensamble no encontrado', 404);
    // Marca primero con UPDATE condicional: una segunda reversión (o una concurrente) no puede restituir dos veces.
    const marked = await tx.assemblyRun.updateMany({ where: { id: runId, estado: 'aplicado' }, data: { estado: 'revertido', revertedAt: new Date(), revertedBy: input.actorId, motivoReversion: motivo } });
    if (marked.count !== 1) throw new AssemblyError('ALREADY_REVERTED', 'Este ensamble ya fue revertido', 409);

    const compIds = run.consumptions.map((c) => c.componentProductId);
    await lockProducts(tx, [run.productId, ...compIds]);
    if (!run.outputLotId) throw new AssemblyError('CONFLICT', 'El ensamble no tiene lote resultante', 409);
    const lotRows = await tx.$queryRaw<Array<{ id: string; cantidad: number; restante: number }>>`
      SELECT id::text AS id, cantidad, cantidad_restante AS restante FROM inventory_lots WHERE id = ${run.outputLotId}::uuid FOR UPDATE`;
    const outLot = lotRows[0];
    const active = await tx.lotConsumption.count({ where: { lotId: run.outputLotId, reversedAt: null } });
    if (!outLot || outLot.restante !== outLot.cantidad || active > 0) {
      throw new AssemblyError('OUTPUT_ALREADY_USED', 'Ya se vendieron o ajustaron unidades de este ensamble; no se puede revertir', 409);
    }

    // Una venta pagada del producto aún sin costear (el costeo FIFO es asíncrono) podría haber tomado estas unidades.
    const pendingCosting = await tx.orderItem.count({
      where: { productId: run.productId, costoMetodo: null, sku: { not: { startsWith: 'ACD-' } }, order: { paymentStatus: 'approved', status: { not: 'cancelled' } } },
    });
    if (pendingCosting > 0) {
      throw new AssemblyError('OUTPUT_COSTING_PENDING', 'Hay ventas pagadas de este producto pendientes de costeo; espera a que se costeen e inténtalo de nuevo', 409);
    }

    const perComponent = new Map<string, number>();
    for (const c of run.consumptions) perComponent.set(c.componentProductId, (perComponent.get(c.componentProductId) ?? 0) + c.cantidad);
    const ok = await applyInventoryDeltas(tx, [
      { productId: run.productId, stock: -run.cantidad },
      ...[...perComponent].map(([productId, n]) => ({ productId, stock: n })),
    ]);
    if (!ok) throw new AssemblyError('OUTPUT_RESERVED', 'Las unidades ensambladas están reservadas por pedidos o ya no están en existencias; no se puede revertir', 409);

    await tx.inventoryLot.update({ where: { id: run.outputLotId }, data: { cantidadRestante: 0 } });
    await tx.inventoryMovement.create({ data: { productId: run.productId, lotId: run.outputLotId, assemblyId: run.id, tipo: 'ensamble_reversion', cantidad: -run.cantidad, costoUnitario: run.costoUnitario, motivo: `Reversión: ${motivo}`, createdBy: input.actorId } });
    for (const c of [...run.consumptions].sort((a, b) => a.lotId.localeCompare(b.lotId))) {
      await tx.$executeRaw`UPDATE inventory_lots SET cantidad_restante = LEAST(cantidad, cantidad_restante + ${c.cantidad}) WHERE id = ${c.lotId}::uuid`;
      await tx.inventoryMovement.create({ data: { productId: c.componentProductId, lotId: c.lotId, assemblyId: run.id, tipo: 'ensamble_reversion', cantidad: c.cantidad, costoUnitario: c.costoUnitario, motivo: `Reversión: ${motivo}`, createdBy: input.actorId } });
    }
    await recordAudit({ actorId: input.actorId, action: 'assembly.reverted', entityType: 'assembly_run', entityId: run.id, before: { estado: 'aplicado' }, after: { estado: 'revertido', motivo } }, tx);
    return { id: run.id, estado: 'revertido' as const };
  }, COSTING_TX);
}

// ----------------------------------------------------------------- historial

const runSelect = {
  id: true, cantidad: true, estado: true, manoObraTotal: true, costoComponentes: true, costoTotal: true, costoUnitario: true, notas: true,
  createdAt: true, revertedAt: true, motivoReversion: true,
  product: { select: { id: true, sku: true, nombre: true } },
} satisfies Prisma.AssemblyRunSelect;

const serializeRun = (r: Prisma.AssemblyRunGetPayload<{ select: typeof runSelect }>) => ({
  id: r.id, cantidad: r.cantidad, estado: r.estado, manoObraTotal: money(r.manoObraTotal), costoComponentes: money(r.costoComponentes), costoTotal: money(r.costoTotal),
  costoUnitario: Number(r.costoUnitario), notas: r.notas, fecha: r.createdAt.toISOString(), revertidoEn: r.revertedAt?.toISOString() ?? null, motivoReversion: r.motivoReversion, producto: r.product,
});

export async function listRuns(filter: { productId?: string; take?: number } = {}) {
  const rows = await prisma.assemblyRun.findMany({ where: filter.productId ? { productId: filter.productId } : {}, select: runSelect, orderBy: { createdAt: 'desc' }, take: Math.min(filter.take ?? 100, 200) });
  return rows.map(serializeRun);
}

export async function getRun(runId: string) {
  const run = await prisma.assemblyRun.findUnique({
    where: { id: runId },
    select: {
      ...runSelect, outputLotId: true,
      consumptions: { select: { cantidad: true, costoUnitario: true, costoTotal: true, lotId: true, component: { select: { id: true, sku: true, nombre: true } } }, orderBy: [{ componentProductId: 'asc' }, { lotId: 'asc' }] },
      movements: { select: { id: true, tipo: true, cantidad: true, lotId: true, productId: true, createdAt: true, motivo: true }, orderBy: { createdAt: 'asc' } },
    },
  });
  if (!run) throw new AssemblyError('NOT_FOUND', 'Ensamble no encontrado', 404);
  return {
    ...serializeRun(run), loteResultanteId: run.outputLotId,
    consumos: run.consumptions.map((c) => ({ componente: c.component, loteId: c.lotId, cantidad: c.cantidad, costoUnitario: Number(c.costoUnitario), costoTotal: money(c.costoTotal) })),
    movimientos: run.movements.map((m) => ({ id: m.id, tipo: m.tipo, productId: m.productId, loteId: m.lotId, cantidad: m.cantidad, motivo: m.motivo, fecha: m.createdAt.toISOString() })),
  };
}
