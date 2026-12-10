'use client';

import { useMemo, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ChevronRight, MessageCircle } from 'lucide-react';
import type { PublicCatalog, PublicProduct } from '@/lib/catalogos';
import { SERIF, TiendaShell } from './TiendaLayout';
import TiendaProductCard, { TiendaPrice } from './TiendaProductCard';
import { relatedProducts, themeOf, tiendaHref, tiendaWhatsapp } from './tienda-utils';

/** Ficha del producto dentro de la tienda del mayorista: misma cabecera, marca y pie que la portada. */
export default function TiendaProducto({ catalogo, slug, producto }: { catalogo: PublicCatalog; slug: string; producto: PublicProduct }) {
  const c = catalogo.configuracion;
  const theme = useMemo(() => themeOf(c), [c]);
  const [active, setActive] = useState(0);
  const fotos = producto.imagenes.length ? producto.imagenes.slice(0, 10) : producto.imagen ? [producto.imagen] : [];
  const wa = tiendaWhatsapp(c, producto);
  const related = useMemo(() => relatedProducts(catalogo.productos, producto), [catalogo.productos, producto]);

  return (
    <TiendaShell catalogo={catalogo} slug={slug} theme={theme} categoria={producto.categoria}>
      <main className="mx-auto max-w-[1280px] px-4 pb-4 pt-6 sm:px-8" id="contenido">
        <nav aria-label="Ruta" className="flex flex-wrap items-center gap-1 text-xs text-stone-400">
          <Link href={tiendaHref(slug)} className="hover:text-stone-800">Inicio</Link>
          {producto.categoria && (<><ChevronRight size={12} /><Link href={tiendaHref(slug, { categoria: producto.categoria })} className="hover:text-stone-800">{producto.categoria}</Link></>)}
          <ChevronRight size={12} /><span aria-current="page" className="truncate text-stone-600">{producto.nombre}</span>
        </nav>

        <div className="mt-6 grid gap-8 md:grid-cols-2 lg:gap-14">
          <div data-testid="tienda-galeria">
            <div className={`relative aspect-[4/5] overflow-hidden bg-stone-100 ${theme.radius === 'rounded-none' ? '' : 'rounded-2xl'}`}>
              {fotos[active] ? <Image key={fotos[active]} src={fotos[active]} alt={producto.nombre} fill priority sizes="(max-width:768px) 100vw, 600px" className="tw-rise object-cover" /> : <div className="flex h-full items-center justify-center text-sm text-stone-300">Sin imagen</div>}
            </div>
            {fotos.length > 1 && (
              <ul className="mt-3 flex gap-2 overflow-x-auto pb-1" aria-label="Fotos del producto">
                {fotos.map((src, i) => (
                  <li key={src} className="shrink-0">
                    <button type="button" onClick={() => setActive(i)} aria-label={`Ver foto ${i + 1}`} aria-current={i === active} className={`relative block h-20 w-16 cursor-pointer overflow-hidden border-2 transition-opacity sm:h-24 sm:w-20 ${i === active ? '' : 'border-transparent opacity-60 hover:opacity-100'}`} style={i === active ? { borderColor: theme.accent } : undefined}>
                      <Image src={src} alt="" fill sizes="80px" className="object-cover" />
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
            {wa ? (
              <a href={wa} target="_blank" rel="noopener noreferrer" data-testid="tienda-whatsapp" className={`mt-8 inline-flex min-h-[52px] w-full items-center justify-center gap-2 px-8 text-[12px] font-semibold uppercase tracking-[0.16em] transition-opacity hover:opacity-90 sm:w-auto ${theme.radius}`} style={{ background: theme.primary, color: theme.onPrimary }}><MessageCircle size={16} /> Consultar por WhatsApp</a>
            ) : <p className="mt-8 text-sm text-stone-400">Para más información, contacta directamente a {c.negocio}.</p>}
            <Link href={tiendaHref(slug)} className="mt-6 inline-block text-sm text-stone-500 underline underline-offset-4 hover:text-stone-900">← Seguir viendo la tienda</Link>
          </div>
        </div>

        {related.length > 0 && (
          <section className="mt-20" aria-labelledby="t-relacionados" data-testid="tienda-relacionados">
            <h2 id="t-relacionados" className="text-center text-2xl sm:text-3xl" style={{ fontFamily: SERIF }}>También te puede gustar</h2>
            <div className="mt-8 grid grid-cols-2 gap-x-4 gap-y-10 lg:grid-cols-4 lg:gap-x-6">
              {related.map((p, i) => <TiendaProductCard key={p.id} producto={p} slug={slug} theme={theme} mostrarPrecios={c.mostrar_precios} index={i} />)}
            </div>
          </section>
        )}
      </main>
    </TiendaShell>
  );
}
