'use client';

import { useRef, useState } from 'react';
import { Loader2, Upload } from 'lucide-react';
import { useToast } from '@/context/ToastProvider';
import { request, tryRefresh } from '@/hooks/useApi';
import type { EstiloBotones, Plantilla } from '@/lib/catalogos';
import DesignPicker from './DesignPicker';
import type { EditorCatalog } from './catalog-api';

const field = 'w-full rounded-lg border border-stone-200 px-3 py-2.5 text-sm focus:border-wine focus:outline-none';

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
  const [bienvenida, setBienvenida] = useState(c.bienvenida ?? '');
  const [eslogan, setEslogan] = useState(c.eslogan ?? '');
  const [textoComercial, setTextoComercial] = useState(c.texto_comercial ?? '');
  const [estilo, setEstilo] = useState<EstiloBotones>(c.estilo_botones ?? 'redondeado');
  const [ciudad, setCiudad] = useState(c.ciudad ?? '');
  const [instagram, setInstagram] = useState(c.instagram ?? '');
  const [facebook, setFacebook] = useState(c.facebook ?? '');
  const [tiktok, setTiktok] = useState(c.tiktok ?? '');
  const [destacados, setDestacados] = useState<string[]>(c.destacados ?? []);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const bannerRef = useRef<HTMLInputElement>(null);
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
        configuracion: { negocio, color_principal: primary, color_secundario: accent, plantilla, mostrar_precios: mostrar, ...(whatsapp.trim() ? { whatsapp } : {}),
          // Las opciones de la tienda web se guardan siempre: cambiar de diseño y volver no las pierde.
          bienvenida, eslogan, texto_comercial: textoComercial, estilo_botones: estilo, ciudad, instagram, facebook, tiktok, destacados: destacados.filter((id) => catalog.productos.some((p) => p.productId === id)) },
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

  const uploadLogo = (file: File) => uploadImage(file, 'logo', setUploading, fileRef);
  const uploadBanner = (file: File) => uploadImage(file, 'banner', setUploadingBanner, bannerRef);

  async function uploadImage(file: File, kind: 'logo' | 'banner', setBusy: (b: boolean) => void, ref: React.RefObject<HTMLInputElement | null>) {
    const label = kind === 'logo' ? 'el logo' : 'la portada';
    setBusy(true);
    try {
      const body = new FormData();
      body.append('file', file);
      const send = () => fetch(`${base}/${catalog.id}/${kind}`, { method: 'POST', body, credentials: 'include' });
      let res = await send();
      if (res.status === 401 && (await tryRefresh())) res = await send(); // token de acceso vencido: se renueva y se reintenta
      const json = await res.json();
      if (!json.success) { showToast(json.error?.message || `No se pudo subir ${label}`, 'error'); return; }
      showToast(kind === 'logo' ? 'Logo actualizado' : 'Portada actualizada');
      await onChange();
    } catch { showToast(`No se pudo subir ${label}`, 'error'); } finally { setBusy(false); if (ref.current) ref.current.value = ''; }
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
        <DesignPicker value={plantilla} onChange={setPlantilla} primary={primary} accent={accent} />
      </section>

      {plantilla === 'tienda' && (
        <section className="space-y-6 rounded-lg border border-wine/20 bg-wine/[0.02] p-5" data-testid="tienda-opciones">
          <div><h3 className="text-sm font-medium text-stone-700">Opciones de la tienda web</h3><p className="text-[11px] text-stone-400">Todo es opcional: la tienda se ve bien con los valores por defecto.</p></div>
          <div>
            <h4 className="mb-2 text-xs text-stone-500">Portada (banner)</h4>
            <div className="flex items-center gap-4">
              <div className="flex h-20 w-40 items-center justify-center overflow-hidden rounded border border-dashed border-stone-300 bg-stone-50">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {c.banner_url ? <img src={c.banner_url} alt="Portada" className="h-full w-full object-cover" /> : <span className="text-xs text-stone-400">Sin portada</span>}
              </div>
              <div>
                <input ref={bannerRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" aria-label="Subir portada" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadBanner(f); }} />
                <button type="button" disabled={uploadingBanner} onClick={() => bannerRef.current?.click()} className="inline-flex cursor-pointer items-center gap-2 rounded border border-stone-300 px-4 py-2 text-xs text-stone-600 hover:border-wine hover:text-wine disabled:opacity-50">{uploadingBanner ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} Subir portada</button>
                <p className="mt-1 text-[11px] text-stone-400">Horizontal, PNG, JPG o WebP · máximo 4 MB. Sin portada se usa tu color principal.</p>
              </div>
            </div>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="sm:col-span-2"><label htmlFor="t-bienvenida" className="mb-1 block text-xs text-stone-500">Texto de bienvenida</label><textarea id="t-bienvenida" className={field} rows={2} maxLength={280} value={bienvenida} onChange={(e) => setBienvenida(e.target.value)} placeholder="Joyería en oro laminado 18k para tu negocio" />{errors.bienvenida && <p className="mt-1 text-xs text-red-500">{errors.bienvenida}</p>}</div>
            <div><label htmlFor="t-eslogan" className="mb-1 block text-xs text-stone-500">Eslogan (barra superior)</label><input id="t-eslogan" className={field} maxLength={120} value={eslogan} onChange={(e) => setEslogan(e.target.value)} /></div>
            <div><label htmlFor="t-ciudad" className="mb-1 block text-xs text-stone-500">Ciudad</label><input id="t-ciudad" className={field} maxLength={100} value={ciudad} onChange={(e) => setCiudad(e.target.value)} /></div>
            <div className="sm:col-span-2"><label htmlFor="t-texto" className="mb-1 block text-xs text-stone-500">Texto comercial (portada y pie de página)</label><textarea id="t-texto" className={field} rows={3} maxLength={600} value={textoComercial} onChange={(e) => setTextoComercial(e.target.value)} placeholder="Ventas al por mayor, envíos a todo el país…" /></div>
            {([['Instagram', instagram, setInstagram, 'instagram', '@tu_usuario'], ['Facebook', facebook, setFacebook, 'facebook', 'tu.pagina'], ['TikTok', tiktok, setTiktok, 'tiktok', '@tu_usuario']] as const).map(([label, value, set, key, ph]) => (
              <div key={key}><label htmlFor={`t-${key}`} className="mb-1 block text-xs text-stone-500">{label}</label><input id={`t-${key}`} className={field} value={value} onChange={(e) => set(e.target.value)} placeholder={ph} maxLength={120} />{errors[key] && <p className="mt-1 text-xs text-red-500">{errors[key]}</p>}</div>
            ))}
          </div>
          <div>
            <h4 className="mb-2 text-xs text-stone-500">Estilo de botones</h4>
            <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="Estilo de botones">
              {([['redondeado', 'Redondeado', 'rounded-lg'], ['recto', 'Recto', 'rounded-none'], ['pildora', 'Píldora', 'rounded-full']] as const).map(([id, label, cls]) => (
                <button key={id} type="button" role="radio" aria-checked={estilo === id} onClick={() => setEstilo(id)} className={`cursor-pointer border-2 px-5 py-2 text-xs ${cls} ${estilo === id ? 'border-wine text-wine' : 'border-stone-200 text-stone-500'}`}>{label}</button>
              ))}
            </div>
          </div>
          <div>
            <h4 className="mb-1 text-xs text-stone-500">Productos destacados (hasta 4 se muestran en la portada)</h4>
            {catalog.productos.filter((p) => p.visible && p.product.isActive).length === 0 ? <p className="text-xs text-stone-400">Agrega productos al catálogo para poder destacarlos.</p> : (
              <ul className="max-h-48 divide-y divide-stone-100 overflow-y-auto rounded border border-stone-200 bg-white">
                {catalog.productos.filter((p) => p.visible && p.product.isActive).map((p) => (
                  <li key={p.productId}><label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm text-stone-600"><input type="checkbox" className="accent-[#5B0E16]" checked={destacados.includes(p.productId)} disabled={!destacados.includes(p.productId) && destacados.length >= 12} onChange={(e) => setDestacados((d) => (e.target.checked ? [...d, p.productId] : d.filter((x) => x !== p.productId)))} /> {p.product.nombre}</label></li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      <button type="submit" disabled={saving} className="flex cursor-pointer items-center gap-2 bg-wine px-8 py-3 text-[11px] font-medium uppercase tracking-[0.1em] text-white hover:bg-wine-light disabled:opacity-50">
        {saving && <Loader2 size={14} className="animate-spin" />} Guardar diseño
      </button>
    </form>
  );
}
