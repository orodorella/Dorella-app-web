// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const incoming = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => incoming.headers, cookies: async () => ({ get: () => undefined }) }));

import { ApiUnavailableError, serverFetchChecked, serverProxyHeaders } from '../src/lib/server-api';

const SECRET = 'x'.repeat(40);
const reply = (status: number, body: unknown) => vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

beforeEach(() => { incoming.headers = new Headers(); });
afterEach(() => { delete process.env.WEB_PROXY_SECRET; vi.unstubAllGlobals(); });

describe('serverFetchChecked: un fallo de la API no se confunde con «sin resultados»', () => {
  it('un catálogo legítimamente vacío sigue siendo un éxito con lista vacía', async () => {
    vi.stubGlobal('fetch', reply(200, { success: true, data: [], meta: { page: 1, pageSize: 16, total: 0 } }));
    const r = await serverFetchChecked<unknown[]>('/api/products');
    expect(r).toMatchObject({ success: true, data: [] });
  });
  it.each([400, 404])('una respuesta de negocio %i se devuelve tal cual (no es una caída)', async (status) => {
    vi.stubGlobal('fetch', reply(status, { success: false, error: { code: 'NOT_FOUND', message: 'x' } }));
    expect(await serverFetchChecked('/api/x')).toMatchObject({ success: false, error: { code: 'NOT_FOUND' } });
  });
  it('429 (límite de solicitudes) lanza ApiUnavailableError', async () => {
    vi.stubGlobal('fetch', reply(429, { success: false, error: { code: 'RATE_LIMIT', message: 'x' } }));
    await expect(serverFetchChecked('/api/products')).rejects.toMatchObject({ name: 'ApiUnavailableError', reason: 'rate_limited', status: 429 });
  });
  it.each([500, 502, 503])('%i lanza ApiUnavailableError aunque traiga JSON', async (status) => {
    vi.stubGlobal('fetch', reply(status, { success: false, error: { code: 'INTERNAL_ERROR', message: 'x' } }));
    await expect(serverFetchChecked('/api/products')).rejects.toMatchObject({ reason: 'server_error', status });
  });
  it('un 502 con página HTML (proxy de Railway) lanza ApiUnavailableError, no un error de JSON', async () => {
    vi.stubGlobal('fetch', reply(502, '<html>Bad Gateway</html>'));
    await expect(serverFetchChecked('/api/products')).rejects.toBeInstanceOf(ApiUnavailableError);
  });
  it('un 200 que no es JSON se trata como respuesta inválida', async () => {
    vi.stubGlobal('fetch', reply(200, 'no es json'));
    await expect(serverFetchChecked('/api/products')).rejects.toMatchObject({ reason: 'invalid_response' });
  });
  it('la conexión caída lanza ApiUnavailableError', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    await expect(serverFetchChecked('/api/products')).rejects.toMatchObject({ reason: 'network' });
  });
  it('envía el token y los encabezados extra sin perder ninguno', async () => {
    const f = reply(200, { success: true, data: [] });
    vi.stubGlobal('fetch', f);
    await serverFetchChecked('/api/products', { accessToken: 'tok', headers: { 'x-dorella-client-ip': '203.0.113.5' } });
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.headers).toMatchObject({ Authorization: 'Bearer tok', 'x-dorella-client-ip': '203.0.113.5', 'Content-Type': 'application/json' });
  });
});

describe('serverProxyHeaders: confianza de la IP del visitante', () => {
  it('sin WEB_PROXY_SECRET no envía nada', async () => {
    incoming.headers = new Headers({ 'cf-connecting-ip': '203.0.113.5' });
    expect(await serverProxyHeaders()).toEqual({});
  });
  it('con secreto y cf-connecting-ip envía la IP y el secreto', async () => {
    process.env.WEB_PROXY_SECRET = SECRET;
    incoming.headers = new Headers({ 'cf-connecting-ip': '203.0.113.5' });
    expect(await serverProxyHeaders()).toEqual({ 'x-dorella-proxy-secret': SECRET, 'x-dorella-client-ip': '203.0.113.5' });
  });
  it('x-forwarded-for del visitante NO se usa como IP', async () => {
    process.env.WEB_PROXY_SECRET = SECRET;
    incoming.headers = new Headers({ 'x-forwarded-for': '198.51.100.9' });
    expect(await serverProxyHeaders()).toEqual({});
  });
  it('un visitante no puede inyectar su propia IP ni el secreto: los x-dorella-* recibidos se ignoran', async () => {
    process.env.WEB_PROXY_SECRET = SECRET;
    incoming.headers = new Headers({ 'cf-connecting-ip': '203.0.113.5', 'x-dorella-client-ip': '198.51.100.9', 'x-dorella-proxy-secret': 'falso' });
    expect(await serverProxyHeaders()).toEqual({ 'x-dorella-proxy-secret': SECRET, 'x-dorella-client-ip': '203.0.113.5' });
  });
});
