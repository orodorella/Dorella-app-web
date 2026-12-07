import type { MetadataRoute } from 'next';
import { serverFetch } from '@/lib/api-client';
import { absoluteUrl } from '@/lib/seo';

export const revalidate = 600;

interface Product { id: string }
interface Category { slug: string }
interface BlogSlug { slug: string; updatedAt: string }

/** El API recorta pageSize a 100: se recorre página a página hasta totalPages (tope defensivo de 60 páginas). */
async function allProductIds(): Promise<string[]> {
  const ids: string[] = [];
  for (let page = 1; page <= 60; page++) {
    const res = await serverFetch<Product[]>(`/api/products?page=${page}&pageSize=100`).catch(() => null);
    if (!res?.success || res.data.length === 0) break;
    ids.push(...res.data.map((p) => p.id));
    if (page >= (res.meta?.totalPages ?? (res.data.length < 100 ? page : page + 1))) break;
  }
  return ids;
}

/**
 * Solo URLs públicas e indexables (canónicas, sobre el dominio configurado). Excluye login, registro, áreas privadas,
 * catálogos personalizados (/c/…) y todo borrador: el API solo devuelve artículos `publicado`.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const entries: MetadataRoute.Sitemap = [
    { url: absoluteUrl('/'), changeFrequency: 'daily', priority: 1 },
    { url: absoluteUrl('/catalogo'), changeFrequency: 'daily', priority: 0.9 },
    { url: absoluteUrl('/blog'), changeFrequency: 'weekly', priority: 0.7 },
    { url: absoluteUrl('/catalogo-sin-marca'), changeFrequency: 'monthly', priority: 0.4 },
  ];

  const [products, categories, blog] = await Promise.all([
    allProductIds(),
    serverFetch<Category[]>('/api/categories').catch(() => null),
    serverFetch<BlogSlug[]>('/api/blog/slugs').catch(() => null),
  ]);

  if (categories?.success) for (const c of categories.data) entries.push({ url: absoluteUrl(`/catalogo?categoria=${c.slug}`), changeFrequency: 'weekly', priority: 0.8 });
  for (const id of products) entries.push({ url: absoluteUrl(`/producto/${id}`), changeFrequency: 'weekly', priority: 0.7 });
  if (blog?.success) for (const a of blog.data) entries.push({ url: absoluteUrl(`/blog/${a.slug}`), lastModified: new Date(a.updatedAt), changeFrequency: 'monthly', priority: 0.6 });

  return entries;
}
