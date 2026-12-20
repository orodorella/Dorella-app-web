import type { Tier } from 'shared/src/types/user.js';
import { Prisma } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import { prisma } from '../config/db.js';
import { formatProductForTier } from './pricing.service.js';
import { parsePagination, buildMeta } from '../utils/pagination.js';
import type { ProductSort } from '../validators/product.schema.js';

interface ProductFilters {
  categoria?: string;
  search?: string;
  soloDisponibles?: boolean;
  sort?: ProductSort;
}

export type StockStatus = 'sin_existencias' | 'reabastecer' | 'normal';

/**
 * stockMinimo = 0 significa "sin configurar": no genera alerta de "reabastecer"
 * para no marcar como problema los ~672 productos que aún no tienen un mínimo
 * definido. stock = 0 siempre es "sin_existencias", tenga o no mínimo configurado.
 */
export function getStockStatus(stock: number, stockMinimo: number): StockStatus {
  if (stock <= 0) return 'sin_existencias';
  if (stockMinimo > 0 && stock <= stockMinimo) return 'reabastecer';
  return 'normal';
}

/**
 * Único cálculo de "disponible" (stock físico menos lo ya reservado por
 * pedidos en curso), compartido por el buscador de disponibilidad de
 * comercial (/lookup/products) y el tablero de bodega — antes se repetía
 * inline en varios puntos de este archivo.
 */
export function calculateAvailable(stock: number, stockReservado: number): number {
  return stock - stockReservado;
}

const categorySelect = { id: true, nombre: true, slug: true } as const;

/**
 * Cada orden lleva un segundo criterio (nombre) para que la lista no salte de
 * posición entre páginas cuando dos productos empatan.
 */
const PRODUCT_ORDER_BY: Record<ProductSort, Array<Record<string, 'asc' | 'desc'>>> = {
  destacados: [{ isFeatured: 'desc' }, { nombre: 'asc' }],
  precio_desc: [{ precioBase: 'desc' }, { nombre: 'asc' }],
  precio_asc: [{ precioBase: 'asc' }, { nombre: 'asc' }],
  nombre_asc: [{ nombre: 'asc' }],
  nombre_desc: [{ nombre: 'desc' }],
  recientes: [{ createdAt: 'desc' }, { nombre: 'asc' }],
};

export async function getProducts(
  tier: Tier | null,
  filters: ProductFilters,
  query: Record<string, unknown>,
) {
  const { page, pageSize } = parsePagination(query);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Prisma where clause built dynamically
  const where: Record<string, unknown> = {
    isActive: true,
    NOT: { imagenes: { equals: [] } },
  };

  if (filters.categoria) {
    where.category = { slug: filters.categoria };
  }

  if (filters.search) {
    where.OR = [
      { nombre: { contains: filters.search, mode: 'insensitive' as const } },
      { sku: { contains: filters.search, mode: 'insensitive' as const } },
    ];
  }

  if (filters.soloDisponibles) {
    // Disponible = stock por encima de lo reservado (no solo stock > 0).
    where.stock = { gt: prisma.product.fields.stockReservado };
  }

  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where,
      include: { category: { select: categorySelect } },
      orderBy: PRODUCT_ORDER_BY[filters.sort ?? 'destacados'],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.product.count({ where }),
  ]);

  const data = products.map((p: typeof products[number]) => formatProductForTier(p, tier));
  const meta = buildMeta(page, pageSize, total);

  return { data, meta };
}

export async function getProductById(id: string, tier: Tier | null) {
  const product = await prisma.product.findFirst({
    where: { id, isActive: true, NOT: { imagenes: { equals: [] } } },
    include: { category: { select: categorySelect } },
  });

  if (!product) return null;

  return formatProductForTier(product, tier);
}

export async function getFeaturedProducts(tier: Tier | null) {
  const products = await prisma.product.findMany({
    where: {
      isActive: true,
      isFeatured: true,
      NOT: { imagenes: { equals: [] } },
    },
    include: { category: { select: categorySelect } },
    orderBy: { nombre: 'asc' },
    take: 12,
  });

  return products.map((p: typeof products[number]) => formatProductForTier(p, tier));
}

export async function getCategories() {
  return prisma.category.findMany({
    where: { isActive: true },
    orderBy: { orden: 'asc' },
    select: { id: true, nombre: true, slug: true, descripcion: true, imagenUrl: true, orden: true },
  });
}

export async function checkStock(productId: string, cantidad: number) {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { stock: true, stockReservado: true, nombre: true },
  });

  if (!product) return { available: false as const, reason: 'Producto no encontrado' };

  const disponible = calculateAvailable(product.stock, product.stockReservado);
  if (disponible < cantidad) {
    return { available: false as const, reason: `Stock insuficiente para ${product.nombre}. Disponible: ${disponible}` };
  }

  return { available: true as const, disponible };
}

/**
 * Disponibilidad actual de varios productos (para revalidar el carrito guardado en el navegador).
 * Un producto oculto o inexistente vuelve con `activo: false` y 0 disponibles.
 */
export async function getAvailability(ids: string[]) {
  const unique = [...new Set(ids)];
  const rows = await prisma.product.findMany({
    where: { id: { in: unique } },
    select: { id: true, isActive: true, stock: true, stockReservado: true },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return unique.map((id) => {
    const p = byId.get(id);
    const activo = Boolean(p?.isActive);
    return { id, activo, disponible: p && activo ? Math.max(0, p.stock - p.stockReservado) : 0 };
  });
}

/** Pedidos con reserva activa sobre un producto: explican por qué no se puede bajar el stock más. */
export async function getReservingOrders(productId: string, db: TxClient = prisma) {
  const items = await db.orderItem.findMany({
    where: { productId, order: { inventoryReservation: { status: 'active' } } },
    select: { cantidad: true, order: { select: { orderNumber: true, inventoryReservation: { select: { expiresAt: true } } } } },
    orderBy: { order: { createdAt: 'asc' } },
  });
  return items.map((i) => ({
    orderNumber: i.order.orderNumber,
    cantidad: i.cantidad,
    expiresAt: i.order.inventoryReservation?.expiresAt?.toISOString() ?? null,
  }));
}

function describeReservingOrders(orders: Array<{ orderNumber: string; cantidad: number }>): string {
  if (orders.length === 0) return '';
  const list = orders.slice(0, 5).map((o) => `${o.orderNumber} (${o.cantidad})`).join(', ');
  return ` Pedidos que las reservan: ${list}${orders.length > 5 ? ` y ${orders.length - 5} más` : ''}. Para venderlas en otra parte, cancela esos pedidos; o usa "Agotar" para dejar 0 disponibles.`;
}

type TxClient = Omit<PrismaClient, '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'>;

export async function reserveStock(productId: string, cantidad: number, tx: TxClient) {
  await tx.$queryRawUnsafe(
    `SELECT id FROM products WHERE id = $1::uuid FOR UPDATE`,
    productId,
  );

  const product = await tx.product.findUnique({
    where: { id: productId },
    select: { stock: true, stockReservado: true },
  });

  if (!product) throw new Error(`Producto ${productId} no encontrado`);

  const disponible = calculateAvailable(product.stock, product.stockReservado);
  if (disponible < cantidad) {
    throw new Error(`Stock insuficiente. Disponible: ${disponible}, solicitado: ${cantidad}`);
  }

  await tx.product.update({
    where: { id: productId },
    data: { stockReservado: { increment: cantidad } },
  });
}

export async function releaseStock(productId: string, cantidad: number, tx: TxClient) {
  await tx.product.update({
    where: { id: productId },
    data: { stockReservado: { decrement: cantidad } },
  });
}

// --- Admin functions ---

const ACCENTED = 'áéíóúüñ';
const UNACCENTED = 'aeiouun';

/** Minúsculas y sin acentos; coincide con translate(lower(...)) que se aplica en la base. */
export function normalizeSearchText(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function tokenizeSearch(search: string): string[] {
  return normalizeSearchText(search).split(/\s+/).filter(Boolean).slice(0, 8);
}

/**
 * Productos cuyo nombre/SKU/referencia/categoría/descripción/material contienen TODAS las
 * palabras de la búsqueda, sin importar orden, mayúsculas ni acentos.
 */
export async function searchProductIds(search: string): Promise<string[]> {
  const tokens = tokenizeSearch(search);
  if (tokens.length === 0) return [];
  const conditions = tokens.map((token) => {
    const pattern = `%${token.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    return Prisma.sql`translate(lower(concat_ws(' ', p.nombre, p.sku, p.referencia_proveedor, p.descripcion, p.material, c.nombre, c.slug)), ${ACCENTED}, ${UNACCENTED}) LIKE ${pattern}`;
  });
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT p.id FROM products p LEFT JOIN categories c ON c.id = p.category_id
    WHERE ${Prisma.join(conditions, ' AND ')}
  `);
  return rows.map((row) => row.id);
}

/** Hasta cuándo está retenido cada producto por reservas activas (pedidos abiertos). */
export async function getReservedUntil(productIds: string[]): Promise<Map<string, Date>> {
  if (productIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<Array<{ productId: string; expiresAt: Date }>>(Prisma.sql`
    SELECT oi.product_id AS "productId", MAX(r.expires_at) AS "expiresAt"
    FROM inventory_reservations r
    JOIN order_items oi ON oi.order_id = r.order_id
    WHERE r.status = 'active' AND r.expires_at > now() AND oi.product_id = ANY(${productIds}::uuid[])
    GROUP BY oi.product_id
  `);
  return new Map(rows.map((row) => [row.productId, row.expiresAt]));
}

export async function getAdminProducts(query: Record<string, unknown>) {
  const { page, pageSize } = parsePagination(query);
  const search = typeof query.search === 'string' ? query.search.trim() : '';
  const categoria = typeof query.categoria === 'string' ? query.categoria.trim() : '';
  const stock = typeof query.stock === 'string' ? query.stock.trim() : '';
  // Estado de stock (misma regla que getStockStatus) y proveedor: filtran en la base, no en el navegador.
  const estado = typeof query.estado === 'string' ? query.estado.trim() : '';
  const proveedor = typeof query.proveedor === 'string' ? query.proveedor.trim() : '';

  const where: Record<string, unknown> = {};
  const and: Array<Record<string, unknown>> = [];

  if (search) {
    // Palabras sueltas en cualquier orden y sin acentos ("corazón chispa topo" encuentra "Topo Lujo Chispa Corazon").
    where.id = { in: await searchProductIds(search) };
  }

  if (categoria) {
    where.category = { slug: categoria };
  }

  if (stock === 'in_stock') {
    where.stock = { gt: 0 };
  } else if (stock === 'out_of_stock') {
    where.stock = { lte: 0 };
  }

  if (proveedor) where.proveedor = proveedor;

  const minimo = prisma.product.fields.stockMinimo;
  if (estado === 'sin_existencias') {
    and.push({ stock: { lte: 0 } });
  } else if (estado === 'reabastecer') {
    and.push({ stock: { gt: 0 } }, { stockMinimo: { gt: 0 } }, { stock: { lte: minimo } });
  } else if (estado === 'normal') {
    and.push({ stock: { gt: 0 } }, { OR: [{ stockMinimo: { lte: 0 } }, { stock: { gt: minimo } }] });
  }
  if (and.length > 0) where.AND = and;

  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where,
      select: {
        id: true, sku: true, nombre: true, descripcion: true, precioBase: true,
        imagenes: true, material: true, referenciaProveedor: true, proveedor: true,
        pesoGramos: true, stock: true, stockMinimo: true, stockReservado: true,
        isFeatured: true, isActive: true, tags: true, alegraItemId: true,
        category: { select: { id: true, nombre: true, slug: true } },
      },
      // `id` desempata para que las páginas no repitan ni salten productos con el mismo nombre.
      orderBy: [{ isActive: 'desc' }, { nombre: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.product.count({ where }),
  ]);

  const data = products.map((p: typeof products[number]) => ({
    id: p.id,
    sku: p.sku,
    nombre: p.nombre,
    descripcion: p.descripcion,
    precioBase: Number(p.precioBase),
    precio: Number(p.precioBase),
    imagenes: p.imagenes as string[],
    material: p.material,
    referenciaProveedor: p.referenciaProveedor,
    proveedor: p.proveedor,
    pesoGramos: p.pesoGramos ? Number(p.pesoGramos) : null,
    stock: p.stock,
    stockMinimo: p.stockMinimo,
    stockStatus: getStockStatus(p.stock, p.stockMinimo),
    stockReservado: p.stockReservado,
    disponible: calculateAvailable(p.stock, p.stockReservado),
    isFeatured: p.isFeatured,
    isActive: p.isActive,
    tags: p.tags,
    alegraItemId: p.alegraItemId,
    categoria: p.category,
  }));

  const meta = buildMeta(page, pageSize, total);
  return { data, meta };
}

interface CreateProductInput {
  sku: string;
  nombre: string;
  descripcion?: string;
  precioBase: number;
  categoryId: string;
  imagenes?: string[];
  material?: string;
  referenciaProveedor?: string;
  proveedor?: string;
  pesoGramos?: number;
  stock?: number;
  stockMinimo?: number;
  isFeatured?: boolean;
  tags?: string[];
}

export async function createProduct(input: CreateProductInput) {
  return prisma.product.create({
    data: {
      sku: input.sku,
      nombre: input.nombre,
      descripcion: input.descripcion ?? null,
      precioBase: input.precioBase,
      categoryId: input.categoryId,
      imagenes: input.imagenes ?? [],
      material: input.material ?? null,
      referenciaProveedor: input.referenciaProveedor ?? null,
      proveedor: input.proveedor ?? null,
      pesoGramos: input.pesoGramos ?? null,
      stock: input.stock ?? 0,
      stockMinimo: input.stockMinimo ?? 0,
      isFeatured: input.isFeatured ?? false,
      tags: input.tags ?? [],
    },
    include: { category: { select: { id: true, nombre: true, slug: true } } },
  });
}

interface UpdateProductInput {
  sku?: string;
  nombre?: string;
  descripcion?: string | null;
  precioBase?: number;
  categoryId?: string;
  imagenes?: string[];
  material?: string | null;
  referenciaProveedor?: string | null;
  proveedor?: string | null;
  pesoGramos?: number | null;
  stock?: number;
  stockMinimo?: number;
  isFeatured?: boolean;
  tags?: string[];
}

export async function updateProduct(id: string, input: UpdateProductInput) {
  const product = await prisma.product.findUnique({ where: { id }, select: { id: true } });
  if (!product) return null;

  return prisma.product.update({
    where: { id },
    data: input,
    include: { category: { select: { id: true, nombre: true, slug: true } } },
  });
}

/** Proveedores distintos (para el filtro de la pantalla de Productos), sin descargar el catálogo. */
export async function getProductProviders(): Promise<string[]> {
  const rows = await prisma.product.findMany({
    where: { proveedor: { not: null } },
    select: { proveedor: true },
    distinct: ['proveedor'],
    orderBy: { proveedor: 'asc' },
  });
  return rows.map((r) => (r.proveedor ?? '').trim()).filter(Boolean);
}

export class StockAdjustError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

/**
 * Ajuste manual ABSOLUTO del stock físico (fuente de verdad de existencias: products.stock).
 * Se hace bajo bloqueo de la fila para no pisar un pago concurrente, no permite dejar el stock por
 * debajo de lo reservado, y deja trazabilidad (movimiento 'ajuste' + auditoría) con el valor anterior.
 * No toca los lotes de costo: la diferencia se ve en el inventario valorizado (sin valorar / excede).
 */
export async function adjustStock(id: string, target: number | 'reservado', actorId?: string) {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string; stock: number; reservado: number }>>`
      SELECT id, stock, stock_reservado AS reservado FROM products WHERE id = ${id}::uuid FOR UPDATE`;
    const current = rows[0];
    if (!current) return null;
    // 'reservado' = agotar: se resuelve bajo el bloqueo para no competir con una reserva simultánea.
    const stock = target === 'reservado' ? current.reservado : target;
    if (stock < current.reservado) {
      const pedidos = await getReservingOrders(id, tx);
      throw new StockAdjustError('STOCK_BELOW_RESERVED', `No puedes dejar el stock en ${stock}: hay ${current.reservado} unidades reservadas por pedidos abiertos.${describeReservingOrders(pedidos)}`);
    }
    const updated = await tx.product.update({ where: { id }, data: { stock } });
    if (stock !== current.stock) {
      await tx.inventoryMovement.create({
        data: { productId: id, tipo: 'ajuste', cantidad: stock - current.stock, motivo: `Ajuste manual de stock (${current.stock} → ${stock})`, createdBy: actorId ?? null },
      });
      await tx.auditLog.create({
        data: { actorId: actorId ?? null, action: 'product.stock_adjusted', entityType: 'product', entityId: id, before: { stock: current.stock }, after: { stock } },
      });
    }
    return updated;
  });
}

/**
 * "Agotar": deja 0 unidades disponibles para la venta. El stock queda igual a lo reservado (no puede ser
 * menor: esas unidades ya están comprometidas con pedidos abiertos). Si esos pedidos se cancelan o vencen,
 * hay que volver a agotar; si se pagan, el stock baja solo a 0.
 */
export async function markSoldOut(id: string, actorId?: string) {
  const product = await adjustStock(id, 'reservado', actorId);
  if (!product) return null;
  const pedidos = await getReservingOrders(id);
  return { id: product.id, stock: product.stock, stockReservado: product.stockReservado, disponible: 0, pedidos };
}

export async function setProductVisibility(
  id: string,
  isActive: boolean,
  changedBy: string,
) {
  const product = await prisma.product.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!product) return null;

  return prisma.product.update({
    where: { id },
    data: isActive
      ? { isActive: true, deactivatedAt: null, deactivatedBy: null }
      : { isActive: false, deactivatedAt: new Date(), deactivatedBy: changedBy },
    select: { id: true, isActive: true },
  });
}

export async function softDeleteProduct(id: string, deactivatedBy: string) {
  const product = await prisma.product.findUnique({ where: { id }, select: { id: true } });
  if (!product) return null;

  return prisma.product.update({
    where: { id },
    data: { isActive: false, deactivatedAt: new Date(), deactivatedBy },
  });
}

// --- Admin: categorías ---

export async function getAdminCategories() {
  const categories = await prisma.category.findMany({
    orderBy: [{ isActive: 'desc' }, { orden: 'asc' }, { nombre: 'asc' }],
    include: { _count: { select: { products: true } } },
  });

  return categories.map((c) => ({
    id: c.id,
    nombre: c.nombre,
    slug: c.slug,
    descripcion: c.descripcion,
    imagenUrl: c.imagenUrl,
    orden: c.orden,
    isActive: c.isActive,
    productCount: c._count.products,
  }));
}

interface CreateCategoryInput {
  nombre: string;
  slug: string;
  descripcion?: string;
  imagenUrl?: string;
  orden?: number;
}

export class CategoryError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export async function createCategory(input: CreateCategoryInput) {
  const existing = await prisma.category.findUnique({ where: { slug: input.slug }, select: { id: true } });
  if (existing) throw new CategoryError('SLUG_TAKEN', 'Ya existe una categoría con ese slug');

  return prisma.category.create({
    data: {
      nombre: input.nombre,
      slug: input.slug,
      descripcion: input.descripcion ?? null,
      imagenUrl: input.imagenUrl ?? null,
      orden: input.orden ?? 0,
    },
  });
}

interface UpdateCategoryInput {
  nombre?: string;
  slug?: string;
  descripcion?: string | null;
  imagenUrl?: string | null;
  orden?: number;
}

export async function updateCategory(id: string, input: UpdateCategoryInput) {
  const category = await prisma.category.findUnique({ where: { id }, select: { id: true } });
  if (!category) return null;

  if (input.slug) {
    const existing = await prisma.category.findUnique({ where: { slug: input.slug }, select: { id: true } });
    if (existing && existing.id !== id) throw new CategoryError('SLUG_TAKEN', 'Ya existe una categoría con ese slug');
  }

  return prisma.category.update({ where: { id }, data: input });
}

export async function setCategoryVisibility(id: string, isActive: boolean, changedBy: string) {
  const category = await prisma.category.findUnique({ where: { id }, select: { id: true } });
  if (!category) return null;

  return prisma.category.update({
    where: { id },
    data: isActive
      ? { isActive: true, deactivatedAt: null, deactivatedBy: null }
      : { isActive: false, deactivatedAt: new Date(), deactivatedBy: changedBy },
    select: { id: true, isActive: true },
  });
}

// Categorías con productos asociados no se pueden borrar de verdad (el FK de
// products.categoryId es obligatorio) — se desactivan igual que un producto.
// Solo se elimina en duro si no tiene ningún producto asociado.
export async function deleteCategory(id: string, deactivatedBy: string) {
  const category = await prisma.category.findUnique({
    where: { id },
    select: { id: true, _count: { select: { products: true } } },
  });
  if (!category) return null;

  if (category._count.products > 0) {
    return prisma.category.update({
      where: { id },
      data: { isActive: false, deactivatedAt: new Date(), deactivatedBy },
      select: { id: true, isActive: true },
    });
  }

  await prisma.category.delete({ where: { id } });
  return { id, isActive: false, deleted: true };
}
