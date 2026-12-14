import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { serverFetch } from '@/lib/api-client';
import { serverProxyHeaders } from '@/lib/server-api';
import { getAccessToken } from '@/lib/server-auth';
import ProductClient from '@/components/catalogo/ProductClient';
import { mockProducts } from '@/mocks/products';
import JsonLd from '@/components/seo/JsonLd';
import { absoluteUrl, breadcrumbJsonLd, pageMetadata, siteUrl, truncate } from '@/lib/seo';

export const revalidate = 60;

interface Product {
  id: string;
  sku: string;
  nombre: string;
  descripcion: string | null;
  precio: number;
  precioOriginal?: number;
  imagenes: string[];
  material: string | null;
  stock: number;
  categoria: { id: string; nombre: string; slug: string };
}

interface Props {
  params: Promise<{ id: string }>;
}

type Lookup = { kind: 'ok'; product: Product } | { kind: 'missing' } | { kind: 'error' };

/**
 * Distingue «no existe» (404 real) de «el API falló» (caída, timeout, limitador): un fallo temporal NUNCA debe
 * des-indexar productos reales. Con sesión vencida/ inválida se reintenta como visitante anónimo.
 */
async function lookupProduct(id: string, accessToken?: string): Promise<Lookup> {
  try {
    const res = await serverFetch<Product>(`/api/products/${id}`, { accessToken, headers: await serverProxyHeaders() });
    if (res.success) return { kind: 'ok', product: res.data };
    if (res.error?.code === 'NOT_FOUND') return { kind: 'missing' };
    if (accessToken) return lookupProduct(id);
    return { kind: 'error' };
  } catch {
    return { kind: 'error' };
  }
}

// Los productos de muestra solo existen en desarrollo: en producción jamás se sirven datos ficticios (ni su JSON-LD).
const mockFor = (id: string) => (process.env.NODE_ENV === 'production' ? null : (mockProducts.find((item) => item.id === id) ?? null));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const found = await lookupProduct(id);
  const product = found.kind === 'ok' ? found.product : mockFor(id);
  if (!product) {
    // Fallo del API: título neutro y SIN noindex (se reintentará en el siguiente rastreo). Solo «no existe» se des-indexa.
    return found.kind === 'error' ? { title: 'Producto' } : { title: 'Producto no encontrado', robots: { index: false, follow: false } };
  }
  const description = truncate(product.descripcion || `${product.nombre} en oro laminado 18k de D'orella. Venta al detal y por mayor en Colombia.`, 160);
  return pageMetadata({ title: product.nombre, description, path: `/producto/${product.id}`, image: product.imagenes?.[0] ?? null, imageAlt: product.nombre });
}

export default async function ProductoPage({ params }: Props) {
  const { id } = await params;
  let accessToken: string | undefined;
  try { accessToken = await getAccessToken(); } catch { accessToken = undefined; }
  const found = await lookupProduct(id, accessToken);
  const productData: Product | null = found.kind === 'ok' ? found.product : mockFor(id);
  if (!productData) {
    if (found.kind === 'missing') notFound();
    throw new Error('No se pudo cargar el producto'); // 5xx: el rastreador reintenta, no des-indexa
  }

  const p = productData;
  const product = {
    id: p.id,
    ref: p.sku,
    nombre: p.nombre,
    descripcion: p.descripcion,
    precio: p.precio,
    precioPublico: p.precioOriginal ?? p.precio,
    imagen: p.imagenes?.[0] || null,
    imagenes: p.imagenes || [],
    material: p.material,
    stock: p.stock,
    categoria: p.categoria?.nombre || '',
    categoriaSlug: p.categoria?.slug || '',
  };

  let relacionados: typeof product[] = [];
  try {
    const relRes = await serverFetch<Product[]>(`/api/products?categoria=${product.categoriaSlug}&pageSize=5`, { accessToken, headers: await serverProxyHeaders() });
    if (relRes.success) {
      relacionados = relRes.data
        .filter((r) => r.id !== product.id)
        .slice(0, 4)
        .map((r) => ({
          id: r.id, ref: r.sku, nombre: r.nombre, descripcion: r.descripcion,
          precio: r.precio, precioPublico: r.precioOriginal ?? r.precio, imagen: r.imagenes?.[0] || null,
          imagenes: r.imagenes || [], material: r.material, stock: r.stock,
          categoria: r.categoria?.nombre || '', categoriaSlug: r.categoria?.slug || '',
        }));
    }
  } catch { /* ignore */ }

  if (relacionados.length === 0) {
    relacionados = mockProducts
      .filter((item) => item.id !== product.id && item.categoria.slug === product.categoriaSlug)
      .slice(0, 4)
      .map((item) => ({
        id: item.id,
        ref: item.sku,
        nombre: item.nombre,
        descripcion: item.descripcion,
        precio: item.precio,
        precioPublico: item.precio,
        imagen: item.imagenes?.[0] || null,
        imagenes: item.imagenes || [],
        material: item.material,
        stock: item.stock,
        categoria: item.categoria?.nombre || '',
        categoriaSlug: item.categoria?.slug || '',
      }));
  }

  // Datos estructurados: SOLO precio público (detal) y disponibilidad sí/no; nunca costo, stock numérico ni precios por nivel.
  const url = absoluteUrl(`/producto/${product.id}`);
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': `${url}#product`,
    name: product.nombre,
    sku: product.ref,
    ...(product.descripcion ? { description: truncate(product.descripcion, 500) } : {}),
    ...(product.imagenes.length ? { image: product.imagenes.slice(0, 4).map((i) => (i.startsWith('http') ? i : absoluteUrl(i))) } : {}),
    ...(product.material ? { material: product.material } : {}),
    ...(product.categoria ? { category: product.categoria } : {}),
    brand: { '@type': 'Brand', name: "D'orella" },
    offers: {
      '@type': 'Offer', url, priceCurrency: 'COP', price: product.precioPublico,
      availability: product.stock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      itemCondition: 'https://schema.org/NewCondition',
      seller: { '@id': `${siteUrl()}/#organization` },
    },
  };
  const crumbs = [{ name: 'Inicio', path: '/' }, { name: 'Catálogo', path: '/catalogo' }, ...(product.categoria ? [{ name: product.categoria, path: `/catalogo?categoria=${product.categoriaSlug}` }] : []), { name: product.nombre, path: `/producto/${product.id}` }];

  return (
    <>
      <JsonLd data={jsonLd} />
      <JsonLd data={breadcrumbJsonLd(crumbs)} />
      <ProductClient product={product} relacionados={relacionados} />
    </>
  );
}
