'use client';

import { PLANTILLAS, type Plantilla } from '@/lib/catalogos';

/** Miniatura esquemática de cada diseño (la de «Tienda web» muestra menú, buscador, portada y tarjetas). */
export function DesignThumb({ id, primary, accent }: { id: Plantilla; primary: string; accent: string }) {
  if (id === 'clasico') return (<div className="h-24 overflow-hidden rounded border border-stone-200 bg-white"><div className="h-5" style={{ background: primary }} /><div className="mt-2 grid grid-cols-3 gap-1 px-2">{[0, 1, 2].map((i) => <div key={i} className="h-10 bg-stone-100" />)}</div></div>);
  if (id === 'editorial') return (<div className="h-24 overflow-hidden rounded border border-stone-200 px-2 pt-2" style={{ background: '#FAFAF5' }}><div className="mx-auto h-1.5 w-10" style={{ background: primary }} /><div className="mx-auto my-1 h-px w-8" style={{ background: accent }} /><div className="grid grid-cols-2 gap-2"><div className="h-10 bg-stone-200" /><div className="mt-2 h-10 bg-stone-200" /></div></div>);
  if (id === 'minimal') return (<div className="h-24 overflow-hidden rounded border border-stone-200 bg-white"><div className="h-3 border-b-2" style={{ borderColor: accent }} /><div className="mt-2 grid grid-cols-4 gap-1 px-2">{[0, 1, 2, 3].map((i) => <div key={i} className="h-9 bg-stone-100" />)}</div></div>);
  return (
    <div className="h-24 overflow-hidden rounded border border-stone-200 bg-white" data-thumb="tienda">
      <div className="flex items-center gap-1 border-b border-stone-100 px-1.5 py-1"><div className="h-1.5 w-5 rounded-sm" style={{ background: primary }} /><div className="mx-auto h-2 w-10 rounded-full bg-stone-100" /><div className="h-2 w-3 rounded-full" style={{ background: primary }} /></div>
      <div className="flex gap-1 px-1.5 py-0.5">{[0, 1, 2].map((i) => <div key={i} className="h-0.5 w-4 bg-stone-300" />)}</div>
      <div className="mx-1.5 h-7 rounded-sm" style={{ background: `linear-gradient(120deg, ${primary}, ${accent})` }} />
      <div className="mt-1 grid grid-cols-4 gap-1 px-1.5">{[0, 1, 2, 3].map((i) => <div key={i} className="h-5 rounded-sm bg-stone-100" />)}</div>
    </div>
  );
}

export default function DesignPicker({ value, onChange, primary, accent }: { value: Plantilla; onChange: (p: Plantilla) => void; primary: string; accent: string }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" role="radiogroup" aria-label="Diseño del catálogo">
      {PLANTILLAS.map((p) => (
        <button key={p.id} type="button" role="radio" aria-checked={value === p.id} onClick={() => onChange(p.id)} className={`relative cursor-pointer rounded-lg border-2 p-3 text-left transition-colors ${value === p.id ? 'border-wine bg-wine/[0.03]' : 'border-stone-200 hover:border-stone-300'}`}>
          {p.id === 'tienda' && <span className="absolute right-2 top-2 z-10 rounded-full bg-wine px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-white">Nuevo</span>}
          <DesignThumb id={p.id} primary={primary} accent={accent} />
          <p className="mt-2 text-sm font-medium text-stone-700">{p.nombre}</p>
          <p className="text-[11px] text-stone-400">{p.descripcion}</p>
        </button>
      ))}
    </div>
  );
}
