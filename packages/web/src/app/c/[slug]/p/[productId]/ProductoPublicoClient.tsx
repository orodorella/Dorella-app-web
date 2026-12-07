'use client';

import { useState } from 'react';
import Image from 'next/image';
import { ArrowLeft } from 'lucide-react';
import { safeColor, readableOn, type PublicCatalog, type PublicProduct } from '@/lib/catalogos';
import { Link, Logo, Price, WhatsAppButton } from '@/components/catalogos/public/shared';

/** Ficha de producto del catálogo: fotos, descripción, precio personalizado y contacto por WhatsApp. Sin carrito ni pagos. */
export default function ProductoPublico({ slug, catalogo, producto }: { slug: string; catalogo: Pick<PublicCatalog, 'nombre' | 'configuracion'>; producto: PublicProduct }) {
  const c = catalogo.configuracion;
  const primary = safeColor(c.color_principal, '#1A1A1A');
  const accent = safeColor(c.color_secundario, '#C9A84C');
  const [active, setActive] = useState(0);
  const full = { ...catalogo } as PublicCatalog;
  const image = producto.imagenes[active] ?? producto.imagen;

  return (
    <div className="min-h-screen bg-white" data-plantilla={c.plantilla}>
      <header className="py-5 text-center" style={{ backgroundColor: primary, color: readableOn(primary) }}>
        <Link href={`/c/${slug}`} className="inline-block px-6"><Logo catalogo={full} className="mx-auto h-10 object-contain text-xl" light={readableOn(primary) === '#ffffff'} /></Link>
      </header>
      <main className="mx-auto max-w-[1000px] px-6 py-8">
        <Link href={`/c/${slug}`} className="mb-6 inline-flex items-center gap-2 text-xs uppercase tracking-wide text-stone-500 hover:text-stone-800"><ArrowLeft size={14} /> Volver al catálogo</Link>
        <div className="grid gap-8 md:grid-cols-2">
          <div>
            <div className="relative aspect-square overflow-hidden bg-stone-100">
              {image ? <Image src={image} alt={producto.nombre} fill sizes="(max-width:768px) 100vw, 500px" priority className="object-cover" /> : <div className="flex h-full items-center justify-center text-sm text-stone-300">Sin imagen</div>}
            </div>
            {producto.imagenes.length > 1 && (
              <div className="mt-3 grid grid-cols-5 gap-2">
                {producto.imagenes.slice(0, 10).map((src, i) => (
                  <button key={src} type="button" onClick={() => setActive(i)} aria-label={`Ver foto ${i + 1}`} className={`relative aspect-square cursor-pointer overflow-hidden border-2 ${i === active ? '' : 'border-transparent opacity-70 hover:opacity-100'}`} style={i === active ? { borderColor: accent } : undefined}>
                    <Image src={src} alt="" fill sizes="100px" className="object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>
          <div>
            {producto.categoria && <p className="text-[10px] uppercase tracking-[0.3em] text-stone-400">{producto.categoria}</p>}
            <h1 className="mt-2 text-2xl text-stone-800 sm:text-3xl" style={{ fontFamily: 'var(--font-serif), serif' }}>{producto.nombre}</h1>
            <Price producto={producto} mostrar={c.mostrar_precios} color={primary} className="mt-3 text-2xl" />
            {producto.material && <p className="mt-4 text-sm text-stone-500">Material: {producto.material}</p>}
            {producto.descripcion && <p className="mt-4 whitespace-pre-line text-sm font-light leading-relaxed text-stone-600">{producto.descripcion}</p>}
            <WhatsAppButton catalogo={full} producto={producto} label="Consultar por WhatsApp" className="mt-8 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full px-8 text-[11px] font-semibold uppercase tracking-[0.16em]" style={{ backgroundColor: primary, color: readableOn(primary) }} />
            {!c.whatsapp && <p className="mt-6 text-xs text-stone-400">Para más información, contacta directamente a {c.negocio}.</p>}
          </div>
        </div>
      </main>
    </div>
  );
}
