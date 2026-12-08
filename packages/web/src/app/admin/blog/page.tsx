'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Bot, Loader2, Plus, Tags } from 'lucide-react';
import { request } from '@/hooks/useApi';
import { useToast } from '@/context/ToastProvider';
import { formatDate } from '@/lib/format';
import PageHeader from '@/components/admin/PageHeader';
import Pager from '@/components/admin/Pager';
import Dialog from '@/components/admin/Dialog';
import { btnPrimary, btnSecondary, btnTertiary, card, field, fieldLabel, tableHead, th } from '@/components/admin/styles';
import { ESTADOS, formatBogota, type ArticleRow, type BlogCategoryRow, type Estado } from '@/lib/blog-admin';

interface ListData { items: ArticleRow[]; conteo: Record<string, number> }

export default function AdminBlogPage() {
  const { showToast } = useToast();
  const [estado, setEstado] = useState<Estado | ''>('');
  const [origen, setOrigen] = useState<'' | 'manual' | 'ia'>('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListData | null>(null);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [catsOpen, setCatsOpen] = useState(false);

  const seq = useRef(0); // descarta respuestas viejas (cambios de filtro seguidos)
  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true); setError(null);
    try {
      const qs = new URLSearchParams({ page: String(page), pageSize: '20', ...(estado ? { estado } : {}), ...(origen ? { origen } : {}), ...(q.trim() ? { q: q.trim() } : {}) });
      const res = await request('GET', `/api/admin/blog/articulos?${qs}`);
      if (mine !== seq.current) return;
      if (!res.success) throw new Error(res.error?.message || 'No se pudieron cargar los artículos');
      setData(res.data as ListData);
      setTotalPages(res.meta?.totalPages ?? 1); setTotal(res.meta?.total ?? 0);
    } catch (err) {
      if (mine === seq.current) setError((err as Error).message);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [page, estado, origen, q]);

  useEffect(() => { const t = window.setTimeout(() => void load(), q ? 300 : 0); return () => window.clearTimeout(t); }, [load, q]);
  const firstFilter = useRef(true);
  useEffect(() => { if (firstFilter.current) { firstFilter.current = false; return; } setPage(1); }, [estado, origen, q]);

  const conteo = data?.conteo ?? {};
  const totalAll = Object.values(conteo).reduce((a, b) => a + b, 0);

  return (
    <div>
      <PageHeader title="Blog" subtitle="Artículos con revisión humana obligatoria antes de publicar."
        actions={<>
          <button type="button" className={btnSecondary} onClick={() => setCatsOpen(true)}><Tags size={16} aria-hidden /> Categorías</button>
          <Link href="/admin/blog/generacion" className={btnSecondary}><Bot size={16} aria-hidden /> Generación con IA</Link>
          <Link href="/admin/blog/nuevo" className={btnPrimary}><Plus size={16} aria-hidden /> Nuevo artículo</Link>
        </>} />

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div role="tablist" aria-label="Filtrar por estado" className="inline-flex flex-wrap gap-1 rounded-xl border border-stone-200 bg-stone-50 p-1">
          {([['', 'Todos']] as Array<[Estado | '', string]>).concat((Object.keys(ESTADOS) as Estado[]).map((e) => [e, ESTADOS[e].label] as [Estado, string])).map(([val, label]) => (
            <button key={val || 'all'} type="button" role="tab" aria-selected={estado === val} onClick={() => setEstado(val)}
              className={`cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium ${estado === val ? 'bg-wine text-white shadow-sm' : 'text-stone-700 hover:bg-white hover:text-wine'}`}>
              {label}{val ? ` (${conteo[val] ?? 0})` : ` (${totalAll})`}
            </button>
          ))}
        </div>
        <label className={fieldLabel}>Origen
          <select value={origen} onChange={(e) => setOrigen(e.target.value as '' | 'manual' | 'ia')} className={`${field} mt-1 block`}><option value="">Todos</option><option value="manual">Manual</option><option value="ia">IA</option></select>
        </label>
        <label className={fieldLabel}>Buscar
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Título o slug" className={`${field} mt-1 block w-56`} />
        </label>
      </div>

      <section className={card}>
        {loading && !data ? <div className="flex justify-center py-16"><Loader2 className="animate-spin text-wine" aria-label="Cargando" /></div> : error ? (
          <div role="alert" className="m-4 rounded-lg bg-red-50 p-4 text-sm text-red-800">{error} <button type="button" className={btnTertiary} onClick={() => void load()}>Reintentar</button></div>
        ) : data && data.items.length === 0 ? (
          <p className="p-10 text-center text-sm text-stone-600">No hay artículos con estos filtros.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className={tableHead}><tr><th className={`${th} text-left`}>Artículo</th><th className={`${th} text-left`}>Estado</th><th className={`${th} text-left`}>Origen</th><th className={`${th} text-left`}>Categoría</th><th className={`${th} text-left`}>Actualizado</th><th className={th}><span className="sr-only">Acciones</span></th></tr></thead>
              <tbody className="divide-y divide-stone-100">
                {data?.items.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2.5"><Link href={`/admin/blog/${a.id}`} className="font-medium text-stone-900 hover:text-wine">{a.titulo}</Link><p className="text-xs text-stone-600">/blog/{a.slug}</p></td>
                    <td className="px-4 py-2.5">{a.programado ? <span className="rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-800" title={a.publishedAt ? formatBogota(a.publishedAt) : undefined}>Programado{a.publishedAt ? ` · ${formatBogota(a.publishedAt)}` : ''}</span> : <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTADOS[a.estado].cls}`}>{ESTADOS[a.estado].label}</span>}</td>
                    <td className="px-4 py-2.5 text-xs">{a.origen === 'ia' ? <span className="rounded-full bg-violet-50 px-2 py-0.5 font-medium text-violet-800">IA · requiere revisión</span> : 'Manual'}</td>
                    <td className="px-4 py-2.5 text-xs text-stone-700">{a.category?.nombre ?? '—'}</td>
                    <td className="px-4 py-2.5 text-xs text-stone-700">{formatDate(a.updatedAt)}{a.publishedAt ? <span className="block text-stone-500">Publicado {formatDate(a.publishedAt)}</span> : null}</td>
                    <td className="px-4 py-2 text-right"><Link href={`/admin/blog/${a.id}`} className={btnTertiary}>Editar</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} totalPages={totalPages} total={total} totalLabel="artículos" onChange={setPage} />
      </section>

      <CategoriesDialog open={catsOpen} onClose={() => setCatsOpen(false)} onError={(m) => showToast(m, 'error')} onOk={(m) => showToast(m)} />
    </div>
  );
}

function CategoriesDialog({ open, onClose, onError, onOk }: { open: boolean; onClose: () => void; onError: (m: string) => void; onOk: (m: string) => void }) {
  const [rows, setRows] = useState<BlogCategoryRow[]>([]);
  const [nombre, setNombre] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const res = await request('GET', '/api/admin/blog/categorias').catch(() => null);
    if (res?.success) setRows(res.data as BlogCategoryRow[]); else onError(res?.error?.message || 'No se pudieron cargar las categorías');
  }, [onError]);
  useEffect(() => { if (open) void load(); }, [open, load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (nombre.trim().length < 2 || busy) return;
    setBusy(true);
    try {
      const res = await request('POST', '/api/admin/blog/categorias', { nombre: nombre.trim(), descripcion: descripcion.trim() || null });
      if (!res.success) throw new Error(res.error?.message || 'No se pudo crear');
      onOk('Categoría creada'); setNombre(''); setDescripcion(''); await load();
    } catch (err) { onError((err as Error).message); } finally { setBusy(false); }
  }
  async function toggle(c: BlogCategoryRow) {
    const res = await request('PUT', `/api/admin/blog/categorias/${c.id}`, { nombre: c.nombre, slug: c.slug, descripcion: c.descripcion, orden: c.orden, isActive: !c.isActive }).catch((e: Error) => ({ success: false, error: { message: e.message } }));
    if (!res.success) { onError(res.error?.message || 'No se pudo actualizar'); return; }
    await load();
  }

  return (
    <Dialog open={open} title="Categorías del blog" onClose={onClose} size="md">
      <form onSubmit={create} className="mb-4 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
        <input aria-label="Nombre de la categoría" placeholder="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} className={field} />
        <input aria-label="Descripción de la categoría" placeholder="Descripción (opcional)" value={descripcion} onChange={(e) => setDescripcion(e.target.value)} className={field} />
        <button type="submit" disabled={busy || nombre.trim().length < 2} className={btnPrimary}>Crear</button>
      </form>
      {rows.length === 0 ? <p className="text-sm text-stone-600">Aún no hay categorías.</p> : (
        <ul className="divide-y divide-stone-100 text-sm">
          {rows.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-2">
              <span><strong>{c.nombre}</strong> <span className="text-xs text-stone-600">/{c.slug} · {c.articulos} artículo(s){c.isActive ? '' : ' · oculta'}</span></span>
              <button type="button" className={btnTertiary} onClick={() => void toggle(c)}>{c.isActive ? 'Ocultar' : 'Mostrar'}</button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
