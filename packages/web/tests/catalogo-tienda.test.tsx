import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { PublicCatalog, PublicProduct } from '../src/lib/catalogos';
import { PLANTILLAS } from '../src/lib/catalogos';
import { categoriesOf, filterProducts, relatedProducts, shade, socialLinks, tiendaMessage, tiendaWhatsapp, themeOf } from '../src/components/catalogos/tienda/tienda-utils';
import CatalogoPublico from '../src/app/c/[slug]/CatalogoPublicoClient';
import TiendaApp from '../src/components/catalogos/tienda/TiendaApp';
import DesignPicker from '../src/components/catalogos/DesignPicker';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const P = (id: string, nombre: string, categoria: string | null, precio: number | null = 100000, extra: Partial<PublicProduct> = {}): PublicProduct =>
  ({ id, nombre, descripcion: `Desc ${nombre}`, imagen: null, imagenes: [], material: 'Oro laminado', categoria, precio, ...extra });

const PRODUCTOS = [P('a1', 'Anillo Luna', 'Anillos', 120000), P('a2', 'Anillo Sol', 'Anillos', 90000), P('r1', 'Arete Perla', 'Aretes', 60000), P('c1', 'Cadena Fina', 'Cadenas', null), P('s1', 'Dije Suelto', null, 30000)];
const catalogo = (over: Partial<PublicCatalog['configuracion']> = {}, productos = PRODUCTOS): PublicCatalog => ({
  nombre: 'Interno',
  configuracion: { negocio: 'Joyas Ana', logo_url: null, color_principal: '#5B0E16', color_secundario: '#C9A84C', plantilla: 'tienda', mostrar_precios: true, whatsapp: '573001234567', ...over },
  productos,
});

beforeEach(() => { window.scrollTo = vi.fn() as unknown as typeof window.scrollTo; window.history.replaceState(null, '', '/c/joyas-ana'); push.mockReset(); vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ success: true, data: { ids: [] } }) }))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('utilidades de la tienda web', () => {
  it('las categorías salen solo de los productos presentes y nunca están vacías', () => {
    expect(categoriesOf(PRODUCTOS).map((c) => [c.nombre, c.count])).toEqual([['Anillos', 2], ['Aretes', 1], ['Cadenas', 1]]);
    expect(categoriesOf([])).toEqual([]);
    expect(categoriesOf([P('x', 'X', null)])).toEqual([]);
  });
  it('filtra por categoría y por texto sin importar tildes ni mayúsculas, e incluye coincidencias por SKU', () => {
    expect(filterProducts(PRODUCTOS, { categoria: 'Anillos' }).map((p) => p.id)).toEqual(['a1', 'a2']);
    expect(filterProducts(PRODUCTOS, { q: 'ARÉTE' }).map((p) => p.id)).toEqual(['r1']);
    expect(filterProducts(PRODUCTOS, { q: 'zzz' })).toEqual([]);
    expect(filterProducts(PRODUCTOS, { q: 'zzz', skuIds: new Set(['c1']) }).map((p) => p.id)).toEqual(['c1']);
    expect(filterProducts(PRODUCTOS, { categoria: 'Aretes', q: 'anillo' })).toEqual([]);
  });
  it('relacionados: misma categoría primero, sin el actual', () => {
    expect(relatedProducts(PRODUCTOS, PRODUCTOS[0], 2).map((p) => p.id)).toEqual(['a2', 'r1']);
  });
  it('el mensaje de WhatsApp usa el nombre comercial del catálogo y SOLO su número', () => {
    expect(tiendaMessage('Joyas Ana', { nombre: 'Anillo Luna' })).toBe('Hola, estoy interesado en Anillo Luna, que vi en el catálogo de Joyas Ana.');
    const href = tiendaWhatsapp(catalogo().configuracion, PRODUCTOS[0])!;
    expect(href.startsWith('https://wa.me/573001234567?text=')).toBe(true);
    expect(decodeURIComponent(href)).toContain('Joyas Ana');
    expect(tiendaWhatsapp({ ...catalogo().configuracion, whatsapp: null })).toBeNull();
  });
  it('las redes solo producen enlaces del dominio de cada red', () => {
    const links = socialLinks({ ...catalogo().configuracion, instagram: 'joyas.ana', facebook: 'javascript:alert(1)', tiktok: 'ana' });
    expect(links.map((l) => l.href)).toEqual(['https://instagram.com/joyas.ana', 'https://tiktok.com/@ana']);
  });
  it('colores: valores por defecto elegantes y texto legible', () => {
    const t = themeOf({ ...catalogo().configuracion, color_principal: 'rojo', color_secundario: 'x', estilo_botones: undefined });
    expect(t).toMatchObject({ primary: '#5B0E16', accent: '#C9A84C', radius: 'rounded-lg', onPrimary: '#ffffff' });
    expect(themeOf({ ...catalogo().configuracion, color_principal: '#FFFFFF' }).ink).toBe('#1A1A1A');
    expect(shade('#808080', -0.5)).toBe('#404040');
    expect(themeOf({ ...catalogo().configuracion, estilo_botones: 'pildora' }).radius).toBe('rounded-full');
  });
});

describe('selector de diseño', () => {
  it('ofrece los cuatro diseños con miniatura y deja elegir Tienda web', () => {
    expect(PLANTILLAS.map((p) => p.id)).toEqual(['clasico', 'editorial', 'minimal', 'tienda']);
    const onChange = vi.fn();
    const { container } = render(<DesignPicker value="clasico" onChange={onChange} primary="#5B0E16" accent="#C9A84C" />);
    const radios = screen.getAllByRole('radio');
    expect(radios.map((r) => r.textContent)).toEqual([expect.stringContaining('Clásico'), expect.stringContaining('Editorial'), expect.stringContaining('Minimalista'), expect.stringContaining('Tienda web')]);
    expect(radios[0].getAttribute('aria-checked')).toBe('true');
    expect(container.querySelector('[data-thumb="tienda"]')).toBeTruthy();
    fireEvent.click(radios[3]);
    expect(onChange).toHaveBeenCalledWith('tienda');
  });
});

describe('portada de la tienda web', () => {
  it('se ve como una tienda: cabecera con menú y buscador, portada, categorías, productos y pie', () => {
    render(<CatalogoPublico catalogo={catalogo({ bienvenida: 'Hola mundo', texto_comercial: 'Ventas por mayor', ciudad: 'Cali', instagram: 'joyas.ana', eslogan: 'Oro 18k' })} slug="joyas-ana" />);
    const header = screen.getByTestId('tienda-header');
    expect(within(header).getByRole('search')).toBeTruthy();
    expect(within(header).getAllByText('Joyas Ana').length).toBeGreaterThan(0);
    const nav = within(header).getByRole('navigation', { name: 'Categorías' });
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual(['Inicio', 'Anillos', 'Aretes', 'Cadenas']);
    expect(screen.getByTestId('tienda-hero').textContent).toContain('Hola mundo');
    expect(screen.getAllByTestId('tienda-card')).toHaveLength(5);
    expect(screen.getAllByText('Consultar precio').length).toBe(1);
    expect(screen.getByTestId('tienda-footer').textContent).toContain('Ventas por mayor');
    expect(within(screen.getByTestId('tienda-footer')).getByLabelText('Instagram').getAttribute('href')).toBe('https://instagram.com/joyas.ana');
    const wa = within(header).getByLabelText('Escribir por WhatsApp');
    expect(wa.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/573001234567/);
  });
  it('funciona con los valores por defecto cuando no se configuró nada y destaca solo lo configurado', () => {
    render(<CatalogoPublico catalogo={catalogo()} slug="joyas-ana" />);
    expect(screen.getByTestId('tienda-hero').textContent).toContain('oro laminado 18k');
    expect(screen.queryByTestId('tienda-destacados')).toBeNull();
    cleanup();
    render(<CatalogoPublico catalogo={catalogo({ destacados: ['a2', 'r1'] })} slug="joyas-ana" />);
    expect(within(screen.getByTestId('tienda-destacados')).getAllByTestId('tienda-card').map((c) => c.textContent)).toEqual([expect.stringContaining('Anillo Sol'), expect.stringContaining('Arete Perla')]);
  });
  it('las tarjetas enlazan a la ficha dentro de la misma tienda y muestran el precio del catálogo', () => {
    render(<CatalogoPublico catalogo={catalogo()} slug="joyas-ana" />);
    const card = screen.getAllByTestId('tienda-card')[0];
    expect(card.textContent).toContain('$120.000');
    expect(within(card).getByRole('link').getAttribute('href')).toBe('/c/joyas-ana/p/a1');
  });
  it('sin precios visibles no se muestra ningún precio', () => {
    render(<CatalogoPublico catalogo={catalogo({ mostrar_precios: false }, PRODUCTOS.map((p) => ({ ...p, precio: null })))} slug="joyas-ana" />);
    expect(screen.queryByText(/\$\d/)).toBeNull();
    expect(screen.queryByText('Consultar precio')).toBeNull();
  });
  it('sin WhatsApp configurado no hay botones de contacto (ni número de otro mayorista)', () => {
    const { container } = render(<CatalogoPublico catalogo={catalogo({ whatsapp: null })} slug="joyas-ana" />);
    expect(container.querySelector('a[href*="wa.me"]')).toBeNull();
  });
  it('catálogo vacío: mensaje claro, sin categorías ni cuadrícula', () => {
    render(<CatalogoPublico catalogo={catalogo({}, [])} slug="joyas-ana" />);
    expect(screen.getByTestId('tienda-vacia')).toBeTruthy();
    expect(screen.queryByTestId('tienda-card')).toBeNull();
    expect(screen.queryByTestId('tienda-categorias')).toBeNull();
  });
});

describe('navegación y búsqueda', () => {
  it('al elegir una categoría muestra solo sus productos, actualiza la URL y permite volver', () => {
    render(<CatalogoPublico catalogo={catalogo()} slug="joyas-ana" />);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Categorías' })).getByText('Aretes'));
    expect(screen.getAllByTestId('tienda-card').map((c) => c.textContent)).toEqual([expect.stringContaining('Arete Perla')]);
    expect(window.location.search).toBe('?categoria=Aretes');
    expect(screen.queryByTestId('tienda-hero')).toBeNull();
    expect(screen.getByTestId('tienda-conteo').textContent).toBe('1 producto');
    fireEvent.click(screen.getByText('Ver todo el catálogo'));
    expect(screen.getAllByTestId('tienda-card')).toHaveLength(5);
    expect(window.location.search).toBe('');
  });
  it('abre directo en una categoría desde la URL y descarta categorías inexistentes', () => {
    window.history.replaceState(null, '', '/c/joyas-ana?categoria=Anillos');
    render(<CatalogoPublico catalogo={catalogo()} slug="joyas-ana" />);
    expect(screen.getAllByTestId('tienda-card')).toHaveLength(2);
    cleanup();
    window.history.replaceState(null, '', '/c/joyas-ana?categoria=Inventada');
    render(<CatalogoPublico catalogo={catalogo()} slug="joyas-ana" />);
    expect(screen.getAllByTestId('tienda-card')).toHaveLength(5);
  });
  it('el buscador filtra por nombre al escribir; sin resultados ofrece limpiar', async () => {
    render(<CatalogoPublico catalogo={catalogo()} slug="joyas-ana" />);
    const box = within(screen.getByTestId('tienda-header')).getAllByLabelText('Buscar productos')[0];
    fireEvent.change(box, { target: { value: 'perla' } });
    await waitFor(() => expect(screen.getAllByTestId('tienda-card')).toHaveLength(1));
    expect(window.location.search).toBe('?q=perla');
    fireEvent.change(box, { target: { value: 'zzz' } });
    await waitFor(() => expect(screen.getByTestId('tienda-sin-resultados')).toBeTruthy());
    fireEvent.click(screen.getByText('Limpiar búsqueda'));
    expect(screen.getAllByTestId('tienda-card')).toHaveLength(5);
  });
  it('busca por SKU consultando al servidor, que solo devuelve ids (nunca el código)', async () => {
    const fetchMock = vi.fn(async () => ({ json: async () => ({ success: true, data: { ids: ['c1'] } }) }));
    vi.stubGlobal('fetch', fetchMock);
    render(<CatalogoPublico catalogo={catalogo()} slug="joyas-ana" />);
    fireEvent.change(within(screen.getByTestId('tienda-header')).getAllByLabelText('Buscar productos')[0], { target: { value: 'DOR-0042' } });
    await waitFor(() => expect(screen.getAllByTestId('tienda-card').map((c) => c.textContent)).toEqual([expect.stringContaining('Cadena Fina')]), { timeout: 2000 });
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toMatch(/\/api\/catalogos\/p\/joyas-ana\/buscar\?q=DOR-0042$/);
    expect(document.body.textContent).not.toContain('DOR-0042 ');
  });
  it('si falla la red del SKU, la búsqueda por nombre sigue funcionando', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    render(<CatalogoPublico catalogo={catalogo()} slug="joyas-ana" />);
    fireEvent.change(within(screen.getByTestId('tienda-header')).getAllByLabelText('Buscar productos')[0], { target: { value: 'sol' } });
    await waitFor(() => expect(screen.getAllByTestId('tienda-card')).toHaveLength(1));
  });
  it('el menú móvil abre, lista categorías y se cierra con Escape', () => {
    render(<CatalogoPublico catalogo={catalogo()} slug="joyas-ana" />);
    fireEvent.click(screen.getByLabelText('Abrir menú'));
    const dlg = screen.getByRole('dialog');
    expect(within(dlg).getByText('Cadenas')).toBeTruthy();
    act(() => { fireEvent.keyDown(document, { key: 'Escape' }); });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('ficha de producto en la tienda', () => {
  const full = catalogo();
  it('mantiene la cabecera y el pie de la tienda, muestra precio, descripción, WhatsApp y relacionados', () => {
    render(<TiendaApp catalogo={full} slug="joyas-ana" initialProductId="a1" />);
    expect(screen.getByTestId('tienda-header')).toBeTruthy();
    expect(screen.getByTestId('tienda-footer')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Anillo Luna');
    expect(screen.getAllByText('$120.000').length).toBeGreaterThan(0);
    expect(screen.getByText('Desc Anillo Luna')).toBeTruthy();
    const wa = screen.getByTestId('tienda-whatsapp').getAttribute('href')!;
    expect(wa.startsWith('https://wa.me/573001234567?text=')).toBe(true);
    expect(decodeURIComponent(wa)).toContain('Anillo Luna, que vi en el catálogo de Joyas Ana.');
    expect(within(screen.getByTestId('tienda-relacionados')).getAllByTestId('tienda-card')[0].textContent).toContain('Anillo Sol');
    expect(within(screen.getByRole('navigation', { name: 'Ruta' })).getByText('Anillos').getAttribute('href')).toBe('/c/joyas-ana?categoria=Anillos');
  });
  it('la galería cambia la foto principal', () => {
    const p = P('g', 'Con fotos', 'Anillos', 1000, { imagen: 'https://abcd.supabase.co/a.webp', imagenes: ['https://abcd.supabase.co/a.webp', 'https://abcd.supabase.co/b.webp'] });
    render(<TiendaApp catalogo={catalogo({}, [p])} slug="joyas-ana" initialProductId="g" />);
    const galeria = screen.getByTestId('tienda-galeria');
    fireEvent.click(within(galeria).getByLabelText('Ver foto 2'));
    expect(within(galeria).getByLabelText('Ver foto 2').getAttribute('aria-current')).toBe('true');
  });
  it('buscar desde una ficha vuelve a la portada con la búsqueda, sin pedir nada al servidor', async () => {
    render(<TiendaApp catalogo={full} slug="joyas-ana" initialProductId="a1" />);
    const box = within(screen.getByTestId('tienda-header')).getAllByLabelText('Buscar productos')[0];
    fireEvent.change(box, { target: { value: 'perla' } });
    fireEvent.submit(box.closest('form')!);
    await waitFor(() => expect(screen.getAllByTestId('tienda-card')).toHaveLength(1));
    expect(window.location.pathname + window.location.search).toBe('/c/joyas-ana?q=perla');
    expect(push).not.toHaveBeenCalled();
  });
});

describe('navegación instantánea dentro de la tienda', () => {
  const abrir = () => { fireEvent.click(within(screen.getAllByTestId('tienda-card')[0]).getByRole('link')); };
  const api = (handler: (url: string) => { status?: number; body: unknown }) => vi.fn(async (u: string) => { const r = handler(String(u)); return { status: r.status ?? 200, json: async () => r.body }; });

  it('abrir una ficha y volver NO consulta el servidor de la web: cambia la vista y la dirección al instante', async () => {
    const f = api(() => ({ body: { success: true, data: { ids: [] } } }));
    vi.stubGlobal('fetch', f);
    render(<CatalogoPublico catalogo={catalogo()} slug="joyas-ana" />);
    abrir();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Anillo Luna');
    expect(window.location.pathname).toBe('/c/joyas-ana/p/a1');
    expect(screen.getByTestId('tienda-header')).toBeTruthy(); // la cabecera no se reconstruye
    // Solo se valida la ficha en la API (en segundo plano); nunca una petición RSC ni de la web
    await waitFor(() => expect(f).toHaveBeenCalled());
    for (const c of f.mock.calls) expect(String(c[0])).toMatch(/\/api\/catalogos\/p\/joyas-ana(\/productos\/a1)?$/);
    act(() => { window.history.back(); window.dispatchEvent(new PopStateEvent('popstate')); });
    await waitFor(() => expect(screen.getByTestId('tienda-hero')).toBeTruthy());
  });
  it('un clic con Ctrl/Cmd conserva el comportamiento normal del enlace (nueva pestaña)', () => {
    render(<CatalogoPublico catalogo={catalogo()} slug="joyas-ana" />);
    const link = within(screen.getAllByTestId('tienda-card')[0]).getByRole('link');
    expect(link.getAttribute('href')).toBe('/c/joyas-ana/p/a1');
    fireEvent.click(link, { ctrlKey: true });
    expect(screen.queryByTestId('tienda-whatsapp')).toBeNull();
  });
  it('si la API confirma que el producto se retiró mientras se navegaba, la ficha avisa y no muestra datos viejos', async () => {
    vi.stubGlobal('fetch', api((u) => (u.includes('/productos/') ? { status: 404, body: { success: false } } : { body: { success: true, data: { ...catalogo(), productos: PRODUCTOS.filter((p) => p.id !== 'a1') } } })));
    render(<CatalogoPublico catalogo={catalogo()} slug="joyas-ana" />);
    abrir();
    await waitFor(() => expect(screen.getByTestId('tienda-producto-no-disponible')).toBeTruthy());
    expect(screen.queryByTestId('tienda-whatsapp')).toBeNull();
  });
  it('si el precio cambió, la ficha se actualiza con el que confirma la API', async () => {
    vi.stubGlobal('fetch', api(() => ({ body: { success: true, data: { producto: { ...PRODUCTOS[0], precio: 99000 }, catalogo: { configuracion: catalogo().configuracion } } } })));
    render(<CatalogoPublico catalogo={catalogo()} slug="joyas-ana" />);
    abrir();
    expect(screen.getAllByText('$120.000').length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getAllByText('$99.000').length).toBeGreaterThan(0));
    expect(screen.queryAllByText('$120.000').filter((e) => e.closest('[data-testid=tienda-galeria]') == null && e.tagName === 'P' && e.closest('main')?.querySelector('h1')?.textContent === 'Anillo Luna' && !e.closest('[data-testid=tienda-relacionados]')).length).toBe(0);
  });
  it('si el catálogo se desactivó, al validar la ficha se muestra «ya no está disponible»', async () => {
    vi.stubGlobal('fetch', api(() => ({ status: 404, body: { success: false } })));
    render(<CatalogoPublico catalogo={catalogo()} slug="joyas-ana" />);
    abrir();
    await waitFor(() => expect(screen.getByTestId('tienda-no-disponible')).toBeTruthy());
    expect(screen.queryByTestId('tienda-card')).toBeNull();
  });
  it('si falla la red al validar la ficha, se conserva lo que ya estaba en pantalla (sin error ni pantalla en blanco)', async () => {
    const f = vi.fn(async () => { throw new TypeError('network'); });
    vi.stubGlobal('fetch', f);
    render(<CatalogoPublico catalogo={catalogo()} slug="joyas-ana" />);
    abrir();
    await waitFor(() => expect(f).toHaveBeenCalled());
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Anillo Luna');
    expect(screen.queryByTestId('tienda-no-disponible')).toBeNull();
    expect(screen.queryByTestId('tienda-producto-no-disponible')).toBeNull();
  });
  it('al volver a la portada pasado un minuto se revalida el catálogo: un catálogo desactivado deja de mostrarse', async () => {
    const f = api((u) => (u.includes('/productos/') ? { body: { success: true, data: { producto: PRODUCTOS[0], catalogo: { configuracion: catalogo().configuracion } } } } : { status: 404, body: { success: false } }));
    vi.stubGlobal('fetch', f);
    render(<CatalogoPublico catalogo={catalogo()} slug="joyas-ana" />);
    abrir();
    await waitFor(() => expect(f).toHaveBeenCalled());
    const now = Date.now();
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now + 61_000);
    act(() => { window.history.back(); window.dispatchEvent(new PopStateEvent('popstate')); });
    await waitFor(() => expect(screen.getByTestId('tienda-no-disponible')).toBeTruthy());
    spy.mockRestore();
  });
  it('antes de un minuto la portada no vuelve a consultar la API (sin consultas innecesarias)', async () => {
    const f = api(() => ({ body: { success: true, data: { producto: PRODUCTOS[0], catalogo: { configuracion: catalogo().configuracion } } } }));
    vi.stubGlobal('fetch', f);
    render(<CatalogoPublico catalogo={catalogo()} slug="joyas-ana" />);
    abrir();
    await waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    act(() => { window.history.back(); window.dispatchEvent(new PopStateEvent('popstate')); });
    await waitFor(() => expect(screen.getByTestId('tienda-hero')).toBeTruthy());
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('catálogos grandes: monta una primera tanda y el resto bajo demanda (la búsqueda sigue viendo todos)', () => {
    const muchos = Array.from({ length: 80 }, (_, i) => P(`m${i}`, `Producto ${i}`, i % 2 ? 'Anillos' : 'Aretes'));
    render(<CatalogoPublico catalogo={catalogo({}, muchos)} slug="joyas-ana" />);
    expect(screen.getAllByTestId('tienda-card')).toHaveLength(24);
    expect(screen.getByTestId('tienda-mas').textContent).toContain('de 80');
    fireEvent.click(screen.getByText('Ver más productos'));
    expect(screen.getAllByTestId('tienda-card')).toHaveLength(48);
  });
  it('los enlaces de las tarjetas no hacen prefetch (cada uno era una petición completa al servidor)', () => {
    render(<CatalogoPublico catalogo={catalogo()} slug="joyas-ana" />);
    // sin prefetch, next/link no emite peticiones _rsc al aparecer en pantalla; se comprueba que no se hizo ninguna petición
    expect((globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter((c) => String(c[0]).includes('_rsc'))).toHaveLength(0);
  });
});
