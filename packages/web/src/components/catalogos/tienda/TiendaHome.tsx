'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, MessageCircle, SearchX } from 'lucide-react';
import type { PublicCatalog, PublicProduct } from '@/lib/catalogos';
import { SERIF } from './TiendaLayout';
import TiendaImg from './TiendaImg';
import TiendaProductCard from './TiendaProductCard';
import { categoriesOf, filterProducts, tiendaHref, tiendaWhatsapp, type Theme } from './tienda-utils';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

/** Ids que coinciden por SKU. El SKU es interno: el servidor solo responde qué productos coinciden, nunca el código. */
function useSkuMatches(slug: string, q: string): ReadonlySet<string> {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setIds(new Set()); return; }
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`${API}/api/catalogos/p/${encodeURIComponent(slug)}/buscar?q=${encodeURIComponent(term)}`, { signal: ctl.signal })
        .then((r) => r.json())
        .then((j) => setIds(new Set(j?.success && Array.isArray(j.data?.ids) ? (j.data.ids as string[]) : [])))
        .catch(() => { /* sin red: la búsqueda por nombre sigue funcionando */ });
    }, 250);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [slug, q]);
  return ids;
}

const PAGE = 24; // tarjetas por tanda: un catálogo de cientos de productos no se monta entero de golpe

export default function TiendaHome({ catalogo, slug, theme, categoria, q, onFilter, onOpen }: { catalogo: PublicCatalog; slug: string; theme: Theme; categoria: string | null; q: string; onFilter: (next: { categoria?: string | null; q?: string }) => void; onOpen: (p: PublicProduct) => void }) {
  const c = catalogo.configuracion;
  const state = { categoria, q };
  const skuIds = useSkuMatches(slug, state.q);
  const categorias = useMemo(() => categoriesOf(catalogo.productos), [catalogo.productos]);
  const filtering = !!state.categoria || state.q.trim().length > 0;
  const results = useMemo(() => filterProducts(catalogo.productos, { categoria: state.categoria, q: state.q, skuIds }), [catalogo.productos, state.categoria, state.q, skuIds]);
  const [limit, setLimit] = useState(PAGE);
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => setLimit(PAGE), [state.categoria, state.q]);
  const shown = results.slice(0, limit);
  // Al acercarse al final de lo mostrado se monta la siguiente tanda (el botón queda como respaldo accesible).
  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((e) => { if (e[0]?.isIntersecting) setLimit((n) => n + PAGE); }, { rootMargin: '900px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [shown.length, results.length]);
  const destacados = useMemo(() => (c.destacados ?? []).map((id) => catalogo.productos.find((p) => p.id === id)).filter((p): p is NonNullable<typeof p> => !!p), [c.destacados, catalogo.productos]);
  const wa = tiendaWhatsapp(c);
  const empty = catalogo.productos.length === 0;

  return (
      <main id="contenido">
        {!filtering && (
          <section className="relative isolate overflow-hidden" style={{ background: `linear-gradient(120deg, ${theme.dark}, ${theme.primary})`, color: theme.onDark }} data-testid="tienda-hero">
            {c.banner_url && <TiendaImg src={c.banner_url} alt="" widths={[640, 1080, 1600]} sizes="100vw" eager quality={70} className="absolute inset-0 -z-10 h-full w-full object-cover" />}
            {c.banner_url && <div className="absolute inset-0 -z-10 bg-gradient-to-r from-black/65 via-black/35 to-black/10" />}
            {!c.banner_url && <div aria-hidden="true" className="absolute -right-24 -top-24 -z-10 h-[420px] w-[420px] rounded-full opacity-25 blur-3xl" style={{ background: theme.accent }} />}
            <div className="mx-auto flex min-h-[340px] max-w-[1280px] flex-col justify-center px-4 py-16 sm:min-h-[460px] sm:px-8" style={c.banner_url ? { color: '#fff' } : undefined}>
              <p className="tw-rise text-[11px] uppercase tracking-[0.35em]" style={{ color: theme.accent }}>{c.ciudad ? `Joyería · ${c.ciudad}` : 'Joyería'}</p>
              <h1 className="tw-rise mt-4 max-w-2xl text-4xl leading-[1.1] sm:text-6xl" style={{ fontFamily: SERIF, animationDelay: '60ms' }}>{c.negocio}</h1>
              <p className="tw-rise mt-5 max-w-xl text-base font-light leading-relaxed opacity-90 sm:text-lg" style={{ animationDelay: '120ms' }}>{c.bienvenida || 'Descubre nuestra colección de joyería en oro laminado 18k.'}</p>
              <div className="tw-rise mt-8 flex flex-wrap gap-3" style={{ animationDelay: '180ms' }}>
                {!empty && <a href="#productos" className={`inline-flex h-12 items-center gap-2 px-7 text-[12px] font-semibold uppercase tracking-[0.16em] transition-opacity hover:opacity-90 ${theme.radius}`} style={{ background: theme.accent, color: '#1A1A1A' }}>Ver productos <ArrowDown size={14} /></a>}
                {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className={`inline-flex h-12 items-center gap-2 border border-white/60 px-7 text-[12px] font-semibold uppercase tracking-[0.16em] text-white transition-colors hover:bg-white/10 ${theme.radius}`}><MessageCircle size={15} /> Contáctanos</a>}
              </div>
            </div>
          </section>
        )}

        {empty ? (
          <section className="mx-auto max-w-[1280px] px-4 py-28 text-center sm:px-8" data-testid="tienda-vacia">
            <p className="text-2xl text-stone-600" style={{ fontFamily: SERIF }}>Estamos preparando la colección</p>
            <p className="mt-2 text-sm font-light text-stone-400">Muy pronto encontrarás aquí nuestros productos.</p>
          </section>
        ) : (
          <>
            {!filtering && destacados.length > 0 && (
              <section className="mx-auto max-w-[1280px] px-4 pt-16 sm:px-8" aria-labelledby="t-destacados" data-testid="tienda-destacados">
                <SectionTitle id="t-destacados" kicker="Selección" title="Productos destacados" accent={theme.accent} />
                <div className="mt-8 grid grid-cols-2 gap-x-4 gap-y-10 lg:grid-cols-4 lg:gap-x-6">
                  {destacados.slice(0, 4).map((p, i) => <TiendaProductCard key={p.id} producto={p} slug={slug} theme={theme} mostrarPrecios={c.mostrar_precios} priority={i < 2} index={i} onOpen={onOpen} />)}
                </div>
              </section>
            )}

            {!filtering && categorias.length > 0 && (
              <section className="mx-auto max-w-[1280px] px-4 pt-20 sm:px-8" aria-labelledby="t-categorias" data-testid="tienda-categorias">
                <SectionTitle id="t-categorias" kicker="Explora" title="Nuestras categorías" accent={theme.accent} />
                <ul className="mt-8 grid grid-cols-2 gap-3 sm:gap-5 md:grid-cols-3 lg:grid-cols-5">
                  {categorias.map((cat) => (
                    <li key={cat.nombre}>
                      <a href={tiendaHref(slug, { categoria: cat.nombre })} onClick={(e) => { e.preventDefault(); onFilter({ categoria: cat.nombre, q: '' }); }} className={`group relative block aspect-[4/5] overflow-hidden bg-stone-200 ${theme.radius === 'rounded-none' ? '' : 'rounded-xl'}`}>
                        {cat.imagen && <TiendaImg src={cat.imagen} alt="" widths={[240, 360, 480]} sizes="(max-width:768px) 50vw, 20vw" className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />}
                        <span className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
                        <span className="absolute inset-x-0 bottom-0 p-4 text-white"><span className="block text-lg leading-tight" style={{ fontFamily: SERIF }}>{cat.nombre}</span><span className="text-[11px] uppercase tracking-[0.18em] opacity-80">{cat.count} {cat.count === 1 ? 'producto' : 'productos'}</span></span>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section id="productos" className="mx-auto max-w-[1280px] scroll-mt-32 px-4 pt-20 sm:px-8" aria-labelledby="t-productos">
              {filtering ? (
                <div className="pt-10">
                  <p className="text-[11px] uppercase tracking-[0.3em] text-stone-400">{state.q.trim() ? 'Resultados de búsqueda' : 'Categoría'}</p>
                  <h1 id="t-productos" className="mt-2 text-3xl sm:text-4xl" style={{ fontFamily: SERIF }}>{state.q.trim() ? `“${state.q.trim()}”` : state.categoria}</h1>
                  <p className="mt-2 text-sm text-stone-400" data-testid="tienda-conteo">{results.length} {results.length === 1 ? 'producto' : 'productos'}{state.q.trim() && state.categoria ? ` en ${state.categoria}` : ''}</p>
                  <button type="button" onClick={() => onFilter({ categoria: null, q: '' })} className="mt-3 cursor-pointer text-sm underline underline-offset-4 text-stone-500 hover:text-stone-900">Ver todo el catálogo</button>
                </div>
              ) : <SectionTitle id="t-productos" kicker="Colección" title="Todos los productos" accent={theme.accent} />}

              {results.length === 0 ? (
                <div className="py-20 text-center" data-testid="tienda-sin-resultados" role="status">
                  <SearchX size={40} className="mx-auto text-stone-300" />
                  <p className="mt-4 text-xl text-stone-600" style={{ fontFamily: SERIF }}>No encontramos productos para esa búsqueda</p>
                  <p className="mt-1 text-sm font-light text-stone-400">Prueba con otra palabra o explora las categorías.</p>
                  <button type="button" onClick={() => onFilter({ categoria: null, q: '' })} className={`mt-6 inline-flex h-11 cursor-pointer items-center px-6 text-[12px] font-semibold uppercase tracking-wider ${theme.radius}`} style={{ background: theme.primary, color: theme.onPrimary }}>Limpiar búsqueda</button>
                </div>
              ) : (
                <>
                  <div className="mt-8 grid grid-cols-2 gap-x-4 gap-y-10 md:grid-cols-3 lg:grid-cols-4 lg:gap-x-6">
                    {shown.map((p, i) => <TiendaProductCard key={p.id} producto={p} slug={slug} theme={theme} mostrarPrecios={c.mostrar_precios} priority={i < 4 && !filtering} index={i % PAGE} onOpen={onOpen} />)}
                  </div>
                  {results.length > shown.length && (
                    <div ref={sentinel} className="mt-12 text-center" data-testid="tienda-mas">
                      <p className="text-xs text-stone-400">Mostrando {shown.length} de {results.length}</p>
                      <button type="button" onClick={() => setLimit((n) => n + PAGE)} className={`mt-3 inline-flex h-11 cursor-pointer items-center border px-7 text-[12px] font-semibold uppercase tracking-wider text-stone-700 hover:bg-stone-50 ${theme.radius}`} style={{ borderColor: theme.accent }}>Ver más productos</button>
                    </div>
                  )}
                </>
              )}
            </section>

            {!filtering && (c.texto_comercial || wa) && (
              <section className="mx-auto mt-24 max-w-[1280px] px-4 sm:px-8" data-testid="tienda-info">
                <div className={`flex flex-col items-center gap-5 px-6 py-14 text-center sm:px-16 ${theme.radius === 'rounded-none' ? '' : 'rounded-2xl'}`} style={{ background: `${theme.accent}22` }}>
                  <h2 className="text-3xl" style={{ fontFamily: SERIF }}>Compra al por mayor</h2>
                  <p className="max-w-xl whitespace-pre-line text-sm font-light leading-relaxed text-stone-600">{c.texto_comercial || `Escríbenos y te asesoramos con tu pedido de ${c.negocio}.`}</p>
                  {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className={`inline-flex h-12 items-center gap-2 px-8 text-[12px] font-semibold uppercase tracking-[0.16em] ${theme.radius}`} style={{ background: theme.primary, color: theme.onPrimary }}><MessageCircle size={15} /> Escribir por WhatsApp</a>}
                </div>
              </section>
            )}
          </>
        )}
      </main>
  );
}

function SectionTitle({ id, kicker, title, accent }: { id: string; kicker: string; title: string; accent: string }) {
  return (
    <div className="text-center">
      <p className="text-[11px] uppercase tracking-[0.35em] text-stone-400">{kicker}</p>
      <h2 id={id} className="mt-2 text-3xl sm:text-4xl" style={{ fontFamily: SERIF }}>{title}</h2>
      <span className="mx-auto mt-4 block h-px w-14" style={{ background: accent }} />
    </div>
  );
}
