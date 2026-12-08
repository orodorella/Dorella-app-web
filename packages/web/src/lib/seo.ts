import type { Metadata } from 'next';

/**
 * Configuración SEO CENTRAL. El dominio canónico sale de NEXT_PUBLIC_SITE_URL (sin barra final); si no está definida
 * se usa el dominio del negocio. Cambiar de dominio es solo cambiar esa variable: aquí no se redirige nada ni se toca
 * ningún servicio. (La documentación de despliegue aún menciona www.dorella.co: decisión pendiente del negocio.)
 */
export const DEFAULT_SITE_URL = 'https://dorellajoyeria.com';
export const SITE_NAME = "D'orella";
export const SITE_DESCRIPTION = "Joyería en oro laminado 18k (30 micras de grosor) en Colombia. Venta al detal y por mayor: aretes, cadenas, dijes, pulseras y más.";
export const DEFAULT_OG_IMAGE = '/images/hero-jewelry.png';

export function siteUrl(raw: string | undefined = process.env.NEXT_PUBLIC_SITE_URL): string {
  const value = (raw ?? '').trim();
  try {
    const u = new URL(value);
    if (u.protocol === 'http:' || u.protocol === 'https:') return `${u.origin}`;
  } catch { /* usar el valor por defecto */ }
  return DEFAULT_SITE_URL;
}

/** URL absoluta canónica de una ruta del sitio (siempre sobre el dominio configurado, sin parámetros de seguimiento). */
export function absoluteUrl(path = '/'): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  return `${siteUrl()}${clean === '/' ? '' : clean}` || siteUrl();
}

/** Rutas privadas o sin valor SEO: excluidas del robots y marcadas noindex. */
export const PRIVATE_PATHS = ['/admin', '/api/', '/carrito', '/checkout', '/confirmacion', '/mi-perfil', '/mis-pedidos', '/mis-catalogos', '/c/', '/login', '/registro', '/forgot-password', '/reset-password', '/callback', '/auth/', '/verificar-correo', '/pago'] as const;

interface PageMeta {
  title: string;
  description: string;
  /** Ruta canónica (con su query si identifica un contenido distinto, p. ej. ?categoria=x). */
  path: string;
  image?: string | null;
  imageAlt?: string | null;
  type?: 'website' | 'article';
  noindex?: boolean;
  publishedTime?: string;
  modifiedTime?: string;
  absoluteTitle?: boolean;
}

/** Metadatos coherentes: título, descripción, canonical, Open Graph y Twitter Card salen de la MISMA fuente. */
export function pageMetadata(m: PageMeta): Metadata {
  const url = absoluteUrl(m.path);
  const image = m.image ? (m.image.startsWith('http') ? m.image : absoluteUrl(m.image)) : absoluteUrl(DEFAULT_OG_IMAGE);
  const title = m.absoluteTitle ? { absolute: m.title } : m.title;
  const fullTitle = m.absoluteTitle ? m.title : `${m.title} | ${SITE_NAME}`;
  return {
    title,
    description: m.description,
    alternates: { canonical: url },
    robots: m.noindex ? { index: false, follow: false } : { index: true, follow: true },
    openGraph: {
      type: m.type ?? 'website', url, siteName: SITE_NAME, locale: 'es_CO', title: fullTitle, description: m.description,
      images: [{ url: image, ...(m.imageAlt ? { alt: m.imageAlt } : {}) }],
      ...(m.type === 'article' ? { publishedTime: m.publishedTime, modifiedTime: m.modifiedTime } : {}),
    },
    twitter: { card: 'summary_large_image', title: fullTitle, description: m.description, images: [image] },
  };
}

export const truncate = (text: string, max: number) => {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
};

// ---------------------------------------------------------------- Schema.org

export function organizationJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${siteUrl()}/#organization`,
    name: SITE_NAME,
    url: siteUrl(),
    logo: absoluteUrl('/icon.png'),
    description: SITE_DESCRIPTION,
    areaServed: 'CO',
    address: { '@type': 'PostalAddress', addressLocality: 'Cali', addressCountry: 'CO' },
    contactPoint: [{ '@type': 'ContactPoint', contactType: 'customer service', telephone: '+57-315-634-3383', availableLanguage: 'es' }],
  };
}

export function websiteJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${siteUrl()}/#website`,
    url: siteUrl(),
    name: SITE_NAME,
    inLanguage: 'es-CO',
    publisher: { '@id': `${siteUrl()}/#organization` },
  };
}

export function breadcrumbJsonLd(items: Array<{ name: string; path: string }>) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: absoluteUrl(it.path) })),
  };
}

/** Lista del catálogo: solo nombre y URL (nunca precios: los precios dependen del nivel y no van en datos estructurados públicos). */
export function itemListJsonLd(items: Array<{ name: string; path: string }>, startPosition = 1) {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: startPosition + i, name: it.name, url: absoluteUrl(it.path) })),
  };
}

export function faqJsonLd(faq: Array<{ pregunta: string; respuesta: string }>) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.pregunta, acceptedAnswer: { '@type': 'Answer', text: f.respuesta } })),
  };
}

export interface ArticleForSeo {
  slug: string; titulo: string; resumen: string; metaDescripcion?: string | null; imagenUrl?: string | null; imagenAlt?: string | null;
  autor: string; publishedAt: string; updatedAt: string; categoria?: { nombre: string } | null;
}

export function blogPostingJsonLd(a: ArticleForSeo) {
  const url = absoluteUrl(`/blog/${a.slug}`);
  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    '@id': `${url}#article`,
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    headline: truncate(a.titulo, 110),
    description: a.metaDescripcion || a.resumen,
    ...(a.imagenUrl ? { image: [a.imagenUrl.startsWith('http') ? a.imagenUrl : absoluteUrl(a.imagenUrl)] } : {}),
    datePublished: a.publishedAt,
    dateModified: a.updatedAt,
    inLanguage: 'es-CO',
    ...(a.categoria ? { articleSection: a.categoria.nombre } : {}),
    author: { '@type': 'Organization', name: a.autor || SITE_NAME, url: siteUrl() },
    publisher: { '@id': `${siteUrl()}/#organization` },
  };
}

/** Serializa JSON-LD de forma segura dentro de <script>: escapa `<` para impedir cerrar la etiqueta. */
export function jsonLdString(data: unknown): string {
  return JSON.stringify(data).replace(/</g, String.fromCharCode(92) + 'u003c').split(String.fromCharCode(0x2028)).join(String.fromCharCode(92) + 'u2028').split(String.fromCharCode(0x2029)).join(String.fromCharCode(92) + 'u2029');
}
