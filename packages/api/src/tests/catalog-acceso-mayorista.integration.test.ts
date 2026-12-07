/**
 * Creación de catálogos personalizados: contratada para MAYORISTAS (por_mayor, gran_mayor) y administración; lo existente no se toca.
 * Criterios documentados en services/catalog-access.ts y docs/catalogos-autorizacion.md. BD local desechable.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { canOwnCatalogs } from '../services/catalog-access.js';

vi.mock('../services/storage.service.js', () => ({ uploadCatalogLogo: vi.fn(async (id: string) => `https://abcd.supabase.co/storage/v1/object/public/products/catalogs/${id}/logo.webp`) }));

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (TEST_DATABASE_URL && !['localhost', '127.0.0.1'].includes(new URL(TEST_DATABASE_URL).hostname)) throw new Error('TEST_DATABASE_URL debe apuntar a una BD local desechable');

describe('canOwnCatalogs (función pura)', () => {
  it('solo mayoristas (cliente por_mayor/gran_mayor) y admin', () => {
    expect(canOwnCatalogs({ role: 'cliente', tier: 'por_mayor' })).toBe(true);
    expect(canOwnCatalogs({ role: 'cliente', tier: 'gran_mayor' })).toBe(true);
    expect(canOwnCatalogs({ role: 'admin', tier: 'detal' })).toBe(true);
    expect(canOwnCatalogs({ role: 'cliente', tier: 'detal' })).toBe(false);
    expect(canOwnCatalogs({ role: 'cliente', tier: null })).toBe(false);
    for (const role of ['comercial', 'bodega']) for (const tier of ['detal', 'por_mayor', 'gran_mayor']) expect(canOwnCatalogs({ role, tier }), `${role}/${tier}`).toBe(false);
    expect(canOwnCatalogs(null)).toBe(false); expect(canOwnCatalogs(undefined)).toBe(false);
  });
});

describe.skipIf(!TEST_DATABASE_URL)('catálogos: creación solo para mayoristas', () => {
  let prisma: PrismaClient;
  let app: express.Express;
  const tag = randomUUID().slice(0, 8);
  const actors: Record<string, { id: string; role: string; tier: string }> = {};
  const as = (k: string) => (k === 'anon' ? {} : { 'x-actor': k });
  let productId = '';
  const body = (extra: Record<string, unknown> = {}) => ({ nombre: `Cat ${randomUUID().slice(0, 6)}`, configuracion: { negocio: 'Joyas', whatsapp: '3001234567', plantilla: 'clasico' }, productIds: [productId], ...extra });
  const create = (actor: string, extra: Record<string, unknown> = {}, path = '/api/catalogos') => request(app).post(path).set(as(actor)).send(body(extra));

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    ({ prisma } = await import('../config/db.js'));
    const catalogRoutes = (await import('../routes/catalog.routes.js')).default;
    const adminCatalogRoutes = (await import('../routes/admin/catalog.routes.js')).default;
    const { errorHandler } = await import('../middleware/errorHandler.js');
    for (const [key, role, tier] of [['mayor', 'cliente', 'por_mayor'], ['gran', 'cliente', 'gran_mayor'], ['detal', 'cliente', 'detal'], ['admin', 'admin', 'detal'], ['comercial', 'comercial', 'por_mayor'], ['bodega', 'bodega', 'gran_mayor']] as const) {
      const u = await prisma.user.create({ data: { email: `acc-${key}-${tag}@test.local`, nombre: key, apellido: 'T', passwordHash: 'x', role, tier }, select: { id: true } });
      actors[key] = { id: u.id, role, tier };
    }
    const cat = await prisma.category.create({ data: { nombre: 'c', slug: `acc-${tag}` } });
    productId = (await prisma.product.create({ data: { sku: `ACC-${tag}`, nombre: 'Prod', precioBase: 100_000, categoryId: cat.id, stock: 5 } })).id;
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => { const k = req.header('x-actor'); (req as any).user = k ? actors[k] : undefined; next(); });
    app.use('/api/admin/catalogos', adminCatalogRoutes);
    app.use('/api/catalogos', catalogRoutes);
    app.use(errorHandler);
  });
  afterAll(async () => { await prisma?.$disconnect(); });

  it('CREAR: mayoristas (por_mayor y gran_mayor) y admin sí; detal, comercial y bodega NO (403 CATALOG_ACCESS_RESTRICTED); sin sesión 401', async () => {
    for (const who of ['mayor', 'gran', 'admin']) expect((await create(who)).status, who).toBe(201);
    for (const who of ['detal', 'comercial', 'bodega']) {
      const r = await create(who); expect(r.status, who).toBe(403); expect(r.body.error.code).toBe('CATALOG_ACCESS_RESTRICTED');
    }
    expect(await prisma.catalogo.count({ where: { userId: { in: [actors.detal.id, actors.comercial.id, actors.bodega.id] } } })).toBe(0);
    expect((await create('anon')).status).toBe(401);
  });

  it('lo EXISTENTE no se toca: un detal con un catálogo previo (creado antes de la regla) lo sigue viendo, gestionando y compartiendo; no puede crear otro', async () => {
    const legacy = await prisma.catalogo.create({ data: { userId: actors.detal.id, nombre: `Legado ${tag}`, slug: `legado-${tag}`, configuracion: { negocio: 'Legado', whatsapp: '573001234567', plantilla: 'clasico', color_principal: '#5B0E16', color_secundario: '#C9A84C', mostrar_precios: true } } });
    await prisma.catalogoProducto.create({ data: { catalogoId: legacy.id, productId, orden: 0 } });
    expect((await request(app).get(`/api/catalogos/p/${legacy.slug}`)).status).toBe(200);                       // enlace público intacto
    const mine = await request(app).get('/api/catalogos').set(as('detal'));
    expect(mine.status).toBe(200); expect(mine.body.data.map((c: any) => c.id)).toEqual([legacy.id]);
    expect((await request(app).get(`/api/catalogos/${legacy.id}`).set(as('detal'))).status).toBe(200);
    expect((await request(app).put(`/api/catalogos/${legacy.id}`).set(as('detal')).send({ nombre: `Legado editado ${tag}` })).status).toBe(200);
    expect((await request(app).post(`/api/catalogos/${legacy.id}/toggle`).set(as('detal'))).status).toBe(200);
    expect((await request(app).post(`/api/catalogos/${legacy.id}/toggle`).set(as('detal'))).status).toBe(200);
    expect((await create('detal')).status).toBe(403);                                                          // …pero no crea nuevos
    expect((await request(app).delete(`/api/catalogos/${legacy.id}`).set(as('detal'))).status).toBe(200);
  });

  it('nadie opera sobre catálogos AJENOS (404), ni siquiera un mayorista sobre el de otro', async () => {
    const c = (await create('mayor')).body.data;
    for (const who of ['detal', 'gran']) {
      for (const [method, path] of [['get', `/api/catalogos/${c.id}`], ['put', `/api/catalogos/${c.id}`], ['post', `/api/catalogos/${c.id}/toggle`], ['delete', `/api/catalogos/${c.id}`], ['get', `/api/catalogos/${c.id}/reglas`], ['post', `/api/catalogos/${c.id}/productos`]] as const) {
        expect((await (request(app) as any)[method](path).set(as(who)).send({ productos: [{ productId }], nombre: 'x' })).status, `${who} ${method} ${path}`).toBe(404);
      }
    }
  });

  it('la administración conserva sus permisos: crea a nombre de un mayorista, pero no de un detal ni de personal', async () => {
    const ok = await create('admin', { ownerId: actors.mayor.id }, '/api/admin/catalogos');
    expect(ok.status).toBe(201);
    expect((await prisma.catalogo.findUniqueOrThrow({ where: { id: ok.body.data.id } })).userId).toBe(actors.mayor.id);
    for (const owner of ['detal', 'comercial', 'bodega']) {
      const r = await create('admin', { ownerId: actors[owner].id }, '/api/admin/catalogos');
      expect(r.status, owner).toBe(400); expect(r.body.error.code).toBe('OWNER_NOT_ELIGIBLE');
    }
    expect((await request(app).get('/api/admin/catalogos').set(as('admin'))).status).toBe(200);
    for (const who of ['mayor', 'gran', 'detal', 'comercial', 'bodega']) expect((await request(app).get('/api/admin/catalogos').set(as(who))).status, who).toBe(403);
  });

  it('el nivel se lee de la BASE: bajar de nivel quita el derecho a CREAR (aunque el token diga otra cosa) sin tocar lo ya creado; subir lo concede al instante', async () => {
    const c = (await create('gran')).body.data;
    await prisma.user.update({ where: { id: actors.gran.id }, data: { tier: 'detal' } });
    try {
      expect((await create('gran')).status).toBe(403);                                       // el «token» (actors.gran) aún dice gran_mayor
      expect((await request(app).get(`/api/catalogos/p/${c.slug}`)).status).toBe(200);       // lo existente sigue público…
      expect((await request(app).get(`/api/catalogos/${c.id}`).set(as('gran'))).status).toBe(200); // …y gestionable
    } finally { await prisma.user.update({ where: { id: actors.gran.id }, data: { tier: 'gran_mayor' } }); }
    expect((await create('gran')).status).toBe(201);
    expect((await create('detal')).status).toBe(403);
    await prisma.user.update({ where: { id: actors.detal.id }, data: { tier: 'por_mayor' } });
    try { expect((await create('detal')).status).toBe(201); } finally { await prisma.user.update({ where: { id: actors.detal.id }, data: { tier: 'detal' } }); }
    await prisma.user.update({ where: { id: actors.mayor.id }, data: { isActive: false } });
    try { expect((await create('mayor')).status).toBe(403); } finally { await prisma.user.update({ where: { id: actors.mayor.id }, data: { isActive: true } }); }
  });
});
