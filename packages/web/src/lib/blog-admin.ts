export type Estado = 'borrador' | 'en_revision' | 'aprobado' | 'rechazado' | 'publicado' | 'despublicado';

export const ESTADOS: Record<Estado, { label: string; cls: string }> = {
  borrador: { label: 'Borrador', cls: 'bg-stone-100 text-stone-700' },
  en_revision: { label: 'En revisión', cls: 'bg-amber-50 text-amber-800' },
  aprobado: { label: 'Aprobado', cls: 'bg-sky-50 text-sky-800' },
  rechazado: { label: 'Rechazado', cls: 'bg-red-50 text-red-800' },
  publicado: { label: 'Publicado', cls: 'bg-emerald-50 text-emerald-800' },
  despublicado: { label: 'Despublicado', cls: 'bg-stone-200 text-stone-700' },
};

export interface ArticleRow {
  id: string; slug: string; titulo: string; resumen: string; estado: Estado; origen: 'manual' | 'ia'; proveedorIa: string | null; autorNombre: string;
  imagenUrl: string | null; publishedAt: string | null; approvedAt: string | null; motivoRechazo: string | null; createdAt: string; updatedAt: string;
  /** Publicado con fecha futura: aún no es visible; sale solo a la hora de `publishedAt`. */
  programado: boolean;
  category: { id: string; nombre: string } | null;
}

export interface ArticleDetail {
  id: string; slug: string; titulo: string; resumen: string; contenido: string; metaTitulo: string | null; metaDescripcion: string | null;
  imagenUrl: string | null; imagenAlt: string | null; categoryId: string | null; autorNombre: string; faq: Array<{ pregunta: string; respuesta: string }>;
  relatedProductIds: string[]; productosRelacionados: Array<{ id: string; sku: string; nombre: string }>;
  estado: Estado; origen: 'manual' | 'ia'; proveedorIa: string | null; motivoRechazo: string | null; programado: boolean;
  publishedAt: string | null; approvedAt: string | null; updatedAt: string; problemasPublicacion: string[];
  eventos: Array<{ id: string; accion: string; deEstado: string | null; aEstado: string | null; nota: string | null; actorId: string | null; actor: string | null; fecha: string }>;
}

export interface BlogCategoryRow { id: string; nombre: string; slug: string; descripcion: string | null; orden: number; isActive: boolean; articulos: number }

/** Mensaje de error del API con el detalle por campo (el API responde «Datos inválidos» + details). */
export function apiErrorMessage(res: { error?: { message?: string; details?: Array<{ field?: string; message: string }> } } | undefined, fallback: string): string {
  const d = res?.error?.details;
  if (d && d.length) return d.map((x) => (x.field ? `${x.field}: ${x.message}` : x.message)).join('; ');
  return res?.error?.message || fallback;
}

export const slugifyClient = (text: string) =>
  text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);

export type Accion = 'enviar-revision' | 'aprobar' | 'rechazar' | 'publicar' | 'despublicar' | 'volver-borrador' | 'cancelar-programacion';

/** Acciones editoriales disponibles para cada estado (el API valida de nuevo; esto solo evita botones imposibles). */
export const ACCIONES: Record<Estado, Array<{ accion: Accion; label: string; primary?: boolean; danger?: boolean }>> = {
  borrador: [{ accion: 'enviar-revision', label: 'Enviar a revisión' }, { accion: 'aprobar', label: 'Aprobar', primary: true }, { accion: 'rechazar', label: 'Rechazar', danger: true }],
  en_revision: [{ accion: 'aprobar', label: 'Aprobar', primary: true }, { accion: 'rechazar', label: 'Rechazar', danger: true }],
  aprobado: [{ accion: 'publicar', label: 'Publicar', primary: true }, { accion: 'rechazar', label: 'Rechazar', danger: true }],
  rechazado: [{ accion: 'volver-borrador', label: 'Volver a borrador' }],
  publicado: [{ accion: 'despublicar', label: 'Despublicar', danger: true }],
  despublicado: [{ accion: 'publicar', label: 'Publicar de nuevo', primary: true }, { accion: 'volver-borrador', label: 'Volver a borrador' }],
};

export const ACCION_LABELS: Record<string, string> = {
  crear: 'Creado', editar: 'Editado', editar_reabre_borrador: 'Editado (vuelve a borrador)', enviar_revision: 'Enviado a revisión', aprobar: 'Aprobado', rechazar: 'Rechazado',
  publicar: 'Publicado', programar: 'Publicación programada', cancelar_programacion: 'Programación cancelada', editar_cancela_programacion: 'Editado (cancela la programación y vuelve a borrador)', despublicar: 'Despublicado', volver_borrador: 'Vuelto a borrador', generar_ia: 'Generado por IA (borrador)',
};

/** Longitudes recomendadas para buscadores. */
export const SEO_LIMITS = { titulo: 60, descripcion: 160 } as const;
export const seoHint = (len: number, max: number) => (len === 0 ? 'vacío: se usará el título/resumen' : len > max ? `${len}/${max} — demasiado largo` : `${len}/${max}`);

// ---- Programación (zona horaria del negocio: Colombia, UTC−5 sin horario de verano) ----
export const BOGOTA_TZ = 'America/Bogota';
/** «15 dic 2026, 8:30 a. m.» en hora de Colombia, sin depender de la zona del navegador. */
export const formatBogota = (iso: string) => new Intl.DateTimeFormat('es-CO', { timeZone: BOGOTA_TZ, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
/** Valor mínimo del selector `datetime-local` (ahora + 5 min, en hora de Colombia). */
export function minScheduleLocal(now = new Date()): string {
  const d = new Date(now.getTime() + 5 * 60_000 - 5 * 3_600_000); // «reloj de pared» de Bogotá expresado en UTC
  return d.toISOString().slice(0, 16);
}
