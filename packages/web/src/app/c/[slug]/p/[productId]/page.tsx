import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { serverFetch } from '@/lib/api-client';
import type { PublicCatalog, PublicProduct } from '@/lib/catalogos';
import ProductoPublico from './ProductoPublicoClient';
import TiendaProducto from '@/components/catalogos/tienda/TiendaProducto';

interface Props { params: Promise<{ slug: string; productId: string }> }
export const dynamic = 'force-dynamic';

type Data = { catalogo: Pick<PublicCatalog, 'nombre' | 'configuracion'>; producto: PublicProduct };

const load = cache(async function load(slug: string, productId: string) {
  const res = await serverFetch<Data>(`/api/catalogos/p/${encodeURIComponent(slug)}/productos/${encodeURIComponent(productId)}`, { cache: 'no-store' });
  return res.success ? res.data : null;
});

const loadCatalogo = cache(async function loadCatalogo(slug: string) {
  const res = await serverFetch<PublicCatalog>(`/api/catalogos/p/${encodeURIComponent(slug)}`, { cache: 'no-store' });
  return res.success ? res.data : null;
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug, productId } = await params;
  const data = await load(slug, productId);
  // Sin producto: metadatos neutros y noindex. El 404 lo da la PÁGINA (notFound() en generateMetadata emitía un 200).
  if (!data) return { title: 'Producto no encontrado', robots: { index: false, follow: false } };
  return { title: `${data.producto.nombre} · ${data.catalogo.configuracion.negocio}`, robots: { index: false, follow: false } };
}

export default async function ProductoPublicoPage({ params }: Props) {
  const { slug, productId } = await params;
  const data = await load(slug, productId);
  if (!data) notFound();
  // Tienda web: la ficha vive dentro de la tienda (menú de categorías, relacionados), así que necesita el catálogo completo.
  if (data.catalogo.configuracion.plantilla === 'tienda') {
    const completo = await loadCatalogo(slug);
    const producto = completo?.productos.find((p) => p.id === data.producto.id);
    if (completo && producto) return <TiendaProducto catalogo={completo} slug={slug} producto={producto} />;
  }
  return <ProductoPublico slug={slug} catalogo={data.catalogo} producto={data.producto} />;
}
