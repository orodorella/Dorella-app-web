import { describe, expect, it } from 'vitest';
import { isPublicSeoPath } from '../src/lib/public-routes';
import { canUseCatalogs } from '../src/lib/catalog-access';

describe('rutas con HTML completo desde el servidor (y estado HTTP real)', () => {
  it('incluye catálogo, producto, blog y catálogos compartidos /c/…; excluye áreas privadas', () => {
    for (const p of ['/', '/catalogo', '/producto/abc', '/blog', '/blog/mi-articulo', '/c/atelier-gm', '/c/atelier-gm/p/123', '/c/x?utm=1']) expect(isPublicSeoPath(p), p).toBe(true);
    for (const p of ['/carrito', '/checkout', '/admin', '/mis-catalogos', '/mis-pedidos', '/login', '/cx', '/catalogos', '', null, undefined]) expect(isPublicSeoPath(p as string), String(p)).toBe(false);
  });
});

describe('canUseCatalogs (interfaz; el API decide)', () => {
  it('mayoristas y admin sí; detal, personal y anónimo no', () => {
    expect(canUseCatalogs({ role: 'cliente', tier: 'por_mayor' })).toBe(true);
    expect(canUseCatalogs({ role: 'cliente', tier: 'gran_mayor' })).toBe(true);
    expect(canUseCatalogs({ role: 'admin', tier: 'detal' })).toBe(true);
    // El cliente web guarda el nivel traducido (lib/tiers): mayorista / granmayorista
    expect(canUseCatalogs({ role: 'cliente', tier: 'mayorista' })).toBe(true);
    expect(canUseCatalogs({ role: 'cliente', tier: 'granmayorista' })).toBe(true);
    expect(canUseCatalogs({ role: 'cliente', tier: 'detal' })).toBe(false);
    expect(canUseCatalogs({ role: 'comercial', tier: 'mayorista' })).toBe(false);
    expect(canUseCatalogs({ role: 'comercial', tier: 'gran_mayor' })).toBe(false);
    expect(canUseCatalogs({ role: 'bodega', tier: 'por_mayor' })).toBe(false);
    expect(canUseCatalogs(null)).toBe(false);
  });
});

describe('tienda pública y sesión', () => {
  it('las direcciones /c/… se reconocen como tienda pública; el resto de la web no', async () => {
    const { isPublicStorefront } = await import('../src/lib/public-routes');
    expect(isPublicStorefront('/c/joyas-ana')).toBe(true);
    expect(isPublicStorefront('/c/joyas-ana/p/abc?x=1')).toBe(true);
    for (const p of ['/', '/catalogo', '/mis-catalogos', '/checkout', '/admin', '/carrito', null, undefined, '']) expect(isPublicStorefront(p as string)).toBe(false);
  });
});
