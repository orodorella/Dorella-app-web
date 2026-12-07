'use client';

import { useState } from 'react';
import Image from 'next/image';
import { ArrowDown, ArrowUp, Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { useToast } from '@/context/ToastProvider';
import { request } from '@/hooks/useApi';
import { formatPrice } from '@/lib/catalogos';
import ProductPicker from './ProductPicker';
import type { EditorCatalog } from './catalog-api';

export default function ProductsTab({ catalog, base, onChange }: { catalog: EditorCatalog; base: string; onChange: () => Promise<void> }) {
  const { showToast } = useToast();
  const [picker, setPicker] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const items = catalog.productos;
  const visibles = items.filter((i) => i.visible && i.product.isActive).length;

  async function call(key: string, fn: () => Promise<{ success: boolean; error?: { message?: string } }>, ok?: string) {
    setBusy(key);
    try {
      const res = await fn();
      if (!res.success) return showToast(res.error?.message || 'No se pudo completar la acción', 'error');
      if (ok) showToast(ok);
      await onChange();
    } catch (e) { showToast((e as Error).message, 'error'); } finally { setBusy(null); }
  }

  const setVisible = (id: string, visible: boolean) => call(`v${id}`, () => request('PATCH', `${base}/${catalog.id}/productos/${id}/visibilidad`, { visible }));
  const move = (index: number, dir: -1 | 1) => {
    const j = index + dir;
    if (j < 0 || j >= items.length) return;
    const next = items.map((it) => it.productId);
    [next[index], next[j]] = [next[j], next[index]];
    return call(`m${index}`, () => request('PATCH', `${base}/${catalog.id}/productos/orden`, { orden: next.map((productId, orden) => ({ productId, orden })) }));
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-stone-500">{items.length} en el catálogo · <span className="text-emerald-600">{visibles} visibles al público</span></p>
        <button onClick={() => setPicker(true)} className="flex cursor-pointer items-center gap-2 bg-wine px-5 py-2.5 text-[11px] font-medium uppercase tracking-[0.1em] text-white hover:bg-wine-light"><Plus size={14} /> Agregar productos</button>
      </div>

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-stone-300 p-12 text-center"><p className="text-sm text-stone-500">Todavía no hay productos. Agrega los que quieras mostrar.</p></div>
      ) : (
        <ul className="divide-y divide-stone-100 rounded-lg border border-stone-200">
          {items.map((it, i) => {
            const hidden = !it.visible;
            const inactive = !it.product.isActive;
            return (
              <li key={it.productId} className={`flex items-center gap-3 p-3 ${hidden || inactive ? 'bg-stone-50' : ''}`}>
                <div className="flex flex-col">
                  <button disabled={i === 0 || !!busy} onClick={() => move(i, -1)} aria-label="Subir" className="cursor-pointer p-0.5 text-stone-400 hover:text-wine disabled:opacity-30"><ArrowUp size={14} /></button>
                  <button disabled={i === items.length - 1 || !!busy} onClick={() => move(i, 1)} aria-label="Bajar" className="cursor-pointer p-0.5 text-stone-400 hover:text-wine disabled:opacity-30"><ArrowDown size={14} /></button>
                </div>
                <div className={`relative h-12 w-12 shrink-0 overflow-hidden rounded bg-stone-100 ${hidden || inactive ? 'opacity-50' : ''}`}>{it.product.imagenes?.[0] && <Image src={it.product.imagenes[0]} alt="" fill sizes="48px" className="object-cover" />}</div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-stone-700">{it.product.nombre}</p>
                  <p className="truncate text-[11px] text-stone-400">{it.product.categoria ?? 'Sin categoría'}{inactive && ' · Producto inactivo (no se muestra)'}{hidden && ' · Oculto'}</p>
                </div>
                <div className="hidden text-right sm:block">
                  <p className="text-sm font-medium text-stone-700">{formatPrice(it.precioCatalogo)}</p>
                  {it.precioCatalogo !== it.precioDetal && <p className="text-[11px] text-stone-400 line-through">{formatPrice(it.precioDetal)}</p>}
                </div>
                <button disabled={busy === `v${it.productId}`} onClick={() => setVisible(it.productId, hidden)} aria-label={hidden ? 'Mostrar en el catálogo' : 'Ocultar del catálogo'} title={hidden ? 'Mostrar' : 'Ocultar'} className="cursor-pointer p-2 text-stone-400 hover:text-wine">{hidden ? <EyeOff size={16} /> : <Eye size={16} className="text-emerald-600" />}</button>
                <button onClick={() => setRemoving(it.productId)} aria-label="Quitar del catálogo" title="Quitar" className="cursor-pointer p-2 text-stone-400 hover:text-red-500"><Trash2 size={15} /></button>
              </li>
            );
          })}
        </ul>
      )}

      {picker && <ProductPicker catalogId={catalog.id} base={base} existing={new Set(items.map((i) => i.productId))} onClose={() => setPicker(false)} onAdded={onChange} />}
      <ConfirmDialog open={!!removing} title="¿Quitar del catálogo?" message="El producto sigue existiendo en la tienda; solo deja de aparecer aquí y se elimina su regla de precio." confirmLabel="Quitar" danger onCancel={() => setRemoving(null)} onConfirm={() => { const id = removing!; setRemoving(null); void call(`r${id}`, () => request('DELETE', `${base}/${catalog.id}/productos/${id}`), 'Producto quitado'); }} />
    </div>
  );
}
