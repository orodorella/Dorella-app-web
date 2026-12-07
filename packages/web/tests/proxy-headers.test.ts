import { afterEach, describe, expect, it } from 'vitest';
import { proxyHeaders } from '../src/lib/proxy-headers';
import { isSensitivePath } from '../src/lib/sensitive-paths';

const req = (headers: Record<string, string>) => new Request('http://localhost/x', { headers });
afterEach(() => { delete process.env.WEB_PROXY_SECRET; });

describe('reenvío de la IP real del cliente a la API', () => {
  it('sin WEB_PROXY_SECRET no envía nada (comportamiento anterior)', () => {
    expect(proxyHeaders(req({ 'cf-connecting-ip': '203.0.113.5' }))).toEqual({});
  });

  it('con el secreto envía la IP de Cloudflare junto al secreto', () => {
    process.env.WEB_PROXY_SECRET = 'x'.repeat(40);
    expect(proxyHeaders(req({ 'cf-connecting-ip': '203.0.113.5' }))).toEqual({
      'x-dorella-proxy-secret': 'x'.repeat(40), 'x-dorella-client-ip': '203.0.113.5',
    });
  });

  it('sin IP de Cloudflare no envía nada: x-forwarded-for lo elige el cliente y no sirve como clave de límite', () => {
    process.env.WEB_PROXY_SECRET = 'x'.repeat(40);
    expect(proxyHeaders(req({ 'x-forwarded-for': '203.0.113.6, 10.0.0.1' }))).toEqual({});
    expect(proxyHeaders(req({}))).toEqual({});
  });
});

describe('páginas con token de un solo uso', () => {
  it.each(['/verificar-correo', '/reset-password', '/reset-password/x'])('%s no carga analítica de terceros', (path) => {
    expect(isSensitivePath(path)).toBe(true);
  });
  it.each(['/', '/catalogo', '/login', '/mi-perfil', null, undefined, '/verificar-correo-otro'])('%s sí', (path) => {
    expect(isSensitivePath(path)).toBe(false);
  });
});
