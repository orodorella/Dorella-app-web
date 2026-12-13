'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Copy, ExternalLink, FileText, Loader2, Plus, ToggleLeft, ToggleRight, Trash2, X } from 'lucide-react';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { useToast } from '@/context/ToastProvider';
import { request } from '@/hooks/useApi';
import DesignPicker from '@/components/catalogos/DesignPicker';
import type { Plantilla } from '@/lib/catalogos';
import { publicUrl, type CatalogListItem } from '@/components/catalogos/catalog-api';

interface UserOption { id: string; nombre: string; apellido: string; email: string }

export default function AdminCatalogosPage() {
  const { showToast } = useToast();
  const [list, setList] = useState<CatalogListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');
  const [creating, setCreating] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<CatalogListItem | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try { const res = await request('GET', '/api/admin/catalogos'); if (res.success) setList(res.data); }
    catch (e) { showToast((e as Error).message, 'error'); } finally { setLoading(false); }
  }, [showToast]);
  useEffect(() => { void load(); }, [load]);

  async function toggle(c: CatalogListItem) {
    try {
      const res = await request('POST', `/api/admin/catalogos/${c.id}/toggle`);
      if (!res.success) return showToast(res.error?.message || 'No se pudo cambiar el estado', 'error');
      setList((cur) => cur.map((x) => (x.id === c.id ? { ...x, activo: res.data.activo } : x)));
    } catch (e) { showToast((e as Error).message, 'error'); }
  }

  async function remove() {
    const c = confirmDelete; setConfirmDelete(null); if (!c) return;
    try {
      const res = await request('DELETE', `/api/admin/catalogos/${c.id}`);
      if (!res.success) return showToast(res.error?.message || 'No se pudo eliminar', 'error');
      setList((cur) => cur.filter((x) => x.id !== c.id)); showToast('Catálogo eliminado');
    } catch (e) { showToast((e as Error).message, 'error'); }
  }

  const q = filter.trim().toLowerCase();
  const rows = list.filter((c) => !q || [c.nombre, c.configuracion?.negocio, c.user?.email, c.user?.nombre, c.user?.apellido].some((v) => v?.toLowerCase().includes(q)));

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl text-stone-800" style={{ fontFamily: 'var(--font-display)' }}>Catálogos personalizados</h1>
          <p className="text-sm text-stone-400">Catálogos de todos los clientes. Puedes crear, editar, desactivar o eliminar cualquiera.</p>
        </div>
        <button onClick={() => setCreating(true)} className="flex cursor-pointer items-center gap-2 bg-wine px-5 py-2.5 text-[11px] font-medium uppercase tracking-[0.1em] text-white hover:bg-wine-light"><Plus size={14} /> Nuevo para un cliente</button>
      </div>
      <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filtrar por catálogo, negocio o cliente" aria-label="Filtrar catálogos" className="mb-4 w-full max-w-sm rounded-lg border border-stone-200 px-3 py-2 text-sm focus:border-wine focus:outline-none" />

      {loading ? <div className="py-20 text-center"><Loader2 className="mx-auto animate-spin text-wine" /></div> : rows.length === 0 ? (
        <div className="rounded-lg border border-stone-200 p-12 text-center"><FileText size={36} className="mx-auto mb-3 text-stone-200" /><p className="text-sm text-stone-500">{list.length === 0 ? 'Aún no hay catálogos.' : 'Ningún catálogo coincide con el filtro.'}</p></div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-stone-200 bg-white">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-stone-50 text-[11px] uppercase tracking-wide text-stone-400"><tr><th className="p-3 font-medium">Catálogo</th><th className="p-3 font-medium">Propietario</th><th className="p-3 text-right font-medium">Productos</th><th className="p-3 font-medium">Estado</th><th className="p-3 text-right font-medium">Acciones</th></tr></thead>
            <tbody className="divide-y divide-stone-100">
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className="p-3"><p className="font-medium text-stone-800">{c.nombre}</p><p className="text-xs text-stone-400">{c.configuracion?.negocio}</p></td>
                  <td className="p-3"><p className="text-stone-700">{c.user?.nombre} {c.user?.apellido}</p><p className="text-xs text-stone-400">{c.user?.email}</p></td>
                  <td className="p-3 text-right text-stone-600">{c._count?.productos ?? 0}</td>
                  <td className="p-3"><span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${c.activo ? 'bg-emerald-50 text-emerald-600' : 'bg-stone-100 text-stone-500'}`}>{c.activo ? 'Publicado' : 'Inactivo'}</span></td>
                  <td className="p-3"><div className="flex items-center justify-end gap-1">
                    <Link href={`/mis-catalogos/${c.id}`} className="rounded border border-stone-200 px-3 py-1.5 text-xs text-wine hover:bg-wine/5">Editar</Link>
                    <a href={`/c/${c.slug}`} target="_blank" rel="noopener noreferrer" aria-label="Ver catálogo público" className="p-2 text-stone-400 hover:text-wine"><ExternalLink size={14} /></a>
                    <button aria-label="Copiar enlace" onClick={async () => { try { await navigator.clipboard.writeText(publicUrl(c.slug)); showToast('Enlace copiado'); } catch { showToast('No se pudo copiar', 'error'); } }} className="cursor-pointer p-2 text-stone-400 hover:text-wine"><Copy size={14} /></button>
                    <button aria-label={c.activo ? 'Desactivar' : 'Activar'} onClick={() => toggle(c)} className="cursor-pointer p-2 text-stone-400 hover:text-wine">{c.activo ? <ToggleRight size={15} className="text-emerald-500" /> : <ToggleLeft size={15} />}</button>
                    <button aria-label="Eliminar" onClick={() => setConfirmDelete(c)} className="cursor-pointer p-2 text-stone-400 hover:text-red-500"><Trash2 size={14} /></button>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {creating && <CreateForClient onClose={() => setCreating(false)} />}
      <ConfirmDialog open={!!confirmDelete} title="¿Eliminar catálogo?" message={`Se eliminará "${confirmDelete?.nombre}" de ${confirmDelete?.user?.email}. Su enlace público dejará de funcionar. No se modifican productos ni precios.`} confirmLabel="Eliminar" danger onConfirm={remove} onCancel={() => setConfirmDelete(null)} />
    </div>
  );
}

function CreateForClient({ onClose }: { onClose: () => void }) {
  const { showToast } = useToast();
  const [search, setSearch] = useState('');
  const [users, setUsers] = useState<UserOption[]>([]);
  const [owner, setOwner] = useState<UserOption | null>(null);
  const [form, setForm] = useState({ nombre: '', negocio: '', whatsapp: '' });
  const [plantilla, setPlantilla] = useState<Plantilla>('clasico');
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (search.trim().length < 2) { setUsers([]); return; }
    const t = setTimeout(() => { request('GET', `/api/admin/users?search=${encodeURIComponent(search.trim())}&pageSize=8`).then((r) => { if (r.success) setUsers(r.data); }).catch(() => {}); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!owner) return setErrors({ owner: 'Elige el cliente propietario' });
    setSaving(true); setErrors({});
    try {
      const res = await request('POST', '/api/admin/catalogos', { nombre: form.nombre, ownerId: owner.id, configuracion: { negocio: form.negocio || form.nombre, whatsapp: form.whatsapp, plantilla } });
      if (!res.success) {
        const next: Record<string, string> = {};
        for (const d of res.error?.details ?? []) next[d.field.replace('configuracion.', '')] = d.message;
        if (!Object.keys(next).length) showToast(res.error?.message || 'No se pudo crear', 'error');
        return setErrors(next);
      }
      window.location.href = `/mis-catalogos/${res.data.id}`;
    } catch (err) { showToast((err as Error).message, 'error'); } finally { setSaving(false); }
  }

  const field = 'w-full rounded-lg border border-stone-200 px-3 py-2.5 text-sm focus:border-wine focus:outline-none';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={() => !saving && onClose()}>
      <div className="absolute inset-0 bg-black/40" />
      <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className="relative w-full max-h-[92vh] max-w-2xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl">
        <button type="button" onClick={onClose} aria-label="Cerrar" className="absolute right-4 top-4 cursor-pointer text-stone-400 hover:text-stone-600"><X size={18} /></button>
        <h2 className="mb-4 text-xl font-semibold text-stone-800" style={{ fontFamily: 'var(--font-display)' }}>Nuevo catálogo para un cliente</h2>
        <label className="mb-1 block text-xs text-stone-500" htmlFor="o-search">Cliente propietario</label>
        {owner ? (
          <div className="flex items-center justify-between rounded-lg border border-wine/30 bg-wine/[0.03] px-3 py-2 text-sm"><span>{owner.nombre} {owner.apellido} · {owner.email}</span><button type="button" onClick={() => setOwner(null)} className="cursor-pointer text-xs text-wine">Cambiar</button></div>
        ) : (
          <>
            <input id="o-search" className={field} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Busca por nombre o correo (mín. 2 letras)" autoFocus />
            {users.length > 0 && <ul className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-stone-200">{users.map((u) => (<li key={u.id}><button type="button" onClick={() => setOwner(u)} className="w-full cursor-pointer px-3 py-2 text-left text-sm hover:bg-stone-50">{u.nombre} {u.apellido} <span className="text-xs text-stone-400">· {u.email}</span></button></li>))}</ul>}
          </>
        )}
        {errors.owner && <p className="mt-1 text-xs text-red-500">{errors.owner}</p>}
        <label className="mb-1 mt-4 block text-xs text-stone-500" htmlFor="n-nombre">Nombre del catálogo</label>
        <input id="n-nombre" className={field} value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} required maxLength={255} />
        <label className="mb-1 mt-4 block text-xs text-stone-500" htmlFor="n-negocio">Nombre comercial</label>
        <input id="n-negocio" className={field} value={form.negocio} onChange={(e) => setForm({ ...form, negocio: e.target.value })} maxLength={255} placeholder="Igual al nombre si lo dejas vacío" />
        <label className="mb-1 mt-4 block text-xs text-stone-500" htmlFor="n-wa">WhatsApp de contacto del cliente</label>
        <input id="n-wa" className={field} inputMode="tel" value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} required placeholder="3001234567" />
        {errors.whatsapp && <p className="mt-1 text-xs text-red-500">{errors.whatsapp}</p>}
        <p className="mb-2 mt-5 text-xs text-stone-500">Diseño (se puede cambiar después sin perder nada)</p>
        <DesignPicker value={plantilla} onChange={setPlantilla} primary="#5B0E16" accent="#C9A84C" />
        <div className="mt-6 flex justify-end gap-3"><button type="button" onClick={onClose} className="cursor-pointer px-4 py-2 text-sm text-stone-500">Cancelar</button><button type="submit" disabled={saving} className="flex cursor-pointer items-center gap-2 bg-wine px-6 py-2.5 text-[11px] font-medium uppercase tracking-[0.1em] text-white hover:bg-wine-light disabled:opacity-50">{saving && <Loader2 size={14} className="animate-spin" />} Crear y editar</button></div>
      </form>
    </div>
  );
}
