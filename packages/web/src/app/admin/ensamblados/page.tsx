'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { request } from '@/hooks/useApi';
import { useToast } from '@/context/ToastProvider';
import { formatDate, formatInt, formatMoney } from '@/lib/format';
import PageHeader from '@/components/admin/PageHeader';
import Dialog from '@/components/admin/Dialog';
import HowCalculated from '@/components/admin/HowCalculated';
import RecipeDialog from '@/components/ensamblados/RecipeDialog';
import AssembleDialog from '@/components/ensamblados/AssembleDialog';
import { btnDanger, btnPrimary, btnSecondary, btnSm, btnTertiary, card, field, fieldLabel, sectionTitle, tableHead, th } from '@/components/admin/styles';
import type { Recipe, Run } from '@/lib/ensamblados';

const RULES = [
  'Un producto ensamblado es un producto normal: se vende, reserva y cotiza por los niveles de precio de siempre.',
  'Ensamblar descuenta el stock de los componentes (sin tocar lo reservado por pedidos) y consume sus lotes por FIFO; suma al stock del producto resultante.',
  'El costo del producto ensamblado = costo FIFO de los componentes + mano de obra. Ese costo se usa luego al venderlo (rentabilidad).',
  'Revertir un ensamble solo es posible mientras sus unidades no se hayan vendido ni reservado: restituye componentes y lotes.',
];

export default function EnsambladosPage() {
  const { showToast } = useToast();
  const [recipes, setRecipes] = useState<Recipe[] | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ recipe: Recipe | null } | null>(null);
  const [assembling, setAssembling] = useState<Recipe | null>(null);
  const [reverting, setReverting] = useState<Run | null>(null);
  const [motivo, setMotivo] = useState('');
  const [busy, setBusy] = useState(false);
  const [revertError, setRevertError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setLoadError(null);
    try {
      const [r, h] = await Promise.all([request('GET', '/api/admin/ensamblados/recetas'), request('GET', '/api/admin/ensamblados/ensamblajes')]);
      if (!r.success) throw new Error(r.error?.message || 'No se pudieron cargar las recetas');
      if (!h.success) throw new Error(h.error?.message || 'No se pudo cargar el historial');
      setRecipes(r.data as Recipe[]); setRuns(h.data as Run[]);
    } catch (err) {
      setLoadError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function revert() {
    if (!reverting || busy) return;
    setBusy(true); setRevertError(null);
    try {
      const res = await request('POST', `/api/admin/ensamblados/ensamblajes/${reverting.id}/revertir`, { motivo });
      if (!res.success) throw new Error(res.error?.message || 'No se pudo revertir');
      showToast('Ensamble revertido: componentes y lotes restituidos');
      setReverting(null); setMotivo(''); await load();
    } catch (err) {
      setRevertError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(recipe: Recipe) {
    if (busy) return;
    if (!window.confirm(`¿Eliminar la receta de ${recipe.producto.nombre}? Solo es posible si no tiene ensambles registrados.`)) return;
    setBusy(true);
    try {
      const res = await request('DELETE', `/api/admin/ensamblados/recetas/${recipe.id}`);
      if (!res.success) throw new Error(res.error?.message || 'No se pudo eliminar');
      showToast('Receta eliminada'); await load();
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader title="Productos ensamblados" subtitle="Recetas con componentes del inventario, costo real FIFO y ensambles con reversión segura."
        actions={<button type="button" className={btnPrimary} onClick={() => setEditing({ recipe: null })}><Plus size={16} aria-hidden /> Nueva receta</button>} />

      {loading ? <div className="flex justify-center py-16"><Loader2 className="animate-spin text-wine" aria-label="Cargando" /></div> : loadError ? (
        <div role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-800">{loadError} <button type="button" className={btnTertiary} onClick={() => void load()}>Reintentar</button></div>
      ) : (
        <>
          <section className={card} aria-label="Recetas">
            <div className="border-b border-stone-100 p-4"><h2 className={sectionTitle}>Recetas</h2></div>
            {recipes && recipes.length === 0 ? (
              <p className="p-8 text-center text-sm text-stone-600">Aún no hay recetas. Crea la primera con «Nueva receta».</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] text-sm">
                  <thead className={tableHead}><tr><th className={`${th} text-left`}>Producto</th><th className={`${th} text-left`}>Componentes</th><th className={`${th} text-right`}>Stock</th><th className={`${th} text-right`}>Se pueden ensamblar</th><th className={`${th} text-right`}>Mano de obra</th><th className={th}><span className="sr-only">Acciones</span></th></tr></thead>
                  <tbody className="divide-y divide-stone-100 tabular-nums">
                    {recipes?.map((r) => (
                      <tr key={r.id} className={r.isActive ? '' : 'bg-stone-50 text-stone-600'}>
                        <td className="px-4 py-2.5"><p className="font-medium text-stone-900">{r.producto.nombre}</p><p className="text-xs text-stone-600">{r.producto.sku}{r.isActive ? '' : ' · desactivada'}</p></td>
                        <td className="px-4 py-2.5 text-xs">{r.componentes.map((c) => <p key={c.productId}>{c.cantidad} × {c.nombre} <span className="text-stone-500">({formatInt(c.disponible)} disp.)</span></p>)}</td>
                        <td className="px-4 py-2.5 text-right">{formatInt(r.producto.stock)}</td>
                        <td className={`px-4 py-2.5 text-right font-semibold ${r.maxEnsamblable === 0 ? 'text-red-700' : 'text-emerald-800'}`}>{formatInt(r.maxEnsamblable)}{r.maxEnsamblable === 0 && r.limitante ? <span className="block text-xs font-normal">limita {r.limitante}</span> : null}</td>
                        <td className="px-4 py-2.5 text-right">{formatMoney(r.manoObraUnitaria)}</td>
                        <td className="whitespace-nowrap px-4 py-2 text-right">
                          <button type="button" className={`${btnSecondary} ${btnSm}`} disabled={!r.isActive} onClick={() => setAssembling(r)}>Ensamblar</button>
                          <button type="button" className={btnTertiary} onClick={() => setEditing({ recipe: r })}>Editar</button>
                          <button type="button" className={btnDanger} disabled={busy} onClick={() => void remove(r)}>Eliminar</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className={`${card} mt-6`} aria-label="Historial de ensambles">
            <div className="border-b border-stone-100 p-4"><h2 className={sectionTitle}>Historial de ensambles</h2></div>
            {runs.length === 0 ? <p className="p-8 text-center text-sm text-stone-600">Todavía no se ha ensamblado nada.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-sm">
                  <thead className={tableHead}><tr><th className={`${th} text-left`}>Fecha</th><th className={`${th} text-left`}>Producto</th><th className={`${th} text-right`}>Unidades</th><th className={`${th} text-right`}>Costo total</th><th className={`${th} text-right`}>Costo unitario</th><th className={`${th} text-left`}>Estado</th><th className={th}><span className="sr-only">Acciones</span></th></tr></thead>
                  <tbody className="divide-y divide-stone-100 tabular-nums">
                    {runs.map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-2.5">{formatDate(r.fecha)}</td>
                        <td className="px-4 py-2.5">{r.producto.nombre} <span className="text-xs text-stone-600">({r.producto.sku})</span></td>
                        <td className="px-4 py-2.5 text-right">{formatInt(r.cantidad)}</td>
                        <td className="px-4 py-2.5 text-right">{formatMoney(r.costoTotal)}</td>
                        <td className="px-4 py-2.5 text-right">{formatMoney(r.costoUnitario)}</td>
                        <td className="px-4 py-2.5">{r.estado === 'aplicado' ? <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800">Aplicado</span> : <span title={r.motivoReversion ?? ''} className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-700">Revertido</span>}</td>
                        <td className="px-4 py-2 text-right">{r.estado === 'aplicado' ? <button type="button" className={btnDanger} onClick={() => { setReverting(r); setMotivo(''); setRevertError(null); }}>Revertir</button> : null}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
          <div className="mt-4"><HowCalculated rules={RULES} /></div>
        </>
      )}

      <RecipeDialog open={!!editing} recipe={editing?.recipe ?? null} onClose={() => setEditing(null)} onSaved={() => void load()} />
      <AssembleDialog recipe={assembling} onClose={() => setAssembling(null)} onDone={() => void load()} />
      <Dialog open={!!reverting} title="Revertir ensamble" onClose={() => setReverting(null)} size="sm">
        {reverting ? (
          <div className="space-y-3">
            <p className="text-sm text-stone-800">Se devolverán los componentes y lotes de {formatInt(reverting.cantidad)} unidad(es) de <strong>{reverting.producto.nombre}</strong> y se retirarán esas unidades del stock. Solo es posible si aún no se vendieron ni reservaron.</p>
            <label className={fieldLabel}>Motivo (obligatorio)
              <input aria-label="Motivo de la reversión" value={motivo} maxLength={500} onChange={(e) => setMotivo(e.target.value)} className={`${field} mt-1 w-full`} />
            </label>
            {revertError ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{revertError}</p> : null}
            <div className="flex justify-end gap-2">
              <button type="button" className={btnSecondary} onClick={() => setReverting(null)}>Cancelar</button>
              <button type="button" className={btnPrimary} disabled={busy || motivo.trim().length < 3} onClick={() => void revert()}>{busy ? 'Revirtiendo…' : 'Revertir ensamble'}</button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
