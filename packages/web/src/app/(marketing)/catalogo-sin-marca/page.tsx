import type { Metadata } from 'next';
import Link from 'next/link';
import CatalogoSinMarcaClient from './CatalogoSinMarcaClient';
import { pageMetadata } from '@/lib/seo';

export const metadata: Metadata = pageMetadata({
  title: 'Catálogo sin marca',
  description: 'Genera catálogos profesionales sin marca D\'orella para compartir con tus clientes.',
  path: '/catalogo-sin-marca',
});

export default function CatalogoSinMarcaPage() {
  return <CatalogoSinMarcaClient />;
}
