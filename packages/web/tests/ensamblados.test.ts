import { describe, expect, it } from 'vitest';
import { canAssemble, validateDraft, type Estimate } from '../src/lib/ensamblados';

const p = (id: string) => ({ id, sku: `SKU-${id}`, nombre: `Prod ${id}` });
const est = (over: Partial<Estimate> = {}): Estimate => ({
  recetaId: 'r', cantidad: 3, completo: true, recetaActiva: true, productoActivo: true, costoComponentes: 100, manoObraTotal: 0, costoTotal: 100, costoUnitario: 33,
  lineas: [{ productId: 'a', sku: 'A', nombre: 'A', cantidadRequerida: 3, disponible: 5, stockSuficiente: true, costoCubierto: true, costoTotal: 100 }],
  niveles: [], precioBaseActual: 0, precioBaseSugerido: null, margenObjetivo: null, nota: '', ...over,
});

describe('validateDraft', () => {
  it('acepta una receta válida', () => {
    expect(validateDraft({ productId: 'O', items: [{ product: p('a'), cantidad: '2' }], manoObra: '' }, true)).toBeNull();
    expect(validateDraft({ productId: 'O', items: [{ product: p('a'), cantidad: '2' }], manoObra: '1500.5' }, false)).toBeNull();
  });
  it.each([
    ['sin producto', { productId: null, items: [{ product: p('a'), cantidad: '1' }], manoObra: '' }],
    ['sin componentes', { productId: 'O', items: [], manoObra: '' }],
    ['autorreferencia', { productId: 'a', items: [{ product: p('a'), cantidad: '1' }], manoObra: '' }],
    ['duplicado', { productId: 'O', items: [{ product: p('a'), cantidad: '1' }, { product: p('a'), cantidad: '2' }], manoObra: '' }],
    ['cantidad cero', { productId: 'O', items: [{ product: p('a'), cantidad: '0' }], manoObra: '' }],
    ['cantidad decimal', { productId: 'O', items: [{ product: p('a'), cantidad: '1.5' }], manoObra: '' }],
    ['cantidad vacía', { productId: 'O', items: [{ product: p('a'), cantidad: '' }], manoObra: '' }],
    ['mano de obra negativa', { productId: 'O', items: [{ product: p('a'), cantidad: '1' }], manoObra: '-1' }],
    ['mano de obra con 3 decimales', { productId: 'O', items: [{ product: p('a'), cantidad: '1' }], manoObra: '10.123' }],
    ['mano de obra no numérica', { productId: 'O', items: [{ product: p('a'), cantidad: '1' }], manoObra: 'abc' }],
  ])('rechaza %s', (_n, draft) => expect(validateDraft(draft, true)).not.toBeNull());
  it('al editar no exige elegir el producto', () => {
    expect(validateDraft({ productId: null, items: [{ product: p('a'), cantidad: '1' }], manoObra: '' }, false)).toBeNull();
  });
});

describe('canAssemble', () => {
  it('solo con estimación vigente, completa y con existencias', () => {
    expect(canAssemble(est(), 3)).toBe(true);
    expect(canAssemble(null, 3)).toBe(false);
    expect(canAssemble(est(), 4)).toBe(false); // estimación de otra cantidad
    expect(canAssemble(est({ completo: false }), 3)).toBe(false);
    expect(canAssemble(est({ recetaActiva: false }), 3)).toBe(false);
    expect(canAssemble(est({ productoActivo: false }), 3)).toBe(false);
    expect(canAssemble(est({ lineas: [{ productId: 'a', sku: 'A', nombre: 'A', cantidadRequerida: 3, disponible: 1, stockSuficiente: false, costoCubierto: true, costoTotal: 1 }] }), 3)).toBe(false);
    expect(canAssemble(est({ lineas: [{ productId: 'a', sku: 'A', nombre: 'A', cantidadRequerida: 3, disponible: 9, stockSuficiente: true, costoCubierto: false, costoTotal: null }] }), 3)).toBe(false);
  });
});
