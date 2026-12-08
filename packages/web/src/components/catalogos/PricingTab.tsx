'use client';

import { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useToast } from '@/context/ToastProvider';
import { request } from '@/hooks/useApi';
import { formatPrice } from '@/lib/catalogos';
import type { EditorCatalog, PriceRule } from './catalog-api';

type Draft = { tipo: '' | 'porcentaje' | 'fijo'; valor: string };
const key = (alcance: PriceRule['alcance'], refId: string) => `${alcance}:${refId}`;
const ORIGEN: Record<string, string> = { producto: 'Regla del producto', producto_heredado: 'Valor fijo anterior', categoria: 'Regla de la categoría', catalogo: 'Regla del catálogo', base: 'Precio de la tienda' };

function RuleInput({ draft, onChange, label }: { draft: Draft; onChange: (d: Draft) => void; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <select aria-label={`Tipo de regla: ${label}`} value={draft.tipo} onChange={(e) => onChange({ tipo: e.target.value as Draft['tipo'], valor: e.target.value ? draft.valor : '' })} className="rounded border border-stone-200 px-2 py-1.5 text-xs">
        <option value="">Sin regla</option>
        <option value="porcentaje">Porcentaje %</option>
        <option value="fijo">Valor fijo $</option>
      </select>
      {draft.tipo && <input aria-label={`Valor: ${label}`} inputMode="decimal" value={draft.valor} onChange={(e) => onChange({ ...draft, valor: e.target.value })} placeholder={draft.tipo === 'porcentaje' ? '+20 ó -10' : '50000'} className="w-28 rounded border border-stone-200 px-2 py-1.5 text-right text-xs" />}
    </div>
  );
}

export default function PricingTab({ catalog, base, onChange }: { catalog: EditorCatalog; base: string; onChange: () => Promise<void> }) {
  const { showToast } = useToast();
  const initial = useMemo(() => {
    const d: Record<string, Draft> = {};
    for (const r of catalog.reglas) d[key(r.alcance, r.refId)] = { tipo: r.tipo, valor: String(r.valor) };
    return d;
  }, [catalog.reglas]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const get = (k: string): Draft => drafts[k] ?? { tipo: '', valor: '' };
  const set = (k: string) => (d: Draft) => setDrafts((cur) => ({ ...cur, [k]: d }));

  const categories = useMemo(() => {
    const m = new Map<string, string>();
    for (const it of catalog.productos) if (it.product.categoryId) m.set(it.product.categoryId, it.product.categoria ?? 'Sin nombre');
    return [...m.entries()].map(([id, nombre]) => ({ id, nombre }));
  }, [catalog.productos]);

  const dirty = JSON.stringify(Object.fromEntries(Object.entries(drafts).filter(([, d]) => d.tipo))) !== JSON.stringify(Object.fromEntries(Object.entries(initial).filter(([, d]) => d.tipo)));

  async function save() {
    setError('');
    const reglas: Array<{ alcance: string; refId?: string; tipo: string; valor: number }> = [];
    for (const [k, d] of Object.entries(drafts)) {
      if (!d.tipo) continue;
      const [alcance, refId] = k.split(':');
      const valor = Number(d.valor.replace(',', '.'));
      if (d.valor.trim() === '' || !Number.isFinite(valor)) return setError('Escribe un valor numérico en cada regla activa.');
      reglas.push({ alcance, ...(alcance === 'catalogo' ? {} : { refId }), tipo: d.tipo, valor });
    }
    setSaving(true);
    try {
      const res = await request('PUT', `${base}/${catalog.id}/reglas`, { reglas });
      if (!res.success) { setError(res.error?.details?.[0]?.message || res.error?.message || 'No se pudieron guardar las reglas'); return; }
      showToast('Reglas de precio guardadas');
      await onChange();
    } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  }

  const catKey = key('catalogo', catalog.id);

  return (
    <div className="space-y-8">
      <div className="rounded-lg border border-gold/30 bg-champagne/20 p-4 text-xs leading-relaxed text-stone-600">
        Los precios se calculan sobre el precio de la tienda y <strong>no modifican</strong> los precios originales. Si varias reglas aplican a un producto, gana la más específica:
        <strong> Producto → Categoría → Todo el catálogo → precio de la tienda</strong>. Un porcentaje positivo es un recargo y uno negativo un descuento (entre −95 % y +1000 %).
      </div>

      <section>
        <h3 className="mb-2 text-sm font-medium text-stone-700">Todo el catálogo</h3>
        <RuleInput label="todo el catálogo" draft={get(catKey)} onChange={set(catKey)} />
      </section>

      <section>
        <h3 className="mb-2 text-sm font-medium text-stone-700">Por categoría</h3>
        {categories.length === 0 ? <p className="text-xs text-stone-400">Agrega productos para definir reglas por categoría.</p> : (
          <ul className="divide-y divide-stone-100 rounded-lg border border-stone-200">
            {categories.map((c) => (<li key={c.id} className="flex flex-wrap items-center justify-between gap-2 p-3"><span className="text-sm text-stone-600">{c.nombre}</span><RuleInput label={c.nombre} draft={get(key('categoria', c.id))} onChange={set(key('categoria', c.id))} /></li>))}
          </ul>
        )}
      </section>

      <section>
        <h3 className="mb-2 text-sm font-medium text-stone-700">Por producto</h3>
        {catalog.productos.length === 0 ? <p className="text-xs text-stone-400">Agrega productos para definir precios individuales.</p> : (
          <div className="overflow-x-auto rounded-lg border border-stone-200">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead className="bg-stone-50 text-[11px] uppercase tracking-wide text-stone-400"><tr><th className="p-3 font-medium">Producto</th><th className="p-3 text-right font-medium">Tienda</th><th className="p-3 font-medium">Regla</th><th className="p-3 text-right font-medium">Precio en catálogo</th></tr></thead>
              <tbody className="divide-y divide-stone-100">
                {catalog.productos.map((it) => (
                  <tr key={it.productId}>
                    <td className="max-w-[220px] truncate p-3 text-stone-700">{it.product.nombre}</td>
                    <td className="p-3 text-right text-stone-500">{formatPrice(it.precioDetal)}</td>
                    <td className="p-3"><RuleInput label={it.product.nombre} draft={get(key('producto', it.productId))} onChange={set(key('producto', it.productId))} /></td>
                    <td className="p-3 text-right"><span className="font-medium text-stone-800">{formatPrice(it.precioCatalogo)}</span><span className="block text-[10px] text-stone-400">{ORIGEN[it.origenPrecio]}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 text-[11px] text-stone-400">La columna «Precio en catálogo» refleja las reglas guardadas.</p>
      </section>

      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      <div className="flex items-center gap-3">
        <button onClick={save} disabled={saving || !dirty} className="flex cursor-pointer items-center gap-2 bg-wine px-8 py-3 text-[11px] font-medium uppercase tracking-[0.1em] text-white hover:bg-wine-light disabled:opacity-40">{saving && <Loader2 size={14} className="animate-spin" />} Guardar reglas</button>
        {dirty && <button onClick={() => setDrafts(initial)} className="cursor-pointer text-xs text-stone-500 hover:text-stone-700">Descartar cambios</button>}
      </div>
    </div>
  );
}
