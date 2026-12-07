/**
 * Matriz de permisos de las rutas NUEVAS de administración (Fases 0–3) con los routers y el middleware de autenticación REALES,
 * usuarios reales en una base local desechable y JWT firmados como los de producción.
 * Se omite sin TEST_DATABASE_URL y se niega a correr fuera de una base local cuyo nombre contenga "test".
 */
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (TEST_DATABASE_URL) {
  const url = new URL(TEST_DATABASE_URL);
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('TEST_DATABASE_URL debe apuntar a una BD local desechable');
  if (!/test/i.test(url.pathname)) throw new Error('El nombre de la base de pruebas debe contener "test"');
}

type Quien = 'admin' | 'comercial' | 'bodega' | 'cliente' | 'mayorista' | 'anonimo';
const ROLES: Quien[] = ['admin', 'comercial', 'bodega', 'cliente', 'anonimo']; // matriz de las rutas de administración (el mayorista se prueba aparte)

describe.skipIf(!TEST_DATABASE_URL)('matriz de permisos de las rutas nuevas (routers y autenticación reales)', () => {
  let prisma: PrismaClient;
  let app: express.Express;
  const tag = randomUUID().slice(0, 8);
  const tokens: Partial<Record<Quien, string>> = {};
  const ids: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    ({ prisma } = await import('../config/db.js'));
    const { env } = await import('../config/env.js');
    const { authMiddleware } = await import('../middleware/auth.js');
    for (const rol of ['admin', 'comercial', 'bodega', 'cliente'] as const) {
      const u = await prisma.user.create({ data: { email: `perm-${rol}-${tag}@test.local`, nombre: rol, apellido: 'Prueba', passwordHash: 'x', role: rol } });
      ids.push(u.id);
      tokens[rol] = jwt.sign({ sub: u.id, email: u.email, role: rol, tier: 'detal', sv: 0 }, env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '10m' });
    }
    const may = await prisma.user.create({ data: { email: `perm-mayorista-${tag}@test.local`, nombre: 'mayorista', apellido: 'Prueba', passwordHash: 'x', role: 'cliente', tier: 'por_mayor' } });
    ids.push(may.id);
    tokens.mayorista = jwt.sign({ sub: may.id, email: may.email, role: 'cliente', tier: 'por_mayor', sv: 0 }, env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '10m' });
    app = express();
    app.use(express.json());
    app.use(authMiddleware);
    // Los mismos montajes que src/index.ts
    app.use('/api/admin/blog', (await import('../routes/admin/blog.routes.js')).default);
    app.use('/api/admin/ensamblados', (await import('../routes/admin/assembly.routes.js')).default);
    app.use('/api/admin/catalogos', (await import('../routes/admin/catalog.routes.js')).default);
    app.use('/api/admin/academy', (await import('../routes/admin/academy.routes.js')).default);
    app.use('/api/catalogos', (await import('../routes/catalog.routes.js')).default);
    app.use('/api/blog', (await import('../routes/blog-public.routes.js')).default);
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  });

  const llamar = (rol: Quien, ruta: string) => {
    const r = request(app).get(ruta);
    return tokens[rol] ? r.set('Authorization', `Bearer ${tokens[rol]}`) : r;
  };
  const fetchCrear = (rol: Quien) => request(app).post('/api/catalogos').set('Authorization', `Bearer ${tokens[rol]}`).send({ nombre: 'No debería crearse', configuracion: { negocio: 'x', whatsapp: '3001234567' } });

  // Solo el administrador (permisos blog:manage, assemblies:manage, catalogs:manage, rol admin para academia).
  const SOLO_ADMIN = ['/api/admin/blog/articulos', '/api/admin/ensamblados/recetas', '/api/admin/catalogos', '/api/admin/academy/courses'];
  for (const ruta of SOLO_ADMIN) {
    it(`${ruta}: admin entra; comercial, bodega, cliente → 403; anónimo → 401`, async () => {
      const resultado: Record<string, number> = {};
      for (const rol of ROLES) resultado[rol] = (await llamar(rol, ruta)).status;
      expect(resultado).toEqual({ admin: 200, comercial: 403, bodega: 403, cliente: 403, anonimo: 401 });
    });
  }

  it('escritura: un comercial o un cliente no pueden crear artículos, recetas ni catálogos de administración', async () => {
    const intentos = [['/api/admin/blog/articulos', {}], ['/api/admin/ensamblados/recetas', {}], ['/api/admin/catalogos', {}]] as const;
    for (const [ruta, cuerpo] of intentos) {
      for (const rol of ['comercial', 'bodega', 'cliente'] as const) {
        const res = await request(app).post(ruta).set('Authorization', `Bearer ${tokens[rol]}`).send(cuerpo);
        expect([ruta, rol, res.status]).toEqual([ruta, rol, 403]);
      }
      expect((await request(app).post(ruta).send(cuerpo)).status).toBe(401);
    }
  });

  it('el blog público no exige sesión y no expone borradores', async () => {
    const res = await request(app).get('/api/blog/articulos');
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/precio_base|precioBase/);
  });

  it('el catálogo propio (/api/catalogos) exige sesión; CREAR es solo para mayoristas/admin; cada quien solo ve el suyo', async () => {
    expect((await llamar('anonimo', '/api/catalogos')).status).toBe(401);
    for (const rol of ['cliente', 'comercial', 'bodega'] as const) { // cliente = detal: lista vacía (lo existente no se toca) pero no crea
      const lista = await llamar(rol, '/api/catalogos');
      expect(lista.status, rol).toBe(200); expect(lista.body.data).toEqual([]);
      const crea = await fetchCrear(rol);
      expect(crea.status, rol).toBe(403); expect(crea.body.error.code).toBe('CATALOG_ACCESS_RESTRICTED');
    }
    const res = await llamar('mayorista', '/api/catalogos');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect((await llamar('admin', '/api/catalogos')).status).toBe(200);
  });
});
