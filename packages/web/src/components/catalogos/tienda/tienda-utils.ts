import { readableOn, safeColor, whatsappLink, type EstiloBotones, type PublicCatalog, type PublicProduct } from '@/lib/catalogos';

/** Minúsculas y sin tildes: «Aretés» encuentra «aretes». */
export const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

export interface Categoria { nombre: string; count: number; imagen: string | null }

/** Categorías construidas SOLO con los productos que el catálogo muestra; nunca hay categorías vacías. */
export function categoriesOf(productos: PublicProduct[]): Categoria[] {
  const map = new Map<string, Categoria>();
  for (const p of productos) {
    if (!p.categoria) continue;
    const c = map.get(p.categoria) ?? { nombre: p.categoria, count: 0, imagen: null };
    c.count += 1;
    c.imagen ??= p.imagen;
    map.set(p.categoria, c);
  }
  return [...map.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

/** Filtra por categoría y por texto (nombre, material, categoría) más los ids que el servidor encontró por SKU. */
export function filterProducts(productos: PublicProduct[], opts: { categoria?: string | null; q?: string; skuIds?: ReadonlySet<string> }): PublicProduct[] {
  const q = normalize(opts.q ?? '');
  return productos.filter((p) => {
    if (opts.categoria && p.categoria !== opts.categoria) return false;
    if (!q) return true;
    if (opts.skuIds?.has(p.id)) return true;
    return [p.nombre, p.material ?? '', p.categoria ?? ''].some((t) => normalize(t).includes(q));
  });
}

export const relatedProducts = (productos: PublicProduct[], actual: PublicProduct, max = 4) => {
  const same = productos.filter((p) => p.id !== actual.id && !!actual.categoria && p.categoria === actual.categoria);
  const rest = productos.filter((p) => p.id !== actual.id && !same.includes(p));
  return [...same, ...rest].slice(0, max);
};

export const tiendaHref = (slug: string, params: { categoria?: string | null; q?: string } = {}) => {
  const sp = new URLSearchParams();
  if (params.categoria) sp.set('categoria', params.categoria);
  if (params.q) sp.set('q', params.q);
  const qs = sp.toString();
  return `/c/${slug}${qs ? `?${qs}` : ''}`;
};

/** Mensaje de la ficha: usa el nombre comercial del propio catálogo y su único número autorizado. */
export const tiendaMessage = (negocio: string, producto?: Pick<PublicProduct, 'nombre'>) =>
  producto ? `Hola, estoy interesado en ${producto.nombre}, que vi en el catálogo de ${negocio}.` : `Hola, vi el catálogo de ${negocio} y quiero más información.`;

export const tiendaWhatsapp = (c: PublicCatalog['configuracion'], producto?: Pick<PublicProduct, 'nombre'>) => whatsappLink(c.whatsapp, tiendaMessage(c.negocio, producto));

export const RADIUS: Record<EstiloBotones, string> = { redondeado: 'rounded-lg', recto: 'rounded-none', pildora: 'rounded-full' };

export interface Social { id: 'instagram' | 'facebook' | 'tiktok'; label: string; href: string }
/** Los usuarios guardados se convierten en enlaces del propio dominio de cada red (nunca una URL arbitraria). */
export function socialLinks(c: PublicCatalog['configuracion']): Social[] {
  const ok = (v?: string | null) => (v && /^[A-Za-z0-9._-]{1,60}$/.test(v) ? v : null);
  const out: Social[] = [];
  const ig = ok(c.instagram); if (ig) out.push({ id: 'instagram', label: 'Instagram', href: `https://instagram.com/${ig}` });
  const fb = ok(c.facebook); if (fb) out.push({ id: 'facebook', label: 'Facebook', href: `https://facebook.com/${fb}` });
  const tk = ok(c.tiktok); if (tk) out.push({ id: 'tiktok', label: 'TikTok', href: `https://tiktok.com/@${tk}` });
  return out;
}

/** Oscurece (amount < 0) o aclara (> 0) un #RRGGBB. */
export function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (shift: number) => {
    const v = (n >> shift) & 255;
    return Math.max(0, Math.min(255, Math.round(amount < 0 ? v * (1 + amount) : v + (255 - v) * amount)));
  };
  return '#' + [16, 8, 0].map((s) => ch(s).toString(16).padStart(2, '0')).join('');
}

/** `ink`: el color principal para textos y precios sobre fondo claro; si es demasiado claro se usa casi negro. */
export interface Theme { ink: string; primary: string; accent: string; onPrimary: string; dark: string; onDark: string; radius: string; negocio: string }
export function themeOf(c: PublicCatalog['configuracion']): Theme {
  const primary = safeColor(c.color_principal, '#5B0E16');
  const accent = safeColor(c.color_secundario, '#C9A84C');
  const dark = shade(primary, -0.45);
  return { ink: readableOn(primary) === '#ffffff' ? primary : '#1A1A1A', primary, accent, onPrimary: readableOn(primary), dark, onDark: readableOn(dark), radius: RADIUS[c.estilo_botones ?? 'redondeado'] ?? RADIUS.redondeado, negocio: c.negocio };
}
