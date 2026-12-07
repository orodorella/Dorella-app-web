import { serverFetch } from '@/lib/api-client';
import { SITE_DESCRIPTION, SITE_NAME, absoluteUrl } from '@/lib/seo';

export const revalidate = 600;

interface Card { slug: string; titulo: string; resumen: string }

/**
 * Resumen en texto plano del sitio para sistemas de búsqueda y respuesta con IA (convención llms.txt). Solo describe
 * contenido público real: sin precios por nivel, costos, inventario ni afirmaciones comerciales no verificables.
 */
export async function GET() {
  let articles: Card[] = [];
  try {
    const res = await serverFetch<Card[]>('/api/blog/articulos?pageSize=10');
    if (res.success) articles = res.data;
  } catch { /* sin artículos: el archivo sigue siendo válido */ }

  const lines = [
    `# ${SITE_NAME}`,
    '',
    `> ${SITE_DESCRIPTION}`,
    '',
    '## Secciones principales',
    `- [Catálogo](${absoluteUrl('/catalogo')}): joyas disponibles con precio público al detal.`,
    `- [Blog](${absoluteUrl('/blog')}): guías y consejos escritos y revisados por el equipo.`,
    '',
    '## Datos de la marca',
    `- Nombre: ${SITE_NAME}`,
    '- Qué vende: joyería en oro laminado 18k (30 micras de grosor), al detal y por mayor.',
    '- País: Colombia (Cali).',
    '',
    ...(articles.length ? ['## Artículos recientes', ...articles.map((a) => `- [${a.titulo}](${absoluteUrl(`/blog/${a.slug}`)}): ${a.resumen}`), ''] : []),
  ];
  return new Response(lines.join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
}
