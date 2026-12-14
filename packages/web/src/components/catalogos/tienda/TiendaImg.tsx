'use client';

import { useEffect, useRef } from 'react';

/**
 * Foto de producto de la tienda web. En producción se pide ya redimensionada y comprimida a Cloudflare
 * (`/cdn-cgi/image/…`, con caché en el borde): las fotos originales de Supabase llegan a pesar cientos de KB
 * y se sirven con `Cache-Control: private, no-cache` (el navegador debe revalidarlas cada vez).
 * Si la versión redimensionada falla (entorno sin Cloudflare, cuota agotada, transformaciones desactivadas),
 * la imagen vuelve sola al original: nunca queda una foto rota.
 */
const PROD_HOSTS = ['dorellajoyeria.com', 'www.dorellajoyeria.com'];

function resizeEnabled(): boolean {
  if (process.env.NEXT_PUBLIC_TIENDA_IMG_RESIZE === '1') return true; // solo para pruebas locales con un emulador
  try { return PROD_HOSTS.includes(new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://dorellajoyeria.com').hostname); } catch { return false; }
}
const RESIZE = resizeEnabled();

const isSupabase = (src: string) => { try { const u = new URL(src); return u.protocol === 'https:' && u.hostname.endsWith('.supabase.co'); } catch { return false; } };

export function resizedUrl(src: string, width: number, quality = 75): string {
  return `/cdn-cgi/image/width=${width},quality=${quality},format=auto/${src}`;
}

export default function TiendaImg({ src, alt, widths, sizes, eager, quality = 75, className = '', onLoad }: { src: string; alt: string; widths: number[]; sizes: string; eager?: boolean; quality?: number; className?: string; onLoad?: () => void }) {
  const ref = useRef<HTMLImageElement>(null);
  const resize = RESIZE && isSupabase(src);
  const mid = widths[Math.floor(widths.length / 2)];

  const fallback = () => {
    const el = ref.current;
    if (!el || el.dataset.fb) return;
    el.dataset.fb = '1'; el.removeAttribute('srcset'); el.src = src;
  };
  // Si el error ocurrió antes de hidratar, el evento ya pasó: se detecta al montar.
  useEffect(() => { const el = ref.current; if (el && resize && el.complete && el.naturalWidth === 0) fallback(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      key={src} // si cambia la foto se reinicia el retorno al original (un fallo anterior no debe afectar a la nueva)
      ref={ref}
      src={resize ? resizedUrl(src, mid, quality) : src}
      srcSet={resize ? widths.map((w) => `${resizedUrl(src, w, quality)} ${w}w`).join(', ') : undefined}
      sizes={resize ? sizes : undefined}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      fetchPriority={eager ? 'high' : 'auto'}
      decoding="async"
      onError={resize ? fallback : undefined}
      onLoad={onLoad}
      className={className}
    />
  );
}
