'use client';

import { safeColor, readableOn, type PublicCatalog } from '@/lib/catalogos';
import { EmptyState, Logo, Link, Price, PrintButton, PRINT_CSS, ProductImage, WhatsAppButton, productHref } from './shared';

/** Clásico: encabezado de color, cuadrícula de tres columnas, tarjetas blancas. */
export default function ClasicoTemplate({ catalogo, slug }: { catalogo: PublicCatalog; slug: string }) {
  const c = catalogo.configuracion;
  const primary = safeColor(c.color_principal, '#1A1A1A');
  const accent = safeColor(c.color_secundario, '#C9A84C');
  const onPrimary = readableOn(primary);

  return (
    <div className="min-h-screen bg-white" data-plantilla="clasico">
      <style>{PRINT_CSS}</style>
      <header className="py-8 text-center sm:py-12" style={{ backgroundColor: primary, color: onPrimary }}>
        <div className="px-6"><Logo catalogo={catalogo} light={onPrimary === '#ffffff'} /></div>
        <div className="mx-auto mt-4 h-px w-16" style={{ backgroundColor: accent }} />
      </header>

      <div className="no-print mx-auto flex max-w-[1000px] justify-end px-6 pt-6"><PrintButton titulo={c.negocio || catalogo.nombre} /></div>

      <main className="mx-auto max-w-[1000px] px-6 py-8 sm:py-10">
        {catalogo.productos.length === 0 ? <EmptyState /> : (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 sm:gap-8 lg:grid-cols-3">
            {catalogo.productos.map((p, i) => (
              <article key={p.id} className="print-avoid group text-center">
                <Link href={productHref(slug, p)} className="block">
                  <ProductImage producto={p} priority={i < 3} />
                  <h2 className="mt-4 text-sm font-medium uppercase tracking-wide text-stone-700">{p.nombre}</h2>
                </Link>
                {p.material && <p className="mt-1 text-xs text-stone-400">{p.material}</p>}
                <Price producto={p} mostrar={c.mostrar_precios} color={primary} className="mt-2 text-lg" />
                <WhatsAppButton catalogo={catalogo} producto={p} label="Consultar" className="no-print mt-3 inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-[11px] font-medium uppercase tracking-wider transition-colors hover:bg-stone-50" style={{ borderColor: accent, color: primary }} />
              </article>
            ))}
          </div>
        )}
      </main>
      <WhatsAppButton catalogo={catalogo} floating />
    </div>
  );
}
