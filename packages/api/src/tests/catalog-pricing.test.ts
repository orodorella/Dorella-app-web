import { describe, expect, it } from 'vitest';
import { applyRule, resolveCatalogPrice, type PriceRule } from '../services/catalog-pricing.js';

const CAT = 'c0000000-0000-4000-8000-000000000001';
const P1 = 'p0000000-0000-4000-8000-000000000001';
const K1 = 'k0000000-0000-4000-8000-000000000001';
const K2 = 'k0000000-0000-4000-8000-000000000002';
const rule = (alcance: PriceRule['alcance'], refId: string, tipo: PriceRule['tipo'], valor: number): PriceRule => ({ alcance, refId, tipo, valor });
const price = (rules: PriceRule[], extra: Partial<Parameters<typeof resolveCatalogPrice>[0]> = {}) =>
  resolveCatalogPrice({ catalogoId: CAT, productId: P1, categoryId: K1, basePrice: 100_000, rules, ...extra });

describe('applyRule', () => {
  it('porcentaje positivo es recargo y negativo es descuento', () => {
    expect(applyRule(100_000, { tipo: 'porcentaje', valor: 20 })).toBe(120_000);
    expect(applyRule(100_000, { tipo: 'porcentaje', valor: -25 })).toBe(75_000);
  });
  it('valor fijo ignora la base', () => expect(applyRule(100_000, { tipo: 'fijo', valor: 87_500 })).toBe(87_500));
  it('redondea a pesos enteros y nunca baja de 1', () => {
    expect(applyRule(33_333, { tipo: 'porcentaje', valor: 10 })).toBe(36_666);
    expect(applyRule(1, { tipo: 'porcentaje', valor: -95 })).toBe(1);
  });
});

describe('precedencia: producto > categoría > catálogo > base', () => {
  const all = [rule('catalogo', CAT, 'porcentaje', 10), rule('categoria', K1, 'porcentaje', 20), rule('producto', P1, 'fijo', 150_000)];
  it('sin reglas: precio base', () => expect(price([])).toEqual({ precio: 100_000, origen: 'base' }));
  it('solo catálogo', () => expect(price([all[0]])).toEqual({ precio: 110_000, origen: 'catalogo' }));
  it('categoría gana al catálogo (no se acumulan)', () => expect(price([all[0], all[1]])).toEqual({ precio: 120_000, origen: 'categoria' }));
  it('producto gana a categoría y catálogo', () => expect(price(all)).toEqual({ precio: 150_000, origen: 'producto' }));
  it('la regla de otra categoría o de otro producto no aplica', () => {
    expect(price([rule('categoria', K2, 'porcentaje', 50)])).toEqual({ precio: 100_000, origen: 'base' });
    expect(price([rule('producto', 'p0000000-0000-4000-8000-0000000000ff', 'fijo', 1)])).toEqual({ precio: 100_000, origen: 'base' });
  });
  it('el orden de las reglas no cambia el resultado', () => expect(price([...all].reverse())).toEqual(price(all)));
  it('la regla de catálogo de otro catálogo no aplica', () => {
    expect(price([rule('catalogo', 'c0000000-0000-4000-8000-0000000000ff', 'porcentaje', 99)])).toEqual({ precio: 100_000, origen: 'base' });
  });
  it('producto sin categoría usa catálogo', () => expect(price([all[0], all[1]], { categoryId: null })).toEqual({ precio: 110_000, origen: 'catalogo' }));
});

describe('valor fijo heredado (catálogos antiguos)', () => {
  it('con modo personalizado se respeta, igual que antes', () => {
    expect(price([], { legacyFixed: 90_000, legacyEnabled: true })).toEqual({ precio: 90_000, origen: 'producto_heredado' });
  });
  it('con modo detal se ignora', () => expect(price([], { legacyFixed: 90_000, legacyEnabled: false })).toEqual({ precio: 100_000, origen: 'base' }));
  it('una regla explícita de producto gana al heredado; el heredado gana a categoría y catálogo', () => {
    expect(price([rule('producto', P1, 'fijo', 80_000)], { legacyFixed: 90_000, legacyEnabled: true }).precio).toBe(80_000);
    expect(price([rule('categoria', K1, 'porcentaje', 50)], { legacyFixed: 90_000, legacyEnabled: true }).precio).toBe(90_000);
  });
});
