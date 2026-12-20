import { canOwnCatalogs } from './catalog-access.js';
import { randomBytes } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { Tier } from 'shared/src/types/user.js';
import { prisma } from '../config/db.js';
import { calculatePrice } from './pricing.service.js';
import { resolveCatalogPrice, type PriceRule, type PriceSource } from './catalog-pricing.js';

export class CatalogError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
  }
}

/** Alcance de quien administra: un propietario (solo lo suyo) o administración (todo). */
export interface Scope { userId: string; all: boolean }

export interface CatalogConfig {
  negocio?: string;
  logo_url?: string | null;
  color_principal?: string;
  color_secundario?: string;
  plantilla?: 'clasico' | 'editorial' | 'minimal' | 'tienda';
  whatsapp?: string;
  mostrar_precios?: boolean;
  // Opciones del diseño «Tienda web» (todas opcionales; viven en el JSON, sin cambios de esquema).
  banner_url?: string | null;
  bienvenida?: string | null;
  eslogan?: string | null;
  texto_comercial?: string | null;
  estilo_botones?: 'redondeado' | 'recto' | 'pildora';
  instagram?: string | null;
  facebook?: string | null;
  tiktok?: string | null;
  ciudad?: string | null;
  destacados?: string[];
  /** Heredado: con 'personalizado' se respeta el valor fijo antiguo por producto. */
  modo_precios?: 'detal' | 'personalizado';
}

function slugify(str: string): string {
  return str.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

/**
 * Slug público: nombre + sufijo aleatorio. Así un enlace compartido no pasa a otro
 * propietario si alguien borra su catálogo y crea otro con el mismo nombre, ni se
 * puede adivinar por el nombre.
 */
async function uniqueSlug(base: string): Promise<string> {
  const root = slugify(base).slice(0, 60).replace(/-+$/, '') || 'catalogo';
  for (let attempt = 0; attempt < 8; attempt++) {
    const slug = `${root}-${randomBytes(3).toString('hex')}`;
    if (!(await prisma.catalogo.findUnique({ where: { slug }, select: { id: true } }))) return slug;
  }
  throw new CatalogError(500, 'SLUG_UNAVAILABLE', 'No se pudo generar el enlace del catálogo');
}

const INTERNAL_FIELDS = ['deactivatedBy', 'deactivatedAt'] as const;
/** El propietario no recibe quién ni cuándo desactivó su catálogo (datos internos de administración). */
export function forOwner<T extends Record<string, unknown>>(row: T, scope: Scope): T {
  if (scope.all) return row;
  const copy: Record<string, unknown> = { ...row };
  for (const f of INTERNAL_FIELDS) delete copy[f];
  return copy as T;
}

const where = (id: string, scope: Scope) => (scope.all ? { id } : { id, userId: scope.userId });

async function loadScoped(id: string, scope: Scope) {
  const catalogo = await prisma.catalogo.findFirst({ where: where(id, scope) });
  if (!catalogo) throw new CatalogError(404, 'NOT_FOUND', 'Catálogo no encontrado');
  return catalogo;
}

async function assertProductsExist(productIds: string[]) {
  const unique = [...new Set(productIds)];
  if (unique.length === 0) return unique;
  const found = await prisma.product.count({ where: { id: { in: unique }, isActive: true } });
  if (found !== unique.length) throw new CatalogError(400, 'PRODUCT_NOT_FOUND', 'Algún producto no existe o está inactivo');
  return unique;
}

// ── Crear / editar ──────────────────────────────────────────────────

interface CreateInput {
  nombre: string;
  configuracion: Required<Pick<CatalogConfig, 'negocio' | 'whatsapp' | 'color_principal' | 'color_secundario' | 'plantilla' | 'mostrar_precios'>>;
  includeAllProducts?: boolean;
  productIds?: string[];
  ownerId?: string;
}

export async function createCatalogo(scope: Scope, input: CreateInput) {
  let ownerId = scope.userId;
  if (input.ownerId && input.ownerId !== scope.userId) {
    if (!scope.all) throw new CatalogError(403, 'FORBIDDEN', 'No puedes crear catálogos para otro usuario');
    const owner = await prisma.user.findUnique({ where: { id: input.ownerId }, select: { id: true, isActive: true, role: true, tier: true } });
    if (!owner || !owner.isActive) throw new CatalogError(400, 'OWNER_NOT_FOUND', 'El propietario no existe o está inactivo');
    if (!canOwnCatalogs(owner)) throw new CatalogError(400, 'OWNER_NOT_ELIGIBLE', 'Los catálogos personalizados son solo para clientes mayoristas');
    ownerId = owner.id;
  }

  let productIds = input.productIds ?? [];
  if (input.includeAllProducts) {
    productIds = (await prisma.product.findMany({ where: { isActive: true }, select: { id: true }, orderBy: [{ nombre: 'asc' }, { sku: 'asc' }] })).map((p) => p.id);
  } else {
    productIds = await assertProductsExist(productIds);
  }
  const slug = await uniqueSlug(input.nombre);

  return prisma.$transaction(async (tx) => {
    const catalogo = await tx.catalogo.create({
      data: { userId: ownerId, nombre: input.nombre, slug, configuracion: input.configuracion as unknown as Prisma.InputJsonValue },
    });
    if (productIds.length > 0) {
      await tx.catalogoProducto.createMany({ data: productIds.map((productId, index) => ({ catalogoId: catalogo.id, productId, orden: index })), skipDuplicates: true });
    }
    return tx.catalogo.findUniqueOrThrow({ where: { id: catalogo.id }, include: { _count: { select: { productos: true } } } });
  });
}

export async function updateCatalogo(id: string, scope: Scope, input: { nombre?: string; configuracion?: Record<string, unknown> }) {
  const catalogo = await loadScoped(id, scope);
  const data: Prisma.CatalogoUpdateInput = {};
  if (input.nombre) data.nombre = input.nombre;
  if (input.configuracion) {
    const next = { ...input.configuracion };
    // Destacados: solo productos que ya están en este catálogo (nunca ids ajenos); sin repetidos.
    if (Array.isArray(next.destacados)) {
      const ids = [...new Set(next.destacados as string[])];
      const inCatalog = new Set((await prisma.catalogoProducto.findMany({ where: { catalogoId: id, productId: { in: ids } }, select: { productId: true } })).map((r) => r.productId));
      if (ids.some((pid) => !inCatalog.has(pid))) throw new CatalogError(400, 'PRODUCT_NOT_IN_CATALOG', 'Un producto destacado no está en el catálogo');
      next.destacados = ids;
    }
    data.configuracion = { ...(catalogo.configuracion as Record<string, unknown>), ...next } as Prisma.InputJsonValue;
  }
  return prisma.catalogo.update({ where: { id }, data, include: { _count: { select: { productos: true } } } });
}

export async function deleteCatalogo(id: string, scope: Scope) {
  const catalogo = await loadScoped(id, scope);
  if (!scope.all && !catalogo.activo && catalogo.deactivatedBy && catalogo.deactivatedBy !== catalogo.userId) {
    throw new CatalogError(403, 'CATALOG_LOCKED', 'La administración desactivó este catálogo; contáctala para eliminarlo');
  }
  await prisma.catalogo.delete({ where: { id } });
  return { id };
}

/**
 * Activa/desactiva. Un propietario no puede reactivar un catálogo que desactivó
 * la administración (deactivatedBy distinto de él).
 */
export async function toggleCatalogo(id: string, scope: Scope, actorId: string) {
  const catalogo = await loadScoped(id, scope);
  if (catalogo.activo) {
    return prisma.catalogo.update({ where: { id }, data: { activo: false, deactivatedAt: new Date(), deactivatedBy: actorId } });
  }
  if (!scope.all && catalogo.deactivatedBy && catalogo.deactivatedBy !== catalogo.userId) {
    throw new CatalogError(403, 'CATALOG_LOCKED', 'La administración desactivó este catálogo; contáctala para reactivarlo');
  }
  return prisma.catalogo.update({ where: { id }, data: { activo: true, deactivatedAt: null, deactivatedBy: null } });
}

/** Solo administración: deja el catálogo inactivo y bloqueado para su propietario (aunque él ya lo hubiera desactivado). */
export async function lockCatalogo(id: string, scope: Scope, adminId: string) {
  if (!scope.all) throw new CatalogError(403, 'FORBIDDEN', 'Solo administración puede bloquear un catálogo');
  await loadScoped(id, scope);
  return prisma.catalogo.update({ where: { id }, data: { activo: false, deactivatedAt: new Date(), deactivatedBy: adminId } });
}

export async function setLogo(id: string, scope: Scope, logoUrl: string) {
  return setImage(id, scope, 'logo_url', logoUrl);
}

/** Portada de la tienda web. */
export async function setBanner(id: string, scope: Scope, bannerUrl: string) {
  return setImage(id, scope, 'banner_url', bannerUrl);
}

async function setImage(id: string, scope: Scope, key: 'logo_url' | 'banner_url', url: string) {
  const catalogo = await loadScoped(id, scope);
  return prisma.catalogo.update({ where: { id }, data: { configuracion: { ...(catalogo.configuracion as Record<string, unknown>), [key]: url } as Prisma.InputJsonValue } });
}

// ── Productos del catálogo ──────────────────────────────────────────

export async function addProductos(id: string, scope: Scope, productos: Array<{ productId: string }>) {
  await loadScoped(id, scope);
  const ids = await assertProductsExist(productos.map((p) => p.productId));
  const existing = new Set((await prisma.catalogoProducto.findMany({ where: { catalogoId: id, productId: { in: ids } }, select: { productId: true } })).map((e) => e.productId));
  const toCreate = ids.filter((pid) => !existing.has(pid));
  if (toCreate.length === 0) return [];
  const maxOrden = await prisma.catalogoProducto.aggregate({ where: { catalogoId: id }, _max: { orden: true } });
  let next = (maxOrden._max.orden ?? -1) + 1;
  await prisma.catalogoProducto.createMany({ data: toCreate.map((productId) => ({ catalogoId: id, productId, orden: next++ })), skipDuplicates: true });
  return prisma.catalogoProducto.findMany({ where: { catalogoId: id, productId: { in: toCreate } } });
}

/** Agrega todos los productos activos que aún no estén en el catálogo (las reglas y la visibilidad existentes no cambian). */
export async function addAllActiveProductos(id: string, scope: Scope) {
  await loadScoped(id, scope);
  const all = await prisma.product.findMany({ where: { isActive: true }, select: { id: true }, orderBy: [{ nombre: 'asc' }, { sku: 'asc' }] });
  const created = await addProductos(id, scope, all.map((p) => ({ productId: p.id })));
  return { added: created.length };
}

export async function removeProducto(id: string, scope: Scope, productId: string) {
  await loadScoped(id, scope);
  await prisma.$transaction([
    prisma.catalogoProducto.deleteMany({ where: { catalogoId: id, productId } }),
    // una regla de producto sin producto queda huérfana
    prisma.catalogoPrecioRegla.deleteMany({ where: { catalogoId: id, alcance: 'producto', refId: productId } }),
  ]);
  return { removed: true };
}

export async function setVisibility(id: string, scope: Scope, productId: string, visible: boolean) {
  await loadScoped(id, scope);
  const res = await prisma.catalogoProducto.updateMany({ where: { catalogoId: id, productId }, data: { visible } });
  if (res.count === 0) throw new CatalogError(404, 'NOT_FOUND', 'El producto no está en el catálogo');
  return { productId, visible };
}

export async function reorderProductos(id: string, scope: Scope, orden: Array<{ productId: string; orden: number }>) {
  await loadScoped(id, scope);
  await prisma.$transaction(orden.map((item) => prisma.catalogoProducto.updateMany({ where: { catalogoId: id, productId: item.productId }, data: { orden: item.orden } })));
  return true;
}

// ── Reglas de precio ────────────────────────────────────────────────

type EffectiveRule = PriceRule & { heredada: boolean };

/** Reglas efectivas: las de la tabla más el valor fijo heredado como regla de producto (si aplica y no hay una explícita). */
export async function getRules(id: string, scope: Scope) {
  return rulesOf(await loadScoped(id, scope), true);
}

/** `withLegacy`: solo para mostrar en el editor; el cálculo de precios usa las reglas de la tabla + `legacyFixed`. */
async function rulesOf(catalogo: { id: string; configuracion: Prisma.JsonValue }, withLegacy = false): Promise<EffectiveRule[]> {
  const config = catalogo.configuracion as CatalogConfig;
  const rows = await prisma.catalogoPrecioRegla.findMany({ where: { catalogoId: catalogo.id }, orderBy: { createdAt: 'asc' } });
  const rules: EffectiveRule[] = rows.map((r) => ({ alcance: r.alcance as PriceRule['alcance'], refId: r.refId, tipo: r.tipo as PriceRule['tipo'], valor: Number(r.valor), heredada: false }));
  if (withLegacy && config.modo_precios === 'personalizado') {
    const explicit = new Set(rules.filter((r) => r.alcance === 'producto').map((r) => r.refId));
    const legacy = await prisma.catalogoProducto.findMany({ where: { catalogoId: catalogo.id, precioPersonalizado: { not: null } }, select: { productId: true, precioPersonalizado: true } });
    for (const l of legacy) if (!explicit.has(l.productId)) rules.push({ alcance: 'producto', refId: l.productId, tipo: 'fijo', valor: Number(l.precioPersonalizado), heredada: true });
  }
  return rules;
}

/** Reemplaza todas las reglas en una transacción; convierte y limpia los valores fijos heredados. */
export async function replaceRules(id: string, scope: Scope, reglas: Array<{ alcance: PriceRule['alcance']; refId?: string; tipo: PriceRule['tipo']; valor: number }>) {
  const catalogo = await loadScoped(id, scope);
  const normalized = reglas.map((r) => ({ ...r, refId: r.alcance === 'catalogo' ? catalogo.id : (r.refId as string), valor: Math.round(r.valor * 100) / 100 }));

  const keys = new Set<string>();
  for (const r of normalized) {
    const key = `${r.alcance}:${r.refId}`;
    if (keys.has(key)) throw new CatalogError(400, 'DUPLICATE_RULE', 'Hay más de una regla para el mismo objetivo');
    keys.add(key);
  }
  const productRefs = normalized.filter((r) => r.alcance === 'producto').map((r) => r.refId);
  if (productRefs.length && (await prisma.catalogoProducto.count({ where: { catalogoId: id, productId: { in: productRefs } } })) !== productRefs.length) {
    throw new CatalogError(400, 'PRODUCT_NOT_IN_CATALOG', 'Una regla apunta a un producto que no está en el catálogo');
  }
  const categoryRefs = normalized.filter((r) => r.alcance === 'categoria').map((r) => r.refId);
  if (categoryRefs.length && (await prisma.category.count({ where: { id: { in: categoryRefs } } })) !== categoryRefs.length) {
    throw new CatalogError(400, 'CATEGORY_NOT_FOUND', 'Una regla apunta a una categoría inexistente');
  }

  // Valores fijos heredados que el cliente no reenvió: se convierten aquí en reglas de producto
  // (nunca se pierden en silencio).
  if ((catalogo.configuracion as CatalogConfig).modo_precios === 'personalizado') {
    const sent = new Set(normalized.filter((r) => r.alcance === 'producto').map((r) => r.refId));
    const legacy = await prisma.catalogoProducto.findMany({ where: { catalogoId: id, precioPersonalizado: { gt: 0 } }, select: { productId: true, precioPersonalizado: true } });
    for (const l of legacy) if (!sent.has(l.productId)) normalized.push({ alcance: 'producto', refId: l.productId, tipo: 'fijo', valor: Number(l.precioPersonalizado) });
  }

  await prisma.$transaction([
    prisma.catalogoPrecioRegla.deleteMany({ where: { catalogoId: id } }),
    prisma.catalogoPrecioRegla.createMany({ data: normalized.map((r) => ({ catalogoId: id, alcance: r.alcance, refId: r.refId, tipo: r.tipo, valor: r.valor })) }),
    prisma.catalogoProducto.updateMany({ where: { catalogoId: id, precioPersonalizado: { not: null } }, data: { precioPersonalizado: null } }),
  ]);
  return rulesOf(catalogo, true);
}

// ── Lectura (propietario / administración) ──────────────────────────

const ownerSelect = { id: true, nombre: true, apellido: true, email: true } as const;

export async function getCatalogos(scope: Scope) {
  const rows = await prisma.catalogo.findMany({
    where: scope.all ? {} : { userId: scope.userId },
    include: { _count: { select: { productos: true } }, ...(scope.all ? { user: { select: ownerSelect } } : {}) },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map((r) => forOwner(r, scope));
}

interface SelectableCatalogProductsQuery { page: number; pageSize: number; search?: string; categoryId?: string; isActive?: boolean }

export async function getSelectableProductsForCatalog(tier: Tier | null, query: SelectableCatalogProductsQuery) {
  const page = Math.max(1, query.page || 1);
  const pageSize = Math.min(50, Math.max(1, query.pageSize || 20));
  const search = query.search?.trim();
  const where: Record<string, unknown> = { isActive: query.isActive ?? true };
  if (query.categoryId) where.categoryId = query.categoryId;
  if (search) where.OR = [{ nombre: { contains: search, mode: 'insensitive' as const } }, { sku: { contains: search, mode: 'insensitive' as const } }];

  const [products, total, activeTotal] = await Promise.all([
    prisma.product.findMany({
      where,
      select: { id: true, sku: true, nombre: true, imagenes: true, material: true, stock: true, isActive: true, precioBase: true, categoryId: true, category: { select: { id: true, nombre: true, slug: true } } },
      orderBy: [{ nombre: 'asc' }, { sku: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.product.count({ where }),
    prisma.product.count({ where: { isActive: true } }),
  ]);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return {
    data: products.map((p) => ({ id: p.id, sku: p.sku, nombre: p.nombre, precio: calculatePrice(Number(p.precioBase), tier), imagenes: p.imagenes as string[], material: p.material, stock: p.stock, isActive: p.isActive, categoryId: p.categoryId, categoria: p.category })),
    meta: { page, pageSize, total, totalPages, hasNextPage: page < totalPages, activeTotal },
  };
}

/** Catálogo para el editor: incluye ocultos e inactivos, con el precio final calculado en el servidor. */
export async function getCatalogoById(id: string, scope: Scope) {
  const catalogo = await prisma.catalogo.findFirst({
    where: where(id, scope),
    include: {
      user: { select: ownerSelect },
      productos: {
        include: { product: { select: { id: true, sku: true, nombre: true, descripcion: true, imagenes: true, material: true, precioBase: true, isActive: true, categoryId: true, category: { select: { id: true, nombre: true } } } } },
        orderBy: { orden: 'asc' },
      },
    },
  });
  if (!catalogo) return null;
  const rules = await rulesOf(catalogo);
  const shownRules = await rulesOf(catalogo, true);
  const config = catalogo.configuracion as CatalogConfig;
  return {
    id: catalogo.id,
    nombre: catalogo.nombre,
    slug: catalogo.slug,
    activo: catalogo.activo,
    bloqueadoPorAdmin: !catalogo.activo && !!catalogo.deactivatedBy && catalogo.deactivatedBy !== catalogo.userId,
    configuracion: config,
    propietario: catalogo.user,
    reglas: shownRules,
    productos: catalogo.productos.map((cp) => {
      const precioDetal = calculatePrice(Number(cp.product.precioBase), 'detal');
      const priced = resolveCatalogPrice({ catalogoId: catalogo.id, productId: cp.productId, categoryId: cp.product.categoryId, basePrice: precioDetal, rules, legacyFixed: cp.precioPersonalizado == null ? null : Number(cp.precioPersonalizado), legacyEnabled: config.modo_precios === 'personalizado' });
      return {
        productId: cp.productId,
        orden: cp.orden,
        visible: cp.visible,
        precioDetal,
        precioCatalogo: priced.precio,
        origenPrecio: priced.origen as PriceSource,
        product: { id: cp.product.id, sku: cp.product.sku, nombre: cp.product.nombre, descripcion: cp.product.descripcion, imagenes: cp.product.imagenes, material: cp.product.material, isActive: cp.product.isActive, categoryId: cp.product.categoryId, categoria: cp.product.category?.nombre ?? null },
      };
    }),
  };
}

// ── Vista pública ───────────────────────────────────────────────────

/**
 * Catálogo público: UNA consulta (catálogo + estado del propietario). Inactivo o con el propietario desactivado:
 * indistinguible de «no existe». Antes eran dos consultas encadenadas (catálogo y luego su propietario).
 */
async function publicCatalog(slug: string) {
  const rows = await prisma.$queryRaw<Array<{ id: string; nombre: string; configuracion: Prisma.JsonValue }>>`
    SELECT c.id, c.nombre, c.configuracion
    FROM catalogos c JOIN users u ON u.id = c.user_id
    WHERE c.slug = ${slug} AND c.activo = true AND u.is_active = true
    LIMIT 1`;
  return rows[0] ?? null;
}

function publicConfig(config: CatalogConfig) {
  return {
    negocio: config.negocio ?? '',
    logo_url: config.logo_url ?? null,
    color_principal: config.color_principal ?? '#1A1A1A',
    color_secundario: config.color_secundario ?? '#C9A84C',
    plantilla: config.plantilla ?? 'clasico',
    mostrar_precios: !!config.mostrar_precios,
    whatsapp: config.whatsapp ?? null,
    ...(config.plantilla === 'tienda' ? tiendaPublicConfig(config) : {}),
  };
}

/** Lista blanca de las opciones de la tienda web; los diseños anteriores no reciben estos campos. */
function tiendaPublicConfig(config: CatalogConfig) {
  return {
    banner_url: config.banner_url ?? null,
    bienvenida: config.bienvenida ?? null,
    eslogan: config.eslogan ?? null,
    texto_comercial: config.texto_comercial ?? null,
    estilo_botones: config.estilo_botones ?? 'redondeado',
    instagram: config.instagram ?? null,
    facebook: config.facebook ?? null,
    tiktok: config.tiktok ?? null,
    ciudad: config.ciudad ?? null,
  };
}

type Num = Prisma.Decimal | number | string;
type PublicRow = {
  productId: string;
  precioPersonalizado: Num | null;
  /** Sin unidades vendibles (stock − reservado ≤ 0). Solo se publica este booleano, nunca el stock. */
  agotado: boolean;
  product: { id: string; nombre: string; descripcion: string | null; imagenes: Prisma.JsonValue; material: string | null; precioBase: Num; categoryId: string | null; category: { nombre: string } | null };
};

/**
 * Productos visibles y activos de un catálogo en UNA consulta con joins (antes: filas → productos → categorías, tres
 * consultas encadenadas). Mismo filtro y mismo orden; `productId` acota a una sola ficha.
 */
async function publicRows(catalogoId: string, productId?: string): Promise<PublicRow[]> {
  const rows = await prisma.$queryRaw<Array<{ product_id: string; precio_personalizado: Num | null; agotado: boolean; nombre: string; descripcion: string | null; imagenes: Prisma.JsonValue; material: string | null; precio_base: Num; category_id: string | null; categoria: string | null }>>`
    SELECT cp.product_id, cp.precio_personalizado, (p.stock - p.stock_reservado) <= 0 AS agotado, p.nombre, p.descripcion, p.imagenes, p.material, p.precio_base, p.category_id, c.nombre AS categoria
    FROM catalogo_productos cp
    JOIN products p ON p.id = cp.product_id
    LEFT JOIN categories c ON c.id = p.category_id
    WHERE cp.catalogo_id = ${catalogoId}::uuid AND cp.visible = true AND p.is_active = true
      AND (${productId ?? null}::uuid IS NULL OR cp.product_id = ${productId ?? null}::uuid)
    ORDER BY cp.orden ASC, cp.product_id ASC`;
  return rows.map((r) => ({
    productId: r.product_id,
    precioPersonalizado: r.precio_personalizado,
    agotado: Boolean(r.agotado),
    product: { id: r.product_id, nombre: r.nombre, descripcion: r.descripcion, imagenes: r.imagenes, material: r.material, precioBase: r.precio_base, categoryId: r.category_id, category: r.categoria == null ? null : { nombre: r.categoria } },
  }));
}

/** Lista blanca: nunca precioBase, sku, stock, reglas ni datos del propietario (solo si está agotado). */
function publicProduct(cp: PublicRow, catalogoId: string, config: CatalogConfig, rules: PriceRule[]) {
  const imagenes = Array.isArray(cp.product.imagenes) ? (cp.product.imagenes as string[]) : [];
  const precio = config.mostrar_precios
    ? resolveCatalogPrice({ catalogoId, productId: cp.productId, categoryId: cp.product.categoryId, basePrice: calculatePrice(Number(cp.product.precioBase), 'detal'), rules, legacyFixed: cp.precioPersonalizado == null ? null : Number(cp.precioPersonalizado), legacyEnabled: config.modo_precios === 'personalizado' }).precio
    : null;
  return { id: cp.product.id, nombre: cp.product.nombre, descripcion: cp.product.descripcion, imagen: imagenes[0] ?? null, imagenes, material: cp.product.material, categoria: cp.product.category?.nombre ?? null, precio, agotado: cp.agotado };
}

export async function getCatalogoPublico(slug: string) {
  const catalogo = await publicCatalog(slug);
  if (!catalogo) return null;
  const config = catalogo.configuracion as CatalogConfig;
  const [rules, rows] = await Promise.all([rulesOf(catalogo), publicRows(catalogo.id)]); // en paralelo, no encadenadas
  const productos = rows.map((cp) => publicProduct(cp, catalogo.id, config, rules));
  // Destacados: solo los que siguen visibles y activos (un producto oculto o inactivo nunca se filtra por esta vía).
  const visibles = new Set(productos.map((p) => p.id));
  const destacados = config.plantilla === 'tienda' ? (config.destacados ?? []).filter((pid) => visibles.has(pid)) : undefined;
  return {
    id: catalogo.id, // compatibilidad: la API anterior ya devolvía el id del catálogo
    nombre: config.negocio || catalogo.nombre,
    configuracion: { ...publicConfig(config), ...(destacados ? { destacados } : {}) },
    productos,
  };
}

/**
 * Búsqueda por SKU dentro de un catálogo público. El SKU es un dato interno: no se devuelve; solo se responde QUÉ productos
 * (visibles y activos de este catálogo) coinciden, para que la tienda web pueda buscar por código sin exponerlo.
 */
export async function buscarPorSkuPublico(slug: string, q: string) {
  const catalogo = await publicCatalog(slug);
  if (!catalogo || (catalogo.configuracion as CatalogConfig).plantilla !== 'tienda') return null;
  const term = q.trim();
  if (term.length < 2) return { ids: [] as string[] };
  const rows = await prisma.catalogoProducto.findMany({
    where: { catalogoId: catalogo.id, visible: true, product: { isActive: true, sku: { contains: term, mode: 'insensitive' } } },
    select: { productId: true },
    take: 60,
  });
  return { ids: rows.map((r) => r.productId) };
}

/** Ficha pública: solo si el producto pertenece al catálogo, está visible y activo. */
export async function getProductoPublico(slug: string, productId: string) {
  const catalogo = await publicCatalog(slug);
  if (!catalogo) return null;
  const [rows, rules] = await Promise.all([publicRows(catalogo.id, productId), rulesOf(catalogo)]);
  const cp = rows[0];
  if (!cp) return null;
  const config = catalogo.configuracion as CatalogConfig;
  return { catalogo: { nombre: config.negocio || catalogo.nombre, configuracion: publicConfig(config) }, producto: publicProduct(cp, catalogo.id, config, rules) };
}
