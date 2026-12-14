import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'cf-connecting-ip': '203.0.113.5' }), cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND'); }, useRouter: () => ({ push: vi.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));

import CatalogoPage from '../src/app/(marketing)/catalogo/page';
import CatalogoPublicoPage from '../src/app/c/[slug]/page';

const json = (status: number, body: unknown) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const product = { id: 'p1', sku: 'A1', nombre: 'Anillo', descripcion: '', precio: 1000, imagenes: [], material: 'Oro', stock: 3, categoria: { id: 'c', nombre: 'Anillos', slug: 'anillos' } };
/** Responde según la ruta: productos / categorías. */
const api = (products: () => Response) => vi.fn(async (url: string) => (String(url).includes('/api/products') ? products() : json(200, { success: true, data: [{ id: 'c', nombre: 'Anillos', slug: 'anillos' }] })));

beforeEach(() => { vi.stubEnv('API_INTERNAL_URL', 'http://api.test'); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('/catalogo: un fallo de la API no se publica como catálogo vacío', () => {
  it.each([
    ['429 (límite)', () => json(429, { success: false, error: { code: 'RATE_LIMIT', message: 'x' } })],
    ['500', () => json(500, { success: false, error: { code: 'INTERNAL_ERROR', message: 'x' } })],
    ['502 con HTML', () => json(502, '<html>Bad Gateway</html>')],
  ])('con %s la página falla (500) en lugar de responder 200 sin productos', async (_n, make) => {
    vi.stubGlobal('fetch', api(make));
    await expect(CatalogoPage({ searchParams: Promise.resolve({}) })).rejects.toMatchObject({ name: 'ApiUnavailableError' });
  });
  it('con la conexión caída falla igual', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    await expect(CatalogoPage({ searchParams: Promise.resolve({}) })).rejects.toMatchObject({ name: 'ApiUnavailableError' });
  });
  it('un catálogo legítimamente vacío (éxito con 0 productos) se muestra sin error', async () => {
    vi.stubGlobal('fetch', api(() => json(200, { success: true, data: [], meta: { page: 1, pageSize: 16, total: 0 } })));
    await expect(CatalogoPage({ searchParams: Promise.resolve({ categoria: 'anillos' }) })).resolves.toBeTruthy();
  });
  it('con productos responde normalmente y envía la IP del visitante solo con el secreto', async () => {
    vi.stubEnv('WEB_PROXY_SECRET', 'x'.repeat(40));
    const f = api(() => json(200, { success: true, data: [product], meta: { page: 1, pageSize: 16, total: 1 } }));
    vi.stubGlobal('fetch', f);
    await expect(CatalogoPage({ searchParams: Promise.resolve({}) })).resolves.toBeTruthy();
    const calls = f.mock.calls as unknown as Array<[string, RequestInit]>;
    expect(calls.length).toBe(2);
    for (const [, init] of calls) expect(init.headers).toMatchObject({ 'x-dorella-client-ip': '203.0.113.5', 'x-dorella-proxy-secret': 'x'.repeat(40) });
  });
});

describe('/c/<slug>: un fallo temporal no se confunde con «el catálogo no existe»', () => {
  it('429 o 500 hacen fallar la página (no 404)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(429, { success: false, error: { code: 'RATE_LIMIT', message: 'x' } })));
    await expect(CatalogoPublicoPage({ params: Promise.resolve({ slug: 'joyas-ana' }) })).rejects.toMatchObject({ name: 'ApiUnavailableError' });
  });
  it('el 404 real de la API sigue produciendo notFound()', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(404, { success: false, error: { code: 'NOT_FOUND', message: 'Catálogo no encontrado' } })));
    await expect(CatalogoPublicoPage({ params: Promise.resolve({ slug: 'no-existe' }) })).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
