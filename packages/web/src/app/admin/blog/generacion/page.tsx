'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2, Play, Trash2 } from 'lucide-react';
import { request } from '@/hooks/useApi';
import { useToast } from '@/context/ToastProvider';
import { formatDate } from '@/lib/format';
import PageHeader from '@/components/admin/PageHeader';
import HowCalculated from '@/components/admin/HowCalculated';
import { btnDanger, btnPrimary, btnSecondary, btnTertiary, card, field, fieldLabel, sectionTitle, tableHead, th } from '@/components/admin/styles';
import { newKey } from '@/lib/ensamblados';
import { apiErrorMessage } from '@/lib/blog-admin';

interface Settings { enabled: boolean; frecuenciaHoras: number; maxPorEjecucion: number; maxPorDia: number; maxPorMes: number; proveedor: string }
interface Config { settings: Settings; proveedoresDisponibles: string[]; workerActivo: boolean; cronExternoConfigurado: boolean; proveedorRealConfigurado: boolean; modelo: string; maxTokensPorArticulo: number; presupuestoMensualTokens: number; tokensUsados30Dias: number; simuladoPermitido: boolean }
interface Topic { id: string; categoryId: string | null; tema: string; palabrasClave: string[]; instrucciones: string | null; categoria: string | null; isActive: boolean; ultimaGeneracion: string | null }
interface Run { id: string; tipo: string; estado: string; tema: string | null; articulo: { id: string; titulo: string; estado: string } | null; proveedor: string; modelo: string | null; tokensEstimados: number | null; error: string | null; motivoOmision: string | null; inicio: string }

const RULES = [
  'La IA solo crea BORRADORES. Ningún artículo generado se aprueba ni se publica solo: siempre lo revisa y aprueba una persona.',
  'El proveedor real (Anthropic) se configura solo en el servidor (clave y modelo como variables de entorno; nunca se guardan aquí). El «simulado» es solo para pruebas locales: en producción no existe y su texto de relleno no se puede publicar.',
  'Programar la publicación se hace desde cada artículo aprobado (hora de Colombia). Un artículo no aprobado nunca sale solo.',
  'Los límites por ejecución, por día y por mes cuentan todos los intentos (también los fallidos) para acotar costos.',
  'Cada franja de frecuencia se procesa una sola vez: reintentos o ejecuciones simultáneas no duplican borradores.',
];

export default function BlogGenerationPage() {
  const { showToast } = useToast();
  const [config, setConfig] = useState<Config | null>(null);
  const [form, setForm] = useState<Settings | null>(null);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tema, setTema] = useState('');
  const [claves, setClaves] = useState('');
  const [instr, setInstr] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setLoadError(null);
    try {
      const [c, t, r] = await Promise.all([request('GET', '/api/admin/blog/generacion/config'), request('GET', '/api/admin/blog/generacion/temas'), request('GET', '/api/admin/blog/generacion/ejecuciones')]);
      for (const x of [c, t, r]) if (!x.success) throw new Error(x.error?.message || 'No se pudo cargar la configuración');
      setConfig(c.data as Config); setForm((c.data as Config).settings); setTopics(t.data as Topic[]); setRuns(r.data as Run[]);
    } catch (err) { setLoadError((err as Error).message); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function call(fn: () => Promise<{ success: boolean; error?: { message?: string; details?: Array<{ field?: string; message: string }> } }>, ok: string): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    try { const res = await fn(); if (!res.success) throw new Error(apiErrorMessage(res, 'La operación falló')); showToast(ok); await load(); return true; } catch (err) { showToast((err as Error).message, 'error'); return false; } finally { setBusy(false); }
  }

  const saveSettings = () => call(() => request('PUT', '/api/admin/blog/generacion/config', form), 'Configuración guardada');
  const addTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await call(() => request('POST', '/api/admin/blog/generacion/temas', { tema: tema.trim(), palabrasClave: claves.split(',').map((s) => s.trim()).filter(Boolean), instrucciones: instr.trim() || null }), 'Tema agregado');
    if (ok) { setTema(''); setClaves(''); setInstr(''); } // si falló, se conservan los datos escritos
  };
  const runNow = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await request('POST', '/api/admin/blog/generacion/ejecutar', { idempotencyKey: newKey() });
      if (!res.success) throw new Error(apiErrorMessage(res, 'No se pudo ejecutar'));
      const o = (res.data as Array<{ estado: string; motivo?: string }>)[0];
      if (o.estado === 'en_curso') showToast('Generando el borrador con IA: puede tardar un minuto. Revisa «Ejecuciones» en unos instantes.');
      else showToast(o.estado === 'completada' ? 'Borrador generado: revísalo en la lista de artículos' : `${o.estado === 'omitida' ? 'Omitida' : 'Falló'}: ${o.motivo ?? ''}`, o.estado === 'completada' ? undefined : 'error');
      await load();
    } catch (err) { showToast((err as Error).message, 'error'); } finally { setBusy(false); }
  };

  if (loading && !config) return <div className="flex justify-center py-20"><Loader2 className="animate-spin text-wine" aria-label="Cargando" /></div>;
  if (loadError || !config || !form) return <div role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-800">{loadError} <button type="button" className={btnTertiary} onClick={() => void load()}>Reintentar</button></div>;

  const num = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: Number(e.target.value) });

  return (
    <div>
      <PageHeader title="Generación de borradores con IA" subtitle="Programación, temas, límites de costo y registro de ejecuciones."
        actions={<Link href="/admin/blog" className={btnSecondary}><ArrowLeft size={16} aria-hidden /> Artículos</Link>} />

      <section className={`${card} mb-6 p-5`} aria-label="Configuración">
        <h2 className={sectionTitle}>Programación y límites</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="flex items-center gap-2 text-sm text-stone-800 lg:col-span-5"><input type="checkbox" className="h-4 w-4 accent-wine" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> Generación programada activa
            <span className="text-xs text-stone-500">(además requiere el trabajador del servidor o un cron externo: ver abajo)</span></label>
          <label className={fieldLabel}>Cada (horas)<input aria-label="Frecuencia en horas" type="number" min={1} value={form.frecuenciaHoras} onChange={num('frecuenciaHoras')} className={`${field} mt-1 w-full`} /></label>
          <label className={fieldLabel}>Máx. por ejecución<input aria-label="Máximo por ejecución" type="number" min={1} max={5} value={form.maxPorEjecucion} onChange={num('maxPorEjecucion')} className={`${field} mt-1 w-full`} /></label>
          <label className={fieldLabel}>Máx. por día<input aria-label="Máximo por día" type="number" min={1} max={20} value={form.maxPorDia} onChange={num('maxPorDia')} className={`${field} mt-1 w-full`} /></label>
          <label className={fieldLabel}>Máx. por mes<input aria-label="Máximo por mes" type="number" min={1} max={200} value={form.maxPorMes} onChange={num('maxPorMes')} className={`${field} mt-1 w-full`} /></label>
          {!config.proveedorRealConfigurado && form.proveedor === 'anthropic' ? <p role="alert" className="rounded-md bg-amber-50 p-2 text-xs text-amber-900 lg:col-span-5">El proveedor real no está configurado en el servidor (falta la clave): las generaciones fallarán hasta que se configure.</p> : null}
          <label className={fieldLabel}>Proveedor
            <select aria-label="Proveedor" value={form.proveedor} onChange={(e) => setForm({ ...form, proveedor: e.target.value })} className={`${field} mt-1 w-full`}>{config.proveedoresDisponibles.map((p) => <option key={p} value={p}>{p}{p === 'simulado' ? ' (local, sin costo)' : ''}</option>)}</select>
          </label>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" className={btnPrimary} disabled={busy} onClick={() => void saveSettings()}>Guardar configuración</button>
          <button type="button" className={btnSecondary} disabled={busy || topics.filter((t) => t.isActive).length === 0} onClick={() => void runNow()}><Play size={16} aria-hidden /> Generar un borrador ahora</button>
          <span className="text-xs text-stone-600">Modelo: <strong>{config.modelo}</strong> · Consumo 30 días: <strong>{config.tokensUsados30Dias.toLocaleString('es-CO')}</strong> / {config.presupuestoMensualTokens.toLocaleString('es-CO')} tokens · Máx. por artículo: {config.maxTokensPorArticulo.toLocaleString('es-CO')}</span>
          <span className="text-xs text-stone-600">Trabajador interno: <strong>{config.workerActivo ? 'activo' : 'apagado'}</strong> · Cron externo: <strong>{config.cronExternoConfigurado ? 'configurado' : 'no configurado'}</strong></span>
        </div>
      </section>

      <section className={`${card} mb-6 p-5`} aria-label="Temas">
        <h2 className={sectionTitle}>Temas y palabras clave</h2>
        <form onSubmit={addTopic} className="mt-3 grid gap-2 lg:grid-cols-[1.2fr_1fr_1fr_auto]">
          <input aria-label="Tema" placeholder="Tema (p. ej. Cómo cuidar el oro laminado)" value={tema} maxLength={200} onChange={(e) => setTema(e.target.value)} className={field} />
          <input aria-label="Palabras clave" placeholder="Palabras clave separadas por coma" value={claves} onChange={(e) => setClaves(e.target.value)} className={field} />
          <input aria-label="Instrucciones" placeholder="Instrucciones editoriales (opcional)" value={instr} maxLength={1000} onChange={(e) => setInstr(e.target.value)} className={field} />
          <button type="submit" className={btnPrimary} disabled={busy || tema.trim().length < 5}>Agregar</button>
        </form>
        {topics.length === 0 ? <p className="mt-4 text-sm text-stone-600">Aún no hay temas. Agrega al menos uno para generar borradores.</p> : (
          <ul className="mt-4 divide-y divide-stone-100 text-sm">
            {topics.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className={t.isActive ? '' : 'text-stone-500'}><strong>{t.tema}</strong> <span className="text-xs text-stone-600">{t.palabrasClave.join(', ')}{t.ultimaGeneracion ? ` · último: ${formatDate(t.ultimaGeneracion)}` : ''}{t.isActive ? '' : ' · pausado'}</span></span>
                <span>
                  <button type="button" className={btnTertiary} disabled={busy} onClick={() => void call(() => request('PUT', `/api/admin/blog/generacion/temas/${t.id}`, { tema: t.tema, palabrasClave: t.palabrasClave, instrucciones: t.instrucciones, categoryId: t.categoryId, isActive: !t.isActive }), t.isActive ? 'Tema pausado' : 'Tema activado')}>{t.isActive ? 'Pausar' : 'Activar'}</button>
                  <button type="button" className={btnDanger} disabled={busy} aria-label={`Eliminar ${t.tema}`} onClick={() => void call(() => request('DELETE', `/api/admin/blog/generacion/temas/${t.id}`), 'Tema eliminado')}><Trash2 size={14} aria-hidden /></button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={card} aria-label="Ejecuciones">
        <div className="border-b border-stone-100 p-4"><h2 className={sectionTitle}>Registro de ejecuciones</h2></div>
        {runs.length === 0 ? <p className="p-8 text-center text-sm text-stone-600">Todavía no hay ejecuciones.</p> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm">
            <thead className={tableHead}><tr><th className={`${th} text-left`}>Fecha</th><th className={`${th} text-left`}>Tipo</th><th className={`${th} text-left`}>Tema</th><th className={`${th} text-left`}>Resultado</th><th className={`${th} text-left`}>Proveedor</th></tr></thead>
            <tbody className="divide-y divide-stone-100">
              {runs.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-2.5 text-xs">{formatDate(r.inicio)}</td><td className="px-4 py-2.5 text-xs">{r.tipo}</td><td className="px-4 py-2.5">{r.tema ?? '—'}</td>
                  <td className="px-4 py-2.5 text-xs">{r.estado === 'completada' && r.articulo ? <Link href={`/admin/blog/${r.articulo.id}`} className="text-wine underline">Borrador creado: {r.articulo.titulo}</Link> : <span className={r.estado === 'fallida' ? 'text-red-800' : ''}>{r.estado}{r.error ? `: ${r.error}` : ''}{r.motivoOmision ? `: ${r.motivoOmision}` : ''}</span>}</td>
                  <td className="px-4 py-2.5 text-xs">{r.proveedor}{r.modelo ? ` · ${r.modelo}` : ''}</td>
                </tr>
              ))}
            </tbody></table></div>
        )}
      </section>
      <div className="mt-4"><HowCalculated rules={RULES} /></div>
    </div>
  );
}
