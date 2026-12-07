/**
 * A18: el catálogo, los precios, el inventario y la administración NO dependen de la vista `products_public`.
 * Se ejecuta con la vista en cada estado (original, con SELECT revocado, filtrada, eliminada) y debe pasar igual en todos.
 * Base aislada y sintética `dorella_test`. Nunca toca servicios reales.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import type { Express } from 'express';

vi.mock('../config/supabase.js', () => ({ getSupabaseAdmin: () => ({ auth: { getUser: async () => ({ data: { user: null }, error: new Error('sin uso') }) } }) }));
vi.mock('../middleware/rateLimiter.js', () => {
  const pass = (_req: unknown, _res: unknown, next: () => void) => next();
  return { loginLimiter: pass, passwordGuessLimiter: pass, profileLimiter: pass, resendLimiter: pass, verifyLimiter: pass, generalLimiter: pass, publicLimiter: pass };
});

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (TEST_DATABASE_URL) {
  const url = new URL(TEST_DATABASE_URL);
  if (url.hostname !== '127.0.0.1' || url.port !== '55440' || url.pathname !== '/dorella_test') throw new Error('Solo la base aislada dorella_test');
}
vi.setConfig({ testTimeout: 30_000 });

const PASSWORD = 'Clave-Ficticia-123!';
const PRECIO_BASE = 100_000;

describe.skipIf(!TEST_DATABASE_URL)('A18: catálogo, precios, inventario y administración sin products_public', () => {
  let prisma: PrismaClient;
  let app: Express;
  let request: typeof import('supertest');
  const run = randomUUID().slice(0, 8);
  const ids: { activo?: string; inactivo?: string; admin?: string } = {};
  let adminToken = '';
  let mayoristaToken = '';
  let estado = 'desconocido';

  const login = async (email: string) => {
    const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return res.body.data.accessToken as string;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    const express = (await import('express')).default;
    const cookieParser = (await import('cookie-parser')).default;
    request = (await import('supertest')).default as unknown as typeof import('supertest');
    const bcrypt = (await import('bcryptjs')).default;
    ({ prisma } = await import('../config/db.js'));
    const { authMiddleware } = await import('../middleware/auth.js');
    const { errorHandler } = await import('../middleware/errorHandler.js');
    app = express();
    app.use(express.json(), cookieParser(), authMiddleware);
    app.use('/api/auth', (await import('../routes/auth.routes.js')).default);
    app.use('/api/products', (await import('../routes/products.routes.js')).default);
    app.use('/api/categories', (await import('../routes/categories.routes.js')).default);
    app.use('/api/admin/products', (await import('../routes/admin/products.routes.js')).default);
    app.use(errorHandler);

    // Estado de la vista (informativo; el resultado debe ser el mismo en todos).
    const rows = await prisma.$queryRaw<Array<{ existe: boolean; anon: boolean | null; filtrada: boolean | null }>>`
      SELECT to_regclass('public.products_public') IS NOT NULL AS existe,
             CASE WHEN to_regclass('public.products_public') IS NULL THEN NULL ELSE has_table_privilege('anon', 'public.products_public', 'SELECT') END AS anon,
             CASE WHEN to_regclass('public.products_public') IS NULL THEN NULL ELSE pg_get_viewdef(to_regclass('public.products_public')) ILIKE '%WHERE%' END AS filtrada`;
    const v = rows[0]!;
    estado = !v.existe ? 'ELIMINADA' : !v.anon ? 'REVOCADA' : v.filtrada ? 'FILTRADA' : 'ORIGINAL';
    console.info(`[A18] estado de products_public durante esta ejecución: ${estado}`);

    const hash = await bcrypt.hash(PASSWORD, 4);
    const category = await prisma.category.create({ data: { nombre: `Cat ${run}`, slug: `cat-${run}` } });
    const img = ['https://imagenes.dorella.test/a.jpg'];
    ids.activo = (await prisma.product.create({ data: { sku: `A18-${run}-1`, nombre: `Activo ${run}`, precioBase: PRECIO_BASE, categoryId: category.id, stock: 10, imagenes: img, isActive: true, isFeatured: true } })).id;
    ids.inactivo = (await prisma.product.create({ data: { sku: `A18-${run}-2`, nombre: `Inactivo ${run}`, precioBase: PRECIO_BASE, categoryId: category.id, stock: 7, imagenes: img, isActive: false } })).id;
    ids.admin = (await prisma.user.create({ data: { email: `admin-a18-${run}@dorella.test`, nombre: 'Admin', apellido: 'A18', passwordHash: hash, role: 'admin' } })).id;
    await prisma.user.create({ data: { email: `mayorista-a18-${run}@dorella.test`, nombre: 'May', apellido: 'A18', passwordHash: hash, tier: 'por_mayor' } });
    adminToken = await login(`admin-a18-${run}@dorella.test`);
    mayoristaToken = await login(`mayorista-a18-${run}@dorella.test`);
  }, 90_000);

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const catalogo = (token?: string) => {
    const r = request(app).get('/api/products').query({ search: run, pageSize: 50 });
    return token ? r.set('Authorization', `Bearer ${token}`) : r;
  };

  it('catálogo público: lista el activo, oculta el inactivo y nunca muestra precio_base', async () => {
    const res = await catalogo();
    expect(res.status).toBe(200);
    const nombres = (res.body.data as Array<{ nombre: string }>).map((p) => p.nombre);
    expect(nombres).toContain(`Activo ${run}`);
    expect(nombres).not.toContain(`Inactivo ${run}`);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('precio_base');
    expect(text).not.toContain('precioBase');
  });

  it('precios: detal para anónimo (sin descuento) y 37,5 % menos para por_mayor, calculados en Express', async () => {
    const anon = (await catalogo()).body.data.find((p: { nombre: string }) => p.nombre === `Activo ${run}`);
    expect(anon.precio).toBe(PRECIO_BASE);
    const may = (await catalogo(mayoristaToken)).body.data.find((p: { nombre: string }) => p.nombre === `Activo ${run}`);
    expect(may.precio).toBe(Math.round(PRECIO_BASE * (1 - 0.375)));
  });

  it('ficha y destacados: el activo responde con su stock; el inactivo da 404', async () => {
    const ok = await request(app).get(`/api/products/${ids.activo}`);
    expect(ok.status).toBe(200);
    expect(ok.body.data.stock).toBe(10);
    expect((await request(app).get(`/api/products/${ids.inactivo}`)).status).toBe(404);
    const featured = await request(app).get('/api/products/featured');
    expect(featured.status).toBe(200);
    expect(JSON.stringify(featured.body)).not.toContain('precioBase');
  });

  it('categorías públicas responden', async () => {
    const res = await request(app).get('/api/categories');
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body.data)).toContain(`Cat ${run}`);
  });

  it('administración: lista con precioBase e inactivos, y un cliente sin rol no entra', async () => {
    const res = await request(app).get('/api/admin/products').query({ search: run, pageSize: 50 }).set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const byName = new Map((res.body.data as Array<{ nombre: string; precioBase: number | string | null; stock: number }>).map((p) => [p.nombre, p]));
    expect(byName.has(`Activo ${run}`)).toBe(true);
    expect(byName.has(`Inactivo ${run}`)).toBe(true);
    expect(Number(byName.get(`Activo ${run}`)!.precioBase)).toBe(PRECIO_BASE);
    const denied = await request(app).get('/api/admin/products').set('Authorization', `Bearer ${mayoristaToken}`);
    expect([401, 403]).toContain(denied.status);
  });

  it('inventario: ajustar el stock desde administración se refleja en el catálogo público', async () => {
    const patch = await request(app).patch(`/api/admin/products/${ids.activo}/stock`).set('Authorization', `Bearer ${adminToken}`).send({ stock: 4 });
    expect(patch.status).toBe(200);
    expect((await request(app).get(`/api/products/${ids.activo}`)).body.data.stock).toBe(4);
  });

  it('publicación: ocultar y volver a publicar desde administración se refleja en el catálogo', async () => {
    const hide = await request(app).patch(`/api/admin/products/${ids.activo}/visibility`).set('Authorization', `Bearer ${adminToken}`).send({ isActive: false });
    expect(hide.status).toBe(200);
    expect((await request(app).get(`/api/products/${ids.activo}`)).status).toBe(404);
    const show = await request(app).patch(`/api/admin/products/${ids.activo}/visibility`).set('Authorization', `Bearer ${adminToken}`).send({ isActive: true });
    expect(show.status).toBe(200);
    expect((await request(app).get(`/api/products/${ids.activo}`)).status).toBe(200);
  });
});
