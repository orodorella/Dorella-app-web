import { z } from 'zod';
import { FIXED_MAX, PERCENT_MAX, PERCENT_MIN } from '../services/catalog-pricing.js';

export const TEMPLATES = ['clasico', 'editorial', 'minimal', 'tienda'] as const;
export const BUTTON_STYLES = ['redondeado', 'recto', 'pildora'] as const;

/** WhatsApp de contacto: solo dígitos; un celular colombiano de 10 dígitos recibe el prefijo 57. */
export function normalizeWhatsapp(value: string): string | null {
  const digits = value.replace(/\D/g, '');
  const full = /^3\d{9}$/.test(digits) ? `57${digits}` : digits;
  return /^\d{11,15}$/.test(full) ? full : null;
}

const whatsapp = z.string().trim().transform((v, ctx) => {
  const n = normalizeWhatsapp(v);
  if (!n) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'WhatsApp inválido (ej. 3001234567)' });
  return n ?? '';
});

/** El logo solo se establece subiéndolo (POST /:id/logo); por PUT únicamente se puede quitar. */
const logoUrl = z.null();

/** Texto opcional de la tienda web: vacío = se quita. */
const optText = (max: number) => z.string().trim().max(max).transform((v) => v || null);
/** Usuario de red social: letras, números, punto, guion bajo y guion (también se acepta con @ o como URL del propio dominio, que se reduce al usuario). */
const handle = (hosts: string[]) => z.string().trim().max(120).transform((v, ctx) => {
  if (!v) return null;
  let h = v.replace(/^@/, '');
  const m = h.match(/^(?:https?:\/\/)?(?:www\.)?([a-z0-9.-]+)\/(?:@)?([A-Za-z0-9._-]+)\/?(?:\?.*)?$/i);
  if (m) { if (!hosts.includes(m[1].toLowerCase())) { ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Usuario o enlace de red social inválido' }); return ''; } h = m[2]; }
  if (!/^[A-Za-z0-9._-]{1,60}$/.test(h)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Usuario o enlace de red social inválido' });
  return h;
});

/** Opciones propias del diseño «Tienda web». Todas opcionales: la tienda funciona con los valores por defecto. */
const tiendaFields = {
  bienvenida: optText(280).optional(),
  eslogan: optText(120).optional(),
  texto_comercial: optText(600).optional(),
  estilo_botones: z.enum(BUTTON_STYLES).optional(),
  instagram: handle(['instagram.com']).optional(),
  facebook: handle(['facebook.com', 'fb.com']).optional(),
  tiktok: handle(['tiktok.com']).optional(),
  ciudad: optText(100).optional(),
  destacados: z.array(z.string().uuid()).max(12).optional(),
  /** Como el logo: solo se establece subiéndolo (POST /:id/banner); por PUT únicamente se puede quitar. */
  banner_url: z.null().optional(),
};

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color hex inválido');

export const CreateCatalogoSchema = z.object({
  nombre: z.string().trim().min(1, 'El nombre es requerido').max(255),
  configuracion: z.object({
    negocio: z.string().trim().min(1).max(255),
    whatsapp,
    color_principal: color.default('#5B0E16'),
    color_secundario: color.default('#C9A84C'),
    plantilla: z.enum(TEMPLATES).default('clasico'),
    mostrar_precios: z.boolean().default(true),
  }),
  includeAllProducts: z.boolean().optional().default(false),
  productIds: z.array(z.string().uuid()).max(2000).optional().default([]),
  /** Solo lo respeta la ruta de administración: asigna el catálogo a otro usuario. */
  ownerId: z.string().uuid().optional(),
});

export const UpdateCatalogoSchema = z.object({
  nombre: z.string().trim().min(1).max(255).optional(),
  configuracion: z.object({
    negocio: z.string().trim().min(1).max(255).optional(),
    logo_url: logoUrl.optional(),
    color_principal: color.optional(),
    color_secundario: color.optional(),
    plantilla: z.enum(TEMPLATES).optional(),
    whatsapp: whatsapp.optional(),
    mostrar_precios: z.boolean().optional(),
    ...tiendaFields,
  }).optional(),
});

export const AddProductosSchema = z.object({
  productos: z.array(z.object({ productId: z.string().uuid() })).min(1, 'Debe incluir al menos un producto').max(2000),
});

export const ReorderSchema = z.object({
  orden: z.array(z.object({
    productId: z.string().uuid(),
    orden: z.number().int().min(0),
  })).max(2000),
});

export const VisibilitySchema = z.object({ visible: z.boolean() });

export const PriceRulesSchema = z.object({
  reglas: z.array(z.object({
    alcance: z.enum(['catalogo', 'categoria', 'producto']),
    refId: z.string().uuid().optional(),
    tipo: z.enum(['porcentaje', 'fijo']),
    valor: z.number().finite(),
  }).superRefine((r, ctx) => {
    if (r.alcance !== 'catalogo' && !r.refId) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['refId'], message: 'Falta la referencia de la regla' });
    if (r.tipo === 'porcentaje' && (r.valor < PERCENT_MIN || r.valor > PERCENT_MAX)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['valor'], message: `El porcentaje debe estar entre ${PERCENT_MIN} y ${PERCENT_MAX}` });
    if (r.tipo === 'fijo' && (r.valor <= 0 || r.valor > FIXED_MAX)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['valor'], message: 'El valor fijo debe ser mayor que 0' });
    if (Math.round(r.valor * 100) !== r.valor * 100 && Math.abs(Math.round(r.valor * 100) - r.valor * 100) > 1e-6) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['valor'], message: 'Máximo 2 decimales' });
  })).max(5000),
});

export const CatalogProductQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  search: z.string().trim().optional(),
  categoryId: z.string().uuid().optional(),
});
