'use client';

import { safeColor, type PublicCatalog } from '@/lib/catalogos';
import { EmptyState, Logo, Link, Price, PrintButton, PRINT_CSS, ProductImage, WhatsAppButton, productHref } from './shared';

/** Editorial: fondo marfil, titular serif, fotos grandes 4:5 en dos columnas. */
export default function EditorialTemplate({ catalogo, slug }: { catalogo: PublicCatalog; slug: string }) {
  const c = catalogo.configuracion;
  const primary = safeColor(c.color_principal, '#5B0E16');
  const accent = safeColor(c.color_secundario, '#C9A84C');

  return (
    <div className="min-h-screen" style={{ backgroundColor: '#FAFAF5' }} data-plantilla="editorial">
      <style>{PRINT_CSS}</style>
      <header className="px-6 pb-10 pt-14 text-center sm:pb-14 sm:pt-20">
        <p className="mb-5 text-[10px] font-medium uppercase tracking-[0.4em]" style={{ color: accent }}>Colección</p>
        <div style={{ color: primary }}><Logo catalogo={catalogo} className="text-[clamp(2rem,5vw,3.6rem)] leading-tight" /></div>
        <div className="mx-auto mt-6 flex max-w-[160px] items-center gap-3"><span className="h-px flex-1" style={{ backgroundColor: accent }} /><span className="h-1.5 w-1.5 rotate-45" style={{ backgroundColor: accent }} /><span className="h-px flex-1" style={{ backgroundColor: accent }} /></div>
        <div className="mt-6"><PrintButton titulo={c.negocio || catalogo.nombre} /></div>
      </header>

      <main className="mx-auto max-w-[1000px] px-6 pb-20">
        {catalogo.productos.length === 0 ? <EmptyState /> : (
          <div className="grid grid-cols-1 gap-x-10 gap-y-14 sm:grid-cols-2">
            {catalogo.productos.map((p, i) => (
              <article key={p.id} className={`print-avoid group ${i % 2 === 1 ? 'sm:mt-16' : ''}`}>
                <Link href={productHref(slug, p)} className="block">
                  <ProductImage producto={p} ratio="aspect-[4/5]" sizes="(max-width:640px) 100vw, 50vw" priority={i < 2} />
                </Link>
                <div className="pt-5 text-center">
                  {p.categoria && <p className="text-[10px] uppercase tracking-[0.3em] text-stone-400">{p.categoria}</p>}
                  <h2 className="mt-2 text-xl text-stone-800" style={{ fontFamily: 'var(--font-serif), serif' }}>{p.nombre}</h2>
                  <Price producto={p} mostrar={c.mostrar_precios} color={primary} className="mt-2 text-base tracking-wide" />
                  <WhatsAppButton catalogo={catalogo} producto={p} label="Consultar" className="no-print mt-4 inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.2em] underline-offset-4 hover:underline" style={{ color: primary }} />
                </div>
              </article>
            ))}
          </div>
        )}
      </main>
      <WhatsAppButton catalogo={catalogo} floating />
    </div>
  );
}
