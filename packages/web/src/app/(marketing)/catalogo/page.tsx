import type { Metadata } from 'next';
import { serverFetch } from '@/lib/api-client';
import { getAccessToken } from '@/lib/server-auth';
import { serverFetchChecked, serverProxyHeaders } from '@/lib/server-api';
import CatalogoClient from '@/components/catalogo/CatalogoClient';
import { isCatalogoSort, type CatalogoSort } from '@/lib/catalogo-sort';
import { mockCategories } from '@/mocks/categories';
import { breadcrumbJsonLd, itemListJsonLd, pageMetadata } from '@/lib/seo';
import JsonLd from '@/components/seo/JsonLd';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Canonical: la categoría y la página identifican contenido distinto y se conservan; búsqueda, orden y filtros de
 * disponibilidad NO (son vistas del mismo listado) y se excluyen de la URL canónica para evitar duplicados.
 */
export async function generateMetadata({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }): Promise<Metadata> {
  const sp = searchParams ? await searchParams : {};
  const cat = typeof sp.categoria === 'string' && SLUG_RE.test(sp.categoria) && sp.categoria.length <= 120 ? sp.categoria : '';
  const p = typeof sp.page === 'string' ? Number.parseInt(sp.page, 10) : 1;
  const page = Number.isInteger(p) && p > 1 && p <= 500 ? p : 1;
  let nombre = '';
  let unknownCategory = false;
  if (cat) {
    try {
      const res = await serverFetch<Category[]>('/api/categories', { headers: await serverProxyHeaders() });
      if (res.success) { nombre = res.data.find((c) => c.slug === cat)?.nombre ?? ''; unknownCategory = !nombre; }
    } catch { /* sin nombre: título genérico (un fallo del API no des-indexa) */ }
  }
  const q = new URLSearchParams();
  if (cat) q.set('categoria', cat);
  if (page > 1) q.set('page', String(page));
  const base = nombre ? `${nombre} en oro laminado 18k` : 'Catálogo de joyería en oro laminado 18k';
  const meta = pageMetadata({
    title: page > 1 ? `${base} (página ${page})` : base,
    description: nombre
      ? `Explora ${nombre.toLowerCase()} en oro laminado 18k de D'orella. Venta al detal y por mayor en Colombia.`
      : 'Explora nuestro catálogo completo de joyería en oro laminado 18k. Aretes, cadenas, dijes, pulseras y más, al detal y por mayor.',
    path: `/catalogo${q.toString() ? `?${q}` : ''}`,
  });
  // Búsqueda/orden/disponibilidad no entran en la canonical (apuntan al listado base): una sola señal, sin noindex contradictorio.
  // Solo una categoría que NO existe (comprobado con el API) se marca noindex.
  return unknownCategory ? { ...meta, robots: { index: false, follow: true } } : meta;
}

export const revalidate = 60;

interface Product {
  id: string;
  sku: string;
  nombre: string;
  precio: number;
  precioOriginal?: number;
  imagenes: string[];
  material: string;
  stock: number;
  isFeatured: boolean;
  tags: string[];
  categoria: { id: string; nombre: string; slug: string };
}

interface Category {
  id: string;
  nombre: string;
  slug: string;
}

interface CatalogoPageProps {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
}

export default async function CatalogoPage({ searchParams }: CatalogoPageProps) {
  let products: Product[] = [];
  let categories: Category[] = [];
  let meta: PaginationMeta = { page: 1, pageSize: 16, total: 0 };
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const pageParam = typeof resolvedSearchParams.page === 'string' ? Number.parseInt(resolvedSearchParams.page, 10) : 1;
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;
  const categoriaParam = resolvedSearchParams?.categoria;
  const initialCategorySlug = typeof categoriaParam === 'string' ? categoriaParam : '';
  const searchParam = resolvedSearchParams?.search;
  const initialSearch = typeof searchParam === 'string' ? searchParam : '';
  const soloDisponibles = resolvedSearchParams?.soloDisponibles === 'true';
  const sortParam = resolvedSearchParams?.sort;
  // Un `sort` inventado en la URL no debe reventar la página: cae en el orden por defecto.
  const initialSort: CatalogoSort = isCatalogoSort(sortParam)
    ? sortParam
    : 'destacados';

  const productParams = new URLSearchParams({
    page: String(page),
    pageSize: '16',
  });
  if (initialCategorySlug) productParams.set('categoria', initialCategorySlug);
  if (initialSearch) productParams.set('search', initialSearch);
  if (soloDisponibles) productParams.set('soloDisponibles', 'true');
  if (initialSort !== 'destacados') productParams.set('sort', initialSort);

  // Un fallo de la API (429, 5xx, red caída) NO es «catálogo vacío»: serverFetchChecked lo lanza y la página responde con error
  // (el rastreador reintenta y no indexa una página sin productos). Un catálogo realmente vacío llega como éxito con [].
  const accessToken = await getAccessToken().catch(() => undefined);
  const proxy = await serverProxyHeaders();
  const [pRes, cRes] = await Promise.all([
    serverFetchChecked<Product[]>(`/api/products?${productParams.toString()}`, { accessToken, headers: proxy }),
    serverFetch<Category[]>('/api/categories', { headers: proxy }).catch(() => null), // sin categorías: se conserva el respaldo de siempre
  ]);
  if (pRes.success) {
    products = pRes.data;
    meta = pRes.meta ?? { page, pageSize: 16, total: pRes.data.length };
  }
  if (cRes?.success) categories = cRes.data;

  if (categories.length === 0) {
    categories = mockCategories;
  }

  const mapped = products.map((p) => ({
    id: p.id,
    ref: p.sku,
    nombre: p.nombre,
    precio: p.precio,
    precioPublico: p.precioOriginal ?? p.precio,
    imagen: p.imagenes?.[0] || null,
    material: p.material ?? '',
    stock: p.stock,
    categoria: p.categoria?.nombre || '',
    categoriaSlug: p.categoria?.slug || '',
  }));

  return (
    <>
      <JsonLd data={breadcrumbJsonLd([{ name: 'Inicio', path: '/' }, { name: 'Catálogo', path: '/catalogo' }])} />
      {products.length > 0 ? <JsonLd data={itemListJsonLd(products.map((p) => ({ name: p.nombre, path: `/producto/${p.id}` })), (meta.page - 1) * meta.pageSize + 1)} /> : null}
      <CatalogoClient
        initialProducts={mapped}
        categories={categories}
        initialCategorySlug={initialCategorySlug}
        initialSearch={initialSearch}
        initialSort={initialSort}
        meta={meta}
      />
    </>
  );
}
