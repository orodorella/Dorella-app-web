'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { MapPin, Menu, MessageCircle, Search, X } from 'lucide-react';
import type { PublicCatalog } from '@/lib/catalogos';
import { categoriesOf, socialLinks, tiendaHref, tiendaWhatsapp, type Theme } from './tienda-utils';

export const SERIF = "var(--font-serif), 'Playfair Display', serif";

/** Animaciones discretas; se desactivan con «reducir movimiento». */
export const TIENDA_CSS = `
@keyframes tw-rise { from { opacity: 0; transform: translateY(10px) } to { opacity: 1; transform: none } }
.tw-rise { animation: tw-rise .55s cubic-bezier(.22,.61,.36,1) both }
@media (prefers-reduced-motion: reduce) { .tw-rise { animation: none } * { scroll-behavior: auto !important; transition-duration: .01ms !important } }
`;

function TikTokIcon({ size = 18 }: { size?: number }) {
  return (<svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.6 5.8A4.3 4.3 0 0 1 15.5 3h-3.1v12.4a2.6 2.6 0 1 1-2.6-2.6c.3 0 .5 0 .8.1V9.7a5.7 5.7 0 1 0 4.9 5.7V9a7.3 7.3 0 0 0 4.3 1.4V7.3a4.3 4.3 0 0 1-3.2-1.5Z" /></svg>);
}
function InstagramIcon({ size = 18 }: { size?: number }) {
  return (<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.3" cy="6.7" r="1" fill="currentColor" stroke="none" /></svg>);
}
function FacebookIcon({ size = 18 }: { size?: number }) {
  return (<svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.5 21v-7.5h2.6l.4-3h-3V8.6c0-.9.3-1.5 1.6-1.5h1.5V4.4c-.3 0-1.2-.1-2.2-.1-2.3 0-3.9 1.4-3.9 4v2.2H8v3h2.5V21h3Z" /></svg>);
}
const SocialIcon = ({ id, size }: { id: 'instagram' | 'facebook' | 'tiktok'; size?: number }) =>
  id === 'instagram' ? <InstagramIcon size={size} /> : id === 'facebook' ? <FacebookIcon size={size} /> : <TikTokIcon size={size} />;

export function Brand({ catalogo, theme, light, className = '' }: { catalogo: PublicCatalog; theme: Theme; light?: boolean; className?: string }) {
  const { logo_url, negocio } = catalogo.configuracion;
  /* eslint-disable-next-line @next/next/no-img-element */
  if (logo_url) return <img src={logo_url} alt={negocio} className={`h-9 w-auto max-w-[170px] object-contain sm:h-11 ${className}`} decoding="async" />;
  return <span className={`block truncate text-xl leading-none sm:text-2xl ${className}`} style={{ fontFamily: SERIF, color: light ? theme.onDark : theme.ink }}>{negocio}</span>;
}

interface HeaderProps {
  catalogo: PublicCatalog; slug: string; theme: Theme;
  categoria?: string | null; q?: string;
  /** Los filtros y la vuelta al inicio se resuelven en el navegador, sin pedir nada al servidor. */
  onFilter: (next: { categoria?: string | null; q?: string }) => void;
}

export function TiendaHeader({ catalogo, slug, theme, categoria = null, q = '', onFilter }: HeaderProps) {
  const c = catalogo.configuracion;
  const categorias = categoriesOf(catalogo.productos);
  const wa = tiendaWhatsapp(c);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(q);
  const searchId = useId();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => setText(q), [q]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [open]);

  function change(value: string) {
    setText(value);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => onFilter({ q: value }), 200);
  }
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (timer.current) clearTimeout(timer.current);
    onFilter({ q: text });
    setOpen(false);
  }
  const go = (cat: string | null) => (e: React.MouseEvent) => {
    setOpen(false);
    e.preventDefault(); onFilter({ categoria: cat, q: '' });
  };

  const search = (idSuffix: string) => (
    <form role="search" onSubmit={submit} className="relative w-full">
      <label htmlFor={searchId + idSuffix} className="sr-only">Buscar productos</label>
      <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400" />
      <input id={searchId + idSuffix} type="search" value={text} onChange={(e) => change(e.target.value)} placeholder="Buscar por nombre o código" autoComplete="off" enterKeyHint="search"
        className={`h-11 w-full border border-stone-200 bg-stone-50 pl-10 pr-4 text-sm text-stone-800 placeholder:text-stone-400 focus:bg-white focus:outline-none focus:ring-2 ${theme.radius === 'rounded-none' ? '' : 'rounded-full'}`} style={{ '--tw-ring-color': theme.accent } as React.CSSProperties} />
    </form>
  );

  const linkCls = (active: boolean) => `relative whitespace-nowrap py-3 text-[13px] tracking-wide transition-colors ${active ? 'font-semibold' : 'text-stone-500 hover:text-stone-900'}`;
  const underline = (active: boolean) => active && <span className="absolute inset-x-0 bottom-0 h-0.5" style={{ background: theme.accent }} />;

  return (
    <header className="sticky top-0 z-40 border-b border-stone-200 bg-white/95 backdrop-blur" data-testid="tienda-header">
      {c.eslogan && <div className="px-4 py-1.5 text-center text-[11px] tracking-[0.18em] uppercase" style={{ background: theme.dark, color: theme.onDark }}>{c.eslogan}</div>}
      <div className="mx-auto flex h-16 max-w-[1280px] items-center gap-3 px-4 sm:px-8">
        <button type="button" onClick={() => setOpen(true)} aria-label="Abrir menú" aria-expanded={open} className="-ml-2 flex h-11 w-11 cursor-pointer items-center justify-center text-stone-700 md:hidden"><Menu size={22} /></button>
        <Link prefetch={false} href={tiendaHref(slug)} onClick={go(null)} aria-label={`${c.negocio}: inicio`} className="min-w-0 shrink-0"><Brand catalogo={catalogo} theme={theme} /></Link>
        <div className="mx-auto hidden w-full max-w-md md:block">{search('-d')}</div>
        <div className="ml-auto flex items-center gap-2 md:ml-0">
          {wa && (
            <a href={wa} target="_blank" rel="noopener noreferrer" aria-label="Escribir por WhatsApp" className={`inline-flex h-11 items-center gap-2 px-3.5 text-[12px] font-semibold uppercase tracking-wider transition-opacity hover:opacity-90 sm:px-5 ${theme.radius}`} style={{ background: theme.primary, color: theme.onPrimary }}>
              <MessageCircle size={16} /><span className="hidden sm:inline">WhatsApp</span>
            </a>
          )}
        </div>
      </div>
      <nav aria-label="Categorías" className="hidden border-t border-stone-100 md:block">
        <ul className="mx-auto flex max-w-[1280px] items-center gap-8 overflow-x-auto px-8">
          <li><Link prefetch={false} href={tiendaHref(slug)} onClick={go(null)} aria-current={!categoria && !q ? 'page' : undefined} className={linkCls(!categoria && !q)}>Inicio{underline(!categoria && !q)}</Link></li>
          {categorias.map((cat) => (
            <li key={cat.nombre}><Link prefetch={false} href={tiendaHref(slug, { categoria: cat.nombre })} onClick={go(cat.nombre)} aria-current={categoria === cat.nombre ? 'page' : undefined} className={linkCls(categoria === cat.nombre)}>{cat.nombre}{underline(categoria === cat.nombre)}</Link></li>
          ))}
        </ul>
      </nav>

      {open && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Menú">
          <button type="button" aria-label="Cerrar menú" className="absolute inset-0 bg-black/45" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 flex w-[82%] max-w-sm flex-col bg-white shadow-2xl">
            <div className="flex h-16 items-center justify-between border-b border-stone-100 px-4"><Brand catalogo={catalogo} theme={theme} /><button type="button" onClick={() => setOpen(false)} aria-label="Cerrar" className="flex h-11 w-11 cursor-pointer items-center justify-center text-stone-500"><X size={20} /></button></div>
            <div className="p-4">{search('-m')}</div>
            <nav aria-label="Categorías (móvil)" className="flex-1 overflow-y-auto px-4 pb-6">
              <Link prefetch={false} href={tiendaHref(slug)} onClick={go(null)} className="block border-b border-stone-100 py-3.5 text-[15px] text-stone-800">Inicio</Link>
              {categorias.map((cat) => (
                <Link key={cat.nombre} href={tiendaHref(slug, { categoria: cat.nombre })} onClick={go(cat.nombre)} className="flex items-center justify-between border-b border-stone-100 py-3.5 text-[15px] text-stone-800"><span>{cat.nombre}</span><span className="text-xs text-stone-400">{cat.count}</span></Link>
              ))}
            </nav>
          </div>
        </div>
      )}
    </header>
  );
}

export function TiendaFooter({ catalogo, slug, theme, onFilter }: { catalogo: PublicCatalog; slug: string; theme: Theme; onFilter: HeaderProps['onFilter'] }) {
  const c = catalogo.configuracion;
  const wa = tiendaWhatsapp(c);
  const socials = socialLinks(c);
  const categorias = categoriesOf(catalogo.productos);
  return (
    <footer className="mt-24" style={{ background: theme.dark, color: theme.onDark }} data-testid="tienda-footer">
      <div className="mx-auto grid max-w-[1280px] gap-10 px-4 py-14 sm:px-8 md:grid-cols-[1.4fr_1fr_1fr]">
        <div>
          <Brand catalogo={catalogo} theme={theme} light className="!text-2xl" />
          {c.texto_comercial && <p className="mt-4 max-w-md whitespace-pre-line text-sm font-light leading-relaxed opacity-80">{c.texto_comercial}</p>}
        </div>
        <div>
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.2em] opacity-60">Contacto</h2>
          <ul className="mt-4 space-y-3 text-sm">
            {wa && <li><a href={wa} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 underline-offset-4 hover:underline"><MessageCircle size={16} /> Escríbenos por WhatsApp</a></li>}
            {c.ciudad && <li className="flex items-center gap-2 opacity-90"><MapPin size={16} /> {c.ciudad}</li>}
          </ul>
          {socials.length > 0 && (
            <ul className="mt-5 flex gap-3" aria-label="Redes sociales">
              {socials.map((s) => (
                <li key={s.id}><a href={s.href} target="_blank" rel="noopener noreferrer" aria-label={s.label} className="flex h-10 w-10 items-center justify-center rounded-full border border-current/30 opacity-90 transition-opacity hover:opacity-100" style={{ borderColor: 'rgba(255,255,255,.3)' }}><SocialIcon id={s.id} /></a></li>
              ))}
            </ul>
          )}
        </div>
        {categorias.length > 0 && (
          <div>
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.2em] opacity-60">Explora</h2>
            <ul className="mt-4 space-y-3 text-sm">
              {categorias.map((cat) => <li key={cat.nombre}><Link prefetch={false} href={tiendaHref(slug, { categoria: cat.nombre })} onClick={(e) => { e.preventDefault(); onFilter({ categoria: cat.nombre, q: '' }); }} className="underline-offset-4 hover:underline">{cat.nombre}</Link></li>)}
            </ul>
          </div>
        )}
      </div>
      <div className="border-t px-4 py-5 text-center text-xs opacity-70" style={{ borderColor: 'rgba(255,255,255,.15)' }}>© {new Date().getFullYear()} {c.negocio}. Todos los derechos reservados.</div>
    </footer>
  );
}

export function TiendaShell({ catalogo, slug, theme, categoria, q, onFilter, children }: HeaderProps & { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-white text-stone-800" data-plantilla="tienda">
      <style>{TIENDA_CSS}</style>
      <TiendaHeader catalogo={catalogo} slug={slug} theme={theme} categoria={categoria} q={q} onFilter={onFilter} />
      {children}
      <TiendaFooter catalogo={catalogo} slug={slug} theme={theme} onFilter={onFilter} />
    </div>
  );
}
