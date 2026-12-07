import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import JsonLd from '@/components/seo/JsonLd';
import { BLOG_PAGE_SIZE, fetchBlog, formatBlogDate, type BlogCard, type BlogCategory } from '@/lib/blog';
import { absoluteUrl, breadcrumbJsonLd, pageMetadata, siteUrl } from '@/lib/seo';

// Listado con caché de datos MUY corta (30 s) para no saturar el API en picos de tráfico; el detalle del artículo no usa caché.
export const revalidate = 30;

interface Props { searchParams?: Promise<Record<string, string | string[] | undefined>> }

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function parse(sp: Record<string, string | string[] | undefined>) {
  const rawCat = first(sp.categoria);
  const categoria = rawCat && SLUG_RE.test(rawCat) && rawCat.length <= 120 ? rawCat : undefined;
  const p = Number.parseInt(first(sp.page) ?? '1', 10);
  return { categoria, page: Number.isInteger(p) && p >= 1 && p <= 500 ? p : 1 };
}

const pathFor = (categoria: string | undefined, page: number) => {
  const q = new URLSearchParams();
  if (categoria) q.set('categoria', categoria);
  if (page > 1) q.set('page', String(page));
  const s = q.toString();
  return `/blog${s ? `?${s}` : ''}`;
};

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { categoria, page } = parse(searchParams ? await searchParams : {});
  const cats = categoria ? await fetchBlog<BlogCategory[]>('/api/blog/categorias') : null;
  const cat = cats?.ok ? cats.data.find((c) => c.slug === categoria) : null;
  const unknownCategory = !!categoria && !!cats?.ok && !cat;
  const base = cat ? `${cat.nombre}: artículos y guías` : 'Blog de joyería en oro laminado 18k';
  const meta = pageMetadata({
    title: page > 1 ? `${base} (página ${page})` : base,
    description: cat?.descripcion || 'Guías, cuidados y recomendaciones sobre joyería en oro laminado 18k, escritas y revisadas por el equipo de D\'orella.',
    path: pathFor(categoria, page),
  });
  return unknownCategory ? { ...meta, robots: { index: false, follow: false } } : meta;
}

export default async function BlogPage({ searchParams }: Props) {
  const { categoria, page } = parse(searchParams ? await searchParams : {});
  const qs = new URLSearchParams({ page: String(page), pageSize: String(BLOG_PAGE_SIZE), ...(categoria ? { categoria } : {}) });
  const [list, cats] = await Promise.all([fetchBlog<BlogCard[]>(`/api/blog/articulos?${qs}`, 30), fetchBlog<BlogCategory[]>('/api/blog/categorias', 30)]);
  // Un fallo del API es un error del servidor (5xx), no una página «vacía» con 200 que un buscador indexaría.
  if (!list.ok) throw new Error('No se pudo cargar el listado del blog');
  // Categoría inexistente o página fuera de rango: 404 real (sin URLs vacías indexables).
  if ((categoria && cats.ok && !cats.data.some((c) => c.slug === categoria)) || (page > 1 && list.data.length === 0)) notFound();
  const items = list.data;
  const meta = list.ok ? list.meta : undefined;
  const categories = cats.ok ? cats.data : [];

  return (
    <div className="bg-ivory">
      <JsonLd data={breadcrumbJsonLd([{ name: 'Inicio', path: '/' }, { name: 'Blog', path: '/blog' }])} />
      <JsonLd data={{
        '@context': 'https://schema.org', '@type': 'Blog', '@id': `${siteUrl()}/blog#blog`, url: absoluteUrl('/blog'), name: "Blog de D'orella", inLanguage: 'es-CO',
        publisher: { '@id': `${siteUrl()}/#organization` },
        blogPost: items.map((a) => ({ '@type': 'BlogPosting', headline: a.titulo, url: absoluteUrl(`/blog/${a.slug}`), datePublished: a.publishedAt })),
      }} />
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto max-w-[1100px] px-6 py-14 text-center">
          <p className="text-[11px] font-semibold uppercase tracking-[0.25em] text-gold">Blog</p>
          <h1 className="mt-3 text-4xl text-wine md:text-5xl" style={{ fontFamily: 'var(--font-playfair)' }}>Guías y consejos de joyería en oro laminado 18k</h1>
          <p className="mx-auto mt-4 max-w-2xl text-base font-light text-stone-600">Cuidados, tendencias y recomendaciones para elegir mejor tus joyas, escritas y revisadas por el equipo de D&apos;orella.</p>
        </div>
      </header>

      <div className="mx-auto max-w-[1100px] px-6 py-10">
        {categories.length > 0 ? (
          <nav aria-label="Categorías del blog" className="mb-8 flex flex-wrap items-center justify-center gap-2">
            <Link href="/blog" aria-current={!categoria ? 'page' : undefined} className={`rounded-full border px-4 py-1.5 text-sm ${!categoria ? 'border-wine bg-wine text-white' : 'border-stone-300 text-stone-700 hover:border-wine hover:text-wine'}`}>Todos</Link>
            {categories.map((c) => (
              <Link key={c.slug} href={`/blog?categoria=${c.slug}`} aria-current={categoria === c.slug ? 'page' : undefined} className={`rounded-full border px-4 py-1.5 text-sm ${categoria === c.slug ? 'border-wine bg-wine text-white' : 'border-stone-300 text-stone-700 hover:border-wine hover:text-wine'}`}>{c.nombre} ({c.articulos})</Link>
            ))}
          </nav>
        ) : null}

        {!list.ok ? (
          <div role="alert" className="rounded-2xl border border-stone-200 bg-white p-10 text-center">
            <h2 className="text-xl text-stone-900" style={{ fontFamily: 'var(--font-playfair)' }}>No pudimos cargar los artículos</h2>
            <p className="mt-2 text-sm text-stone-600">Inténtalo de nuevo en unos minutos.</p>
            <Link href={pathFor(categoria, page)} className="mt-5 inline-block rounded-lg bg-wine px-5 py-2.5 text-sm font-semibold text-white hover:bg-wine-light">Reintentar</Link>
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-2xl border border-stone-200 bg-white p-10 text-center">
            <h2 className="text-xl text-stone-900" style={{ fontFamily: 'var(--font-playfair)' }}>{page > 1 || categoria ? 'No hay artículos en esta sección' : 'Pronto publicaremos nuestros primeros artículos'}</h2>
            <Link href="/blog" className="mt-5 inline-block text-sm font-semibold text-wine underline underline-offset-4">Ver todos los artículos</Link>
          </div>
        ) : (
          <ul className="grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((a, i) => (
              <li key={a.slug}>
                <article className="group flex h-full flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white transition-shadow hover:shadow-md">
                  <Link href={`/blog/${a.slug}`} className="relative block aspect-[16/10] overflow-hidden bg-champagne/30">
                    {a.imagenUrl ? (
                      <Image src={a.imagenUrl} alt={a.imagenAlt || a.titulo} fill sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw" priority={i < 3} className="object-cover transition-transform duration-500 group-hover:scale-105" />
                    ) : (
                      <span className="flex h-full items-center justify-center text-5xl text-wine/20" style={{ fontFamily: 'var(--font-pinyon)' }} aria-hidden>D&apos;orella</span>
                    )}
                  </Link>
                  <div className="flex flex-1 flex-col p-6">
                    {a.categoria ? <Link href={`/blog?categoria=${a.categoria.slug}`} className="text-[11px] font-semibold uppercase tracking-[0.18em] text-gold hover:underline">{a.categoria.nombre}</Link> : null}
                    <h2 className="mt-2 text-xl leading-snug text-stone-900" style={{ fontFamily: 'var(--font-playfair)' }}>
                      <Link href={`/blog/${a.slug}`} className="hover:text-wine">{a.titulo}</Link>
                    </h2>
                    <p className="mt-3 flex-1 text-sm font-light leading-relaxed text-stone-600">{a.resumen}</p>
                    <p className="mt-4 text-xs text-stone-500"><time dateTime={a.publishedAt}>{formatBlogDate(a.publishedAt)}</time></p>
                  </div>
                </article>
              </li>
            ))}
          </ul>
        )}

        {meta && meta.totalPages > 1 ? (
          <nav aria-label="Paginación del blog" className="mt-10 flex items-center justify-center gap-3 text-sm">
            {page > 1 ? <Link rel="prev" href={pathFor(categoria, page - 1)} className="rounded-lg border border-stone-300 px-4 py-2 hover:border-wine hover:text-wine">← Anteriores</Link> : null}
            <span className="text-stone-600">Página {page} de {meta.totalPages}</span>
            {page < meta.totalPages ? <Link rel="next" href={pathFor(categoria, page + 1)} className="rounded-lg border border-stone-300 px-4 py-2 hover:border-wine hover:text-wine">Siguientes →</Link> : null}
          </nav>
        ) : null}
      </div>
    </div>
  );
}
