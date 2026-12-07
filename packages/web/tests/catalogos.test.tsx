import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { formatPrice, productMessage, readableOn, safeColor, whatsappLink, type PublicCatalog } from '../src/lib/catalogos';
import CatalogoPublico from '../src/app/c/[slug]/CatalogoPublicoClient';
import ProductoPublico from '../src/app/c/[slug]/p/[productId]/ProductoPublicoClient';

afterEach(cleanup);

describe('utilidades de catálogos', () => {
  it('whatsappLink exige un número válido y codifica el mensaje', () => {
    expect(whatsappLink('573001234567', 'Hola mundo & más')).toBe('https://wa.me/573001234567?text=Hola%20mundo%20%26%20m%C3%A1s');
    for (const bad of [null, undefined, '', '123', 'abc', '3001234567']) expect(whatsappLink(bad, 'x')).toBeNull();
  });
  it('mensaje de producto incluye nombre y precio solo si existe', () => {
    expect(productMessage('Ana', { nombre: 'Anillo', precio: 120000 })).toContain('"Anillo" ($120.000)');
    expect(productMessage('Ana', { nombre: 'Anillo', precio: null })).not.toContain('$');
    expect(productMessage('Ana')).toContain('más información');
  });
  it('solo colores #RRGGBB llegan a estilos; el texto se adapta al fondo', () => {
    expect(safeColor('#112233', '#000000')).toBe('#112233');
    for (const bad of ['red', 'url(javascript:1)', '#12', undefined]) expect(safeColor(bad as string, '#000000')).toBe('#000000');
    expect(readableOn('#000000')).toBe('#ffffff');
    expect(readableOn('#FFFFFF')).toBe('#1A1A1A');
  });
  it('formatPrice usa pesos enteros', () => expect(formatPrice(1234.6)).toBe('$1.235'));
});

const base = (plantilla: PublicCatalog['configuracion']['plantilla'], over: Partial<PublicCatalog['configuracion']> = {}): PublicCatalog => ({
  nombre: 'Interno',
  configuracion: { negocio: 'Joyas Ana', logo_url: null, color_principal: '#5B0E16', color_secundario: '#C9A84C', plantilla, mostrar_precios: true, whatsapp: '573001234567', ...over },
  productos: [
    { id: 'p1', nombre: 'Anillo Luna', descripcion: 'Desc', imagen: null, imagenes: [], material: 'Oro laminado', categoria: 'Anillos', precio: 120000 },
    { id: 'p2', nombre: 'Cadena Sol', descripcion: null, imagen: null, imagenes: [], material: null, categoria: null, precio: null },
  ],
});

describe.each(['clasico', 'editorial', 'minimal'] as const)('plantilla %s', (plantilla) => {
  it('muestra productos, precio, "Consultar precio" y enlaces a la ficha del catálogo', () => {
    const { container } = render(<CatalogoPublico catalogo={base(plantilla)} slug="joyas-ana" />);
    expect(container.querySelector(`[data-plantilla="${plantilla}"]`)).toBeTruthy();
    expect(screen.getByText('Anillo Luna')).toBeTruthy();
    expect(screen.getByText('$120.000')).toBeTruthy();
    expect(screen.getByText('Consultar precio')).toBeTruthy();
    const hrefs = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('/c/joyas-ana/p/p1');
    expect(hrefs.some((h) => h?.startsWith('https://wa.me/573001234567?text='))).toBe(true);
  });

  it('sin acciones transaccionales: nada de carrito, comprar o pagar', () => {
    const { container } = render(<CatalogoPublico catalogo={base(plantilla)} slug="x" />);
    expect(container.textContent).not.toMatch(/carrito|comprar|pagar|checkout/i);
    expect(container.querySelectorAll('form').length).toBe(0);
  });

  it('con mostrar_precios=false no aparece ningún precio ni "Consultar precio"', () => {
    const cat = base(plantilla, { mostrar_precios: false });
    cat.productos.forEach((p) => { p.precio = null; });
    const { container } = render(<CatalogoPublico catalogo={cat} slug="x" />);
    expect(container.textContent).not.toMatch(/\$\d|Consultar precio/);
  });

  it('sin WhatsApp configurado no hay ningún botón de contacto', () => {
    const { container } = render(<CatalogoPublico catalogo={base(plantilla, { whatsapp: null })} slug="x" />);
    expect([...container.querySelectorAll('a')].some((a) => a.getAttribute('href')?.includes('wa.me'))).toBe(false);
  });

  it('catálogo sin productos muestra estado vacío', () => {
    const cat = base(plantilla); cat.productos = [];
    render(<CatalogoPublico catalogo={cat} slug="x" />);
    expect(screen.getByText(/aún no tiene productos/i)).toBeTruthy();
  });
});

describe('ficha de producto', () => {
  it('muestra descripción, precio y WhatsApp con el producto; sin carrito', () => {
    const c = base('clasico');
    const { container } = render(<ProductoPublico slug="joyas-ana" catalogo={c} producto={c.productos[0]} />);
    expect(screen.getByText('Desc')).toBeTruthy();
    expect(screen.getByText('$120.000')).toBeTruthy();
    expect(container.textContent).not.toMatch(/carrito|comprar|pagar/i);
    const wa = [...container.querySelectorAll('a')].find((a) => a.getAttribute('href')?.includes('wa.me'));
    expect(decodeURIComponent(wa!.getAttribute('href')!)).toContain('"Anillo Luna"');
    expect([...container.querySelectorAll('a')].some((a) => a.getAttribute('href') === '/c/joyas-ana')).toBe(true);
  });
});
