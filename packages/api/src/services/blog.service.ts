import { Prisma } from '@prisma/client';
import { prisma } from '../config/db.js';
import { recordAudit } from './audit.service.js';
import { calculatePrice } from './pricing.service.js';
import { CreateArticleSchema, UpdateArticleSchema, CategorySchema, FaqItemSchema } from '../validators/blog.schema.js';
import type { z } from 'zod';
import { isScheduled, parseScheduleInput } from './blog-schedule.js';

/**
 * Blog editorial. Estados: borrador → en_revision → aprobado → publicado ⇄ despublicado; rechazado.
 *
 * - Solo `publicado` es visible por la API pública (lista blanca de campos; nada de notas, actores ni costos).
 * - Aprobar y publicar son acciones HUMANAS: exigen actorId. La generación con IA (blog-generation.service)
 *   solo crea borradores y no importa nada de este archivo que publique.
 * - Cada transición es un UPDATE condicional sobre el estado de origen (sin carreras) y deja un evento de
 *   trazabilidad + registro de auditoría en la misma transacción.
 */

export class BlogError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

export const SIMULATED_MARKER = '⚠ BORRADOR SIMULADO';
/**
 * El simulador y su texto de relleno SOLO existen con NODE_ENV explícito `test` o `development`. Cualquier otro valor —incluido
 * «sin definir», como puede pasar en un servidor— se trata como producción (falla cerrado). No hay variable que lo permita.
 */
export const isProduction = () => !['test', 'development'].includes(process.env.NODE_ENV ?? '');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const assertId = (v: unknown, label = 'Artículo'): string => {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw new BlogError('NOT_FOUND', `${label} no encontrado`, 404);
  return v;
};

export type Estado = 'borrador' | 'en_revision' | 'aprobado' | 'rechazado' | 'publicado' | 'despublicado';
export type Accion = 'enviar_revision' | 'aprobar' | 'rechazar' | 'publicar' | 'despublicar' | 'volver_borrador' | 'cancelar_programacion';

const TRANSITIONS: Record<Accion, { from: Estado[]; to: Estado }> = {
  enviar_revision: { from: ['borrador'], to: 'en_revision' },
  aprobar: { from: ['borrador', 'en_revision'], to: 'aprobado' },
  rechazar: { from: ['borrador', 'en_revision', 'aprobado'], to: 'rechazado' },
  publicar: { from: ['aprobado', 'despublicado'], to: 'publicado' },
  despublicar: { from: ['publicado'], to: 'despublicado' },
  volver_borrador: { from: ['rechazado', 'despublicado'], to: 'borrador' },
  // Un artículo «programado» es publicado con fecha futura: cancelar lo devuelve a aprobado (conserva la aprobación humana).
  cancelar_programacion: { from: ['publicado'], to: 'aprobado' },
};

export function slugify(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100) || 'articulo';
}

async function uniqueSlug(base: string, excludeId?: string): Promise<string> {
  let candidate = base;
  for (let i = 2; i < 50; i++) {
    const hit = await prisma.blogArticle.findUnique({ where: { slug: candidate }, select: { id: true } });
    if (!hit || hit.id === excludeId) return candidate;
    candidate = `${base.slice(0, 110)}-${i}`;
  }
  return `${base.slice(0, 100)}-${Date.now().toString(36)}`;
}

export const readingMinutes = (text: string) => Math.max(1, Math.round(text.split(/\s+/).filter(Boolean).length / 200));

/** Requisitos para que un artículo pueda salir a producción (se exigen al publicar y al editar uno publicado). */
export function publishProblems(a: { titulo: string; resumen: string; contenido: string; imagenUrl: string | null; imagenAlt: string | null; proveedorIa: string | null; metaDescripcion: string | null }): string[] {
  const problems: string[] = [];
  if (a.titulo.trim().length < 10) problems.push('El título debe tener al menos 10 caracteres');
  if (a.resumen.trim().length < 50) problems.push('El resumen debe tener al menos 50 caracteres');
  if (a.contenido.trim().length < 300) problems.push('El contenido debe tener al menos 300 caracteres');
  if (a.imagenUrl && !(a.imagenAlt && a.imagenAlt.trim().length >= 5)) problems.push('La imagen de portada necesita un texto alternativo');
  if (a.metaDescripcion && a.metaDescripcion.length > 160) problems.push('La meta descripción no debe superar 160 caracteres');
  if (a.proveedorIa === 'simulado' && isProduction()) problems.push('Los borradores del proveedor simulado no se publican en producción');
  if (a.contenido.includes(SIMULATED_MARKER)) problems.push('El contenido aún contiene el aviso del borrador simulado: reemplázalo por texto real revisado');
  return problems;
}

// ------------------------------------------------------------------ público

const publicWhere = (extra: Prisma.BlogArticleWhereInput = {}): Prisma.BlogArticleWhereInput => ({
  estado: 'publicado', publishedAt: { lte: new Date() },
  // Defensa en profundidad: contenido de relleno del simulador nunca es público en producción, aunque llegara a estar «publicado».
  ...(isProduction() ? { OR: [{ proveedorIa: null }, { proveedorIa: { not: 'simulado' } }] } : {}),
  ...extra,
});

const publicSelect = {
  slug: true, titulo: true, resumen: true, metaTitulo: true, metaDescripcion: true, imagenUrl: true, imagenAlt: true, autorNombre: true,
  publishedAt: true, updatedAt: true, category: { select: { nombre: true, slug: true, isActive: true } },
} satisfies Prisma.BlogArticleSelect;
type PublicRow = Prisma.BlogArticleGetPayload<{ select: typeof publicSelect }>;

const toPublicCard = (a: PublicRow) => ({
  slug: a.slug, titulo: a.titulo, resumen: a.resumen, imagenUrl: a.imagenUrl, imagenAlt: a.imagenAlt, autor: a.autorNombre,
  publishedAt: a.publishedAt!.toISOString(), updatedAt: a.updatedAt.toISOString(),
  categoria: a.category && a.category.isActive ? { nombre: a.category.nombre, slug: a.category.slug } : null,
});

export async function listPublicArticles(opts: { categoria?: string; page: number; pageSize: number }) {
  const where = publicWhere(opts.categoria ? { category: { slug: opts.categoria, isActive: true } } : {});
  const [rows, total] = await Promise.all([
    prisma.blogArticle.findMany({ where, select: publicSelect, orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }], skip: (opts.page - 1) * opts.pageSize, take: opts.pageSize }),
    prisma.blogArticle.count({ where }),
  ]);
  return { items: rows.map(toPublicCard), meta: { page: opts.page, pageSize: opts.pageSize, total, totalPages: Math.max(1, Math.ceil(total / opts.pageSize)) } };
}

export async function listPublicCategories() {
  const cats = await prisma.blogCategory.findMany({ where: { isActive: true }, orderBy: [{ orden: 'asc' }, { nombre: 'asc' }], select: { id: true, nombre: true, slug: true, descripcion: true } });
  const counts = await prisma.blogArticle.groupBy({ by: ['categoryId'], where: publicWhere(), _count: { _all: true } });
  const byCat = new Map(counts.map((c) => [c.categoryId, c._count._all]));
  return cats.map((c) => ({ nombre: c.nombre, slug: c.slug, descripcion: c.descripcion, articulos: byCat.get(c.id) ?? 0 })).filter((c) => c.articulos > 0);
}

export async function getPublicArticle(slug: string) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 120) throw new BlogError('NOT_FOUND', 'Artículo no encontrado', 404);
  const a = await prisma.blogArticle.findFirst({
    where: publicWhere({ slug }),
    select: { ...publicSelect, contenido: true, faq: true, relatedProductIds: true, categoryId: true },
  });
  if (!a) throw new BlogError('NOT_FOUND', 'Artículo no encontrado', 404);

  const [products, related] = await Promise.all([
    a.relatedProductIds.length
      ? prisma.product.findMany({ where: { id: { in: a.relatedProductIds }, isActive: true }, select: { id: true, nombre: true, precioBase: true, imagenes: true, category: { select: { slug: true, nombre: true } } } })
      : Promise.resolve([]),
    prisma.blogArticle.findMany({
      where: publicWhere({ slug: { not: slug }, ...(a.categoryId ? { categoryId: a.categoryId } : {}) }),
      select: publicSelect, orderBy: { publishedAt: 'desc' }, take: 3,
    }),
  ]);
  const faq = z_faq(a.faq);
  return {
    ...toPublicCard(a), contenido: a.contenido, metaTitulo: a.metaTitulo, metaDescripcion: a.metaDescripcion, faq, lecturaMin: readingMinutes(a.contenido),
    // Solo el precio público (detal); nunca costo, stock ni precio por nivel.
    productosRelacionados: products.map((p) => ({ id: p.id, nombre: p.nombre, precio: calculatePrice(Number(p.precioBase), 'detal'), imagen: (p.imagenes as string[] | null)?.[0] ?? null, categoria: p.category })),
    articulosRelacionados: related.map(toPublicCard),
  };
}

function z_faq(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((x) => { const r = FaqItemSchema.safeParse(x); return r.success ? [r.data] : []; });
}

/** Para sitemap/llms.txt: solo slug y fechas. */
export async function listPublicSlugs(limit = 5000) {
  const rows = await prisma.blogArticle.findMany({ where: publicWhere(), select: { slug: true, updatedAt: true, publishedAt: true }, orderBy: { publishedAt: 'desc' }, take: limit });
  return rows.map((r) => ({ slug: r.slug, updatedAt: r.updatedAt.toISOString(), publishedAt: r.publishedAt!.toISOString() }));
}

// ------------------------------------------------------------ administración

type Tx = Prisma.TransactionClient;

async function logEvent(tx: Tx, articleId: string, actorId: string | null, accion: string, de: string | null, a: string | null, nota?: string | null) {
  await tx.blogArticleEvent.create({ data: { articleId, actorId, accion, deEstado: de, aEstado: a, nota: nota?.slice(0, 500) ?? null } });
}

async function assertRelations(tx: Tx, categoryId: string | null | undefined, productIds: string[] | undefined) {
  if (categoryId) {
    if (!(await tx.blogCategory.count({ where: { id: categoryId } }))) throw new BlogError('VALIDATION_ERROR', 'La categoría no existe');
  }
  if (productIds?.length) {
    const n = await tx.product.count({ where: { id: { in: productIds }, isActive: true } });
    if (n !== new Set(productIds).size) throw new BlogError('VALIDATION_ERROR', 'Algún producto relacionado no existe o está inactivo');
  }
}

export async function createArticle(input: z.infer<typeof CreateArticleSchema>, actorId: string) {
  const slug = await uniqueSlug(input.slug ?? slugify(input.titulo));
  return prisma.$transaction(async (tx) => {
    await assertRelations(tx, input.categoryId, input.relatedProductIds);
    try {
      const a = await tx.blogArticle.create({
        data: {
          slug, titulo: input.titulo, resumen: input.resumen, contenido: input.contenido, metaTitulo: input.metaTitulo ?? null, metaDescripcion: input.metaDescripcion ?? null,
          imagenUrl: input.imagenUrl ?? null, imagenAlt: input.imagenAlt ?? null, categoryId: input.categoryId ?? null, ...(input.autorNombre ? { autorNombre: input.autorNombre } : {}),
          faq: input.faq, relatedProductIds: input.relatedProductIds, estado: 'borrador', origen: 'manual', createdBy: actorId, updatedBy: actorId,
        },
        select: { id: true },
      });
      await logEvent(tx, a.id, actorId, 'crear', null, 'borrador');
      await recordAudit({ actorId, action: 'blog.article_created', entityType: 'blog_article', entityId: a.id, after: { slug, titulo: input.titulo } }, tx);
      return a;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new BlogError('SLUG_TAKEN', 'Ya existe un artículo con ese slug', 409);
      throw err;
    }
  });
}

export async function updateArticle(rawInput: z.infer<typeof UpdateArticleSchema>, actorId: string, id: string) {
  const { expectedUpdatedAt, ...input } = rawInput;
  return prisma.$transaction(async (tx) => {
    const cur = await tx.blogArticle.findUnique({ where: { id } });
    if (!cur) throw new BlogError('NOT_FOUND', 'Artículo no encontrado', 404);
    assertFresh(cur.updatedAt, expectedUpdatedAt);
    await assertRelations(tx, input.categoryId, input.relatedProductIds);
    const scheduledNow = isScheduled(cur);
    // Un artículo que ya estuvo publicado conserva su URL (publicado o despublicado): cambiarla rompería enlaces e índices.
    if (input.slug && input.slug !== cur.slug && cur.publishedAt !== null && !scheduledNow) {
      throw new BlogError('SLUG_LOCKED', 'No se puede cambiar el slug de un artículo que ya estuvo publicado (rompería su URL)', 409);
    }
    const data: Prisma.BlogArticleUpdateManyMutationInput = { updatedBy: actorId };
    for (const k of ['titulo', 'slug', 'resumen', 'contenido', 'autorNombre'] as const) if (input[k] !== undefined) (data as Record<string, unknown>)[k] = input[k];
    for (const k of ['metaTitulo', 'metaDescripcion', 'imagenUrl', 'imagenAlt'] as const) if (input[k] !== undefined) (data as Record<string, unknown>)[k] = input[k] ?? null;
    if (input.faq !== undefined) data.faq = input.faq;
    if (input.relatedProductIds !== undefined) data.relatedProductIds = input.relatedProductIds;
    if (input.categoryId !== undefined) (data as Record<string, unknown>).categoryId = input.categoryId ?? null;

    // Editar un artículo aprobado, rechazado, despublicado o PROGRAMADO (aún no salió) exige una nueva revisión humana: la
    // aprobación atestigua el texto que se vio, no uno distinto. Uno ya publicado y visible se edita en vivo.
    let nuevoEstado: Estado = cur.estado as Estado;
    if (['aprobado', 'rechazado', 'despublicado'].includes(cur.estado) || scheduledNow) {
      nuevoEstado = 'borrador';
      Object.assign(data, { estado: 'borrador', approvedAt: null, approvedBy: null, rejectedAt: null, rejectedBy: null, motivoRechazo: null, ...(scheduledNow ? { publishedAt: null } : {}) });
    }
    const merged = { ...cur, ...(data as Record<string, unknown>) } as typeof cur;
    if (cur.estado === 'publicado' && !scheduledNow) {
      const problems = publishProblems({ titulo: merged.titulo, resumen: merged.resumen, contenido: merged.contenido, imagenUrl: merged.imagenUrl, imagenAlt: merged.imagenAlt, proveedorIa: merged.proveedorIa, metaDescripcion: merged.metaDescripcion });
      if (problems.length) throw new BlogError('NOT_PUBLISHABLE', `El artículo publicado no cumple los requisitos: ${problems.join('; ')}`, 409);
    }
    try {
      // Condicionado al estado leído: una transición concurrente no se pisa en silencio.
      const r = await tx.blogArticle.updateMany({ where: { id, estado: cur.estado }, data });
      if (r.count !== 1) throw new BlogError('CONFLICT', 'El artículo cambió de estado mientras lo editabas; recarga e inténtalo de nuevo', 409);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new BlogError('SLUG_TAKEN', 'Ya existe un artículo con ese slug', 409);
      throw err;
    }
    await logEvent(tx, id, actorId, nuevoEstado !== cur.estado ? (scheduledNow ? 'editar_cancela_programacion' : 'editar_reabre_borrador') : 'editar', cur.estado, nuevoEstado);
    await recordAudit({ actorId, action: 'blog.article_updated', entityType: 'blog_article', entityId: id, after: { campos: Object.keys(input) } }, tx);
    const fresh = await tx.blogArticle.findUniqueOrThrow({ where: { id }, select: { updatedAt: true } });
    return { id, estado: nuevoEstado, updatedAt: fresh.updatedAt.toISOString() };
  });
}

/** La aprobación (y cualquier edición) queda ligada a la versión vista: si otra persona cambió el texto, 409. */
function assertFresh(current: Date, expected: string | undefined) {
  if (expected !== undefined && new Date(expected).getTime() !== current.getTime()) {
    throw new BlogError('STALE_VERSION', 'El artículo cambió desde que lo abriste; recárgalo y revisa los cambios antes de continuar', 409);
  }
}

export async function transitionArticle(id: string, accion: Accion, actorId: string, nota?: string | null, expectedUpdatedAt?: string, programarPara?: string | null) {
  const rule = TRANSITIONS[accion];
  if (!rule) throw new BlogError('VALIDATION_ERROR', 'Acción desconocida');
  // Las acciones editoriales son humanas: sin actor identificado no hay aprobación ni publicación.
  if (!actorId) throw new BlogError('FORBIDDEN', 'Esta acción requiere una persona autenticada', 403);
  if (programarPara && accion !== 'publicar') throw new BlogError('VALIDATION_ERROR', 'Solo se puede programar al publicar');
  return prisma.$transaction(async (tx) => {
    const cur = await tx.blogArticle.findUnique({ where: { id } });
    if (!cur) throw new BlogError('NOT_FOUND', 'Artículo no encontrado', 404);
    // Aprobar atestigua el contenido que la persona vio: la versión es obligatoria.
    if (accion === 'aprobar' && expectedUpdatedAt === undefined) throw new BlogError('VALIDATION_ERROR', 'Falta la versión del artículo que se está aprobando (expectedUpdatedAt)');
    assertFresh(cur.updatedAt, expectedUpdatedAt);
    if (!rule.from.includes(cur.estado as Estado)) {
      throw new BlogError('INVALID_TRANSITION', `No se puede ${accion.replace('_', ' ')} un artículo en estado «${cur.estado}»`, 409);
    }
    const now = new Date();
    const scheduled = isScheduled(cur, now);
    if (accion === 'cancelar_programacion' && !scheduled) throw new BlogError('INVALID_TRANSITION', 'El artículo no está programado (ya salió o nunca se programó)', 409);
    if (accion === 'despublicar' && scheduled) throw new BlogError('INVALID_TRANSITION', 'El artículo está programado y aún no salió: cancela la programación en lugar de despublicar', 409);
    let scheduledFor: Date | null = null;
    const data: Prisma.BlogArticleUpdateManyMutationInput = { estado: rule.to, updatedBy: actorId };
    if (accion === 'aprobar') Object.assign(data, { approvedAt: now, approvedBy: actorId, rejectedAt: null, rejectedBy: null, motivoRechazo: null });
    if (accion === 'rechazar') {
      if (!nota || nota.trim().length < 3) throw new BlogError('VALIDATION_ERROR', 'El motivo del rechazo es obligatorio');
      Object.assign(data, { rejectedAt: now, rejectedBy: actorId, motivoRechazo: nota.trim().slice(0, 500), approvedAt: null, approvedBy: null });
    }
    if (accion === 'publicar') {
      const problems = publishProblems(cur);
      if (problems.length) throw new BlogError('NOT_PUBLISHABLE', `No se puede publicar: ${problems.join('; ')}`, 409);
      // Con fecha: programación (hora de Colombia); sin fecha: sale ahora. La aprobación humana ya está registrada (CHECK en la base).
      scheduledFor = programarPara ? parseScheduleInput(programarPara, now) : null;
      Object.assign(data, { publishedAt: scheduledFor ?? cur.publishedAt ?? now, unpublishedAt: null });
    }
    if (accion === 'cancelar_programacion') Object.assign(data, { publishedAt: null });
    if (accion === 'despublicar') Object.assign(data, { unpublishedAt: now });
    if (accion === 'volver_borrador') Object.assign(data, { approvedAt: null, approvedBy: null, rejectedAt: null, rejectedBy: null, motivoRechazo: null });

    const r = await tx.blogArticle.updateMany({ where: { id, estado: cur.estado }, data });
    if (r.count !== 1) throw new BlogError('CONFLICT', 'El artículo cambió de estado; recarga e inténtalo de nuevo', 409);
    const evento = scheduledFor ? 'programar' : accion;
    await logEvent(tx, id, actorId, evento, cur.estado, rule.to, scheduledFor ? `Programado para ${scheduledFor.toISOString()}${nota ? ` — ${nota}` : ''}`.slice(0, 500) : nota);
    await recordAudit({ actorId, action: `blog.${evento}`, entityType: 'blog_article', entityId: id, before: { estado: cur.estado }, after: { estado: rule.to, ...(scheduledFor ? { programadoPara: scheduledFor.toISOString() } : {}) } }, tx);
    const fresh = await tx.blogArticle.findUniqueOrThrow({ where: { id }, select: { updatedAt: true } });
    return { id, estado: rule.to, updatedAt: fresh.updatedAt.toISOString(), programadoPara: scheduledFor?.toISOString() ?? null };
  });
}

export async function deleteArticle(id: string, actorId: string) {
  return prisma.$transaction(async (tx) => {
    const cur = await tx.blogArticle.findUnique({ where: { id }, select: { estado: true, slug: true } });
    if (!cur) throw new BlogError('NOT_FOUND', 'Artículo no encontrado', 404);
    if (cur.estado === 'publicado') throw new BlogError('INVALID_TRANSITION', 'Despublica el artículo antes de eliminarlo', 409);
    await recordAudit({ actorId, action: 'blog.article_deleted', entityType: 'blog_article', entityId: id, before: { slug: cur.slug, estado: cur.estado } }, tx);
    await tx.blogArticle.delete({ where: { id } });
    return { id };
  });
}

const adminSelect = {
  id: true, slug: true, titulo: true, resumen: true, estado: true, origen: true, proveedorIa: true, autorNombre: true, imagenUrl: true,
  publishedAt: true, approvedAt: true, rejectedAt: true, motivoRechazo: true, createdAt: true, updatedAt: true,
  category: { select: { id: true, nombre: true } },
} satisfies Prisma.BlogArticleSelect;

const iso = (d: Date | null) => d?.toISOString() ?? null;

export async function listAdminArticles(q: { estado?: Estado; origen?: 'manual' | 'ia'; q?: string; page: number; pageSize: number }) {
  const where: Prisma.BlogArticleWhereInput = {
    ...(q.estado ? { estado: q.estado } : {}), ...(q.origen ? { origen: q.origen } : {}),
    ...(q.q ? { OR: [{ titulo: { contains: q.q, mode: 'insensitive' } }, { slug: { contains: q.q.toLowerCase() } }] } : {}),
  };
  const [rows, total, porEstado, programados] = await Promise.all([
    prisma.blogArticle.findMany({ where, select: adminSelect, orderBy: { updatedAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    prisma.blogArticle.count({ where }),
    prisma.blogArticle.groupBy({ by: ['estado'], _count: { _all: true } }),
    prisma.blogArticle.count({ where: { estado: 'publicado', publishedAt: { gt: new Date() } } }),
  ]);
  return {
    items: rows.map((r) => ({ ...r, programado: isScheduled(r), publishedAt: iso(r.publishedAt), approvedAt: iso(r.approvedAt), rejectedAt: iso(r.rejectedAt), createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() })),
    meta: { page: q.page, pageSize: q.pageSize, total, totalPages: Math.max(1, Math.ceil(total / q.pageSize)) },
    // «publicado» incluye los programados que aún no salen; `programado` los cuenta aparte para no confundirlos con visibles.
    conteo: { ...Object.fromEntries(porEstado.map((p) => [p.estado, p._count._all])), programado: programados },
  };
}

export async function getAdminArticle(id: string) {
  const a = await prisma.blogArticle.findUnique({ where: { id }, include: { category: { select: { id: true, nombre: true } }, events: { orderBy: { createdAt: 'desc' }, take: 100 } } });
  if (!a) throw new BlogError('NOT_FOUND', 'Artículo no encontrado', 404);
  const products = a.relatedProductIds.length ? await prisma.product.findMany({ where: { id: { in: a.relatedProductIds } }, select: { id: true, sku: true, nombre: true } }) : [];
  const actorIds = [...new Set(a.events.map((e) => e.actorId).filter((x): x is string => !!x))];
  const actors = actorIds.length ? await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, nombre: true, apellido: true } }) : [];
  const actorName = new Map(actors.map((u) => [u.id, `${u.nombre} ${u.apellido}`.trim()]));
  return {
    id: a.id, slug: a.slug, titulo: a.titulo, resumen: a.resumen, contenido: a.contenido, metaTitulo: a.metaTitulo, metaDescripcion: a.metaDescripcion,
    imagenUrl: a.imagenUrl, imagenAlt: a.imagenAlt, categoryId: a.categoryId, categoria: a.category, autorNombre: a.autorNombre, faq: z_faq(a.faq),
    relatedProductIds: a.relatedProductIds, productosRelacionados: products, estado: a.estado, origen: a.origen, proveedorIa: a.proveedorIa,
    motivoRechazo: a.motivoRechazo, programado: isScheduled(a), publishedAt: iso(a.publishedAt), approvedAt: iso(a.approvedAt), rejectedAt: iso(a.rejectedAt), unpublishedAt: iso(a.unpublishedAt),
    createdAt: a.createdAt.toISOString(), updatedAt: a.updatedAt.toISOString(),
    problemasPublicacion: publishProblems(a),
    eventos: a.events.map((e) => ({ id: e.id, accion: e.accion, deEstado: e.deEstado, aEstado: e.aEstado, nota: e.nota, actorId: e.actorId, actor: e.actorId ? (actorName.get(e.actorId) ?? 'Usuario eliminado') : null, fecha: e.createdAt.toISOString() })),
  };
}

// --------------------------------------------------------------- categorías

export async function listAdminCategories() {
  const rows = await prisma.blogCategory.findMany({ orderBy: [{ orden: 'asc' }, { nombre: 'asc' }], include: { _count: { select: { articles: true } } } });
  return rows.map((c) => ({ id: c.id, nombre: c.nombre, slug: c.slug, descripcion: c.descripcion, orden: c.orden, isActive: c.isActive, articulos: c._count.articles }));
}

export async function saveCategory(input: z.infer<typeof CategorySchema>, actorId: string, id?: string) {
  const slug = input.slug ?? slugify(input.nombre);
  try {
    const data = { nombre: input.nombre, slug, descripcion: input.descripcion ?? null, orden: input.orden, isActive: input.isActive };
    const row = id ? await prisma.blogCategory.update({ where: { id }, data }) : await prisma.blogCategory.create({ data });
    await recordAudit({ actorId, action: id ? 'blog.category_updated' : 'blog.category_created', entityType: 'blog_category', entityId: row.id, after: { slug } });
    return { id: row.id };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2002') throw new BlogError('SLUG_TAKEN', 'Ya existe una categoría con ese slug', 409);
      if (err.code === 'P2025') throw new BlogError('NOT_FOUND', 'Categoría no encontrada', 404);
    }
    throw err;
  }
}
