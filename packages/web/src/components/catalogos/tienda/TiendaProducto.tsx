'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, MessageCircle } from 'lucide-react';
import type { PublicCatalog, PublicProduct } from '@/lib/catalogos';
import { SERIF } from './TiendaLayout';
import TiendaImg from './TiendaImg';
import TiendaProductCard, { TiendaPrice } from './TiendaProductCard';
import { relatedProducts, tiendaHref, tiendaWhatsapp, type Theme } from './tienda-utils';

interface Props {
  catalogo: PublicCatalog; slug: string; theme: Theme;
  /** `null`: el producto ya no está en el catálogo (se ocultó o retiró mientras se navegaba). */
  producto: PublicProduct | null;
  onOpen: (p: PublicProduct) => void;
  onHome: () => void;
  onFilter: (next: { categoria?: string | null; q?: string }) => void;
}

const MAIN_WIDTHS = [480, 720, 960, 1280];

/** Ficha del producto dentro de la tienda del mayorista. Se pinta al instante con los datos que la tienda ya tiene. */
export default function TiendaProducto({ catalogo, slug, theme, producto, onOpen, onHome, onFilter }: Props) {
  const c = catalogo.configuracion;
  const [active, setActive] = useState(0);
  const related = useMemo(() => (producto ? relatedProducts(catalogo.productos, producto) : []), [catalogo.productos, producto]);
  const link = (e: React.MouseEvent, fn: () => void) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return; e.preventDefault(); fn(); };

  if (!producto) {
    return (
      <main className="mx-auto max-w-[1280px] px-4 py-28 text-center sm:px-8" id="contenido" data-testid="tienda-producto-no-disponible" role="status">
        <p className="text-2xl text-stone-600" style={{ fontFamily: SERIF }}>Este producto ya no está disponible</p>
        <p className="mt-2 text-sm font-light text-stone-400">Puede que se haya retirado de la tienda.</p>
        <Link prefetch={false} href={tiendaHref(slug)} onClick={(e) => link(e, onHome)} className={`mt-6 inline-flex h-11 items-center px-6 text-[12px] font-semibold uppercase tracking-wider ${theme.radius}`} style={{ background: theme.primary, color: theme.onPrimary }}>Volver a la tienda</Link>
      </main>
    );
  }

  const fotos = producto.imagenes.length ? producto.imagenes.slice(0, 10) : producto.imagen ? [producto.imagen] : [];
  const wa = tiendaWhatsapp(c, producto);
  const shown = Math.min(active, Math.max(0, fotos.length - 1));

  return (
    <main className="mx-auto max-w-[1280px] px-4 pb-4 pt-6 sm:px-8" id="contenido">
      <nav aria-label="Ruta" className="flex flex-wrap items-center gap-1 text-xs text-stone-400">
        <Link prefetch={false} href={tiendaHref(slug)} onClick={(e) => link(e, () => onFilter({ categoria: null, q: '' }))} className="hover:text-stone-800">Inicio</Link>
        {producto.categoria && (<><ChevronRight size={12} /><Link prefetch={false} href={tiendaHref(slug, { categoria: producto.categoria })} onClick={(e) => link(e, () => onFilter({ categoria: producto.categoria, q: '' }))} className="hover:text-stone-800">{producto.categoria}</Link></>)}
        <ChevronRight size={12} /><span aria-current="page" className="truncate text-stone-600">{producto.nombre}</span>
      </nav>

      <div className="mt-6 grid gap-8 md:grid-cols-2 lg:gap-14">
        <div data-testid="tienda-galeria">
          <div className={`relative aspect-[4/5] overflow-hidden bg-stone-100 ${theme.radius === 'rounded-none' ? '' : 'rounded-2xl'}`}>
            {fotos[shown]
              ? <TiendaImg key={fotos[shown]} src={fotos[shown]} alt={producto.nombre} widths={MAIN_WIDTHS} sizes="(max-width:768px) 100vw, 600px" eager quality={80} className="tw-rise absolute inset-0 h-full w-full object-cover" />
              : <div className="flex h-full items-center justify-center text-sm text-stone-300">Sin imagen</div>}
          </div>
          {fotos.length > 1 && (
            <ul className="mt-3 flex gap-2 overflow-x-auto pb-1" aria-label="Fotos del producto">
              {fotos.map((src, i) => (
                <li key={src} className="shrink-0">
                  <button type="button" onClick={() => setActive(i)} aria-label={`Ver foto ${i + 1}`} aria-current={i === shown} className={`relative block h-20 w-16 cursor-pointer overflow-hidden border-2 transition-opacity sm:h-24 sm:w-20 ${i === shown ? '' : 'border-transparent opacity-60 hover:opacity-100'}`} style={i === shown ? { borderColor: theme.accent } : undefined}>
                    <TiendaImg src={src} alt="" widths={[80, 160]} sizes="80px" className="absolute inset-0 h-full w-full object-cover" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="md:pt-4">
          {producto.categoria && <p className="text-[11px] uppercase tracking-[0.3em] text-stone-400">{producto.categoria}</p>}
          <h1 className="mt-2 text-3xl leading-tight sm:text-4xl" style={{ fontFamily: SERIF }}>{producto.nombre}</h1>
          <TiendaPrice producto={producto} mostrar={c.mostrar_precios} theme={theme} className="mt-4 text-3xl" />
          <span className="my-6 block h-px w-14" style={{ background: theme.accent }} />
          {producto.material && <p className="text-sm text-stone-500"><span className="font-medium text-stone-700">Material:</span> {producto.material}</p>}
          {producto.descripcion && <p className="mt-4 whitespace-pre-line text-[15px] font-light leading-relaxed text-stone-600">{producto.descripcion}</p>}
          {producto.agotado ? (
            <p data-testid="tienda-agotado" className="mt-8 text-sm font-semibold uppercase tracking-[0.16em] text-stone-500">Agotado</p>
          ) : wa ? (
            <a href={wa} target="_blank" rel="noopener noreferrer" data-testid="tienda-whatsapp" className={`mt-8 inline-flex min-h-[52px] w-full items-center justify-center gap-2 px-8 text-[12px] font-semibold uppercase tracking-[0.16em] transition-opacity hover:opacity-90 sm:w-auto ${theme.radius}`} style={{ background: theme.primary, color: theme.onPrimary }}><MessageCircle size={16} /> Consultar por WhatsApp</a>
          ) : <p className="mt-8 text-sm text-stone-400">Para más información, contacta directamente a {c.negocio}.</p>}
          <Link prefetch={false} href={tiendaHref(slug)} onClick={(e) => link(e, onHome)} className="mt-6 block w-fit text-sm text-stone-500 underline underline-offset-4 hover:text-stone-900">← Seguir viendo la tienda</Link>
        </div>
      </div>

      {related.length > 0 && (
        <section className="mt-20" aria-labelledby="t-relacionados" data-testid="tienda-relacionados">
          <h2 id="t-relacionados" className="text-center text-2xl sm:text-3xl" style={{ fontFamily: SERIF }}>También te puede gustar</h2>
          <div className="mt-8 grid grid-cols-2 gap-x-4 gap-y-10 lg:grid-cols-4 lg:gap-x-6">
            {related.map((p, i) => <TiendaProductCard key={p.id} producto={p} slug={slug} theme={theme} mostrarPrecios={c.mostrar_precios} index={i} onOpen={onOpen} />)}
          </div>
        </section>
      )}
    </main>
  );
}
