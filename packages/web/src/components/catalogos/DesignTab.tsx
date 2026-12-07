'use client';

import { useRef, useState } from 'react';
import { Loader2, Upload } from 'lucide-react';
import { useToast } from '@/context/ToastProvider';
import { request, tryRefresh } from '@/hooks/useApi';
import { PLANTILLAS, type Plantilla } from '@/lib/catalogos';
import type { EditorCatalog } from './catalog-api';

const field = 'w-full rounded-lg border border-stone-200 px-3 py-2.5 text-sm focus:border-wine focus:outline-none';

function Mini({ id, primary, accent }: { id: Plantilla; primary: string; accent: string }) {
  // Miniatura esquemática de cada diseño
  if (id === 'clasico') return (<div className="h-20 overflow-hidden rounded border border-stone-200 bg-white"><div className="h-5" style={{ background: primary }} /><div className="mt-2 grid grid-cols-3 gap-1 px-2">{[0, 1, 2].map((i) => <div key={i} className="h-9 bg-stone-100" />)}</div></div>);
  if (id === 'editorial') return (<div className="h-20 overflow-hidden rounded border border-stone-200 px-2 pt-2" style={{ background: '#FAFAF5' }}><div className="mx-auto h-1.5 w-10" style={{ background: primary }} /><div className="mx-auto my-1 h-px w-8" style={{ background: accent }} /><div className="grid grid-cols-2 gap-2"><div className="h-9 bg-stone-200" /><div className="mt-2 h-9 bg-stone-200" /></div></div>);
  return (<div className="h-20 overflow-hidden rounded border border-stone-200 bg-white"><div className="h-3 border-b-2" style={{ borderColor: accent }} /><div className="mt-2 grid grid-cols-4 gap-1 px-2">{[0, 1, 2, 3].map((i) => <div key={i} className="h-8 bg-stone-100" />)}</div></div>);
}

export default function DesignTab({ catalog, base, onChange }: { catalog: EditorCatalog; base: string; onChange: () => Promise<void> }) {
  const { showToast } = useToast();
  const c = catalog.configuracion;
  const [nombre, setNombre] = useState(catalog.nombre);
  const [negocio, setNegocio] = useState(c.negocio ?? '');
  const [whatsapp, setWhatsapp] = useState(c.whatsapp ?? '');
  const [primary, setPrimary] = useState(c.color_principal ?? '#5B0E16');
  const [accent, setAccent] = useState(c.color_secundario ?? '#C9A84C');
  const [plantilla, setPlantilla] = useState<Plantilla>(c.plantilla ?? 'clasico');
  const [mostrar, setMostrar] = useState(!!c.mostrar_precios);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const fileRef = useRef<HTMLInputElement>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setErrors({});
    try {
      const res = await request('PUT', `${base}/${catalog.id}`, {
        nombre,
        configuracion: { negocio, color_principal: primary, color_secundario: accent, plantilla, mostrar_precios: mostrar, ...(whatsapp.trim() ? { whatsapp } : {}) },
      });
      if (!res.success) {
        const next: Record<string, string> = {};
        for (const d of res.error?.details ?? []) next[d.field.replace('configuracion.', '')] = d.message;
        setErrors(next);
        if (Object.keys(next).length === 0) showToast(res.error?.message || 'No se pudo guardar', 'error');
        return;
      }
      showToast('Diseño guardado');
      await onChange();
    } catch (err) { showToast((err as Error).message, 'error'); } finally { setSaving(false); }
  }

  async function uploadLogo(file: File) {
    setUploading(true);
    try {
      const body = new FormData();
      body.append('file', file);
      const send = () => fetch(`${base}/${catalog.id}/logo`, { method: 'POST', body, credentials: 'include' });
      let res = await send();
      if (res.status === 401 && (await tryRefresh())) res = await send(); // token de acceso vencido: se renueva y se reintenta
      const json = await res.json();
      if (!json.success) { showToast(json.error?.message || 'No se pudo subir el logo', 'error'); return; }
      showToast('Logo actualizado');
      await onChange();
    } catch { showToast('No se pudo subir el logo', 'error'); } finally { setUploading(false); if (fileRef.current) fileRef.current.value = ''; }
  }

  return (
    <form onSubmit={save} className="space-y-8">
      <section className="grid gap-5 sm:grid-cols-2">
        <div>
          <label htmlFor="d-nombre" className="mb-1 block text-xs text-stone-500">Nombre del catálogo</label>
          <input id="d-nombre" className={field} value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={255} required />
          {errors.nombre && <p className="mt-1 text-xs text-red-500">{errors.nombre}</p>}
        </div>
        <div>
          <label htmlFor="d-negocio" className="mb-1 block text-xs text-stone-500">Nombre comercial (público)</label>
          <input id="d-negocio" className={field} value={negocio} onChange={(e) => setNegocio(e.target.value)} maxLength={255} required />
          {errors.negocio && <p className="mt-1 text-xs text-red-500">{errors.negocio}</p>}
        </div>
        <div>
          <label htmlFor="d-wa" className="mb-1 block text-xs text-stone-500">WhatsApp de contacto</label>
          <input id="d-wa" className={field} inputMode="tel" value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} placeholder="3001234567" />
          {errors.whatsapp ? <p className="mt-1 text-xs text-red-500">{errors.whatsapp}</p> : !c.whatsapp && <p className="mt-1 text-xs text-amber-600">Sin WhatsApp, el catálogo no mostrará botón de contacto.</p>}
        </div>
        <label className="flex cursor-pointer items-center gap-3 self-end rounded-lg border border-stone-200 px-3 py-2.5 text-sm text-stone-600">
          <input type="checkbox" checked={mostrar} onChange={(e) => setMostrar(e.target.checked)} className="accent-[#5B0E16]" /> Mostrar precios en el catálogo
        </label>
      </section>

      <section>
        <h3 className="mb-3 text-sm font-medium text-stone-700">Logo</h3>
        <div className="flex items-center gap-4">
          <div className="flex h-20 w-32 items-center justify-center rounded border border-dashed border-stone-300 bg-stone-50">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {c.logo_url ? <img src={c.logo_url} alt="Logo" className="max-h-16 max-w-28 object-contain" /> : <span className="text-xs text-stone-400">Sin logo</span>}
          </div>
          <div>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadLogo(f); }} />
            <button type="button" disabled={uploading} onClick={() => fileRef.current?.click()} className="inline-flex cursor-pointer items-center gap-2 rounded border border-stone-300 px-4 py-2 text-xs text-stone-600 hover:border-wine hover:text-wine disabled:opacity-50">
              {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} Subir logo
            </button>
            <p className="mt-1 text-[11px] text-stone-400">PNG, JPG o WebP · máximo 2 MB</p>
          </div>
        </div>
      </section>

      <section>
        <h3 className="mb-3 text-sm font-medium text-stone-700">Colores</h3>
        <div className="flex flex-wrap gap-6">
          {([['Color principal', primary, setPrimary, 'color_principal'], ['Color de acento', accent, setAccent, 'color_secundario']] as const).map(([label, value, set, key]) => (
            <div key={key}>
              <label className="mb-1 block text-xs text-stone-500">{label}</label>
              <div className="flex items-center gap-2">
                <input type="color" aria-label={label} value={value} onChange={(e) => set(e.target.value.toUpperCase())} className="h-10 w-12 cursor-pointer rounded border border-stone-200" />
                <span className="font-mono text-xs text-stone-500">{value}</span>
              </div>
              {errors[key] && <p className="mt-1 text-xs text-red-500">{errors[key]}</p>}
            </div>
          ))}
        </div>
      </section>

      <section>
        <h3 className="mb-3 text-sm font-medium text-stone-700">Diseño</h3>
        <div className="grid gap-4 sm:grid-cols-3" role="radiogroup" aria-label="Diseño del catálogo">
          {PLANTILLAS.map((p) => (
            <button key={p.id} type="button" role="radio" aria-checked={plantilla === p.id} onClick={() => setPlantilla(p.id)} className={`cursor-pointer rounded-lg border-2 p-3 text-left transition-colors ${plantilla === p.id ? 'border-wine bg-wine/[0.03]' : 'border-stone-200 hover:border-stone-300'}`}>
              <Mini id={p.id} primary={primary} accent={accent} />
              <p className="mt-2 text-sm font-medium text-stone-700">{p.nombre}</p>
              <p className="text-[11px] text-stone-400">{p.descripcion}</p>
            </button>
          ))}
        </div>
      </section>

      <button type="submit" disabled={saving} className="flex cursor-pointer items-center gap-2 bg-wine px-8 py-3 text-[11px] font-medium uppercase tracking-[0.1em] text-white hover:bg-wine-light disabled:opacity-50">
        {saving && <Loader2 size={14} className="animate-spin" />} Guardar diseño
      </button>
    </form>
  );
}
