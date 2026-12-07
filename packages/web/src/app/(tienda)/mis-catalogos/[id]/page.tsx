'use client';

import { use, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Copy, ExternalLink, Loader2 } from 'lucide-react';
import { useAuth } from '@/context/AuthProvider';
import { useToast } from '@/context/ToastProvider';
import { request } from '@/hooks/useApi';
import { catalogApiBase, publicUrl, type EditorCatalog } from '@/components/catalogos/catalog-api';
import DesignTab from '@/components/catalogos/DesignTab';
import ProductsTab from '@/components/catalogos/ProductsTab';
import PricingTab from '@/components/catalogos/PricingTab';

const TABS = [['diseno', 'Diseño y datos'], ['productos', 'Productos'], ['precios', 'Precios']] as const;
type Tab = (typeof TABS)[number][0];

export default function EditarCatalogoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user } = useAuth();
  const { showToast } = useToast();
  const base = catalogApiBase(user?.role);
  const [catalog, setCatalog] = useState<EditorCatalog | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'notfound' | 'error'>('loading');
  const [tab, setTab] = useState<Tab>('diseno');

  const load = useCallback(async () => {
    try {
      const res = await request('GET', `${base}/${id}`);
      if (res.success) { setCatalog(res.data); setState('ok'); }
      else setState(res.error?.code === 'NOT_FOUND' ? 'notfound' : 'error');
    } catch { setState('error'); }
  }, [base, id]);

  useEffect(() => { void load(); }, [load]);

  async function toggle() {
    if (!catalog) return;
    try {
      const res = await request('POST', `${base}/${catalog.id}/toggle`);
      if (!res.success) return showToast(res.error?.message || 'No se pudo cambiar el estado', 'error');
      await load();
    } catch (e) { showToast((e as Error).message, 'error'); }
  }

  async function copyLink() {
    if (!catalog) return;
    try { await navigator.clipboard.writeText(publicUrl(catalog.slug)); showToast('Enlace copiado'); } catch { showToast('No se pudo copiar el enlace', 'error'); }
  }

  if (state === 'loading') return <div className="py-32 text-center"><Loader2 className="mx-auto animate-spin text-wine" size={30} /></div>;
  if (state !== 'ok' || !catalog) {
    return (
      <div className="mx-auto max-w-xl px-6 py-24 text-center">
        <p className="text-xl text-stone-700" style={{ fontFamily: 'var(--font-display)' }}>{state === 'notfound' ? 'Catálogo no encontrado' : 'No pudimos cargar el catálogo'}</p>
        <Link href="/mis-catalogos" className="mt-4 inline-block text-sm text-wine hover:underline">Volver a mis catálogos</Link>
      </div>
    );
  }

  const isAdmin = user?.role === 'admin';
  const ajeno = isAdmin && catalog.propietario && catalog.propietario.id !== user?.id;

  return (
    <div className="min-h-screen flex-1 bg-white">
      <div className="mx-auto max-w-[1000px] px-6 py-8">
        <Link href={ajeno ? '/admin/catalogos' : '/mis-catalogos'} className="mb-5 inline-flex items-center gap-2 text-[11px] uppercase tracking-wide text-stone-400 hover:text-wine"><ArrowLeft size={14} /> {ajeno ? 'Catálogos de clientes' : 'Mis catálogos'}</Link>

        <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="truncate text-2xl text-stone-800 sm:text-3xl" style={{ fontFamily: 'var(--font-display)' }}>{catalog.nombre}</h1>
            <p className="mt-1 text-xs text-stone-400">/c/{catalog.slug}{ajeno && <> · Propietario: {catalog.propietario.nombre} {catalog.propietario.apellido} ({catalog.propietario.email})</>}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-3 py-1 text-[10px] font-semibold uppercase tracking-wider ${catalog.activo ? 'bg-emerald-50 text-emerald-600' : 'bg-stone-100 text-stone-500'}`}>{catalog.activo ? 'Publicado' : 'Inactivo'}</span>
            <button onClick={toggle} disabled={!catalog.activo && catalog.bloqueadoPorAdmin && !isAdmin} className="cursor-pointer rounded border border-stone-200 px-3 py-1.5 text-xs text-stone-600 hover:border-wine hover:text-wine disabled:cursor-not-allowed disabled:opacity-40">{catalog.activo ? 'Desactivar' : 'Activar'}</button>
            <button onClick={copyLink} className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-stone-200 px-3 py-1.5 text-xs text-stone-600 hover:border-wine hover:text-wine"><Copy size={13} /> Copiar enlace</button>
            <a href={`/c/${catalog.slug}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded bg-wine px-3 py-1.5 text-xs text-white hover:bg-wine-light"><ExternalLink size={13} /> Ver catálogo</a>
          </div>
        </div>

        {!catalog.activo && (
          <p className="mb-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-700">
            {catalog.bloqueadoPorAdmin ? 'La administración desactivó este catálogo; solo ella puede reactivarlo.' : 'Este catálogo está inactivo: el enlace público no funciona hasta que lo actives.'}
          </p>
        )}

        <div role="tablist" className="mb-6 flex gap-1 border-b border-stone-200">
          {TABS.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`cursor-pointer border-b-2 px-4 py-2.5 text-xs font-medium uppercase tracking-wider transition-colors ${tab === k ? 'border-wine text-wine' : 'border-transparent text-stone-400 hover:text-stone-600'}`}>{label}</button>
          ))}
        </div>

        {tab === 'diseno' && <DesignTab key={catalog.id} catalog={catalog} base={base} onChange={load} />}
        {tab === 'productos' && <ProductsTab catalog={catalog} base={base} onChange={load} />}
        {tab === 'precios' && <PricingTab key={JSON.stringify(catalog.reglas)} catalog={catalog} base={base} onChange={load} />}
      </div>
    </div>
  );
}
