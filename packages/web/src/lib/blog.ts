import { serverFetch } from '@/lib/api-client';

export interface BlogCard {
  slug: string; titulo: string; resumen: string; imagenUrl: string | null; imagenAlt: string | null; autor: string;
  publishedAt: string; updatedAt: string; categoria: { nombre: string; slug: string } | null;
}
export interface BlogArticle extends BlogCard {
  contenido: string; metaTitulo: string | null; metaDescripcion: string | null; faq: Array<{ pregunta: string; respuesta: string }>; lecturaMin: number;
  productosRelacionados: Array<{ id: string; nombre: string; precio: number; imagen: string | null; categoria: { slug: string; nombre: string } }>;
  articulosRelacionados: BlogCard[];
}
export interface BlogMeta { page: number; pageSize: number; total: number; totalPages: number }
export interface BlogCategory { nombre: string; slug: string; descripcion: string | null; articulos: number }

export const BLOG_PAGE_SIZE = 9;

export type Fetched<T> = { ok: true; data: T } | { ok: false; notFound: boolean };

/** Distingue «no existe» (404 → notFound) de «el API falló» (se muestra error, no se des-indexa la página). */
export async function fetchBlog<T>(path: string, revalidate = 60): Promise<Fetched<T> & { meta?: BlogMeta }> {
  try {
    // revalidate 0 = sin caché de datos: lo que se despublica desaparece al instante (no hay ventana ISR).
    const res = await serverFetch<T>(path, (revalidate === 0 ? { cache: 'no-store' } : { next: { revalidate } }) as RequestInit);
    if (res.success) return { ok: true, data: res.data, meta: res.meta as BlogMeta | undefined };
    return { ok: false, notFound: res.error?.code === 'NOT_FOUND' };
  } catch {
    return { ok: false, notFound: false };
  }
}

export const formatBlogDate = (iso: string) => new Date(iso).toLocaleDateString('es-CO', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Bogota' });
