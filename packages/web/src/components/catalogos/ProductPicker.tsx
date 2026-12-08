'use client';

import { useCallback, useEffect, useState } from 'react';
import Image from 'next/image';
import { Check, Loader2, Search, X } from 'lucide-react';
import { useToast } from '@/context/ToastProvider';
import { request } from '@/hooks/useApi';

interface PickerProduct { id: string; sku: string; nombre: string; imagenes: string[]; categoria: { id: string; nombre: string } | null }
interface Category { id: string; nombre: string }

export default function ProductPicker({ catalogId, base, existing, onClose, onAdded }: { catalogId: string; base: string; existing: Set<string>; onClose: () => void; onAdded: () => Promise<void> }) {
  const { showToast } = useToast();
  const [products, setProducts] = useState<PickerProduct[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const [hasNext, setHasNext] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  useEffect(() => { const t = setTimeout(() => setQ(search.trim()), 300); return () => clearTimeout(t); }, [search]);
  useEffect(() => { request('GET', '/api/categories').then((r) => { if (r.success) setCategories(r.data); }).catch(() => {}); }, []);

  const load = useCallback(async (p: number, append: boolean) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(p), pageSize: '24' });
      if (q) params.set('search', q);
      if (category) params.set('categoryId', category);
      const res = await request('GET', `${base}/productos?${params}`);
      if (res.success) { setProducts((cur) => (append ? [...cur, ...res.data] : res.data)); setHasNext(!!res.meta?.hasNextPage); setPage(p); }
    } catch (e) { showToast((e as Error).message, 'error'); } finally { setLoading(false); }
  }, [base, q, category, showToast]);

  useEffect(() => { void load(1, false); }, [load]);

  const toggle = (id: string) => setSelected((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function addSelected() {
    setSaving(true);
    try {
      const res = await request('POST', `${base}/${catalogId}/productos`, { productos: [...selected].map((productId) => ({ productId })) });
      if (!res.success) return showToast(res.error?.message || 'No se pudieron agregar', 'error');
      showToast(`${res.data.length} producto(s) agregados`);
      await onAdded();
      onClose();
    } catch (e) { showToast((e as Error).message, 'error'); } finally { setSaving(false); }
  }

  async function addAll() {
    setSaving(true);
    try {
      const res = await request('POST', `${base}/${catalogId}/productos/todos`);
      if (!res.success) return showToast(res.error?.message || 'No se pudieron agregar', 'error');
      showToast(`${res.data.added} producto(s) agregados`);
      await onAdded();
      onClose();
    } catch (e) { showToast((e as Error).message, 'error'); } finally { setSaving(false); }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div role="dialog" aria-label="Agregar productos" onClick={(e) => e.stopPropagation()} className="relative flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-stone-100 p-5">
          <h2 className="text-lg font-semibold text-stone-800" style={{ fontFamily: 'var(--font-display)' }}>Agregar productos</h2>
          <button onClick={onClose} aria-label="Cerrar" className="cursor-pointer text-stone-400 hover:text-stone-600"><X size={18} /></button>
        </div>
        <div className="flex flex-col gap-3 border-b border-stone-100 p-4 sm:flex-row">
          <div className="relative flex-1"><Search size={14} className="absolute left-3 top-3 text-stone-400" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por nombre o código" aria-label="Buscar producto" className="w-full rounded-lg border border-stone-200 py-2 pl-9 pr-3 text-sm focus:border-wine focus:outline-none" /></div>
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Categoría" className="rounded-lg border border-stone-200 px-3 py-2 text-sm">
            <option value="">Todas las categorías</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </div>
        <div className="min-h-[200px] flex-1 overflow-y-auto p-4">
          {products.length === 0 && !loading ? <p className="py-12 text-center text-sm text-stone-400">No hay productos que coincidan.</p> : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {products.map((p) => {
                const inCatalog = existing.has(p.id);
                const isSel = selected.has(p.id);
                return (
                  <li key={p.id}>
                    <button type="button" disabled={inCatalog} onClick={() => toggle(p.id)} aria-pressed={isSel} className={`flex w-full cursor-pointer items-center gap-3 rounded-lg border p-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${isSel ? 'border-wine bg-wine/[0.04]' : 'border-stone-200 hover:border-stone-300'}`}>
                      <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded bg-stone-100">{p.imagenes?.[0] && <Image src={p.imagenes[0]} alt="" fill sizes="48px" className="object-cover" />}</div>
                      <div className="min-w-0 flex-1"><p className="truncate text-sm text-stone-700">{p.nombre}</p><p className="truncate text-[11px] text-stone-400">{p.sku} · {p.categoria?.nombre}</p></div>
                      {inCatalog ? <span className="text-[10px] text-stone-400">Ya está</span> : isSel ? <Check size={16} className="text-wine" /> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {loading && <div className="py-6 text-center"><Loader2 className="mx-auto animate-spin text-wine" size={22} /></div>}
          {hasNext && !loading && <button onClick={() => load(page + 1, true)} className="mx-auto mt-4 block cursor-pointer text-sm text-wine hover:underline">Cargar más</button>}
        </div>
        <div className="flex flex-col gap-2 border-t border-stone-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <button onClick={addAll} disabled={saving} className="cursor-pointer text-xs text-stone-500 underline-offset-4 hover:text-wine hover:underline disabled:opacity-50">Agregar todos los productos activos</button>
          <div className="flex items-center gap-3">
            <span className="text-xs text-stone-400">{selected.size} seleccionado(s)</span>
            <button onClick={addSelected} disabled={saving || selected.size === 0} className="flex cursor-pointer items-center gap-2 bg-wine px-6 py-2.5 text-[11px] font-medium uppercase tracking-[0.1em] text-white hover:bg-wine-light disabled:opacity-40">{saving && <Loader2 size={14} className="animate-spin" />} Agregar</button>
          </div>
        </div>
      </div>
    </div>
  );
}
