/**
 * Catálogos personalizados contra Postgres local desechable (TEST_DATABASE_URL, solo host local).
 * Monta los routers reales (público, propietario y administración) con usuario simulado.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';

vi.mock('../services/storage.service.js', () => ({
  uploadCatalogLogo: vi.fn(async (id: string) => `https://abcd.supabase.co/storage/v1/object/public/products/catalogs/${id}/logo.webp`),
}));

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (TEST_DATABASE_URL && !['localhost', '127.0.0.1'].includes(new URL(TEST_DATABASE_URL).hostname)) {
  throw new Error('TEST_DATABASE_URL debe apuntar a una BD local desechable');
}

describe.skipIf(!TEST_DATABASE_URL)('Catálogos personalizados', () => {
  let prisma: PrismaClient;
  let app: express.Express;
  const tag = randomUUID().slice(0, 8);
  const actors: Record<string, { id: string; role: string; tier: string }> = {};
  const P: Record<string, string> = {}; // productos
  const K: Record<string, string> = {}; // categorías
  const as = (k: string) => (k === 'anon' ? {} : { 'x-actor': k });
  const WA = '3001234567';

  const baseConfig = { negocio: 'Joyas Ana', whatsapp: WA, plantilla: 'clasico' as const };
  const create = (actor: string, extra: Record<string, unknown> = {}, path = '/api/catalogos') =>
    request(app).post(path).set(as(actor)).send({ nombre: `Cat ${randomUUID().slice(0, 6)}`, configuracion: baseConfig, productIds: [P.anillo, P.cadena], ...extra });
  const pub = (slug: string) => request(app).get(`/api/catalogos/p/${slug}`);
  const precioPublico = async (slug: string, productId: string) => (await pub(slug)).body.data.productos.find((p: any) => p.id === productId)?.precio;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    ({ prisma } = await import('../config/db.js'));
    const catalogRoutes = (await import('../routes/catalog.routes.js')).default;
    const adminCatalogRoutes = (await import('../routes/admin/catalog.routes.js')).default;

    for (const [key, role, tier] of [['ana', 'cliente', 'por_mayor'], ['beto', 'cliente', 'gran_mayor'], ['admin', 'admin', 'detal'], ['comercial', 'comercial', 'detal']] as const) {
      const u = await prisma.user.create({ data: { email: `${key}-${tag}@test.local`, nombre: key, apellido: 'T', passwordHash: 'x', role, tier }, select: { id: true } });
      actors[key] = { id: u.id, role, tier };
    }
    for (const [key, slug] of [['aretes', `aretes-${tag}`], ['anillos', `anillos-${tag}`]] as const) K[key] = (await prisma.category.create({ data: { nombre: key, slug } })).id;
    const mk = async (key: string, cat: string, precioBase: number, extra: Record<string, unknown> = {}) => {
      P[key] = (await prisma.product.create({ data: { sku: `CT-${tag}-${key}`, nombre: `Prod ${key}`, descripcion: `Desc ${key}`, precioBase, categoryId: K[cat], stock: 7, imagenes: [`https://abcd.supabase.co/img/${key}.webp`], ...extra } })).id;
    };
    await mk('anillo', 'anillos', 100_000);
    await mk('cadena', 'anillos', 60_000);
    await mk('arete', 'aretes', 40_000);
    await mk('inactivo', 'aretes', 30_000, { isActive: false });

    app = express();
    app.use(express.json());
    app.use((req, _res, next) => { const k = req.header('x-actor'); (req as any).user = k ? actors[k] : undefined; next(); });
    app.use('/api/admin/catalogos', adminCatalogRoutes);
    app.use('/api/catalogos', catalogRoutes);
    app.use((await import('../middleware/errorHandler.js')).errorHandler);
  });

  afterAll(async () => { await prisma?.$disconnect(); });

  describe('creación y validaciones', () => {
    it('crea para el propietario, normaliza WhatsApp y aplica valores por defecto', async () => {
      const res = await create('ana');
      expect(res.status).toBe(201);
      const row = await prisma.catalogo.findUniqueOrThrow({ where: { id: res.body.data.id } });
      expect(row.userId).toBe(actors.ana.id);
      expect(row.activo).toBe(true);
      expect(row.configuracion).toMatchObject({ whatsapp: `57${WA}`, plantilla: 'clasico', color_principal: '#5B0E16', color_secundario: '#C9A84C', mostrar_precios: true });
      expect(res.body.data._count.productos).toBe(2);
    });

    it('rechaza WhatsApp inválido o ausente, plantilla desconocida, color inválido y logo externo', async () => {
      for (const configuracion of [
        { ...baseConfig, whatsapp: '12' }, { negocio: 'X' }, { ...baseConfig, plantilla: 'barroca' },
        { ...baseConfig, color_principal: 'rojo' },
      ]) expect((await create('ana', { configuracion })).status, JSON.stringify(configuracion)).toBe(400);
      const c = (await create('ana')).body.data.id;
      for (const logo_url of ['https://evil.example.com/x.png', 'http://abcd.supabase.co/x.png', 'javascript:alert(1)', 'https://otro-proyecto.supabase.co/storage/v1/object/public/products/x.png']) {
        expect((await request(app).put(`/api/catalogos/${c}`).set(as('ana')).send({ configuracion: { logo_url } })).status, logo_url).toBe(400);
      }
    });

    it('rechaza productos inexistentes o inactivos sin crear nada', async () => {
      const before = await prisma.catalogo.count();
      expect((await create('ana', { productIds: [randomUUID()] })).status).toBe(400);
      expect((await create('ana', { productIds: [P.inactivo] })).status).toBe(400);
      expect(await prisma.catalogo.count()).toBe(before);
    });

    it('solo administración puede asignar un propietario distinto', async () => {
      expect((await create('ana', { ownerId: actors.beto.id })).status).toBe(403);
      const res = await create('admin', { ownerId: actors.beto.id }, '/api/admin/catalogos');
      expect(res.status).toBe(201);
      expect((await prisma.catalogo.findUniqueOrThrow({ where: { id: res.body.data.id } })).userId).toBe(actors.beto.id);
      expect((await create('admin', { ownerId: randomUUID() }, '/api/admin/catalogos')).status).toBe(400);
    });

    it('actualiza nombre, colores, plantilla y WhatsApp; acepta el logo del almacenamiento propio', async () => {
      const id = (await create('ana')).body.data.id;
      const res = await request(app).put(`/api/catalogos/${id}`).set(as('ana')).send({ nombre: 'Nuevo', configuracion: { color_principal: '#112233', plantilla: 'editorial', whatsapp: '(300) 765-4321' } });
      expect(res.status).toBe(200);
      expect(res.body.data.nombre).toBe('Nuevo');
      expect(res.body.data.configuracion).toMatchObject({ color_principal: '#112233', plantilla: 'editorial', whatsapp: '573007654321', negocio: 'Joyas Ana' });
      expect(res.body.data).not.toHaveProperty('deactivatedBy');
      expect((await request(app).put(`/api/catalogos/${id}`).set(as('ana')).send({ configuracion: { logo_url: null } })).status).toBe(200);
    });
  });

  describe('permisos y aislamiento entre propietarios', () => {
    let a: string;
    beforeAll(async () => { a = (await create('ana')).body.data.id; });

    it('otro propietario recibe 404 en TODAS las operaciones sobre un catálogo ajeno, sin modificarlo', async () => {
      const before = JSON.stringify(await prisma.catalogo.findUniqueOrThrow({ where: { id: a }, include: { productos: true, reglasPrecio: true } }));
      const calls: Array<[string, string, unknown?]> = [
        ['get', `/api/catalogos/${a}`], ['put', `/api/catalogos/${a}`, { nombre: 'Robado' }], ['delete', `/api/catalogos/${a}`],
        ['post', `/api/catalogos/${a}/toggle`], ['post', `/api/catalogos/${a}/productos/todos`], ['post', `/api/catalogos/${a}/productos`, { productos: [{ productId: P.arete }] }],
        ['delete', `/api/catalogos/${a}/productos/${P.anillo}`], ['patch', `/api/catalogos/${a}/productos/${P.anillo}/visibilidad`, { visible: false }],
        ['patch', `/api/catalogos/${a}/productos/orden`, { orden: [{ productId: P.anillo, orden: 9 }] }],
        ['get', `/api/catalogos/${a}/reglas`], ['put', `/api/catalogos/${a}/reglas`, { reglas: [{ alcance: 'catalogo', tipo: 'porcentaje', valor: 50 }] }],
      ];
      for (const [method, path, body] of calls) {
        const res = await (request(app) as any)[method](path).set(as('beto')).send(body);
        expect(res.status, `${method} ${path}`).toBe(404);
      }
      expect((await request(app).post(`/api/catalogos/${a}/logo`).set(as('beto')).attach('file', Buffer.from('x'), { filename: 'l.png', contentType: 'image/png' })).status).toBe(404);
      expect(JSON.stringify(await prisma.catalogo.findUniqueOrThrow({ where: { id: a }, include: { productos: true, reglasPrecio: true } }))).toBe(before);
    });

    it('el listado del propietario solo trae los suyos; el de administración, todos con propietario', async () => {
      const mine = await request(app).get('/api/catalogos').set(as('beto'));
      expect(mine.body.data.every((c: any) => c.userId === actors.beto.id)).toBe(true);
      const adminAll = await request(app).get('/api/admin/catalogos').set(as('admin'));
      expect(adminAll.status).toBe(200);
      const owners = new Set(adminAll.body.data.map((c: any) => c.userId));
      expect(owners.has(actors.ana.id) && owners.has(actors.beto.id)).toBe(true);
      expect(adminAll.body.data[0].user).toHaveProperty('email');
      // la ruta de propietario no amplía el alcance ni siquiera para un admin (con al menos un catálogo propio)
      await create('admin');
      const adminOwn = await request(app).get('/api/catalogos').set(as('admin'));
      expect(adminOwn.body.data.length).toBeGreaterThan(0);
      expect(adminOwn.body.data.every((c: any) => c.userId === actors.admin.id)).toBe(true);
    });

    it('administración puede ver y editar cualquier catálogo; clientes y otros roles no entran a /api/admin', async () => {
      expect((await request(app).get(`/api/admin/catalogos/${a}`).set(as('admin'))).status).toBe(200);
      expect((await request(app).put(`/api/admin/catalogos/${a}`).set(as('admin')).send({ nombre: 'Editado por admin' })).status).toBe(200);
      for (const actor of ['ana', 'beto', 'comercial']) expect((await request(app).get('/api/admin/catalogos').set(as(actor))).status, actor).toBe(403);
      expect((await request(app).get('/api/admin/catalogos')).status).toBe(401);
      expect((await request(app).get('/api/catalogos')).status).toBe(401);
    });

    it('identificadores mal formados dan 404, nunca 500', async () => {
      for (const path of ['/api/catalogos/no-es-uuid', `/api/catalogos/${a}/productos/xyz/visibilidad`, '/api/catalogos/1; drop table/reglas']) {
        const res = await request(app).get(path).set(as('ana'));
        expect(res.status, path).toBe(404);
      }
    });
  });

  describe('productos del catálogo y visibilidad', () => {
    it('agregar es idempotente, rechaza inactivos y ocultar/quitar se refleja en la vista pública', async () => {
      const c = (await create('ana', { productIds: [P.anillo] })).body.data;
      const slug = c.slug;
      const add = await request(app).post(`/api/catalogos/${c.id}/productos`).set(as('ana')).send({ productos: [{ productId: P.cadena }, { productId: P.anillo }] });
      expect(add.status).toBe(201);
      expect(add.body.data).toHaveLength(1);
      expect((await request(app).post(`/api/catalogos/${c.id}/productos`).set(as('ana')).send({ productos: [{ productId: P.inactivo }] })).status).toBe(400);
      expect((await pub(slug)).body.data.productos.map((p: any) => p.id).sort()).toEqual([P.anillo, P.cadena].sort());

      expect((await request(app).patch(`/api/catalogos/${c.id}/productos/${P.cadena}/visibilidad`).set(as('ana')).send({ visible: false })).status).toBe(200);
      expect((await pub(slug)).body.data.productos.map((p: any) => p.id)).toEqual([P.anillo]);
      // sigue visible para su dueño en el editor, marcado como oculto
      const editor = await request(app).get(`/api/catalogos/${c.id}`).set(as('ana'));
      expect(editor.body.data.productos.find((p: any) => p.productId === P.cadena).visible).toBe(false);
      expect((await request(app).patch(`/api/catalogos/${c.id}/productos/${P.arete}/visibilidad`).set(as('ana')).send({ visible: false })).status).toBe(404);

      await request(app).patch(`/api/catalogos/${c.id}/productos/${P.cadena}/visibilidad`).set(as('ana')).send({ visible: true });
      expect((await pub(slug)).body.data.productos).toHaveLength(2);
      await request(app).delete(`/api/catalogos/${c.id}/productos/${P.cadena}`).set(as('ana'));
      expect((await pub(slug)).body.data.productos).toHaveLength(1);
    });

    it('un producto desactivado después sale de la vista pública sin tocar el catálogo', async () => {
      const p = (await prisma.product.create({ data: { sku: `CT-${tag}-tmp`, nombre: 'Temporal', precioBase: 10_000, categoryId: K.aretes } })).id;
      const c = (await create('ana', { productIds: [p, P.anillo] })).body.data;
      expect((await pub(c.slug)).body.data.productos).toHaveLength(2);
      await prisma.product.update({ where: { id: p }, data: { isActive: false } });
      expect((await pub(c.slug)).body.data.productos.map((x: any) => x.id)).toEqual([P.anillo]);
      expect((await request(app).get(`/api/catalogos/p/${c.slug}/productos/${p}`)).status).toBe(404);
    });
  });

  describe('vista pública: enlaces válidos, inválidos, inactivos y manipulación de URL', () => {
    it('catálogo publicado se ve sin sesión con lista blanca de datos', async () => {
      const c = (await create('ana')).body.data;
      const res = await pub(c.slug);
      expect(res.status).toBe(200);
      const text = JSON.stringify(res.body);
      for (const forbidden of ['precioBase', 'precio_base', 'sku', 'stock', 'userId', 'reglas', 'deactivated', actors.ana.id, `CT-${tag}`]) expect(text, forbidden).not.toContain(forbidden);
      expect(res.body.data.configuracion).toMatchObject({ negocio: 'Joyas Ana', plantilla: 'clasico', whatsapp: `57${WA}` });
      expect(res.body.data.productos[0]).toHaveProperty('descripcion');
    });

    it('slug inexistente, malformado, catálogo inactivo y propietario desactivado: mismo 404', async () => {
      const c = (await create('beto')).body.data;
      const notFound = (await pub('no-existe-xyz')).body;
      expect((await pub('NO VALIDO')).status).toBe(404);
      expect((await pub("a'b")).status).toBe(404);
      expect(await pub(c.slug).then((r) => r.status)).toBe(200);

      await request(app).post(`/api/catalogos/${c.id}/toggle`).set(as('beto'));
      const inactive = await pub(c.slug);
      expect(inactive.status).toBe(404);
      expect(inactive.body).toEqual(notFound);
      await request(app).post(`/api/catalogos/${c.id}/toggle`).set(as('beto'));
      expect((await pub(c.slug)).status).toBe(200);

      await prisma.user.update({ where: { id: actors.beto.id }, data: { isActive: false } });
      expect((await pub(c.slug)).status).toBe(404);
      await prisma.user.update({ where: { id: actors.beto.id }, data: { isActive: true } });
    });

    it('ficha de producto: solo si está en ESE catálogo, visible y activo; si no, 404 idéntico', async () => {
      const c1 = (await create('ana', { productIds: [P.anillo, P.cadena] })).body.data;
      const c2 = (await create('beto', { productIds: [P.arete] })).body.data;
      const ok = await request(app).get(`/api/catalogos/p/${c1.slug}/productos/${P.anillo}`);
      expect(ok.status).toBe(200);
      expect(ok.body.data.producto).toMatchObject({ id: P.anillo, nombre: 'Prod anillo', descripcion: 'Desc anillo' });
      expect(JSON.stringify(ok.body)).not.toMatch(/precioBase|sku|stock/);

      await request(app).patch(`/api/catalogos/${c1.id}/productos/${P.cadena}/visibilidad`).set(as('ana')).send({ visible: false });
      const misses = [
        `/api/catalogos/p/${c1.slug}/productos/${P.arete}`,      // producto de otro catálogo
        `/api/catalogos/p/${c1.slug}/productos/${P.cadena}`,     // oculto
        `/api/catalogos/p/${c1.slug}/productos/${P.inactivo}`,   // inactivo, nunca incluido
        `/api/catalogos/p/${c1.slug}/productos/${randomUUID()}`, // inexistente
        `/api/catalogos/p/${c1.slug}/productos/abc`,             // malformado
        `/api/catalogos/p/${c2.slug}/productos/${P.anillo}`,     // cruzado entre catálogos
        `/api/catalogos/p/no-existe/productos/${P.anillo}`,
      ];
      const bodies = new Set<string>();
      for (const path of misses) { const r = await request(app).get(path); expect(r.status, path).toBe(404); bodies.add(JSON.stringify(r.body)); }
      expect(bodies.size).toBe(1);
    });

    it('mostrar_precios=false oculta todo precio (null) y no revela reglas', async () => {
      const c = (await create('ana', { configuracion: { ...baseConfig, mostrar_precios: false } })).body.data;
      await request(app).put(`/api/catalogos/${c.id}/reglas`).set(as('ana')).send({ reglas: [{ alcance: 'catalogo', tipo: 'porcentaje', valor: 30 }] });
      const res = await pub(c.slug);
      expect(res.body.data.productos.every((p: any) => p.precio === null)).toBe(true);
      expect(res.body.data.configuracion.mostrar_precios).toBe(false);
    });
  });

  describe('administración: desactivar/reactivar', () => {
    it('el propietario puede desactivar y reactivar el suyo; si lo desactiva administración, no puede reactivarlo', async () => {
      const c = (await create('ana')).body.data;
      expect((await request(app).post(`/api/catalogos/${c.id}/toggle`).set(as('ana'))).body.data.activo).toBe(false);
      expect((await request(app).post(`/api/catalogos/${c.id}/toggle`).set(as('ana'))).body.data.activo).toBe(true);

      expect((await request(app).post(`/api/admin/catalogos/${c.id}/toggle`).set(as('admin'))).body.data.activo).toBe(false);
      expect((await pub(c.slug)).status).toBe(404);
      const blocked = await request(app).post(`/api/catalogos/${c.id}/toggle`).set(as('ana'));
      expect(blocked.status).toBe(403);
      expect(blocked.body.error.code).toBe('CATALOG_LOCKED');
      expect((await request(app).get(`/api/catalogos/${c.id}`).set(as('ana'))).body.data.bloqueadoPorAdmin).toBe(true);
      expect((await pub(c.slug)).status).toBe(404);

      expect((await request(app).post(`/api/admin/catalogos/${c.id}/toggle`).set(as('admin'))).body.data.activo).toBe(true);
      expect((await pub(c.slug)).status).toBe(200);
    });

    it('eliminar borra el catálogo y sus reglas en cascada; los productos y precios originales no cambian', async () => {
      const c = (await create('ana')).body.data;
      await request(app).put(`/api/catalogos/${c.id}/reglas`).set(as('ana')).send({ reglas: [{ alcance: 'catalogo', tipo: 'porcentaje', valor: 10 }] });
      expect(await prisma.catalogoPrecioRegla.count({ where: { catalogoId: c.id } })).toBe(1);
      expect((await request(app).delete(`/api/catalogos/${c.id}`).set(as('ana'))).status).toBe(200);
      expect(await prisma.catalogoPrecioRegla.count({ where: { catalogoId: c.id } })).toBe(0);
      expect(await prisma.product.count({ where: { id: { in: [P.anillo, P.cadena] } } })).toBe(2);
      expect((await pub(c.slug)).status).toBe(404);
    });
  });

  describe('precios: reglas, precedencia y originales intactos', () => {
    const rulesPut = (id: string, reglas: unknown[], actor = 'ana') => request(app).put(`/api/catalogos/${id}/reglas`).set(as(actor)).send({ reglas });
    const bases = async () => (await prisma.product.findMany({ where: { id: { in: Object.values(P) } }, select: { id: true, precioBase: true }, orderBy: { id: 'asc' } })).map((p) => `${p.id}:${p.precioBase}`);

    it('sin reglas: precio base (detal) y precedencia producto > categoría > catálogo, calculado en el servidor', async () => {
      const originalBases = await bases();
      const c = (await create('ana', { productIds: [P.anillo, P.cadena, P.arete] })).body.data;
      expect(await precioPublico(c.slug, P.anillo)).toBe(100_000);

      await rulesPut(c.id, [{ alcance: 'catalogo', tipo: 'porcentaje', valor: 10 }]);
      expect(await precioPublico(c.slug, P.anillo)).toBe(110_000);
      expect(await precioPublico(c.slug, P.arete)).toBe(44_000);

      await rulesPut(c.id, [{ alcance: 'catalogo', tipo: 'porcentaje', valor: 10 }, { alcance: 'categoria', refId: K.anillos, tipo: 'porcentaje', valor: -20 }]);
      expect(await precioPublico(c.slug, P.anillo)).toBe(80_000);   // categoría gana a catálogo
      expect(await precioPublico(c.slug, P.cadena)).toBe(48_000);
      expect(await precioPublico(c.slug, P.arete)).toBe(44_000);    // otra categoría: catálogo

      const res = await rulesPut(c.id, [{ alcance: 'catalogo', tipo: 'porcentaje', valor: 10 }, { alcance: 'categoria', refId: K.anillos, tipo: 'porcentaje', valor: -20 }, { alcance: 'producto', refId: P.anillo, tipo: 'fijo', valor: 95_500 }]);
      expect(res.status).toBe(200);
      expect(await precioPublico(c.slug, P.anillo)).toBe(95_500);   // producto gana a todo
      expect(await precioPublico(c.slug, P.cadena)).toBe(48_000);

      const editor = (await request(app).get(`/api/catalogos/${c.id}`).set(as('ana'))).body.data;
      expect(editor.productos.find((p: any) => p.productId === P.anillo)).toMatchObject({ precioDetal: 100_000, precioCatalogo: 95_500, origenPrecio: 'producto' });
      expect(editor.productos.find((p: any) => p.productId === P.cadena)).toMatchObject({ origenPrecio: 'categoria' });

      expect(await bases()).toEqual(originalBases); // los precios originales no se tocan
    });

    it('el nivel del propietario no altera el precio público (siempre base detal + reglas)', async () => {
      const a = (await create('ana', { productIds: [P.anillo] })).body.data; // Ana es por_mayor
      const b = (await create('beto', { productIds: [P.anillo] })).body.data; // Beto es gran mayorista y Ana por mayor
      expect(await precioPublico(a.slug, P.anillo)).toBe(100_000);
      expect(await precioPublico(b.slug, P.anillo)).toBe(100_000);
    });

    it('valida reglas: duplicadas, producto fuera del catálogo, categoría inexistente, porcentaje y valor fuera de rango', async () => {
      const c = (await create('ana', { productIds: [P.anillo] })).body.data;
      await rulesPut(c.id, [{ alcance: 'catalogo', tipo: 'porcentaje', valor: 5 }]);
      const invalid: Array<[unknown[], number]> = [
        [[{ alcance: 'catalogo', tipo: 'porcentaje', valor: 5 }, { alcance: 'catalogo', tipo: 'fijo', valor: 9000 }], 400],
        [[{ alcance: 'producto', refId: P.arete, tipo: 'fijo', valor: 9000 }], 400],
        [[{ alcance: 'categoria', refId: randomUUID(), tipo: 'fijo', valor: 9000 }], 400],
        [[{ alcance: 'catalogo', tipo: 'porcentaje', valor: -100 }], 400],
        [[{ alcance: 'catalogo', tipo: 'porcentaje', valor: 5000 }], 400],
        [[{ alcance: 'catalogo', tipo: 'fijo', valor: 0 }], 400],
        [[{ alcance: 'catalogo', tipo: 'fijo', valor: -5 }], 400],
        [[{ alcance: 'producto', tipo: 'fijo', valor: 100 }], 400],
        [[{ alcance: 'catalogo', tipo: 'fijo', valor: 1.234 }], 400],
        [[{ alcance: 'global', tipo: 'fijo', valor: 10 }], 400],
        [[{ alcance: 'catalogo', tipo: 'porcentaje', valor: 'mucho' }], 400],
      ];
      for (const [reglas, status] of invalid) expect((await rulesPut(c.id, reglas)).status, JSON.stringify(reglas)).toBe(status);
      // tras los rechazos la regla válida anterior sigue vigente (transacción: todo o nada)
      expect(await precioPublico(c.slug, P.anillo)).toBe(105_000);
    });

    it('quitar un producto elimina su regla de producto; las demás reglas siguen', async () => {
      const c = (await create('ana', { productIds: [P.anillo, P.cadena] })).body.data;
      await rulesPut(c.id, [{ alcance: 'producto', refId: P.anillo, tipo: 'fijo', valor: 70_000 }, { alcance: 'catalogo', tipo: 'porcentaje', valor: 10 }]);
      await request(app).delete(`/api/catalogos/${c.id}/productos/${P.anillo}`).set(as('ana'));
      const rules = (await request(app).get(`/api/catalogos/${c.id}/reglas`).set(as('ana'))).body.data;
      expect(rules).toHaveLength(1);
      expect(rules[0].alcance).toBe('catalogo');
    });

    it('COMPATIBILIDAD con la API anterior: forma de la respuesta pública y reglas de precio de un catálogo existente', async () => {
      // La web publicada (etapa A) lee: id, nombre, configuracion{negocio,logo_url,color_principal,mostrar_precios}, productos[{id,nombre,descripcion,imagen,material,precio}].
      const mk = async (suffix: string, config: Record<string, unknown>, fijo?: number) => {
        const slug = `compat-${suffix}-${tag}`;
        const c = await prisma.catalogo.create({ data: { userId: actors.ana.id, nombre: `Compat ${suffix}`, slug, configuracion: config as object } });
        await prisma.catalogoProducto.create({ data: { catalogoId: c.id, productId: P.anillo, precioPersonalizado: fijo ?? null, orden: 0 } });
        return { slug, id: c.id };
      };
      const base = { negocio: 'Tienda', logo_url: null, color_principal: '#1A1A1A' };
      const detalMode = await mk('detal', { ...base, mostrar_precios: true, modo_precios: 'detal' }, 12_345);   // valor fijo guardado pero modo detal: se IGNORA (como la API anterior)
      const sinPrecios = await mk('oculto', { ...base, mostrar_precios: false, modo_precios: 'personalizado' }, 12_345); // precios ocultos: null
      const sinModo = await mk('sinmodo', { ...base, mostrar_precios: true });                                  // sin modo_precios: precio detal
      const res = await pub(detalMode.slug);
      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(detalMode.id);
      expect(Object.keys(res.body.data)).toEqual(expect.arrayContaining(['id', 'nombre', 'configuracion', 'productos']));
      expect(Object.keys(res.body.data.productos[0])).toEqual(expect.arrayContaining(['id', 'nombre', 'descripcion', 'imagen', 'material', 'precio']));
      expect(res.body.data.configuracion).toMatchObject({ negocio: 'Tienda', logo_url: null, color_principal: '#1A1A1A', mostrar_precios: true });
      expect(await precioPublico(detalMode.slug, P.anillo)).toBe(100_000);
      expect(await precioPublico(sinPrecios.slug, P.anillo)).toBeNull();
      expect(await precioPublico(sinModo.slug, P.anillo)).toBe(100_000);
      expect(JSON.stringify(res.body)).not.toMatch(/precio_?base|precioBase|descuento/i);
    });

    it('catálogo ANTIGUO (sin claves nuevas, modo personalizado + valor fijo por producto) se ve idéntico', async () => {
      const slug = `legacy-${tag}`;
      const legacy = await prisma.catalogo.create({
        data: { userId: actors.ana.id, nombre: 'Antiguo', slug, configuracion: { negocio: 'Tienda Vieja', logo_url: null, color_principal: '#1A1A1A', mostrar_precios: true, modo_precios: 'personalizado' } },
      });
      await prisma.catalogoProducto.createMany({ data: [
        { catalogoId: legacy.id, productId: P.anillo, precioPersonalizado: 88_000, orden: 0 },
        { catalogoId: legacy.id, productId: P.cadena, orden: 1 },
      ] });
      const res = await pub(slug);
      expect(res.status).toBe(200);
      expect(await precioPublico(slug, P.anillo)).toBe(88_000);  // valor fijo heredado
      expect(await precioPublico(slug, P.cadena)).toBe(60_000);  // detal
      expect(res.body.data.configuracion).toMatchObject({ plantilla: 'clasico', color_principal: '#1A1A1A', whatsapp: null });

      // el editor lo muestra como regla heredada y NO escribe campos antiguos al leer
      const rules = (await request(app).get(`/api/catalogos/${legacy.id}/reglas`).set(as('ana'))).body.data;
      expect(rules).toEqual([expect.objectContaining({ alcance: 'producto', refId: P.anillo, tipo: 'fijo', valor: 88_000, heredada: true })]);
      expect((await prisma.catalogoProducto.findFirstOrThrow({ where: { catalogoId: legacy.id, productId: P.anillo } })).precioPersonalizado).not.toBeNull();

      // al guardar reglas se convierte: el valor viejo pasa a regla explícita y el campo antiguo se limpia
      const saved = await rulesPut(legacy.id, [{ alcance: 'producto', refId: P.anillo, tipo: 'fijo', valor: 88_000 }, { alcance: 'catalogo', tipo: 'porcentaje', valor: 5 }]);
      expect(saved.status).toBe(200);
      expect((await prisma.catalogoProducto.findFirstOrThrow({ where: { catalogoId: legacy.id, productId: P.anillo } })).precioPersonalizado).toBeNull();
      expect(await precioPublico(slug, P.anillo)).toBe(88_000);
      expect(await precioPublico(slug, P.cadena)).toBe(63_000);
    });
  });

  describe('correcciones de la revisión independiente', () => {
    it('subida de logo con multipart truncado o mal formado responde 400 y el proceso sigue vivo', async () => {
      const id = (await create('ana')).body.data.id;
      const truncated = '--XX\r\nContent-Disposition: form-data; name="file"; filename="l.png"\r\nContent-Type: image/png\r\n\r\nabc';
      const res = await request(app).post(`/api/catalogos/${id}/logo`).set(as('ana')).set('Content-Type', 'multipart/form-data; boundary=XX').send(truncated);
      expect(res.status).toBe(400);
      expect((await request(app).get(`/api/catalogos/${id}`).set(as('ana'))).status).toBe(200); // sigue respondiendo
    });

    it('un multipart truncado con archivo NO provoca ninguna excepción no capturada (tumbaría el proceso de la API)', async () => {
      const id = (await create('ana')).body.data.id;
      const uncaught: Error[] = [];
      const probe = (e: Error) => { uncaught.push(e); };
      process.on('uncaughtException', probe);
      try {
        const truncated = '--XX\r\nContent-Disposition: form-data; name="file"; filename="l.png"\r\nContent-Type: image/png\r\n\r\nabc';
        const res = await request(app).post(`/api/catalogos/${id}/logo`).set(as('ana')).set('Content-Type', 'multipart/form-data; boundary=XX').send(truncated);
        expect(res.status).toBe(400);
        await new Promise((resolve) => setTimeout(resolve, 100)); // el error del flujo del archivo llega de forma asíncrona
      } finally {
        process.off('uncaughtException', probe);
      }
      expect(uncaught.map((e) => e.message)).toEqual([]);
    });

    it('el propietario no puede evadir un bloqueo de administración borrando, ni reutilizar el enlace', async () => {
      const c = (await create('ana')).body.data;
      // el propietario ya lo había desactivado y luego administración lo bloquea
      await request(app).post(`/api/catalogos/${c.id}/toggle`).set(as('ana'));
      expect((await request(app).post(`/api/catalogos/${c.id}/bloquear`).set(as('ana'))).status).toBe(403);
      expect((await request(app).post(`/api/admin/catalogos/${c.id}/bloquear`).set(as('admin'))).status).toBe(200);
      const toggle = await request(app).post(`/api/catalogos/${c.id}/toggle`).set(as('ana'));
      expect(toggle.status).toBe(403);
      const del = await request(app).delete(`/api/catalogos/${c.id}`).set(as('ana'));
      expect(del.status).toBe(403);
      expect(del.body.error.code).toBe('CATALOG_LOCKED');
      // un catálogo nuevo con el mismo nombre NO hereda el enlace bloqueado
      const again = (await create('ana', { nombre: c.nombre })).body.data;
      expect(again.slug).not.toBe(c.slug);
      expect((await pub(c.slug)).status).toBe(404);
    });

    it('guardar reglas no pierde en silencio precios fijos heredados que no se reenvían', async () => {
      const slug = `legacy2-${tag}`;
      const legacy = await prisma.catalogo.create({ data: { userId: actors.ana.id, nombre: 'Antiguo2', slug, configuracion: { negocio: 'Vieja', mostrar_precios: true, modo_precios: 'personalizado' } } });
      await prisma.catalogoProducto.createMany({ data: [
        { catalogoId: legacy.id, productId: P.anillo, precioPersonalizado: 88_000, orden: 0 },
        { catalogoId: legacy.id, productId: P.cadena, precioPersonalizado: 55_555, orden: 1 },
        { catalogoId: legacy.id, productId: P.arete, orden: 2 },
      ] });
      const res = await request(app).put(`/api/catalogos/${legacy.id}/reglas`).set(as('ana')).send({ reglas: [{ alcance: 'catalogo', tipo: 'porcentaje', valor: 5 }] });
      expect(res.status).toBe(200);
      expect(await precioPublico(slug, P.anillo)).toBe(88_000);
      expect(await precioPublico(slug, P.cadena)).toBe(55_555);
      expect(await precioPublico(slug, P.arete)).toBe(42_000);
      expect((await prisma.catalogoProducto.count({ where: { catalogoId: legacy.id, precioPersonalizado: { not: null } } }))).toBe(0);
    });

    it('el valor fijo heredado se reporta como tal (origen producto_heredado) y gana a categoría y catálogo', async () => {
      const slug = `legacy3-${tag}`;
      const legacy = await prisma.catalogo.create({ data: { userId: actors.ana.id, nombre: 'Antiguo3', slug, configuracion: { negocio: 'V', mostrar_precios: true, modo_precios: 'personalizado' } } });
      await prisma.catalogoProducto.create({ data: { catalogoId: legacy.id, productId: P.anillo, precioPersonalizado: 77_777.5, orden: 0 } });
      const editor = (await request(app).get(`/api/catalogos/${legacy.id}`).set(as('ana'))).body.data;
      expect(editor.productos[0]).toMatchObject({ origenPrecio: 'producto_heredado', precioCatalogo: 77_777.5 });
    });

    it('nombres largos generan un enlace público válido (nunca 404 tras crear)', async () => {
      for (const nombre of ['a'.repeat(79) + ' b', 'x'.repeat(255), '¡¡¡ ??? !!!', 'ñandú - catálogo']) {
        const c = (await create('ana', { nombre })).body.data;
        expect(c.slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
        expect(c.slug.length).toBeLessThanOrEqual(100);
        expect((await pub(c.slug)).status, nombre).toBe(200);
      }
    });

    it('el listado de productos para elegir nunca devuelve inactivos, aunque se manipule isActive', async () => {
      for (const q of ['', '?isActive=', '?isActive=false', '?isActive=0']) {
        const res = await request(app).get(`/api/catalogos/productos${q}`).set(as('beto'));
        expect(res.status, q).toBe(200);
        expect(res.body.data.every((p: any) => p.isActive === true), q).toBe(true);
        expect(res.body.data.some((p: any) => p.id === P.inactivo), q).toBe(false);
      }
    });

    it('el enlace público no revela el nombre interno ni quién desactivó', async () => {
      const c = (await create('ana', { nombre: 'INTERNO-secreto-123' })).body.data;
      const body = JSON.stringify((await pub(c.slug)).body);
      expect(body).not.toContain('INTERNO');
      expect(body).toContain('Joyas Ana');
      const mine = JSON.stringify((await request(app).get('/api/catalogos').set(as('ana'))).body);
      expect(mine).not.toMatch(/deactivated/);
    });
  });

  describe('logo', () => {
    const upload = (id: string, actor: string, buf: Buffer, contentType = 'image/png') =>
      request(app).post(`/api/catalogos/${id}/logo`).set(as(actor)).attach('file', buf, { filename: 'logo.png', contentType });

    it('sube, guarda la URL del almacenamiento propio y rechaza tipo inválido, tamaño excesivo y sesión ajena', async () => {
      const id = (await create('ana')).body.data.id;
      const png = await (await import('sharp')).default({ create: { width: 4, height: 4, channels: 3, background: '#fff' } }).png().toBuffer();
      const ok = await upload(id, 'ana', png);
      expect((await upload(id, 'ana', Buffer.from('no soy una imagen'))).status).toBe(400);
      expect(ok.status).toBe(200);
      expect(ok.body.data.logo_url).toMatch(/^https:\/\/abcd\.supabase\.co\//);
      expect((await prisma.catalogo.findUniqueOrThrow({ where: { id } })).configuracion).toMatchObject({ logo_url: ok.body.data.logo_url });
      expect((await upload(id, 'ana', Buffer.from('gif'), 'image/gif')).status).toBe(400);
      expect((await upload(id, 'ana', Buffer.alloc(2 * 1024 * 1024 + 10), 'image/png')).status).toBe(413);
      expect((await request(app).post(`/api/catalogos/${id}/logo`).set(as('ana')).send({})).status).toBe(400);
    });
  });
});
