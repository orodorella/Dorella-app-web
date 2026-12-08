/**
 * Precio de un producto dentro de un catálogo personalizado. Función pura:
 * nunca lee ni modifica products.precio_base; recibe el precio base ya
 * calculado (nivel detal) y devuelve el precio que ve el público del catálogo.
 *
 * Precedencia (gana la regla más específica, sin acumular):
 *   1. regla de producto (referencia)
 *   2. valor fijo heredado `precioPersonalizado` (solo catálogos antiguos con modo_precios = 'personalizado')
 *   3. regla de categoría
 *   4. regla de todo el catálogo
 *   5. precio base (detal)
 */
export type RuleScope = 'catalogo' | 'categoria' | 'producto';
export type RuleKind = 'porcentaje' | 'fijo';
export type PriceSource = 'producto' | 'producto_heredado' | 'categoria' | 'catalogo' | 'base';

export interface PriceRule {
  alcance: RuleScope;
  refId: string;
  tipo: RuleKind;
  valor: number;
}

export interface PriceInput {
  catalogoId: string;
  productId: string;
  categoryId: string | null;
  basePrice: number;
  rules: readonly PriceRule[];
  legacyFixed?: number | null;
  legacyEnabled?: boolean;
}

export const PERCENT_MIN = -95;
export const PERCENT_MAX = 1000;
export const FIXED_MAX = 100_000_000;

export function applyRule(basePrice: number, rule: Pick<PriceRule, 'tipo' | 'valor'>): number {
  const raw = rule.tipo === 'fijo' ? rule.valor : basePrice * (1 + rule.valor / 100);
  // Nunca 0 ni negativo, y siempre en pesos enteros.
  return Math.max(1, Math.round(raw));
}

export function resolveCatalogPrice(input: PriceInput): { precio: number; origen: PriceSource } {
  const find = (alcance: RuleScope, refId: string | null) =>
    refId ? input.rules.find((r) => r.alcance === alcance && r.refId === refId) : undefined;

  const byProduct = find('producto', input.productId);
  if (byProduct) return { precio: applyRule(input.basePrice, byProduct), origen: 'producto' };

  if (input.legacyEnabled && input.legacyFixed != null && input.legacyFixed > 0) {
    return { precio: Number(input.legacyFixed), origen: 'producto_heredado' };
  }

  const byCategory = find('categoria', input.categoryId);
  if (byCategory) return { precio: applyRule(input.basePrice, byCategory), origen: 'categoria' };

  const byCatalog = find('catalogo', input.catalogoId);
  if (byCatalog) return { precio: applyRule(input.basePrice, byCatalog), origen: 'catalogo' };

  return { precio: Math.round(input.basePrice), origen: 'base' };
}
