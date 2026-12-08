import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { Markdown, isSafeHref, markdownToText, parseInline, parseMarkdown } from '../src/lib/blog-markdown';
import {
  DEFAULT_SITE_URL, PRIVATE_PATHS, absoluteUrl, blogPostingJsonLd, breadcrumbJsonLd, faqJsonLd, jsonLdString, pageMetadata, siteUrl, truncate,
} from '../src/lib/seo';
import { ACCIONES, ESTADOS, seoHint, slugifyClient, type Estado } from '../src/lib/blog-admin';

afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('dominio canónico centralizado', () => {
  it('usa NEXT_PUBLIC_SITE_URL sin barra final ni ruta; ante valores inválidos cae en el dominio del negocio', () => {
    expect(siteUrl('http://localhost:3202/')).toBe('http://localhost:3202');
    expect(siteUrl('https://www.ejemplo.com/ruta/x?y=1')).toBe('https://www.ejemplo.com');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', ''); // independiente del entorno (env.sh la define)
    for (const bad of [undefined, '', 'no-es-url', 'javascript:alert(1)', 'ftp://x.com']) expect(siteUrl(bad)).toBe(DEFAULT_SITE_URL);
    expect(DEFAULT_SITE_URL).toBe('https://dorellajoyeria.com');
  });
  it('absoluteUrl compone URLs canónicas sobre ese dominio', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://dorellajoyeria.com/');
    expect(absoluteUrl('/')).toBe('https://dorellajoyeria.com');
    expect(absoluteUrl('/blog/x')).toBe('https://dorellajoyeria.com/blog/x');
    expect(absoluteUrl('catalogo?categoria=a')).toBe('https://dorellajoyeria.com/catalogo?categoria=a');
  });
  it('no queda ningún dominio duplicado en el código SEO (todo pasa por lib/seo)', async () => {
    const { readFileSync } = await import('node:fs');
    for (const f of ['../src/app/sitemap.ts', '../src/app/robots.ts', '../src/app/llms.txt/route.ts']) {
      const src = readFileSync(new URL(f, import.meta.url), 'utf8');
      expect(src, f).not.toMatch(/dorella\.co|dorellajoyeria\.com/);
    }
  });
});

describe('pageMetadata', () => {
  it('canonical, Open Graph y Twitter salen de la misma fuente y apuntan a la URL absoluta', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://dorellajoyeria.com');
    const m = pageMetadata({ title: 'Aretes', description: 'Desc', path: '/catalogo?categoria=aretes', image: '/images/x.png', imageAlt: 'Aretes' });
    expect(m.alternates?.canonical).toBe('https://dorellajoyeria.com/catalogo?categoria=aretes');
    expect(m.openGraph).toMatchObject({ url: 'https://dorellajoyeria.com/catalogo?categoria=aretes', siteName: "D'orella", locale: 'es_CO', title: "Aretes | D'orella" });
    expect((m.openGraph as any).images[0]).toEqual({ url: 'https://dorellajoyeria.com/images/x.png', alt: 'Aretes' });
    expect(m.twitter).toMatchObject({ card: 'summary_large_image', title: "Aretes | D'orella" });
    expect(m.robots).toEqual({ index: true, follow: true });
  });
  it('artículos: tipo article con fechas; noindex disponible; imágenes http absolutas se respetan', () => {
    const m = pageMetadata({ title: 'T', description: 'D', path: '/blog/a', type: 'article', publishedTime: '2030-01-01T00:00:00Z', image: 'https://x.supabase.co/a.jpg', noindex: true });
    expect(m.openGraph).toMatchObject({ type: 'article', publishedTime: '2030-01-01T00:00:00Z' });
    expect((m.openGraph as any).images[0].url).toBe('https://x.supabase.co/a.jpg');
    expect(m.robots).toEqual({ index: false, follow: false });
  });
  it('truncate corta en palabra y añade elipsis', () => {
    expect(truncate('uno dos tres cuatro cinco', 14)).toBe('uno dos tres…');
    expect(truncate('corto', 50)).toBe('corto');
  });
});

describe('datos estructurados (Schema.org)', () => {
  it('JSON-LD no puede cerrar la etiqueta <script> ni romper con separadores de línea', () => {
    const s = jsonLdString({ a: '</script><script>alert(1)</script>', b: `x${String.fromCharCode(0x2028)}y` });
    expect(s).not.toContain('</script>');
    expect(s).not.toContain('<');
    expect(s).not.toContain(String.fromCharCode(0x2028));
    expect(JSON.parse(s).a).toBe('</script><script>alert(1)</script>'); // el dato original se conserva al parsear
  });
  it('BlogPosting, BreadcrumbList y FAQPage tienen la forma esperada', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://dorellajoyeria.com');
    const a = blogPostingJsonLd({ slug: 'cuidados', titulo: 'Cuidados del oro laminado', resumen: 'R', metaDescripcion: null, imagenUrl: '/images/a.png', autor: "Equipo D'orella", publishedAt: '2030-01-01T00:00:00Z', updatedAt: '2030-02-01T00:00:00Z', categoria: { nombre: 'Cuidado' } });
    expect(a).toMatchObject({ '@type': 'BlogPosting', headline: 'Cuidados del oro laminado', datePublished: '2030-01-01T00:00:00Z', dateModified: '2030-02-01T00:00:00Z', articleSection: 'Cuidado', image: ['https://dorellajoyeria.com/images/a.png'] });
    expect((a as any).mainEntityOfPage['@id']).toBe('https://dorellajoyeria.com/blog/cuidados');
    const b = breadcrumbJsonLd([{ name: 'Inicio', path: '/' }, { name: 'Blog', path: '/blog' }]);
    expect(b.itemListElement.map((i) => [i.position, i.item])).toEqual([[1, 'https://dorellajoyeria.com'], [2, 'https://dorellajoyeria.com/blog']]);
    const f = faqJsonLd([{ pregunta: '¿Q?', respuesta: 'Respuesta larga' }]);
    expect(f.mainEntity[0]).toMatchObject({ '@type': 'Question', name: '¿Q?', acceptedAnswer: { '@type': 'Answer', text: 'Respuesta larga' } });
  });
});

describe('robots y sitemap', () => {
  it('robots excluye áreas privadas, login/registro, API y catálogos personalizados; declara el sitemap del dominio configurado', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://dorellajoyeria.com');
    const robots = (await import('../src/app/robots')).default();
    const rule = (Array.isArray(robots.rules) ? robots.rules[0] : robots.rules) as { allow: string; disallow: string[] };
    for (const p of ['/admin', '/api/', '/login', '/registro', '/carrito', '/checkout', '/mi-perfil', '/mis-pedidos', '/mis-catalogos', '/c/', '/confirmacion']) expect(rule.disallow, p).toContain(p);
    expect(rule.disallow).toEqual([...PRIVATE_PATHS]);
    expect(rule.allow).toBe('/');
    expect(robots.sitemap).toBe('https://dorellajoyeria.com/sitemap.xml');
  });

  it('sitemap incluye páginas públicas, productos, categorías y SOLO artículos publicados; nunca login ni áreas privadas', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://dorellajoyeria.com');
    vi.resetModules();
    vi.doMock('../src/lib/api-client', () => ({
      serverFetch: async (path: string) => {
        if (path.startsWith('/api/products')) { const page = Number(new URL(`http://x${path}`).searchParams.get('page')); return page === 1 ? { success: true, data: Array.from({ length: 100 }, (_, i) => ({ id: `p-${i + 1}` })), meta: { totalPages: 2 } } : { success: true, data: [{ id: 'p-101' }], meta: { totalPages: 2 } }; }
        if (path.startsWith('/api/categories')) return { success: true, data: [{ slug: 'aretes' }] };
        if (path.startsWith('/api/blog/slugs')) return { success: true, data: [{ slug: 'cuidados', updatedAt: '2030-02-01T00:00:00Z' }] };
        return { success: false };
      },
    }));
    const urls = (await (await import('../src/app/sitemap')).default()).map((e) => e.url);
    expect(urls).toEqual(expect.arrayContaining(['https://dorellajoyeria.com', 'https://dorellajoyeria.com/catalogo', 'https://dorellajoyeria.com/blog', 'https://dorellajoyeria.com/producto/p-1', 'https://dorellajoyeria.com/producto/p-101', 'https://dorellajoyeria.com/catalogo?categoria=aretes', 'https://dorellajoyeria.com/blog/cuidados']));
    for (const u of urls) expect(u, u).not.toMatch(/\/(login|registro|admin|carrito|checkout|mi-perfil|mis-|c\/|api|academia)/);
    expect(urls.filter((u) => u.includes('/producto/'))).toHaveLength(101); // más de una página de productos
    expect(new Set(urls).size).toBe(urls.length); // sin duplicados
    vi.doUnmock('../src/lib/api-client');
  });

  it('si el API falla, el sitemap sigue siendo válido con las páginas base', async () => {
    vi.resetModules();
    vi.doMock('../src/lib/api-client', () => ({ serverFetch: async () => { throw new Error('API caída'); } }));
    const urls = (await (await import('../src/app/sitemap')).default()).map((e) => e.url);
    expect(urls.length).toBeGreaterThanOrEqual(3);
    vi.doUnmock('../src/lib/api-client');
  });
});

describe('Markdown seguro del blog', () => {
  it('estructura: # se degrada a h2 (el título es el único h1), listas y párrafos', () => {
    const b = parseMarkdown('# Uno\n\n## Dos\n\n### Tres\n\nTexto\ncontinúa\n\n- a\n- b\n\n1. x\n2. y');
    expect(b.map((x) => x.t)).toEqual(['h2', 'h2', 'h3', 'p', 'ul', 'ol']);
    const { container } = render(<Markdown source={'# Uno\n\nTexto'} />);
    expect(container.querySelectorAll('h1')).toHaveLength(0);
    expect(container.querySelectorAll('h2')).toHaveLength(1);
  });
  it('NO ejecuta HTML ni enlaces peligrosos: el HTML crudo se muestra como texto y javascript:/http: pierden el enlace', () => {
    const { container } = render(<Markdown source={'<script>alert(1)</script> <img src=x onerror=alert(1)>\n\n[malo](javascript:alert(1)) [datos](data:text/html,x) [http](http://x.com) [ok](https://x.com/a) [int](/catalogo) [proto](//evil.com)'} />);
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
    const hrefs = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['https://x.com/a', '/catalogo']);
    expect(container.querySelector('a[href^="https"]')?.getAttribute('rel')).toContain('noopener');
  });
  it('entradas patológicas no congelan el analizador (sin retroceso cuadrático)', () => {
    for (const evil of ['['.repeat(60_000), '*'.repeat(60_000), '[a]('.repeat(12_000), `**${'a'.repeat(60_000)}`, '[x]'.repeat(20_000)]) {
      const t0 = performance.now();
      parseMarkdown(evil);
      expect(performance.now() - t0, evil.slice(0, 8)).toBeLessThan(1500);
    }
  });
  it('isSafeHref y parseInline', () => {
    for (const ok of ['/blog/x', '/catalogo?categoria=a', 'https://dorellajoyeria.com/x']) expect(isSafeHref(ok), ok).toBe(true);
    for (const bad of ['javascript:alert(1)', 'http://x.com', '//evil.com', 'data:text/html,x', 'https://user:pw@x.com', '/a b', '']) expect(isSafeHref(bad), bad).toBe(false);
    expect(parseInline('**a** *b* [c](/d)').map((x) => x.t)).toEqual(['b', 'text', 'i', 'text', 'a']);
    expect(markdownToText('## T\n\nHola **mundo**')).toBe('T Hola mundo');
  });
});

describe('utilidades del panel editorial', () => {
  it('slugifyClient elimina acentos y símbolos', () => {
    expect(slugifyClient('¿Cómo cuidar el Oro Laminado 18k?')).toBe('como-cuidar-el-oro-laminado-18k');
    expect(slugifyClient('***')).toBe('');
  });
  it('cada estado ofrece solo acciones coherentes: publicar exige aprobado/despublicado y nada ofrece publicar un borrador', () => {
    for (const e of Object.keys(ESTADOS) as Estado[]) {
      const acciones = ACCIONES[e].map((a) => a.accion);
      if (acciones.includes('publicar')) expect(['aprobado', 'despublicado']).toContain(e);
    }
    expect(ACCIONES.borrador.map((a) => a.accion)).not.toContain('publicar');
    expect(ACCIONES.publicado.map((a) => a.accion)).toEqual(['despublicar']);
  });
  it('seoHint avisa de longitudes excesivas', () => {
    expect(seoHint(0, 60)).toContain('vacío');
    expect(seoHint(80, 60)).toContain('demasiado largo');
    expect(seoHint(40, 60)).toBe('40/60');
  });
});

describe('rutas públicas que deben llegar renderizadas desde el servidor', () => {
  it('isPublicSeoPath cubre home, catálogo, producto, blog y catálogos compartidos; no las áreas privadas', async () => {
    const { isPublicSeoPath } = await import('../src/lib/public-routes');
    for (const ok of ['/', '/catalogo', '/catalogo-sin-marca', '/producto/abc', '/blog', '/blog/mi-articulo', '/blog?categoria=x', '/c/abc', '/c/abc/p/123']) expect(isPublicSeoPath(ok), ok).toBe(true); // /c/…: público, sin sesión; HTML y código HTTP (404 si no existe) desde el servidor
    for (const no of ['/admin', '/admin/blog', '/login', '/registro', '/carrito', '/checkout', '/mi-perfil', '/mis-pedidos', '/mis-catalogos', '/cx', '/academia', '/blogger', '/productos', null, undefined, '']) expect(isPublicSeoPath(no as string), String(no)).toBe(false);
  });
});

describe('listas de rutas privadas coherentes', () => {
  it('cada ruta privada del robots tiene su cabecera X-Robots-Tag en next.config.ts (las dos listas no divergen)', async () => {
    const { readFileSync } = await import('node:fs');
    const cfg = readFileSync(`${process.cwd()}/next.config.ts`, 'utf8');
    for (const p of PRIVATE_PATHS) {
      if (p === '/api/') continue; // las rutas de API no son páginas
      expect(cfg, p).toContain(`'${p.replace(/\/$/, '')}`);
    }
    expect(PRIVATE_PATHS).toContain('/auth/');
  });
});

describe('ItemList del catálogo', () => {
  it('lista nombre y URL con posiciones continuas entre páginas y NUNCA incluye precios', async () => {
    const { itemListJsonLd } = await import('../src/lib/seo');
    const ld = itemListJsonLd([{ name: 'Anillo', path: '/producto/a' }, { name: 'Collar', path: '/producto/b' }], 17) as any;
    expect(ld['@type']).toBe('ItemList');
    expect(ld.itemListElement.map((e: any) => e.position)).toEqual([17, 18]);
    expect(ld.itemListElement[0].url).toMatch(/\/producto\/a$/);
    expect(JSON.stringify(ld)).not.toMatch(/price|precio|offers/i);
  });
});
