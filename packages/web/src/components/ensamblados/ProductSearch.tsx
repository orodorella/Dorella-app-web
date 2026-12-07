'use client';

import { useEffect, useState } from 'react';
import { request } from '@/hooks/useApi';
import { btnTertiary, field, fieldLabel } from '@/components/admin/styles';
import type { ProductOption } from '@/lib/ensamblados';

interface Props { label: string; value: ProductOption | null; onChange: (p: ProductOption | null) => void; disabled?: boolean; excludeIds?: string[] }

/** Búsqueda de productos existentes (mismo endpoint que Compras e inventario). */
export default function ProductSearch({ label, value, onChange, disabled, excludeIds = [] }: Props) {
  const [search, setSearch] = useState('');
  const [options, setOptions] = useState<ProductOption[]>([]);
  const [status, setStatus] = useState<'idle' | 'empty' | 'error'>('idle');
  const excluded = excludeIds.join(',');

  useEffect(() => {
    if (value || search.trim().length < 2) { setOptions([]); setStatus('idle'); return undefined; }
    const timer = window.setTimeout(async () => {
      const res = await request('GET', `/api/admin/finance/costs/products?search=${encodeURIComponent(search.trim())}&pageSize=8`).catch(() => null);
      if (res?.success) {
        const found = (res.data as ProductOption[]).filter((o) => !excluded.split(',').includes(o.id));
        setOptions(found); setStatus(found.length ? 'idle' : 'empty');
      } else { setOptions([]); setStatus('error'); }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search, value, excluded]);

  return (
    <div className="relative">
      <span className={fieldLabel}>{label}</span>
      {value ? (
        <div className="mt-1 flex items-center justify-between rounded-lg border border-emerald-300 bg-emerald-50/60 px-3 py-2 text-sm">
          <span>{value.nombre} <span className="text-stone-600">({value.sku})</span></span>
          {!disabled ? <button type="button" className={btnTertiary} onClick={() => { onChange(null); setSearch(''); }}>Cambiar</button> : null}
        </div>
      ) : (
        <>
          <input aria-label={label} placeholder="Buscar por nombre o SKU" value={search} onChange={(e) => setSearch(e.target.value)} className={`${field} mt-1 w-full`} />
          {status === 'empty' ? <p className="mt-1 text-xs text-stone-600">Sin resultados.</p> : null}
          {status === 'error' ? <p role="alert" className="mt-1 text-xs text-red-700">No se pudo buscar; inténtalo de nuevo.</p> : null}
          {options.length > 0 ? (
            <ul className="absolute z-30 mt-1 max-h-56 w-full overflow-auto rounded-lg border border-stone-200 bg-white py-1 shadow-lg">
              {options.map((o) => (
                <li key={o.id}><button type="button" className="w-full cursor-pointer px-3 py-2 text-left text-sm hover:bg-champagne/40" onClick={() => { onChange(o); setOptions([]); setSearch(''); }}>{o.nombre} <span className="text-stone-600">({o.sku})</span></button></li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}
