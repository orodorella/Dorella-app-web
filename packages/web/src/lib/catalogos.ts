export type Plantilla = 'clasico' | 'editorial' | 'minimal' | 'tienda';
export type EstiloBotones = 'redondeado' | 'recto' | 'pildora';

export const PLANTILLAS: Array<{ id: Plantilla; nombre: string; descripcion: string }> = [
  { id: 'clasico', nombre: 'Clásico', descripcion: 'Encabezado de color y cuadrícula de tres columnas.' },
  { id: 'editorial', nombre: 'Editorial', descripcion: 'Elegante, fondo marfil y fotos grandes.' },
  { id: 'minimal', nombre: 'Minimalista', descripcion: 'Compacto y limpio, con cuatro columnas.' },
  { id: 'tienda', nombre: 'Tienda web', descripcion: 'Tu propia página web: menú, buscador, categorías y fichas.' },
];

export interface PublicConfig {
  negocio: string;
  logo_url: string | null;
  color_principal: string;
  color_secundario: string;
  plantilla: Plantilla;
  mostrar_precios: boolean;
  whatsapp: string | null;
  // Solo llegan con el diseño «Tienda web»
  banner_url?: string | null;
  bienvenida?: string | null;
  eslogan?: string | null;
  texto_comercial?: string | null;
  estilo_botones?: EstiloBotones;
  instagram?: string | null;
  facebook?: string | null;
  tiktok?: string | null;
  ciudad?: string | null;
  destacados?: string[];
}

export interface PublicProduct {
  id: string;
  nombre: string;
  descripcion: string | null;
  imagen: string | null;
  imagenes: string[];
  material: string | null;
  categoria: string | null;
  precio: number | null;
  /** Sin unidades para la venta: se muestra "Agotado" y no se ofrece comprar. */
  agotado?: boolean;
}

export interface PublicCatalog {
  nombre: string;
  configuracion: PublicConfig;
  productos: PublicProduct[];
}

/** Enlace wa.me con mensaje; sin número configurado no hay botón. */
export function whatsappLink(numero: string | null | undefined, mensaje: string): string | null {
  const digits = (numero ?? '').replace(/\D/g, '');
  if (!/^\d{11,15}$/.test(digits)) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(mensaje)}`;
}

export function productMessage(negocio: string, producto?: { nombre: string; precio: number | null }): string {
  if (!producto) return `Hola ${negocio}, vi su catálogo y quiero más información.`;
  const precio = producto.precio ? ` (${'$' + Math.round(producto.precio).toLocaleString('es-CO')})` : '';
  return `Hola ${negocio}, me interesa "${producto.nombre}"${precio} que vi en su catálogo. ¿Está disponible?`;
}

export const formatPrice = (n: number) => '$' + Math.round(n).toLocaleString('es-CO');

/** Solo colores #RRGGBB llegan a un estilo en línea. */
export const safeColor = (value: string | undefined, fallback: string) => (/^#[0-9a-fA-F]{6}$/.test(value ?? '') ? (value as string) : fallback);

/** Texto legible sobre un fondo dado (negro o blanco). */
export function readableOn(hex: string): '#ffffff' | '#1A1A1A' {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#1A1A1A' : '#ffffff';
}
