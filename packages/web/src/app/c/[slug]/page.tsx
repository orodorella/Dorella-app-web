import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { serverFetch } from '@/lib/api-client';
import type { PublicCatalog } from '@/lib/catalogos';
import CatalogoPublico from './CatalogoPublicoClient';

interface Props { params: Promise<{ slug: string }> }

// Catálogos personalizados: enlace compartido, no para buscadores. Sin caché: desactivar o ocultar surte efecto de inmediato.
export const dynamic = 'force-dynamic';

const load = cache(async function load(slug: string) {
  const res = await serverFetch<PublicCatalog>(`/api/catalogos/p/${encodeURIComponent(slug)}`, { cache: 'no-store' });
  return res.success ? res.data : null;
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const data = await load(slug);
  // Sin catálogo: metadatos neutros y noindex. El 404 lo da la PÁGINA (notFound() en generateMetadata emitía un 200).
  if (!data) return { title: 'Catálogo no encontrado', robots: { index: false, follow: false } };
  const nombre = data.configuracion.negocio || data.nombre;
  return { title: nombre, description: `Catálogo de ${nombre}`, robots: { index: false, follow: false } };
}

export default async function CatalogoPublicoPage({ params }: Props) {
  const { slug } = await params;
  const data = await load(slug);
  if (!data) notFound();
  return <CatalogoPublico catalogo={data} slug={slug} />;
}
