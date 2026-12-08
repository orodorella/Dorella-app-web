'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { request } from '@/hooks/useApi';
import { useToast } from '@/context/ToastProvider';
import Dialog from '@/components/admin/Dialog';
import { btnPrimary, btnSecondary, field, fieldLabel } from '@/components/admin/styles';
import { formatInt, formatMoney } from '@/lib/format';
import { TIER_LABELS, canAssemble, newKey, type Estimate, type Recipe } from '@/lib/ensamblados';

interface Props { recipe: Recipe | null; onClose: () => void; onDone: () => void }

/** Ensamblar: cantidad, costo proyectado (FIFO + mano de obra), precios por nivel y confirmación. */
export default function AssembleDialog({ recipe, onClose, onDone }: Props) {
  const { showToast } = useToast();
  const [cantidad, setCantidad] = useState('1');
  const [margen, setMargen] = useState('');
  const [notas, setNotas] = useState('');
  const [est, setEst] = useState<Estimate | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Error de la ejecución: no lo borra la re-estimación (si no, el mensaje desaparecía en ~300 ms).
  const [runError, setRunError] = useState<string | null>(null);
  // Una clave por apertura: un doble clic o un reintento no ensambla dos veces.
  const key = useRef(newKey());
  const n = Number(cantidad);
  const valid = Number.isInteger(n) && n >= 1 && n <= 100_000;

  useEffect(() => { if (recipe) { setCantidad('1'); setMargen(''); setNotas(''); setError(null); setRunError(null); setEst(null); key.current = newKey(); } }, [recipe]);

  const loadEstimate = useCallback(async () => {
    if (!recipe || !valid) { setEst(null); return; }
    setLoading(true);
    try {
      const m = margen !== '' && Number(margen) >= 0 && Number(margen) <= 95 ? `&margen=${Number(margen)}` : '';
      const res = await request('GET', `/api/admin/ensamblados/recetas/${recipe.id}/estimacion?cantidad=${n}${m}`);
      if (!res.success) throw new Error(res.error?.message || 'No se pudo estimar');
      setEst(res.data as Estimate); setError(null);
    } catch (err) {
      setEst(null); setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [recipe, valid, n, margen]);

  useEffect(() => {
    if (!recipe) return undefined;
    const t = window.setTimeout(() => void loadEstimate(), 300);
    return () => window.clearTimeout(t);
  }, [recipe, loadEstimate]);

  async function run() {
    if (!recipe || !valid || busy) return;
    setBusy(true); setError(null); setRunError(null);
    try {
      const res = await request('POST', `/api/admin/ensamblados/recetas/${recipe.id}/ensamblar`, { cantidad: n, idempotencyKey: key.current, notas: notas.trim() || null });
      if (!res.success) throw new Error(res.error?.message || 'No se pudo ensamblar');
      showToast(res.data.duplicado ? 'Este ensamble ya estaba registrado (no se duplicó)' : `${formatInt(n)} unidad(es) ensambladas`);
      key.current = newKey();
      onDone(); onClose();
    } catch (err) {
      setRunError((err as Error).message);
      void loadEstimate();
    } finally {
      setBusy(false);
    }
  }

  const ok = canAssemble(est, n);
  return (
    <Dialog open={!!recipe} title={recipe ? `Ensamblar · ${recipe.producto.nombre}` : ''} onClose={onClose} size="lg">
      {recipe ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className={fieldLabel}>Unidades a ensamblar
              <input aria-label="Unidades a ensamblar" type="number" min={1} step={1} value={cantidad} onChange={(e) => { setCantidad(e.target.value); setRunError(null); }} className={`${field} mt-1 w-full tabular-nums`} />
            </label>
            <label className={fieldLabel}>Margen objetivo % (opcional)
              <input aria-label="Margen objetivo" type="number" min={0} max={95} step="0.1" value={margen} onChange={(e) => setMargen(e.target.value)} className={`${field} mt-1 w-full tabular-nums`} />
            </label>
            <label className={fieldLabel}>Notas
              <input value={notas} maxLength={500} onChange={(e) => setNotas(e.target.value)} className={`${field} mt-1 w-full`} />
            </label>
          </div>
          {!valid ? <p role="alert" className="text-sm text-red-800">La cantidad debe ser un entero entre 1 y 100.000.</p> : null}

          {loading && !est ? <p className="text-sm text-stone-600">Calculando…</p> : null}
          {est ? (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[480px] text-sm tabular-nums">
                  <thead className="text-xs text-stone-600"><tr><th className="py-1 text-left">Componente</th><th className="text-right">Requerido</th><th className="text-right">Disponible</th><th className="text-right">Costo FIFO</th></tr></thead>
                  <tbody>{est.lineas.map((l) => (
                    <tr key={l.productId} className="border-t border-stone-100">
                      <td className="py-1.5">{l.nombre} <span className="text-stone-600">({l.sku})</span></td>
                      <td className="text-right">{formatInt(l.cantidadRequerida)}</td>
                      <td className={`text-right ${l.stockSuficiente ? '' : 'font-semibold text-red-700'}`}>{formatInt(l.disponible)}{l.stockSuficiente ? '' : ' ✕'}</td>
                      <td className={`text-right ${l.costoCubierto ? '' : 'font-semibold text-amber-800'}`}>{l.costoCubierto ? formatMoney(l.costoTotal) : 'sin lotes'}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
              <dl className="grid grid-cols-2 gap-2 rounded-lg bg-stone-50 p-3 text-sm sm:grid-cols-4">
                <div><dt className="text-xs text-stone-600">Componentes</dt><dd className="font-semibold tabular-nums">{formatMoney(est.costoComponentes)}</dd></div>
                <div><dt className="text-xs text-stone-600">Mano de obra</dt><dd className="font-semibold tabular-nums">{formatMoney(est.manoObraTotal)}</dd></div>
                <div><dt className="text-xs text-stone-600">Costo total</dt><dd className="font-semibold tabular-nums">{formatMoney(est.costoTotal)}</dd></div>
                <div><dt className="text-xs text-stone-600">Costo unitario</dt><dd className="font-semibold text-wine tabular-nums">{est.costoUnitario !== null ? formatMoney(est.costoUnitario) : '—'}</dd></div>
              </dl>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] text-sm tabular-nums">
                  <thead className="text-xs text-stone-600"><tr><th className="py-1 text-left">Nivel de precio</th><th className="text-right">Precio de venta</th><th className="text-right">Margen sobre costo</th></tr></thead>
                  <tbody>{est.niveles.map((l) => (
                    <tr key={l.nivel} className="border-t border-stone-100"><td className="py-1.5">{TIER_LABELS[l.nivel] ?? l.nivel}</td><td className="text-right">{formatMoney(l.precio)}</td>
                      <td className={`text-right ${l.margenPct !== null && l.margenPct < 0 ? 'font-semibold text-red-700' : ''}`}>{l.margenPct !== null ? `${l.margenPct.toFixed(1)} %` : '—'}</td></tr>
                  ))}</tbody>
                </table>
              </div>
              {est.precioBaseSugerido !== null ? <p className="text-sm text-stone-800">Para un margen de {est.margenObjetivo} % incluso en el nivel de mayor descuento, el precio base debería ser de al menos <strong>{formatMoney(est.precioBaseSugerido)}</strong> (actual {formatMoney(est.precioBaseActual)}). No se aplica automáticamente: edítalo en Productos.</p> : null}
              {!est.completo ? <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Algún componente no tiene lotes valorados suficientes: registra la compra o la valoración inicial en «Compras e inventario».</p> : null}
              {est.lineas.some((l) => !l.stockSuficiente) ? <p role="status" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">No hay existencias suficientes (se descuentan las reservadas por pedidos).</p> : null}
            </>
          ) : null}
          {est && (!est.recetaActiva || !est.productoActivo) ? <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{!est.recetaActiva ? 'La receta está desactivada.' : 'El producto a ensamblar está desactivado.'}</p> : null}
          {error || runError ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{runError ?? error}</p> : null}
          <div className="flex justify-end gap-2">
            <button type="button" className={btnSecondary} onClick={onClose}>Cancelar</button>
            <button type="button" className={btnPrimary} disabled={busy || !valid || !ok} onClick={() => void run()}>{busy ? 'Ensamblando…' : `Ensamblar ${valid ? formatInt(n) : ''} unidad(es)`}</button>
          </div>
        </div>
      ) : null}
    </Dialog>
  );
}
