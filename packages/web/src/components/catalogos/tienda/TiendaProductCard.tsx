'use client';

import { useState } from 'react';
import Link from 'next/link';
import { formatPrice, type PublicProduct } from '@/lib/catalogos';
import { SERIF } from './TiendaLayout';
import TiendaImg from './TiendaImg';
import type { Theme } from './tienda-utils';

export function TiendaPrice({ producto, mostrar, theme, className = '' }: { producto: PublicProduct; mostrar: boolean; theme: Theme; className?: string }) {
  if (producto.precio) return <p className={`font-semibold ${className}`} style={{ color: theme.ink }}>{formatPrice(producto.precio)}</p>;
  if (mostrar) return <p className={`text-sm italic text-stone-400 ${className}`}>Consultar precio</p>;
  return null;
}

const CARD_WIDTHS = [240, 360, 480, 720];
const CARD_SIZES = '(max-width:768px) 50vw, (max-width:1280px) 33vw, 25vw';

export default function TiendaProductCard({ producto, slug, theme, mostrarPrecios, priority, index = 0, onOpen }: { producto: PublicProduct; slug: string; theme: Theme; mostrarPrecios: boolean; priority?: boolean; index?: number; onOpen: (p: PublicProduct) => void }) {
  const second = producto.imagenes[1];
  // La segunda foto solo se pide cuando alguien apunta a la tarjeta: no duplica el peso de la cuadrícula.
  const [hover, setHover] = useState(false);
  return (
    <article className="tw-rise group" style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }} data-testid="tienda-card" onPointerEnter={() => second && setHover(true)} onFocus={() => second && setHover(true)}>
      <Link
        href={`/c/${slug}/p/${producto.id}`}
        prefetch={false}
        onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return; e.preventDefault(); onOpen(producto); }}
        className="block focus-visible:outline-none"
        aria-label={`Ver detalles de ${producto.nombre}`}
      >
        <div className={`relative aspect-[4/5] overflow-hidden bg-stone-100 ${theme.radius === 'rounded-none' ? '' : 'rounded-xl'}`}>
          {producto.imagen ? (
            <>
              <TiendaImg src={producto.imagen} alt={producto.nombre} widths={CARD_WIDTHS} sizes={CARD_SIZES} eager={priority} className={`absolute inset-0 h-full w-full object-cover transition-all duration-700 ${second ? 'group-hover:opacity-0' : 'group-hover:scale-[1.04]'}`} />
              {second && hover && <TiendaImg src={second} alt="" widths={CARD_WIDTHS} sizes={CARD_SIZES} className="absolute inset-0 h-full w-full object-cover opacity-0 transition-opacity duration-700 group-hover:opacity-100" />}
            </>
          ) : <div className="flex h-full items-center justify-center text-sm text-stone-300">Sin imagen</div>}
          {producto.agotado && <span data-testid="tienda-agotado" className="absolute left-3 top-3 rounded-sm bg-white/90 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-stone-600">Agotado</span>}
        </div>
        <div className="mt-3.5 px-0.5">
          {producto.categoria && <p className="text-[10px] uppercase tracking-[0.22em] text-stone-400">{producto.categoria}</p>}
          <h3 className="mt-1 line-clamp-2 text-[15px] leading-snug text-stone-800" style={{ fontFamily: SERIF }}>{producto.nombre}</h3>
          <TiendaPrice producto={producto} mostrar={mostrarPrecios} theme={theme} className="mt-1.5 text-[15px]" />
          <span className="mt-2 inline-block border-b pb-0.5 text-[11px] font-medium uppercase tracking-[0.16em] text-stone-500 transition-colors group-hover:text-stone-900" style={{ borderColor: theme.accent }}>Ver detalles</span>
        </div>
      </Link>
    </article>
  );
}
