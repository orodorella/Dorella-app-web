import { z } from 'zod';

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Imagen: solo Supabase Storage (CSP/next.config) o una ruta propia /images/...; nunca http ni hosts arbitrarios. */
export function isAllowedImageUrl(value: string): boolean {
  if (/^\/images\/[A-Za-z0-9._\-/]+$/.test(value) && !value.includes('..')) return true;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && /(^|\.)supabase\.co$/i.test(u.hostname) && !u.username && !u.password;
  } catch {
    return false;
  }
}

const imageUrl = z.string().trim().max(500).refine(isAllowedImageUrl, 'La imagen debe estar en Supabase Storage (https) o en /images/');
const uuid = z.string().uuid();

export const FaqItemSchema = z.object({
  pregunta: z.string().trim().min(5).max(200),
  respuesta: z.string().trim().min(10).max(1000),
});

const articleFields = {
  titulo: z.string().trim().min(3).max(200),
  slug: z.string().trim().toLowerCase().max(120).regex(SLUG_RE, 'Solo minúsculas, números y guiones'),
  resumen: z.string().trim().max(400),
  contenido: z.string().max(60_000),
  metaTitulo: z.string().trim().max(70).nullish(),
  metaDescripcion: z.string().trim().max(170).nullish(),
  imagenUrl: imageUrl.nullish(),
  imagenAlt: z.string().trim().max(200).nullish(),
  categoryId: uuid.nullish(),
  autorNombre: z.string().trim().min(2).max(120),
  faq: z.array(FaqItemSchema).max(10),
  relatedProductIds: z.array(uuid).max(6),
};

export const CreateArticleSchema = z.object({
  titulo: articleFields.titulo,
  slug: articleFields.slug.optional(),
  resumen: articleFields.resumen.default(''),
  contenido: articleFields.contenido.default(''),
  metaTitulo: articleFields.metaTitulo,
  metaDescripcion: articleFields.metaDescripcion,
  imagenUrl: articleFields.imagenUrl,
  imagenAlt: articleFields.imagenAlt,
  categoryId: articleFields.categoryId,
  autorNombre: articleFields.autorNombre.optional(),
  faq: articleFields.faq.default([]),
  relatedProductIds: articleFields.relatedProductIds.default([]),
});

export const UpdateArticleSchema = z.object({
  expectedUpdatedAt: z.string().datetime().optional(),
  titulo: articleFields.titulo.optional(),
  slug: articleFields.slug.optional(),
  resumen: articleFields.resumen.optional(),
  contenido: articleFields.contenido.optional(),
  metaTitulo: articleFields.metaTitulo,
  metaDescripcion: articleFields.metaDescripcion,
  imagenUrl: articleFields.imagenUrl,
  imagenAlt: articleFields.imagenAlt,
  categoryId: articleFields.categoryId,
  autorNombre: articleFields.autorNombre.optional(),
  faq: articleFields.faq.optional(),
  relatedProductIds: articleFields.relatedProductIds.optional(),
});

// expectedUpdatedAt: la versión que la persona vio. Aprobar exige que el contenido no haya cambiado desde entonces.
const expected = z.string().datetime().optional();
export const TransitionSchema = z.object({ nota: z.string().trim().max(500).nullish(), expectedUpdatedAt: expected, programarPara: z.string().trim().min(10).max(40).optional() });
export const RejectSchema = z.object({ motivo: z.string().trim().min(3, 'El motivo es obligatorio').max(500), expectedUpdatedAt: expected });

export const ArticleListQuerySchema = z.object({
  estado: z.enum(['borrador', 'en_revision', 'aprobado', 'rechazado', 'publicado', 'despublicado']).optional(),
  origen: z.enum(['manual', 'ia']).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const PublicListQuerySchema = z.object({
  categoria: z.string().trim().toLowerCase().max(120).regex(SLUG_RE).optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
  pageSize: z.coerce.number().int().min(1).max(24).default(9),
});

export const CategorySchema = z.object({
  nombre: z.string().trim().min(2).max(120),
  slug: articleFields.slug.optional(),
  descripcion: z.string().trim().max(400).nullish(),
  orden: z.number().int().min(0).max(1000).default(0),
  isActive: z.boolean().default(true),
});

export const TopicSchema = z.object({
  tema: z.string().trim().min(5).max(200),
  palabrasClave: z.array(z.string().trim().min(2).max(60)).max(15).default([]),
  instrucciones: z.string().trim().max(1000).nullish(),
  categoryId: uuid.nullish(),
  isActive: z.boolean().default(true),
});

export const GenerationSettingsSchema = z.object({
  enabled: z.boolean(),
  frecuenciaHoras: z.number().int().min(1).max(24 * 30),
  maxPorEjecucion: z.number().int().min(1).max(5),
  maxPorDia: z.number().int().min(1).max(20),
  maxPorMes: z.number().int().min(1).max(200),
  proveedor: z.enum(['simulado', 'anthropic']),
});
export type GenerationSettings = z.infer<typeof GenerationSettingsSchema>;
