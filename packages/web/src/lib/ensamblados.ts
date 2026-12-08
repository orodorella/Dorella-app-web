/** Tipos y utilidades de la pantalla de productos ensamblados (la lógica de costos y stock vive en el API). */
export interface ProductOption { id: string; sku: string; nombre: string }

export interface RecipeComponent { productId: string; sku: string; nombre: string; cantidad: number; stock: number; reservado: number; disponible: number; activo: boolean; ensamblables: number }
export interface Recipe {
  id: string; isActive: boolean; manoObraUnitaria: number; notas: string | null; updatedAt: string;
  producto: { id: string; sku: string; nombre: string; stock: number; reservado: number; precioBase: number; activo: boolean };
  componentes: RecipeComponent[]; maxEnsamblable: number; limitante: string | null;
}
export interface Estimate {
  recetaId: string; cantidad: number; completo: boolean; recetaActiva: boolean; productoActivo: boolean; costoComponentes: number; manoObraTotal: number; costoTotal: number; costoUnitario: number | null;
  lineas: Array<{ productId: string; sku: string; nombre: string; cantidadRequerida: number; disponible: number; stockSuficiente: boolean; costoCubierto: boolean; costoTotal: number | null }>;
  niveles: Array<{ nivel: string; descuento: number; precio: number; margenPct: number | null }>;
  precioBaseActual: number; precioBaseSugerido: number | null; margenObjetivo: number | null; nota: string;
}
export interface Run {
  id: string; cantidad: number; estado: 'aplicado' | 'revertido'; manoObraTotal: number; costoComponentes: number; costoTotal: number; costoUnitario: number;
  notas: string | null; fecha: string; revertidoEn: string | null; motivoReversion: string | null; producto: ProductOption;
}

export const TIER_LABELS: Record<string, string> = { detal: 'Detal', por_mayor: 'Por mayor', gran_mayor: 'Gran mayor' };

export const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export interface DraftItem { product: ProductOption; cantidad: string }

/** Valida el borrador de una receta en el navegador (el API vuelve a validar todo). Devuelve el primer error o null. */
export function validateDraft(input: { productId: string | null; items: DraftItem[]; manoObra: string }, creating: boolean): string | null {
  if (creating && !input.productId) return 'Elige el producto que se va a ensamblar';
  if (input.items.length === 0) return 'Agrega al menos un componente';
  const seen = new Set<string>();
  for (const it of input.items) {
    if (it.product.id === input.productId) return 'Un producto no puede ser componente de sí mismo';
    if (seen.has(it.product.id)) return `El componente ${it.product.sku} está repetido`;
    seen.add(it.product.id);
    const n = Number(it.cantidad);
    if (!Number.isInteger(n) || n < 1 || n > 100_000) return `La cantidad de ${it.product.sku} debe ser un entero entre 1 y 100.000`;
  }
  if (input.manoObra !== '') {
    const m = Number(input.manoObra);
    if (!Number.isFinite(m) || m < 0 || m > 99_999_999 || Math.round(m * 100) !== Number((m * 100).toFixed(6))) return 'La mano de obra debe estar entre 0 y 99.999.999, con máximo 2 decimales';
  }
  return null;
}

/** Habilita «Ensamblar» solo con una estimación vigente, completa y con existencias; el API decide con las existencias reales. */
export function canAssemble(est: Estimate | null, cantidad: number): boolean {
  return !!est && est.completo && est.recetaActiva && est.productoActivo && est.cantidad === cantidad && est.lineas.every((l) => l.stockSuficiente && l.costoCubierto);
}
