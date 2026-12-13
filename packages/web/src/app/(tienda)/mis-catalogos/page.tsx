'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { m } from 'framer-motion';
import { Plus, FileText, Trash2, Copy, ToggleLeft, ToggleRight, Loader2, X, ExternalLink } from 'lucide-react';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { useAuth } from '@/context/AuthProvider';
import DesignPicker from '@/components/catalogos/DesignPicker';
import type { Plantilla } from '@/lib/catalogos';
import { canUseCatalogs } from '@/lib/catalog-access';
import { useToast } from '@/context/ToastProvider';
import { request } from '@/hooks/useApi';
import { catalogApiBase, publicUrl, type CatalogListItem } from '@/components/catalogos/catalog-api';

/** Crear catálogos nuevos es un servicio para mayoristas; quien ya tiene catálogos (creados antes) los sigue viendo y gestionando. */
export default function MisCatalogosPage() {
  return <MisCatalogos />;
}

function MisCatalogos() {
  const { user } = useAuth();
  const canCreate = canUseCatalogs(user);
  const { showToast } = useToast();
  const router = useRouter();
  const base = catalogApiBase(user?.role);
  const [list, setList] = useState<CatalogListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ nombre: '', negocio: '', whatsapp: '' });
  const [plantilla, setPlantilla] = useState<Plantilla>('clasico');
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await request('GET', '/api/catalogos'); // siempre los propios; administración ve todos en /admin/catalogos
      if (res.success) setList(res.data);
    } catch (e) {
      showToast((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => { void load(); }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setErrors({});
    setSaving(true);
    try {
      const res = await request('POST', base, { nombre: form.nombre, configuracion: { negocio: form.negocio || form.nombre, whatsapp: form.whatsapp, plantilla } });
      if (!res.success) {
        const next: Record<string, string> = {};
        for (const d of res.error?.details ?? []) next[d.field.replace('configuracion.', '')] = d.message;
        if (Object.keys(next).length === 0) showToast(res.error?.message || 'No se pudo crear', 'error');
        setErrors(next);
        return;
      }
      router.push(`/mis-catalogos/${res.data.id}`);
    } catch (err) {
      showToast((err as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function toggle(id: string) {
    try {
      const res = await request('POST', `/api/catalogos/${id}/toggle`);
      if (!res.success) return showToast(res.error?.message || 'No se pudo cambiar el estado', 'error');
      setList((cur) => cur.map((c) => (c.id === id ? { ...c, activo: res.data.activo } : c)));
    } catch (e) { showToast((e as Error).message, 'error'); }
  }

  async function remove() {
    const id = confirmDelete;
    setConfirmDelete(null);
    if (!id) return;
    try {
      const res = await request('DELETE', `/api/catalogos/${id}`);
      if (!res.success) return showToast(res.error?.message || 'No se pudo eliminar', 'error');
      setList((cur) => cur.filter((c) => c.id !== id));
      showToast('Catálogo eliminado');
    } catch (e) { showToast((e as Error).message, 'error'); }
  }

  async function copyLink(slug: string) {
    try { await navigator.clipboard.writeText(publicUrl(slug)); showToast('Enlace copiado'); }
    catch { showToast('No se pudo copiar el enlace', 'error'); }
  }

  const field = 'w-full rounded-lg border border-stone-200 px-3 py-2.5 text-sm focus:border-wine focus:outline-none';

  return (
    <div className="min-h-screen flex-1 bg-white">
      <div className="mx-auto max-w-[1000px] px-6 py-10">
        <m.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="mb-10 flex items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl text-stone-800 sm:text-4xl" style={{ fontFamily: 'var(--font-display)' }}>Mis Catálogos</h1>
            <p className="mt-1 text-sm font-light text-stone-400">Catálogos con tu marca y tus precios para compartir por enlace</p>
          </div>
          {canCreate ? <button onClick={() => { setForm({ nombre: '', negocio: '', whatsapp: '' }); setPlantilla('clasico'); setErrors({}); setCreating(true); }} className="flex cursor-pointer items-center gap-2 bg-wine px-6 py-3 text-[11px] font-medium uppercase tracking-[0.1em] text-white transition-colors hover:bg-wine-light">
            <Plus size={14} /> Nuevo
          </button> : null}
        </m.div>

        {loading ? (
          <div className="py-24 text-center"><Loader2 size={32} className="mx-auto animate-spin text-wine" /></div>
        ) : list.length === 0 ? (
          <div className="rounded-lg border border-stone-200 p-16 text-center">
            <FileText size={48} className="mx-auto mb-5 text-stone-200" />
            <p className="mb-2 text-xl text-stone-700" style={{ fontFamily: 'var(--font-display)' }}>Aún no tienes catálogos</p>
            <p className="text-sm font-light text-stone-400">{canCreate ? 'Crea uno, elige tus productos y compártelo por WhatsApp.' : 'Crear catálogos personalizados está disponible para clientes mayoristas. Si compras al por mayor y quieres tu propio catálogo con tu marca y tus precios, escríbenos y activamos tu cuenta como mayorista.'}</p>
          </div>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {list.map((cat, i) => (
              <m.div key={cat.id} initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }} className="overflow-hidden rounded-lg border border-stone-200 transition-all hover:border-wine/30 hover:shadow-sm">
                <div className="h-2" style={{ background: cat.configuracion?.color_principal || '#1A1A1A' }} />
                <div className="p-5">
                  <div className="mb-3 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate font-semibold text-stone-800">{cat.nombre}</h3>
                      <p className="mt-0.5 truncate text-xs text-stone-400">{cat.configuracion?.negocio || '—'}</p>
                    </div>
                    <span className={`rounded-full px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider ${cat.activo ? 'bg-emerald-50 text-emerald-600' : 'bg-stone-100 text-stone-400'}`}>{cat.activo ? 'Publicado' : 'Inactivo'}</span>
                  </div>
                  <p className="mb-4 text-xs text-stone-400">{cat._count?.productos || 0} productos · {new Date(cat.createdAt).toLocaleDateString('es-CO')}</p>
                  <div className="flex items-center gap-1.5">
                    <Link href={`/mis-catalogos/${cat.id}`} className="flex-1 rounded border border-stone-200 py-2 text-center text-xs text-wine transition-colors hover:border-wine/20 hover:bg-wine/5">Editar</Link>
                    <a href={`/c/${cat.slug}`} target="_blank" rel="noopener noreferrer" aria-label="Ver catálogo público" title="Ver catálogo público" className="p-2 text-stone-400 hover:text-wine"><ExternalLink size={14} /></a>
                    <button onClick={() => copyLink(cat.slug)} aria-label="Copiar enlace" title="Copiar enlace" className="cursor-pointer p-2 text-stone-400 hover:text-wine"><Copy size={14} /></button>
                    <button onClick={() => toggle(cat.id)} aria-label={cat.activo ? 'Desactivar' : 'Activar'} title={cat.activo ? 'Desactivar' : 'Activar'} className="cursor-pointer p-2 text-stone-400 hover:text-wine">{cat.activo ? <ToggleRight size={14} className="text-emerald-500" /> : <ToggleLeft size={14} />}</button>
                    <button onClick={() => setConfirmDelete(cat.id)} aria-label="Eliminar" title="Eliminar" className="cursor-pointer p-2 text-stone-400 hover:text-red-500"><Trash2 size={14} /></button>
                  </div>
                </div>
              </m.div>
            ))}
          </div>
        )}
      </div>

      {creating && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={() => !saving && setCreating(false)}>
          <div className="absolute inset-0 bg-black/40" />
          <form onSubmit={handleCreate} onClick={(e) => e.stopPropagation()} className="relative w-full max-h-[92vh] max-w-2xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl">
            <button type="button" onClick={() => setCreating(false)} aria-label="Cerrar" className="absolute right-4 top-4 cursor-pointer text-stone-400 hover:text-stone-600"><X size={18} /></button>
            <h2 className="mb-1 text-xl font-semibold text-stone-800" style={{ fontFamily: 'var(--font-display)' }}>Nuevo catálogo</h2>
            <p className="mb-5 text-xs text-stone-400">Luego elegirás diseño, productos y precios.</p>
            <label className="mb-1 block text-xs text-stone-500" htmlFor="c-nombre">Nombre del catálogo</label>
            <input id="c-nombre" className={field} value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} maxLength={255} required autoFocus />
            {errors.nombre && <p className="mt-1 text-xs text-red-500">{errors.nombre}</p>}
            <label className="mb-1 mt-4 block text-xs text-stone-500" htmlFor="c-negocio">Nombre comercial (se muestra al público)</label>
            <input id="c-negocio" className={field} value={form.negocio} onChange={(e) => setForm({ ...form, negocio: e.target.value })} maxLength={255} placeholder="Igual al nombre si lo dejas vacío" />
            {errors.negocio && <p className="mt-1 text-xs text-red-500">{errors.negocio}</p>}
            <label className="mb-1 mt-4 block text-xs text-stone-500" htmlFor="c-wa">WhatsApp de contacto</label>
            <input id="c-wa" className={field} inputMode="tel" value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} placeholder="3001234567" required />
            {errors.whatsapp && <p className="mt-1 text-xs text-red-500">{errors.whatsapp}</p>}
            <p className="mb-2 mt-5 text-xs text-stone-500">Diseño (podrás cambiarlo después sin perder nada)</p>
            <DesignPicker value={plantilla} onChange={setPlantilla} primary="#5B0E16" accent="#C9A84C" />
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" onClick={() => setCreating(false)} className="cursor-pointer px-4 py-2 text-sm text-stone-500 hover:text-stone-700">Cancelar</button>
              <button type="submit" disabled={saving} className="flex cursor-pointer items-center gap-2 bg-wine px-6 py-2.5 text-[11px] font-medium uppercase tracking-[0.1em] text-white hover:bg-wine-light disabled:opacity-50">{saving && <Loader2 size={14} className="animate-spin" />} Crear y editar</button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog open={!!confirmDelete} title="¿Eliminar catálogo?" message="El enlace público dejará de funcionar. Los productos y sus precios originales no se modifican." confirmLabel="Eliminar" danger onConfirm={remove} onCancel={() => setConfirmDelete(null)} />
    </div>
  );
}
