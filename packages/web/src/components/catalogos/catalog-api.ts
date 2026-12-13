import type { EstiloBotones, Plantilla } from '@/lib/catalogos';

/** Administración usa /api/admin/catalogos (alcance total); el resto, /api/catalogos (solo lo propio). */
export const catalogApiBase = (role: string | undefined) => (role === 'admin' ? '/api/admin/catalogos' : '/api/catalogos');

export interface CatalogConfig {
  negocio?: string; logo_url?: string | null; color_principal?: string; color_secundario?: string;
  plantilla?: Plantilla; whatsapp?: string; mostrar_precios?: boolean;
  banner_url?: string | null; bienvenida?: string | null; eslogan?: string | null; texto_comercial?: string | null;
  estilo_botones?: EstiloBotones; instagram?: string | null; facebook?: string | null; tiktok?: string | null;
  ciudad?: string | null; destacados?: string[];
}

export interface CatalogListItem {
  id: string; nombre: string; slug: string; activo: boolean; configuracion: CatalogConfig; createdAt: string; userId: string;
  _count?: { productos: number };
  user?: { id: string; nombre: string; apellido: string; email: string };
}

export interface EditorProduct {
  productId: string; orden: number; visible: boolean; precioDetal: number; precioCatalogo: number;
  origenPrecio: 'producto' | 'producto_heredado' | 'categoria' | 'catalogo' | 'base';
  product: { id: string; sku: string; nombre: string; imagenes: string[]; material: string | null; isActive: boolean; categoryId: string | null; categoria: string | null };
}

export interface PriceRule { alcance: 'catalogo' | 'categoria' | 'producto'; refId: string; tipo: 'porcentaje' | 'fijo'; valor: number; heredada?: boolean }

export interface EditorCatalog {
  id: string; nombre: string; slug: string; activo: boolean; bloqueadoPorAdmin: boolean;
  configuracion: CatalogConfig; reglas: PriceRule[]; productos: EditorProduct[];
  propietario: { id: string; nombre: string; apellido: string; email: string };
}

export const publicUrl = (slug: string) => `${window.location.origin}/c/${slug}`;
