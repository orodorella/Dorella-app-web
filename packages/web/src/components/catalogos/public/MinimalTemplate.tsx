'use client';

import { safeColor, type PublicCatalog } from '@/lib/catalogos';
import { EmptyState, Logo, Link, Price, PrintButton, PRINT_CSS, ProductImage, WhatsAppButton, productHref } from './shared';

/** Minimalista: barra delgada fija, cuatro columnas compactas, nombre y precio en línea. */
export default function MinimalTemplate({ catalogo, slug }: { catalogo: PublicCatalog; slug: string }) {
  const c = catalogo.configuracion;
  const primary = safeColor(c.color_principal, '#1A1A1A');
  const accent = safeColor(c.color_secundario, '#C9A84C');

  return (
    <div className="min-h-screen bg-white" data-plantilla="minimal">
      <style>{PRINT_CSS}</style>
      <header className="sticky top-0 z-20 border-b border-stone-100 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-5 py-3">
          <div style={{ color: primary }}><Logo catalogo={catalogo} className="h-8 object-contain text-lg font-medium sm:text-xl" /></div>
          <div className="flex items-center gap-3">
            <PrintButton titulo={c.negocio || catalogo.nombre} />
            <WhatsAppButton catalogo={catalogo} label="WhatsApp" className="no-print inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium text-white" style={{ backgroundColor: primary }} />
          </div>
        </div>
        <div className="h-0.5" style={{ backgroundColor: accent }} />
      </header>

      <main className="mx-auto max-w-[1200px] px-5 py-8">
        {catalogo.productos.length === 0 ? <EmptyState /> : (
          <div className="grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3 lg:grid-cols-4">
            {catalogo.productos.map((p, i) => (
              <article key={p.id} className="print-avoid group">
                <Link href={productHref(slug, p)} className="block">
                  <ProductImage producto={p} sizes="(max-width:768px) 50vw, 25vw" priority={i < 4} />
                  <div className="mt-2.5 flex items-baseline justify-between gap-2">
                    <h2 className="truncate text-[13px] text-stone-700">{p.nombre}</h2>
                    <Price producto={p} mostrar={c.mostrar_precios} color={primary} className="shrink-0 text-[13px]" />
                  </div>
                </Link>
                {p.material && <p className="truncate text-[11px] text-stone-400">{p.material}</p>}
                {p.agotado && <p data-testid="catalogo-agotado" className="text-[11px] font-semibold uppercase tracking-[0.2em] text-stone-400">Agotado</p>}
              </article>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
