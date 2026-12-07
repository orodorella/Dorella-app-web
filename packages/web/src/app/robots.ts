import type { MetadataRoute } from 'next';
import { PRIVATE_PATHS, absoluteUrl, siteUrl } from '@/lib/seo';

/**
 * Rastreo permitido en el sitio público; áreas privadas excluidas. No se bloquean de forma específica los rastreadores
 * de buscadores con IA: el contenido público está pensado para ser citado. (robots.txt no es un control de seguridad:
 * la protección real está en la autenticación y en las cabeceras X-Robots-Tag.)
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: [...PRIVATE_PATHS] }],
    sitemap: absoluteUrl('/sitemap.xml'),
    host: siteUrl(),
  };
}
