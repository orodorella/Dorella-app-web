'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { PublicCatalog, PublicProduct } from '@/lib/catalogos';
import { TiendaShell } from './TiendaLayout';
import TiendaHome from './TiendaHome';
import TiendaProducto from './TiendaProducto';
import { categoriesOf, themeOf, tiendaHref } from './tienda-utils';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
/** Una tienda abierta mucho tiempo se vuelve a consultar al volver a la portada o a la pestaña. */
const STALE_MS = 60_000;

type View = { tipo: 'home' } | { tipo: 'producto'; id: string };

const viewFromLocation = (slug: string): View => {
  const m = window.location.pathname.match(new RegExp(`^/c/${slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/p/([0-9a-f-]{36})/?$`, 'i'));
  return m ? { tipo: 'producto', id: m[1] } : { tipo: 'home' };
};

async function getJson<T>(path: string): Promise<{ status: number; data?: T }> {
  try {
    const r = await fetch(`${API}${path}`, { cache: 'no-store' });
    const j = await r.json().catch(() => null);
    return { status: r.status, data: j?.success ? (j.data as T) : undefined };
  } catch { return { status: 0 }; } // sin red: se conserva lo que ya está en pantalla
}

/**
 * Tienda web completa en el navegador. Portada, categorías, búsqueda y fichas se navegan SIN pedir nada al servidor:
 * la información ya llegó con la primera carga (sin caché persistente) y se vuelve a validar en segundo plano, de modo que
 * un producto retirado, un precio nuevo o un catálogo desactivado se reflejan en cuanto la API lo confirma.
 * Cada vista conserva su dirección propia (/c/<slug>, /c/<slug>/p/<id>) para compartir, recargar y usar «Atrás».
 */
export default function TiendaApp({ catalogo, slug, initialProductId }: { catalogo: PublicCatalog; slug: string; initialProductId?: string }) {
  const [data, setData] = useState(catalogo);
  const [gone, setGone] = useState(false);
  const [view, setView] = useState<View>(initialProductId ? { tipo: 'producto', id: initialProductId } : { tipo: 'home' });
  const params = useSearchParams(); // igual en servidor y navegador: sin diferencias de hidratación
  const [filters, setFilters] = useState<{ categoria: string | null; q: string }>(() => {
    const sp = params;
    const cat = initialProductId ? null : sp.get('categoria');
    return { categoria: cat && categoriesOf(catalogo.productos).some((x) => x.nombre === cat) ? cat : null, q: initialProductId ? '' : (sp.get('q') ?? '').slice(0, 60) };
  });
  const theme = useMemo(() => themeOf(data.configuracion), [data.configuracion]);
  const loadedAt = useRef(Date.now());
  const verified = useRef(new Set<string>(initialProductId ? [initialProductId] : [])); // fichas ya confirmadas por el servidor en esta visita
  const scrolls = useRef(new Map<string, number>());
  const filtersRef = useRef(filters); filtersRef.current = filters;
  const dataRef = useRef(data); dataRef.current = data;
  const pendingScroll = useRef<number | null>(null);
  const [missing, setMissing] = useState<Set<string>>(new Set());

  const validCat = (v: string | null | undefined) => (v && categoriesOf(dataRef.current.productos).some((x) => x.nombre === v) ? v : null);
  const urlOf = (v: View, f = filtersRef.current) => (v.tipo === 'producto' ? `/c/${slug}/p/${v.id}` : tiendaHref(slug, { categoria: f.categoria, q: f.q.trim() }));

  const navigate = useCallback((next: View, f = filtersRef.current, replace = false) => {
    scrolls.current.set(window.location.pathname + window.location.search, window.scrollY);
    const url = urlOf(next, f);
    if (url !== window.location.pathname + window.location.search) window.history[replace ? 'replaceState' : 'pushState'](null, '', url);
    setFilters(f); setView(next);
    if (next.tipo === 'producto') window.scrollTo({ top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const onFilter = useCallback((next: { categoria?: string | null; q?: string }) => {
    const prev = filtersRef.current;
    const f = { categoria: next.categoria !== undefined ? validCat(next.categoria) : prev.categoria, q: next.q !== undefined ? next.q.slice(0, 60) : prev.q };
    if (next.categoria !== undefined && next.q === undefined) f.q = '';
    const sameFilters = f.categoria === prev.categoria && f.q === prev.q;
    const typing = next.categoria === undefined && next.q !== undefined && viewRef.current.tipo === 'home';
    if (sameFilters && viewRef.current.tipo === 'home') return;
    navigate({ tipo: 'home' }, f, typing); // escribir en el buscador reemplaza la entrada; cambiar de categoría crea una nueva
    if (viewRef.current.tipo !== 'home' || next.categoria !== undefined) window.scrollTo({ top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigate]);
  const viewRef = useRef(view); viewRef.current = view;

  const onOpen = useCallback((p: PublicProduct) => navigate({ tipo: 'producto', id: p.id }), [navigate]);
  const onHome = useCallback(() => navigate({ tipo: 'home' }), [navigate]);

  // Atrás / adelante del navegador
  useEffect(() => {
    const onPop = () => {
      const v = viewFromLocation(slug);
      const sp = new URLSearchParams(window.location.search);
      setFilters({ categoria: validCat(sp.get('categoria')), q: (sp.get('q') ?? '').slice(0, 60) });
      setView(v);
      // La posición se aplica DESPUÉS de que React repinte la vista (antes la página aún era corta y el navegador la recortaba).
      pendingScroll.current = v.tipo === 'producto' ? 0 : scrolls.current.get(window.location.pathname + window.location.search) ?? 0;
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  useLayoutEffect(() => {
    if (pendingScroll.current == null) return;
    const y = pendingScroll.current; pendingScroll.current = null;
    // Se mantiene la posición durante ~1 s: el navegador y el enrutador también tocan el scroll al volver, y la página termina
    // de componerse (fuentes, tarjetas) después del primer pintado. Si la persona empieza a desplazarse, se deja de forzar.
    let frames = 0; let stopped = false;
    const events = ['wheel', 'touchstart', 'keydown', 'mousedown'] as const;
    const stop = () => { stopped = true; events.forEach((e) => window.removeEventListener(e, stop)); };
    events.forEach((e) => window.addEventListener(e, stop, { passive: true }));
    const tick = () => {
      if (stopped) return;
      if (Math.abs(window.scrollY - y) > 1) window.scrollTo({ top: y });
      if (++frames < 70) requestAnimationFrame(tick); else stop();
    };
    tick();
    return stop;
  }, [view, filters]);

  // Validación en segundo plano
  const refreshCatalog = useCallback(async () => {
    const r = await getJson<PublicCatalog>(`/api/catalogos/p/${encodeURIComponent(slug)}`);
    if (r.status === 404) { setGone(true); return; }
    if (r.data) { setData(r.data); setGone(false); loadedAt.current = Date.now(); setMissing(new Set()); }
  }, [slug]);

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible' && Date.now() - loadedAt.current > STALE_MS) void refreshCatalog(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refreshCatalog]);
  useEffect(() => { if (view.tipo === 'home' && Date.now() - loadedAt.current > STALE_MS) void refreshCatalog(); }, [view.tipo, refreshCatalog]);

  const productoId = view.tipo === 'producto' ? view.id : null;
  useEffect(() => {
    if (!productoId || verified.current.has(productoId)) return;
    verified.current.add(productoId);
    let alive = true;
    getJson<{ producto: PublicProduct; catalogo: Pick<PublicCatalog, 'configuracion'> }>(`/api/catalogos/p/${encodeURIComponent(slug)}/productos/${productoId}`).then((r) => {
      if (!alive) return;
      if (r.status === 404) {
        // Puede ser el producto (retirado/oculto) o el catálogo entero (desactivado): se distingue consultando el catálogo.
        void getJson<PublicCatalog>(`/api/catalogos/p/${encodeURIComponent(slug)}`).then((c) => {
          if (!alive) return;
          if (c.status === 404) setGone(true);
          else if (c.data) { setData(c.data); loadedAt.current = Date.now(); }
          setMissing((m) => new Set(m).add(productoId));
        });
      } else if (r.data?.producto) {
        const fresh = r.data.producto;
        setData((d) => ({ ...d, configuracion: { ...d.configuracion, ...r.data!.catalogo.configuracion }, productos: d.productos.map((p) => (p.id === fresh.id ? fresh : p)) }));
        setMissing((m) => { if (!m.has(productoId)) return m; const n = new Set(m); n.delete(productoId); return n; });
      }
    });
    return () => { alive = false; verified.current.delete(productoId); };
  }, [productoId, slug]);

  const producto = view.tipo === 'producto' && !missing.has(view.id) ? data.productos.find((p) => p.id === view.id) ?? null : null;
  useEffect(() => { document.title = view.tipo === 'producto' && producto ? `${producto.nombre} · ${data.configuracion.negocio}` : data.configuracion.negocio || document.title; }, [view.tipo, producto, data.configuracion.negocio]);

  if (gone) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center px-6 text-center" data-testid="tienda-no-disponible" role="status">
        <p className="text-2xl text-stone-700" style={{ fontFamily: "var(--font-serif), serif" }}>Este catálogo ya no está disponible</p>
        <p className="mt-2 text-sm font-light text-stone-400">Escribe a quien te compartió el enlace para pedir uno actualizado.</p>
      </main>
    );
  }

  return (
    <TiendaShell catalogo={data} slug={slug} theme={theme} categoria={view.tipo === 'producto' ? producto?.categoria ?? null : filters.categoria} q={view.tipo === 'home' ? filters.q : ''} onFilter={onFilter}>
      {view.tipo === 'home'
        ? <TiendaHome catalogo={data} slug={slug} theme={theme} categoria={filters.categoria} q={filters.q} onFilter={onFilter} onOpen={onOpen} />
        : <TiendaProducto catalogo={data} slug={slug} theme={theme} producto={producto} onOpen={onOpen} onHome={onHome} onFilter={onFilter} />}
    </TiendaShell>
  );
}
