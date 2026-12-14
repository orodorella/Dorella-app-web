import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { serverFetchChecked, serverProxyHeaders } from '@/lib/server-api';
import type { PublicCatalog } from '@/lib/catalogos';
import ProductoPublico from './ProductoPublicoClient';
import TiendaApp from '@/components/catalogos/tienda/TiendaApp';

interface Props { params: Promise<{ slug: string; productId: string }> }
export const dynamic = 'force-dynamic';

// Una sola consulta al API por visita: la ficha sale del mismo catálogo (misma lista blanca, misma visibilidad y mismos precios
// que la lista). Antes eran dos consultas encadenadas (producto y luego catálogo) y cada una repetía el trabajo de la base.
const load = cache(async function load(slug: string, productId: string) {
  const res = await serverFetchChecked<PublicCatalog>(`/api/catalogos/p/${encodeURIComponent(slug)}`, { cache: 'no-store', headers: await serverProxyHeaders() });
  if (!res.success) return null;
  const producto = res.data.productos.find((p) => p.id === productId);
  return producto ? { catalogo: res.data, producto } : null;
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
  if (data.catalogo.configuracion.plantilla === 'tienda') return <TiendaApp catalogo={data.catalogo} slug={slug} initialProductId={productId} />;
  return <ProductoPublico slug={slug} catalogo={{ nombre: data.catalogo.nombre, configuracion: data.catalogo.configuracion }} producto={data.producto} />;
}
