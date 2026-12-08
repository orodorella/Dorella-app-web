'use client';

import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { request } from '@/hooks/useApi';
import { useToast } from '@/context/ToastProvider';
import Dialog from '@/components/admin/Dialog';
import { btnPrimary, btnSecondary, field, fieldLabel } from '@/components/admin/styles';
import ProductSearch from './ProductSearch';
import { validateDraft, type DraftItem, type ProductOption, type Recipe } from '@/lib/ensamblados';

interface Props { open: boolean; recipe: Recipe | null; onClose: () => void; onSaved: () => void }

/** Crear o editar una receta: producto resultante, componentes con cantidades y mano de obra opcional. */
export default function RecipeDialog({ open, recipe, onClose, onSaved }: Props) {
  const { showToast } = useToast();
  const creating = !recipe;
  const [product, setProduct] = useState<ProductOption | null>(null);
  const [items, setItems] = useState<DraftItem[]>([]);
  const [manoObra, setManoObra] = useState('');
  const [notas, setNotas] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [picker, setPicker] = useState<ProductOption | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null); setPicker(null);
    if (recipe) {
      setProduct({ id: recipe.producto.id, sku: recipe.producto.sku, nombre: recipe.producto.nombre });
      setItems(recipe.componentes.map((c) => ({ product: { id: c.productId, sku: c.sku, nombre: c.nombre }, cantidad: String(c.cantidad) })));
      setManoObra(recipe.manoObraUnitaria ? String(recipe.manoObraUnitaria) : ''); setNotas(recipe.notas ?? ''); setIsActive(recipe.isActive);
    } else {
      setProduct(null); setItems([]); setManoObra(''); setNotas(''); setIsActive(true);
    }
  }, [open, recipe]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const problem = validateDraft({ productId: product?.id ?? null, items, manoObra }, creating);
    if (problem) { setError(problem); return; }
    setBusy(true); setError(null);
    try {
      const body = {
        items: items.map((i) => ({ componentProductId: i.product.id, cantidad: Number(i.cantidad) })),
        manoObraUnitaria: manoObra === '' ? 0 : Number(manoObra), notas: notas.trim() || null,
      };
      const res = creating
        ? await request('POST', '/api/admin/ensamblados/recetas', { productId: product!.id, ...body })
        : await request('PUT', `/api/admin/ensamblados/recetas/${recipe!.id}`, { ...body, isActive });
      if (!res.success) throw new Error(res.error?.message || 'No se pudo guardar la receta');
      showToast(creating ? 'Receta creada' : 'Receta actualizada');
      onSaved(); onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const used = [product?.id, ...items.map((i) => i.product.id)].filter(Boolean) as string[];

  return (
    <Dialog open={open} title={creating ? 'Nueva receta de producto ensamblado' : `Editar receta · ${recipe!.producto.nombre}`} onClose={onClose} size="lg">
      <form onSubmit={save} className="space-y-4" noValidate>
        <ProductSearch label="Producto que se ensambla" value={product} onChange={setProduct} disabled={!creating} excludeIds={items.map((i) => i.product.id)} />
        {creating ? <p className="-mt-2 text-xs text-stone-600">Debe existir como producto (créalo antes en Productos). Sus unidades ensambladas se venden con sus precios y niveles actuales.</p> : null}

        <section aria-label="Componentes">
          <h3 className="mb-2 text-sm font-semibold text-stone-800">Componentes por unidad ensamblada</h3>
          {items.length === 0 ? <p className="rounded-lg bg-stone-50 p-3 text-sm text-stone-600">Todavía no hay componentes.</p> : (
            <ul className="space-y-2">
              {items.map((it, idx) => (
                <li key={it.product.id} className="flex items-center gap-2 rounded-lg border border-stone-200 p-2">
                  <span className="min-w-0 flex-1 truncate text-sm">{it.product.nombre} <span className="text-stone-600">({it.product.sku})</span></span>
                  <label className="flex items-center gap-1 text-xs text-stone-600">Cant.
                    <input aria-label={`Cantidad de ${it.product.sku}`} type="number" min={1} step={1} value={it.cantidad} onChange={(e) => setItems(items.map((x, i) => (i === idx ? { ...x, cantidad: e.target.value } : x)))} className={`${field} w-20 tabular-nums`} />
                  </label>
                  <button type="button" aria-label={`Quitar ${it.product.sku}`} onClick={() => setItems(items.filter((_, i) => i !== idx))} className="cursor-pointer rounded p-1.5 text-red-700 hover:bg-red-50"><Trash2 size={16} aria-hidden /></button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3">
            <ProductSearch label="Agregar componente" value={picker} excludeIds={used} onChange={(p) => { if (p) setItems([...items, { product: p, cantidad: '1' }]); setPicker(null); }} />
          </div>
        </section>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className={fieldLabel}>Mano de obra por unidad (COP, opcional)
            <input type="number" min={0} step="0.01" value={manoObra} onChange={(e) => setManoObra(e.target.value)} className={`${field} mt-1 w-full tabular-nums`} />
          </label>
          <label className={fieldLabel}>Notas
            <input value={notas} maxLength={500} onChange={(e) => setNotas(e.target.value)} className={`${field} mt-1 w-full`} />
          </label>
        </div>
        {!creating ? (
          <label className="flex items-center gap-2 text-sm text-stone-800"><input type="checkbox" className="h-4 w-4 accent-wine" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} /> Receta activa (se puede ensamblar)</label>
        ) : null}
        <p className="text-xs text-stone-600">Editar la receta no cambia los ensambles ya realizados. No se permiten ensambles anidados (un componente no puede ser otro producto ensamblado).</p>
        {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <button type="button" className={btnSecondary} onClick={onClose}>Cancelar</button>
          <button type="submit" className={btnPrimary} disabled={busy}>{busy ? 'Guardando…' : 'Guardar receta'}</button>
        </div>
      </form>
    </Dialog>
  );
}
