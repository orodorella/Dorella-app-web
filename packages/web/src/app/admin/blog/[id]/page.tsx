'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, ExternalLink, Loader2, Plus, Trash2 } from 'lucide-react';
import { request } from '@/hooks/useApi';
import { useToast } from '@/context/ToastProvider';
import { formatDate } from '@/lib/format';
import PageHeader from '@/components/admin/PageHeader';
import Dialog from '@/components/admin/Dialog';
import ProductSearch from '@/components/ensamblados/ProductSearch';
import { Markdown } from '@/lib/blog-markdown';
import { btnDanger, btnPrimary, btnSecondary, btnTertiary, card, field, fieldLabel, sectionTitle } from '@/components/admin/styles';
import { ACCIONES, ACCION_LABELS, ESTADOS, SEO_LIMITS, apiErrorMessage, formatBogota, minScheduleLocal, seoHint, slugifyClient, type Accion, type ArticleDetail, type BlogCategoryRow } from '@/lib/blog-admin';
import type { ProductOption } from '@/lib/ensamblados';

interface Form {
  titulo: string; slug: string; resumen: string; contenido: string; metaTitulo: string; metaDescripcion: string; imagenUrl: string; imagenAlt: string;
  categoryId: string; autorNombre: string; faq: Array<{ pregunta: string; respuesta: string }>; related: ProductOption[];
}
const EMPTY: Form = { titulo: '', slug: '', resumen: '', contenido: '', metaTitulo: '', metaDescripcion: '', imagenUrl: '', imagenAlt: '', categoryId: '', autorNombre: "Equipo D'orella", faq: [], related: [] };

const fromDetail = (a: ArticleDetail): Form => ({
  titulo: a.titulo, slug: a.slug, resumen: a.resumen, contenido: a.contenido, metaTitulo: a.metaTitulo ?? '', metaDescripcion: a.metaDescripcion ?? '',
  imagenUrl: a.imagenUrl ?? '', imagenAlt: a.imagenAlt ?? '', categoryId: a.categoryId ?? '', autorNombre: a.autorNombre, faq: a.faq,
  related: a.productosRelacionados.map((p) => ({ id: p.id, sku: p.sku, nombre: p.nombre })),
});

export default function ArticleEditorPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { showToast } = useToast();
  const creating = id === 'nuevo';
  const [form, setForm] = useState<Form>(EMPTY);
  const [saved, setSaved] = useState<string>(JSON.stringify(EMPTY));
  const [article, setArticle] = useState<ArticleDetail | null>(null);
  const [cats, setCats] = useState<BlogCategoryRow[]>([]);
  const [loading, setLoading] = useState(!creating);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [scheduling, setScheduling] = useState(false);
  const [scheduleAt, setScheduleAt] = useState('');
  const [picker, setPicker] = useState<ProductOption | null>(null);
  const [slugTouched, setSlugTouched] = useState(false);
  const [tab, setTab] = useState<'editar' | 'vista'>('editar');

  const dirty = JSON.stringify(form) !== saved;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  const load = useCallback(async () => {
    if (creating) return;
    setLoading(true); setLoadError(null);
    try {
      const res = await request('GET', `/api/admin/blog/articulos/${id}`);
      if (!res.success) throw new Error(res.error?.message || 'No se pudo cargar el artículo');
      const a = res.data as ArticleDetail;
      setArticle(a); const f = fromDetail(a); setForm(f); setSaved(JSON.stringify(f)); setSlugTouched(true);
    } catch (err) { setLoadError((err as Error).message); } finally { setLoading(false); }
  }, [id, creating]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void request('GET', '/api/admin/blog/categorias').then((r) => { if (r.success) setCats(r.data as BlogCategoryRow[]); }).catch(() => undefined); }, []);

  const body = useMemo(() => ({
    titulo: form.titulo.trim(), slug: form.slug.trim() || undefined, resumen: form.resumen.trim(), contenido: form.contenido,
    metaTitulo: form.metaTitulo.trim() || null, metaDescripcion: form.metaDescripcion.trim() || null,
    imagenUrl: form.imagenUrl.trim() || null, imagenAlt: form.imagenAlt.trim() || null, categoryId: form.categoryId || null,
    autorNombre: form.autorNombre.trim() || undefined, faq: form.faq.filter((f) => f.pregunta.trim() || f.respuesta.trim()), relatedProductIds: form.related.map((p) => p.id),
  }), [form]);

  // Aviso del navegador al salir con cambios sin guardar.
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  /** Devuelve la nueva versión (updatedAt) si se guardó, o null si falló. */
  async function save(): Promise<string | null | true> {
    if (form.titulo.trim().length < 3) { setError('El título es obligatorio (mínimo 3 caracteres)'); return null; }
    setBusy(true); setError(null);
    try {
      if (creating) {
        const res = await request('POST', '/api/admin/blog/articulos', body);
        if (!res.success) throw new Error(apiErrorMessage(res, 'No se pudo crear'));
        showToast('Borrador creado');
        router.replace(`/admin/blog/${res.data.id}`);
        return true;
      }
      const { slug, ...rest } = body;
      const res = await request('PUT', `/api/admin/blog/articulos/${id}`, { ...rest, ...(slug && slug !== article?.slug ? { slug } : {}), expectedUpdatedAt: article?.updatedAt });
      if (!res.success) throw new Error(apiErrorMessage(res, 'No se pudo guardar'));
      showToast(res.data.estado !== article?.estado ? 'Guardado: el artículo volvió a borrador y requiere nueva aprobación' : 'Cambios guardados');
      await load();
      return res.data.updatedAt as string;
    } catch (err) { setError((err as Error).message); return null; } finally { setBusy(false); }
  }

  async function doAction(accion: Accion, nota?: string, programarPara?: string) {
    // Guardar un aprobado/despublicado lo devuelve a borrador: publicar en el mismo paso fallaría; se avisa antes.
    if (dirty && accion === 'publicar' && (article?.estado === 'aprobado' || article?.estado === 'despublicado')) {
      setError('Tienes cambios sin guardar: guardarlos devuelve el artículo a borrador y exige aprobarlo de nuevo. Guarda, vuelve a aprobar y publica.');
      return;
    }
    let version = article?.updatedAt;
    if (dirty) { const saved = await save(); if (!saved || saved === true) return; version = saved; }
    setBusy(true); setError(null);
    try {
      // La acción atestigua la versión que la persona vio (si otra persona editó, el API responde 409).
      const res = await request('POST', `/api/admin/blog/articulos/${id}/${accion}`, { ...(nota ? { motivo: nota } : {}), ...(programarPara ? { programarPara } : {}), expectedUpdatedAt: version });
      if (!res.success) throw new Error(apiErrorMessage(res, 'No se pudo completar la acción'));
      showToast(`Estado: ${ESTADOS[res.data.estado as keyof typeof ESTADOS]?.label ?? res.data.estado}`);
      setRejecting(false); setMotivo(''); setScheduling(false); setScheduleAt('');
      await load();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  async function removeArticle() {
    if (!article || !window.confirm(`¿Eliminar «${article.titulo}»? Esta acción no se puede deshacer (queda registro en la auditoría).`)) return;
    setBusy(true); setError(null);
    try {
      const res = await request('DELETE', `/api/admin/blog/articulos/${id}`);
      if (!res.success) throw new Error(apiErrorMessage(res, 'No se pudo eliminar'));
      showToast('Artículo eliminado');
      router.replace('/admin/blog');
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  if (loading) return <div className="flex justify-center py-20"><Loader2 className="animate-spin text-wine" aria-label="Cargando" /></div>;
  if (loadError) return <div role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-800">{loadError} <Link href="/admin/blog" className={btnTertiary}>Volver</Link></div>;

  const estado = article?.estado;
  const programado = Boolean(article?.programado);
  /** Publicado y YA visible (un programado aún no sale: ni enlace público ni slug bloqueado). */
  const published = estado === 'publicado' && !programado;

  return (
    <div>
      <PageHeader title={creating ? 'Nuevo artículo' : 'Editar artículo'} subtitle={article ? `/blog/${article.slug}` : 'Se guarda como borrador; no se publica hasta que lo apruebes.'}
        actions={<>
          <Link href="/admin/blog" className={btnSecondary}><ArrowLeft size={16} aria-hidden /> Volver</Link>
          {article && article.estado !== 'publicado' ? <button type="button" className={btnSecondary} disabled={busy} onClick={() => void removeArticle()}><Trash2 size={16} aria-hidden /> Eliminar</button> : null}
          {published && article ? <a href={`/blog/${article.slug}`} target="_blank" rel="noopener noreferrer" className={btnSecondary}><ExternalLink size={16} aria-hidden /> Ver publicado</a> : null}
        </>} />

      {article ? (
        <div className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-stone-200 bg-white p-4 text-sm">
          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${ESTADOS[article.estado].cls}`}>{ESTADOS[article.estado].label}</span>
          {article.origen === 'ia' ? <span className="rounded-full bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-800">Generado por IA ({article.proveedorIa}): requiere revisión humana</span> : null}
          {article.publishedAt ? <span className="text-stone-600">Publicado {formatDate(article.publishedAt)}</span> : null}
          {article.approvedAt ? <span className="text-stone-600">Aprobado {formatDate(article.approvedAt)}</span> : null}
          {article.estado === 'rechazado' && article.motivoRechazo ? <span className="text-red-800">Motivo: {article.motivoRechazo}</span> : null}
        </div>
      ) : null}
      {article && !['publicado', 'despublicado'].includes(article.estado) && article.problemasPublicacion.length > 0 ? (
        <div role="status" className="mb-5 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">Antes de publicar:</p><ul className="list-disc pl-5">{article.problemasPublicacion.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      ) : null}
      {error ? <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-5">
          <section className={`${card} space-y-4 p-5`}>
            <label className={fieldLabel}>Título
              <input aria-label="Título" value={form.titulo} maxLength={200} onChange={(e) => { set('titulo', e.target.value); if (creating && !slugTouched) set('slug', slugifyClient(e.target.value)); }} className={`${field} mt-1 w-full text-base`} />
            </label>
            <label className={fieldLabel}>URL (slug){published ? ' — bloqueado: el artículo está publicado' : ''}
              <input aria-label="Slug" value={form.slug} maxLength={120} disabled={published} onChange={(e) => { setSlugTouched(true); set('slug', e.target.value.toLowerCase()); }} className={`${field} mt-1 w-full font-mono text-xs`} />
            </label>
            <label className={fieldLabel}>Resumen (aparece en listados y como descripción)
              <textarea aria-label="Resumen" rows={3} value={form.resumen} maxLength={400} onChange={(e) => set('resumen', e.target.value)} className={`${field} mt-1 w-full`} />
              <span className="text-[11px] text-stone-500">{form.resumen.length}/400 · mínimo 50 para publicar</span>
            </label>
            <div>
              <div role="tablist" className="mb-2 inline-flex gap-1 rounded-lg bg-stone-100 p-1 text-sm">
                {(['editar', 'vista'] as const).map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`cursor-pointer rounded-md px-3 py-1 ${tab === t ? 'bg-white font-medium shadow-sm' : 'text-stone-600'}`}>{t === 'editar' ? 'Contenido' : 'Vista previa'}</button>)}
              </div>
              {tab === 'editar' ? (
                <label className={fieldLabel}><span className="sr-only">Contenido</span>
                  <textarea aria-label="Contenido" rows={18} value={form.contenido} onChange={(e) => set('contenido', e.target.value)} className={`${field} w-full font-mono text-[13px] leading-relaxed`} placeholder={'## Subtítulo\n\nPárrafo con **negrita**, *cursiva* y [enlaces internos](/catalogo).\n\n- Lista'} />
                  <span className="text-[11px] text-stone-500">Markdown: ## y ### para subtítulos (el título es el único H1), listas, **negrita**, *cursiva*, [enlaces](/ruta o https://…). Mínimo 300 caracteres para publicar.</span>
                </label>
              ) : (
                <div className="rounded-lg border border-stone-200 bg-white p-5"><h1 className="text-2xl text-wine" style={{ fontFamily: 'var(--font-playfair)' }}>{form.titulo || 'Sin título'}</h1><Markdown source={form.contenido} /></div>
              )}
            </div>
          </section>

          <section className={`${card} p-5`}>
            <h2 className={sectionTitle}>Preguntas frecuentes (GEO)</h2>
            <p className="mb-3 text-xs text-stone-600">Respuestas claras y verificables a preguntas reales de clientes. Se publican como FAQ estructurada.</p>
            {form.faq.map((f, i) => (
              <div key={i} className="mb-3 space-y-2 rounded-lg border border-stone-200 p-3">
                <input aria-label={`Pregunta ${i + 1}`} placeholder="Pregunta" value={f.pregunta} maxLength={200} onChange={(e) => set('faq', form.faq.map((x, j) => (j === i ? { ...x, pregunta: e.target.value } : x)))} className={`${field} w-full`} />
                <textarea aria-label={`Respuesta ${i + 1}`} placeholder="Respuesta" rows={2} value={f.respuesta} maxLength={1000} onChange={(e) => set('faq', form.faq.map((x, j) => (j === i ? { ...x, respuesta: e.target.value } : x)))} className={`${field} w-full`} />
                <button type="button" className={btnDanger} onClick={() => set('faq', form.faq.filter((_, j) => j !== i))}><Trash2 size={14} aria-hidden /> Quitar</button>
              </div>
            ))}
            {form.faq.length < 10 ? <button type="button" className={btnTertiary} onClick={() => set('faq', [...form.faq, { pregunta: '', respuesta: '' }])}><Plus size={14} aria-hidden /> Agregar pregunta</button> : null}
          </section>
        </div>

        <aside className="space-y-5">
          <section className={`${card} space-y-3 p-5`}>
            <h2 className={sectionTitle}>Publicación</h2>
            <button type="button" className={`${btnPrimary} w-full`} disabled={busy || (!creating && !dirty)} onClick={() => void save()}>{busy ? 'Guardando…' : creating ? 'Crear borrador' : dirty ? 'Guardar cambios' : 'Sin cambios'}</button>
            {article && estado ? (
              <div className="space-y-2 border-t border-stone-100 pt-3">
                {dirty ? <p className="text-xs text-amber-800">Hay cambios sin guardar: se guardarán antes de la acción.</p> : null}
                {programado && article?.publishedAt ? <p role="status" className="rounded-md bg-sky-50 p-2 text-xs text-sky-900">Programado: saldrá el <strong>{formatBogota(article.publishedAt)}</strong> (hora de Colombia). Editarlo cancela la programación y exige aprobarlo de nuevo.</p> : null}
                {(programado ? [{ accion: 'cancelar-programacion' as Accion, label: 'Cancelar programación', primary: false, danger: true }] : ACCIONES[estado]).map((a) => (
                  <button key={a.accion} type="button" disabled={busy}
                    className={`${a.primary ? btnPrimary : a.danger ? btnSecondary : btnSecondary} w-full`}
                    onClick={() => (a.accion === 'rechazar' ? setRejecting(true) : void doAction(a.accion))}>{a.label}</button>
                ))}
                {estado === 'aprobado' || estado === 'despublicado' ? <button type="button" disabled={busy} className={`${btnSecondary} w-full`} onClick={() => { setScheduleAt(''); setScheduling(true); }}>Programar publicación…</button> : null}
                <p className="text-[11px] text-stone-500">Editar un artículo aprobado o rechazado lo devuelve a borrador. Un artículo generado por IA nunca se publica sin tu aprobación.</p>
              </div>
            ) : null}
          </section>

          <section className={`${card} space-y-3 p-5`}>
            <h2 className={sectionTitle}>Clasificación</h2>
            <label className={fieldLabel}>Categoría
              <select aria-label="Categoría" value={form.categoryId} onChange={(e) => set('categoryId', e.target.value)} className={`${field} mt-1 w-full`}>
                <option value="">Sin categoría</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.nombre}{c.isActive ? '' : ' (oculta)'}</option>)}
              </select>
            </label>
            <label className={fieldLabel}>Autor visible
              <input value={form.autorNombre} maxLength={120} onChange={(e) => set('autorNombre', e.target.value)} className={`${field} mt-1 w-full`} />
            </label>
          </section>

          <section className={`${card} space-y-3 p-5`}>
            <h2 className={sectionTitle}>SEO</h2>
            <label className={fieldLabel}>Título SEO
              <input aria-label="Título SEO" value={form.metaTitulo} maxLength={70} onChange={(e) => set('metaTitulo', e.target.value)} className={`${field} mt-1 w-full`} />
              <span className={`text-[11px] ${form.metaTitulo.length > SEO_LIMITS.titulo ? 'text-amber-800' : 'text-stone-500'}`}>{seoHint(form.metaTitulo.length, SEO_LIMITS.titulo)}</span>
            </label>
            <label className={fieldLabel}>Meta descripción
              <textarea aria-label="Meta descripción" rows={3} value={form.metaDescripcion} maxLength={170} onChange={(e) => set('metaDescripcion', e.target.value)} className={`${field} mt-1 w-full`} />
              <span className={`text-[11px] ${form.metaDescripcion.length > SEO_LIMITS.descripcion ? 'text-red-700' : 'text-stone-500'}`}>{seoHint(form.metaDescripcion.length, SEO_LIMITS.descripcion)}</span>
            </label>
            <div className="rounded-lg border border-stone-200 bg-stone-50 p-3" aria-label="Vista previa en buscadores">
              <p className="truncate text-[15px] text-blue-800">{(form.metaTitulo || form.titulo || 'Título del artículo').slice(0, 70)} | D&apos;orella</p>
              <p className="truncate text-xs text-emerald-800">…/blog/{form.slug || 'slug'}</p>
              <p className="line-clamp-2 text-xs text-stone-700">{form.metaDescripcion || form.resumen || 'La descripción aparecerá aquí.'}</p>
            </div>
          </section>

          <section className={`${card} space-y-3 p-5`}>
            <h2 className={sectionTitle}>Imagen de portada</h2>
            <label className={fieldLabel}>URL (Supabase Storage https o /images/…)
              <input aria-label="URL de la imagen" value={form.imagenUrl} maxLength={500} onChange={(e) => set('imagenUrl', e.target.value)} className={`${field} mt-1 w-full`} />
            </label>
            <label className={fieldLabel}>Texto alternativo (obligatorio con imagen)
              <input aria-label="Texto alternativo" value={form.imagenAlt} maxLength={200} onChange={(e) => set('imagenAlt', e.target.value)} className={`${field} mt-1 w-full`} />
            </label>
            {form.imagenUrl ? <p className="text-[11px] text-stone-500">La subida directa de archivos no está incluida: usa una imagen ya alojada en Supabase Storage.</p> : null}
          </section>

          <section className={`${card} space-y-3 p-5`}>
            <h2 className={sectionTitle}>Productos relacionados</h2>
            {form.related.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-2 text-sm"><span className="truncate">{p.nombre} <span className="text-stone-500">({p.sku})</span></span>
                <button type="button" aria-label={`Quitar ${p.sku}`} className={btnDanger} onClick={() => set('related', form.related.filter((x) => x.id !== p.id))}><Trash2 size={14} aria-hidden /></button></div>
            ))}
            {form.related.length < 6 ? <ProductSearch label="Agregar producto" value={picker} excludeIds={form.related.map((p) => p.id)} onChange={(p) => { if (p) set('related', [...form.related, p]); setPicker(null); }} /> : <p className="text-xs text-stone-500">Máximo 6.</p>}
          </section>

          {article ? (
            <section className={`${card} p-5`}>
              <h2 className={sectionTitle}>Historial editorial</h2>
              <ul className="mt-2 space-y-2 text-xs text-stone-700">
                {article.eventos.map((e) => (
                  <li key={e.id} className="border-t border-stone-100 pt-2"><strong>{ACCION_LABELS[e.accion] ?? e.accion}</strong> · {formatDate(e.fecha)} · {e.actor ?? 'automático'}{e.nota ? <span className="block text-stone-500">{e.nota}</span> : null}</li>
                ))}
              </ul>
            </section>
          ) : null}
        </aside>
      </div>

      <Dialog open={scheduling} title="Programar publicación" onClose={() => setScheduling(false)} size="sm">
        <div className="space-y-3">
          <p className="text-sm text-stone-600">El artículo ya está aprobado. Saldrá solo en la fecha y hora elegidas (<strong>hora de Colombia</strong>). Si lo editas antes, la programación se cancela y debe aprobarse de nuevo.</p>
          <label className={fieldLabel}>Fecha y hora (Colombia)
            <input type="datetime-local" aria-label="Fecha y hora de publicación (hora de Colombia)" value={scheduleAt} min={minScheduleLocal()} onChange={(e) => setScheduleAt(e.target.value)} className={`${field} mt-1 w-full`} />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" className={btnSecondary} onClick={() => setScheduling(false)}>Cancelar</button>
            <button type="button" className={btnPrimary} disabled={busy || !scheduleAt} onClick={() => void doAction('publicar', undefined, scheduleAt)}>Programar</button>
          </div>
        </div>
      </Dialog>

      <Dialog open={rejecting} title="Rechazar artículo" onClose={() => setRejecting(false)} size="sm">
        <div className="space-y-3">
          <label className={fieldLabel}>Motivo (obligatorio)
            <input aria-label="Motivo del rechazo" value={motivo} maxLength={500} onChange={(e) => setMotivo(e.target.value)} className={`${field} mt-1 w-full`} />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" className={btnSecondary} onClick={() => setRejecting(false)}>Cancelar</button>
            <button type="button" className={btnPrimary} disabled={busy || motivo.trim().length < 3} onClick={() => void doAction('rechazar', motivo.trim())}>Rechazar</button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
