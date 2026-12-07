import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { passwordGuessLimiter, profileLimiter, resendLimiter, verifyLimiter } from '../middleware/rateLimiter.js';

/** App mínima: la identidad se toma de la cabecera x-user y la IP siempre es la misma (como el web real). */
function appWith(limiter: express.RequestHandler) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const id = req.headers['x-user'];
    req.user = typeof id === 'string' ? ({ id } as never) : null;
    next();
  });
  app.post('/x', limiter, (_req, res) => { res.json({ ok: true }); });
  return app;
}

describe('limitadores que no dependen de la IP compartida del web', () => {
  it('verifyLimiter cuenta por enlace: un enlace se agota sin afectar a los demás', async () => {
    const app = appWith(verifyLimiter);
    for (let i = 0; i < 30; i++) expect((await request(app).post('/x').send({ token: 'a'.repeat(64) })).status).toBe(200);
    expect((await request(app).post('/x').send({ token: 'a'.repeat(64) })).status).toBe(429);
    // Otros enlaces desde la misma IP siguen pasando.
    for (let i = 0; i < 40; i++) expect((await request(app).post('/x').send({ token: `${i}`.repeat(64).slice(0, 64) })).status).toBe(200);
  });

  it('resendLimiter cuenta por persona: 5 por hora cada una', async () => {
    const app = appWith(resendLimiter);
    for (let i = 0; i < 5; i++) expect((await request(app).post('/x').set('x-user', 'ana')).status).toBe(200);
    expect((await request(app).post('/x').set('x-user', 'ana')).status).toBe(429);
    expect((await request(app).post('/x').set('x-user', 'luis')).status).toBe(200);
  });

  it('passwordGuessLimiter corta el oráculo de contraseña por persona, no por IP', async () => {
    const app = appWith(passwordGuessLimiter);
    for (let i = 0; i < 10; i++) expect((await request(app).post('/x').set('x-user', 'ana')).status).toBe(200);
    expect((await request(app).post('/x').set('x-user', 'ana')).status).toBe(429);
    for (let i = 0; i < 10; i++) expect((await request(app).post('/x').set('x-user', 'otra')).status).toBe(200);
  });

  it('profileLimiter solo cuenta las peticiones que comparan una contraseña (editar el perfil normal no gasta cupo)', async () => {
    const app = appWith(profileLimiter);
    for (let i = 0; i < 30; i++) expect((await request(app).post('/x').set('x-user', 'ana').send({ nombre: 'Ana' })).status).toBe(200);
    for (let i = 0; i < 10; i++) expect((await request(app).post('/x').set('x-user', 'ana').send({ passwordActual: 'x' })).status).toBe(200);
    expect((await request(app).post('/x').set('x-user', 'ana').send({ passwordActual: 'x' })).status).toBe(429);
    expect((await request(app).post('/x').set('x-user', 'ana').send({ passwordActual: '' })).status).toBe(200); // cadena vacía: no compara
    expect((await request(app).post('/x').set('x-user', 'luis').send({ passwordActual: 'x' })).status).toBe(200);
  });
});
