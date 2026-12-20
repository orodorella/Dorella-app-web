'use client';

import Image from 'next/image';
import Link from 'next/link';
import { MessageCircle, Printer } from 'lucide-react';
import { formatPrice, productMessage, whatsappLink, type PublicCatalog, type PublicProduct } from '@/lib/catalogos';

export function Logo({ catalogo, className, light }: { catalogo: PublicCatalog; className?: string; light?: boolean }) {
  const { logo_url, negocio } = catalogo.configuracion;
  // eslint-disable-next-line @next/next/no-img-element
  if (logo_url) return <img src={logo_url} alt={negocio} className={className ?? 'mx-auto h-16 object-contain'} decoding="async" />;
  return (
    <h1 className={className ?? 'text-3xl sm:text-4xl'} style={{ fontFamily: "var(--font-serif), 'Playfair Display', serif", color: light ? '#fff' : undefined }}>
      {negocio}
    </h1>
  );
}

export function ProductImage({ producto, ratio = 'aspect-square', sizes = '(max-width:768px) 100vw, 33vw', priority }: { producto: PublicProduct; ratio?: string; sizes?: string; priority?: boolean }) {
  return producto.imagen ? (
    <div className={`relative ${ratio} overflow-hidden bg-stone-100`}>
      <Image src={producto.imagen} alt={producto.nombre} fill sizes={sizes} priority={priority} className="object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
    </div>
  ) : (
    <div className={`${ratio} flex items-center justify-center bg-stone-100`}>
      <span className="text-sm text-stone-300">Sin imagen</span>
    </div>
  );
}

export function Price({ producto, mostrar, color, className = '' }: { producto: PublicProduct; mostrar: boolean; color: string; className?: string }) {
  if (producto.precio) return <p className={`font-semibold ${className}`} style={{ color }}>{formatPrice(producto.precio)}</p>;
  if (mostrar) return <p className={`text-sm italic text-stone-400 ${className}`}>Consultar precio</p>;
  return null;
}

export function WhatsAppButton({ catalogo, producto, label, className, style, floating }: { catalogo: PublicCatalog; producto?: PublicProduct; label?: string; className?: string; style?: React.CSSProperties; floating?: boolean }) {
  // Un producto agotado no se ofrece por WhatsApp: el cliente vería "Consultar" y pediría algo que no hay.
  if (producto?.agotado && !floating) {
    return <span data-testid="catalogo-agotado" className="no-print mt-3 inline-block text-[11px] font-semibold uppercase tracking-[0.2em] text-stone-400">Agotado</span>;
  }
  const href = whatsappLink(catalogo.configuracion.whatsapp, productMessage(catalogo.configuracion.negocio, producto));
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label ?? 'Escribir por WhatsApp'}
      className={floating
        ? 'no-print fixed bottom-5 right-5 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-[#25D366] text-white shadow-lg transition-transform hover:scale-105'
        : className}
      style={floating ? undefined : style}
    >
      {floating ? <MessageCircle size={26} /> : (<><MessageCircle size={14} />{label ?? 'Consultar por WhatsApp'}</>)}
    </a>
  );
}

export function PrintButton({ titulo }: { titulo: string }) {
  function print() {
    const original = document.title;
    document.title = titulo;
    const restore = () => { document.title = original; window.removeEventListener('afterprint', restore); };
    window.addEventListener('afterprint', restore);
    window.print();
  }
  return (
    <button onClick={print} className="no-print inline-flex cursor-pointer items-center gap-2 rounded border border-stone-200 px-3 py-1.5 text-xs text-stone-500 transition-colors hover:border-stone-400 hover:text-stone-700">
      <Printer size={13} /> Imprimir / PDF
    </button>
  );
}

export function EmptyState() {
  return (
    <div className="py-24 text-center">
      <p className="text-lg text-stone-500" style={{ fontFamily: 'var(--font-serif)' }}>Este catálogo aún no tiene productos disponibles</p>
      <p className="mt-2 text-sm font-light text-stone-400">Vuelve pronto.</p>
    </div>
  );
}

export const PRINT_CSS = `@media print { .no-print { display: none !important; } body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } .print-avoid { break-inside: avoid; } }`;

export function productHref(slug: string, producto: PublicProduct) {
  return `/c/${slug}/p/${producto.id}`;
}

export { Link };
