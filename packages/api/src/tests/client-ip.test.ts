import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const config = vi.hoisted(() => ({ env: { WEB_PROXY_SECRET: undefined as string | undefined } }));
vi.mock('../config/env.js', () => config);

type Limiters = typeof import('../middleware/rateLimiter.js');
let trustedClientIp: typeof import('../middleware/clientIp.js').trustedClientIp;
let limiters: Limiters;

const SECRET = 's'.repeat(40);

/** Misma composición que index.ts: IP real → limitador general → limitador de la ruta. Todo llega por la misma IP de socket. */
function buildApp() {
  const { generalLimiter, loginLimiter, verifyLimiter } = limiters;
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use(trustedClientIp);
  app.use(generalLimiter);
  app.post('/login', loginLimiter, (_req, res) => { res.json({ ok: true }); });
  app.post('/verify', verifyLimiter, (_req, res) => { res.json({ ok: true }); });
  return app;
}
// `null` = no enviar el secreto (un valor por defecto reaccionaría a `undefined`).
const asClient = (app: express.Express, ip: string, secret: string | null = SECRET) => {
  const req = request(app).post('/login');
  if (secret !== null) req.set('x-dorella-proxy-secret', secret);
  return req.set('x-dorella-client-ip', ip);
};

// Los limitadores guardan su contador en memoria: instancias nuevas en cada prueba para que no se contaminen.
beforeEach(async () => {
  config.env.WEB_PROXY_SECRET = undefined;
  vi.resetModules();
  ({ trustedClientIp } = await import('../middleware/clientIp.js'));
  limiters = await import('../middleware/rateLimiter.js');
});

describe('IP real del cliente detrás del servidor del web (limitadores reales, orden real)', () => {
  it('sin el secreto configurado todo se cuenta junto: una persona agota el cupo de todas (comportamiento anterior)', async () => {
    const app = buildApp();
    for (let i = 0; i < 10; i++) expect((await asClient(app, '203.0.113.1')).status).toBe(200);
    expect((await asClient(app, '203.0.113.2')).status).toBe(429); // otra persona, mismo contador
  });

  it('con el secreto, cada cliente tiene su propio contador de login', async () => {
    config.env.WEB_PROXY_SECRET = SECRET;
    const app = buildApp();
    for (let i = 0; i < 10; i++) expect((await asClient(app, '203.0.113.10')).status).toBe(200);
    expect((await asClient(app, '203.0.113.10')).status).toBe(429);
    expect((await asClient(app, '203.0.113.11')).status).toBe(200);
  });

  it('con el secreto, el limitador general también es por cliente: 100 peticiones de uno no bloquean a otro', async () => {
    config.env.WEB_PROXY_SECRET = SECRET;
    const app = buildApp();
    for (let i = 0; i < 100; i++) expect((await request(app).post('/verify').set('x-dorella-proxy-secret', SECRET).set('x-dorella-client-ip', '203.0.113.20').send({ token: `t${i}` })).status).toBe(200);
    expect((await request(app).post('/verify').set('x-dorella-proxy-secret', SECRET).set('x-dorella-client-ip', '203.0.113.20').send({ token: 'otro' })).status).toBe(429);
    expect((await request(app).post('/verify').set('x-dorella-proxy-secret', SECRET).set('x-dorella-client-ip', '203.0.113.21').send({ token: 'otro' })).status).toBe(200);
  });

  it.each([
    ['secreto distinto', 'x'.repeat(40), '203.0.113.30'],
    ['sin secreto', null, '203.0.113.30'],
    ['IP inválida', SECRET, 'no-es-una-ip'],
    ['lista de IP', SECRET, '203.0.113.30, 10.0.0.1'],
  ])('se ignora el encabezado de IP si hay %s', async (_name, secret, ip) => {
    config.env.WEB_PROXY_SECRET = SECRET;
    const app = buildApp();
    for (let i = 0; i < 10; i++) expect((await asClient(app, ip as string, secret as string | null)).status).toBe(200);
    // Cayó en el contador del socket: con un cliente «legítimo» distinto ya no hay cupo.
    expect((await asClient(app, '203.0.113.31', null)).status).toBe(429);
  });

  it('/api/products (30 por minuto): con el secreto cada visitante cuenta aparte; sin secreto válido todos comparten el cupo', async () => {
    config.env.WEB_PROXY_SECRET = SECRET;
    const { generalLimiter, publicLimiter } = limiters;
    const app = express();
    app.set('trust proxy', 1);
    app.use(trustedClientIp);
    app.use(generalLimiter);
    app.get('/products', publicLimiter, (_req, res) => { res.json({ ok: true }); });
    const get = (ip: string, secret: string | null) => { const r = request(app).get('/products').set('x-dorella-client-ip', ip); return secret ? r.set('x-dorella-proxy-secret', secret) : r; };
    for (let i = 0; i < 30; i++) expect((await get('203.0.113.50', SECRET)).status).toBe(200);
    expect((await get('203.0.113.50', SECRET)).status).toBe(429);          // el mismo visitante agotó SU cupo
    expect((await get('203.0.113.51', SECRET)).status).toBe(200);          // otro visitante no se ve afectado
    // Sin secreto válido no hay forma de elegir contador: quien lo intente cae en el del socket (ya compartido).
    expect((await get('203.0.113.52', 'secreto-falso')).status).toBe(200);
    for (let i = 0; i < 29; i++) await get(`203.0.113.${60 + i}`, 'secreto-falso');
    expect((await get('203.0.113.99', null)).status).toBe(429);
  });

  it('un atacante no puede elegir su IP para saltarse el límite: sin secreto válido sigue en el contador compartido', async () => {
    config.env.WEB_PROXY_SECRET = SECRET;
    const app = buildApp();
    for (let i = 0; i < 10; i++) expect((await asClient(app, `203.0.113.${100 + i}`, 'secreto-falso')).status).toBe(200);
    expect((await asClient(app, '203.0.113.200', 'secreto-falso')).status).toBe(429);
  });
});
