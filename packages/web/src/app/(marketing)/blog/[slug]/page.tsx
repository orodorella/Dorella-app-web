import type { Metadata } from 'next';
import { cache } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import JsonLd from '@/components/seo/JsonLd';
import { Markdown } from '@/lib/blog-markdown';
import { fetchBlog, formatBlogDate, type BlogArticle } from '@/lib/blog';
import { blogPostingJsonLd, breadcrumbJsonLd, faqJsonLd, pageMetadata, truncate } from '@/lib/seo';
import { formatCOP } from '@/lib/api-client';

// Dinámico a propósito: un artículo despublicado, rechazado o en borrador NUNCA debe seguir sirviéndose desde caché.
// (Para producción puede cambiarse a ISR + revalidación bajo demanda al publicar/despublicar.)
export const dynamic = 'force-dynamic';

interface Props { params: Promise<{ slug: string }> }

// Una sola consulta por petición (metadatos + página).
const load = cache((slug: string) => fetchBlog<BlogArticle>(`/api/blog/articulos/${encodeURIComponent(slug)}`, 0));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const r = await load(slug);
  // Si el API falla, no se declara "no existe": se deja un título neutro y se reintenta en la siguiente revalidación.
  if (!r.ok) return r.notFound ? { title: 'Artículo no encontrado', robots: { index: false, follow: false } } : { title: 'Blog' };
  const a = r.data;
  return pageMetadata({
    title: a.metaTitulo || a.titulo,
    description: a.metaDescripcion || truncate(a.resumen, 160),
    path: `/blog/${a.slug}`,
    image: a.imagenUrl, imageAlt: a.imagenAlt || a.titulo,
    type: 'article', publishedTime: a.publishedAt, modifiedTime: a.updatedAt,
  });
}

export default async function ArticlePage({ params }: Props) {
  const { slug } = await params;
  const r = await load(slug);
  if (!r.ok) {
    if (r.notFound) notFound();
    throw new Error('No se pudo cargar el artículo');
  }
  const a = r.data;
  const crumbs = [{ name: 'Inicio', path: '/' }, { name: 'Blog', path: '/blog' }, { name: a.titulo, path: `/blog/${a.slug}` }];

  return (
    <article className="bg-ivory">
      <JsonLd data={blogPostingJsonLd(a)} />
      <JsonLd data={breadcrumbJsonLd(crumbs)} />
      {a.faq.length > 0 ? <JsonLd data={faqJsonLd(a.faq)} /> : null}

      <div className="mx-auto max-w-[760px] px-6 py-10">
        <nav aria-label="Ruta de navegación" className="mb-6 text-xs text-stone-500">
          <ol className="flex flex-wrap items-center gap-1.5">
            <li><Link href="/" className="hover:text-wine">Inicio</Link></li><li aria-hidden>/</li>
            <li><Link href="/blog" className="hover:text-wine">Blog</Link></li>
            {a.categoria ? <><li aria-hidden>/</li><li><Link href={`/blog?categoria=${a.categoria.slug}`} className="hover:text-wine">{a.categoria.nombre}</Link></li></> : null}
          </ol>
        </nav>

        <header>
          {a.categoria ? <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-gold">{a.categoria.nombre}</p> : null}
          <h1 className="mt-2 text-3xl leading-tight text-wine md:text-4xl" style={{ fontFamily: 'var(--font-playfair)' }}>{a.titulo}</h1>
          <p className="mt-4 text-lg font-light leading-relaxed text-stone-600">{a.resumen}</p>
          <p className="mt-5 text-xs text-stone-500">
            Por {a.autor} · <time dateTime={a.publishedAt}>{formatBlogDate(a.publishedAt)}</time>
            {a.updatedAt.slice(0, 10) !== a.publishedAt.slice(0, 10) ? <> · Actualizado el <time dateTime={a.updatedAt}>{formatBlogDate(a.updatedAt)}</time></> : null}
            {' '}· {a.lecturaMin} min de lectura
          </p>
        </header>

        {a.imagenUrl ? (
          <figure className="relative mt-8 aspect-[16/9] overflow-hidden rounded-2xl bg-champagne/30">
            <Image src={a.imagenUrl} alt={a.imagenAlt || a.titulo} fill priority sizes="(max-width: 768px) 100vw, 760px" className="object-cover" />
          </figure>
        ) : null}

        <div className="mt-8"><Markdown source={a.contenido} /></div>

        {a.faq.length > 0 ? (
          <section aria-labelledby="faq-title" className="mt-12 rounded-2xl border border-stone-200 bg-white p-6">
            <h2 id="faq-title" className="text-2xl text-stone-900" style={{ fontFamily: 'var(--font-playfair)' }}>Preguntas frecuentes</h2>
            <dl className="mt-4 space-y-5">
              {a.faq.map((f) => (
                <div key={f.pregunta}><dt className="font-semibold text-stone-900">{f.pregunta}</dt><dd className="mt-1 text-stone-700">{f.respuesta}</dd></div>
              ))}
            </dl>
          </section>
        ) : null}

        {a.productosRelacionados.length > 0 ? (
          <section aria-labelledby="rel-prod" className="mt-12">
            <h2 id="rel-prod" className="text-2xl text-stone-900" style={{ fontFamily: 'var(--font-playfair)' }}>Productos mencionados</h2>
            <ul className="mt-4 grid gap-4 sm:grid-cols-3">
              {a.productosRelacionados.map((p) => (
                <li key={p.id}>
                  <Link href={`/producto/${p.id}`} className="group block overflow-hidden rounded-xl border border-stone-200 bg-white hover:shadow-md">
                    <div className="relative aspect-square bg-champagne/30">
                      {p.imagen ? <Image src={p.imagen} alt={p.nombre} fill sizes="(max-width: 640px) 100vw, 240px" className="object-cover" /> : null}
                    </div>
                    <div className="p-3"><p className="text-sm text-stone-900 group-hover:text-wine">{p.nombre}</p><p className="mt-1 text-sm font-semibold text-wine">{formatCOP(p.precio)}</p></div>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <aside className="mt-12 rounded-2xl bg-wine p-8 text-center text-champagne">
          <p className="text-xl" style={{ fontFamily: 'var(--font-playfair)' }}>Explora la colección en oro laminado 18k</p>
          <Link href="/catalogo" className="mt-4 inline-block rounded-lg bg-gold px-6 py-2.5 text-sm font-semibold uppercase tracking-wider text-wine-dark hover:bg-gold-light">Ver catálogo</Link>
        </aside>

        {a.articulosRelacionados.length > 0 ? (
          <section aria-labelledby="rel-art" className="mt-12">
            <h2 id="rel-art" className="text-2xl text-stone-900" style={{ fontFamily: 'var(--font-playfair)' }}>Sigue leyendo</h2>
            <ul className="mt-4 space-y-3">
              {a.articulosRelacionados.map((r) => (
                <li key={r.slug}><Link href={`/blog/${r.slug}`} className="text-wine underline underline-offset-4 hover:text-wine-light">{r.titulo}</Link></li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </article>
  );
}
