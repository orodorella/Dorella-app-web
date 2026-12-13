'use client';

import type { PublicCatalog } from '@/lib/catalogos';
import ClasicoTemplate from '@/components/catalogos/public/ClasicoTemplate';
import EditorialTemplate from '@/components/catalogos/public/EditorialTemplate';
import MinimalTemplate from '@/components/catalogos/public/MinimalTemplate';
import TiendaApp from '@/components/catalogos/tienda/TiendaApp';

export default function CatalogoPublico({ catalogo, slug }: { catalogo: PublicCatalog; slug: string }) {
  switch (catalogo.configuracion.plantilla) {
    case 'editorial': return <EditorialTemplate catalogo={catalogo} slug={slug} />;
    case 'tienda': return <TiendaApp catalogo={catalogo} slug={slug} />;
    case 'minimal': return <MinimalTemplate catalogo={catalogo} slug={slug} />;
    default: return <ClasicoTemplate catalogo={catalogo} slug={slug} />;
  }
}
