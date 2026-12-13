/**
 * Diseño «Tienda web» de los catálogos personalizados, contra Postgres local desechable (TEST_DATABASE_URL, solo host local).
 * Monta los routers reales (público, propietario y administración) con usuario simulado.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';

vi.mock('../services/storage.service.js', () => ({
  uploadCatalogLogo: vi.fn(async (id: string, f: { filename: string }) => `https://abcd.supabase.co/storage/v1/object/public/products/catalogs/${id}/${f.filename}.webp`),
}));

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (TEST_DATABASE_URL && !['localhost', '127.0.0.1'].includes(new URL(TEST_DATABASE_URL).hostname)) {
  throw new Error('TEST_DATABASE_URL debe apuntar a una BD local desechable');
}

describe.skipIf(!TEST_DATABASE_URL)('Catálogos — diseño Tienda web', () => {
  let prisma: PrismaClient;
  let app: express.Express;
  const tag = randomUUID().slice(0, 8);
  const actors: Record<string, { id: string; role: string; tier: string }> = {};
  const P: Record<string, string> = {};
  const K: Record<string, string> = {};
  const as = (k: string) => (k === 'anon' ? {} : { 'x-actor': k });
  const base = { negocio: 'Joyas Ana', whatsapp: '3001234567', plantilla: 'tienda' as const };
  const create = (actor: string, extra: Record<string, unknown> = {}, configuracion: Record<string, unknown> = base) =>
    request(app).post('/api/catalogos').set(as(actor)).send({ nombre: `Tienda ${randomUUID().slice(0, 6)}`, configuracion, productIds: [P.anillo, P.cadena, P.arete], ...extra });
  const put = (id: string, actor: string, configuracion: Record<string, unknown>) => request(app).put(`/api/catalogos/${id}`).set(as(actor)).send({ configuracion });
  const pub = (slug: string) => request(app).get(`/api/catalogos/p/${slug}`);
  const buscar = (slug: string, q: string) => request(app).get(`/api/catalogos/p/${slug}/buscar`).query({ q });
  const nuevaTienda = async (configuracion: Record<string, unknown> = base) => {
    const res = await create('ana', {}, configuracion);
    expect(res.status).toBe(201);
    return { id: res.body.data.id as string, slug: res.body.data.slug as string };
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    ({ prisma } = await import('../config/db.js'));
    const catalogRoutes = (await import('../routes/catalog.routes.js')).default;
    const adminCatalogRoutes = (await import('../routes/admin/catalog.routes.js')).default;

    for (const [key, role, tier] of [['ana', 'cliente', 'por_mayor'], ['beto', 'cliente', 'gran_mayor'], ['detal', 'cliente', 'detal'], ['admin', 'admin', 'detal']] as const) {
      const u = await prisma.user.create({ data: { email: `${key}-${tag}@test.local`, nombre: key, apellido: 'T', passwordHash: 'x', role, tier }, select: { id: true } });
      actors[key] = { id: u.id, role, tier };
    }
    for (const [key, slug] of [['aretes', `aretes-${tag}`], ['anillos', `anillos-${tag}`]] as const) K[key] = (await prisma.category.create({ data: { nombre: key, slug } })).id;
    const mk = async (key: string, cat: string, precioBase: number, extra: Record<string, unknown> = {}) => {
      P[key] = (await prisma.product.create({ data: { sku: `TW-${tag}-${key}`.toUpperCase(), nombre: `Prod ${key}`, descripcion: `Desc ${key}`, precioBase, categoryId: K[cat], stock: 7, imagenes: [`https://abcd.supabase.co/img/${key}.webp`], ...extra } })).id;
    };
    await mk('anillo', 'anillos', 100_000);
    await mk('cadena', 'anillos', 60_000);
    await mk('arete', 'aretes', 40_000);
    await mk('inactivo', 'aretes', 30_000, { isActive: false });
    await mk('fuera', 'aretes', 20_000); // existe pero nunca se agrega al catálogo

    app = express();
    app.use(express.json());
    app.use((req, _res, next) => { const k = req.header('x-actor'); (req as any).user = k ? actors[k] : undefined; next(); });
    app.use('/api/admin/catalogos', adminCatalogRoutes);
    app.use('/api/catalogos', catalogRoutes);
    app.use((await import('../middleware/errorHandler.js')).errorHandler);
  });

  afterAll(async () => { await prisma?.$disconnect(); });

  describe('creación y persistencia del diseño', () => {
    it('crea un catálogo con diseño tienda y lo conserva al leerlo', async () => {
      const { id, slug } = await nuevaTienda();
      expect((await prisma.catalogo.findUniqueOrThrow({ where: { id } })).configuracion).toMatchObject({ plantilla: 'tienda' });
      const pb = await pub(slug);
      expect(pb.status).toBe(200);
      expect(pb.body.data.configuracion.plantilla).toBe('tienda');
      // Valores por defecto elegantes aunque el mayorista no haya completado nada
      expect(pb.body.data.configuracion).toMatchObject({ estilo_botones: 'redondeado', banner_url: null, bienvenida: null, instagram: null, destacados: [] });
    });

    it('sin migración: la opción vive en el JSON de configuración y el esquema no cambia', async () => {
      const cols = await prisma.$queryRaw<Array<{ column_name: string }>>`select column_name from information_schema.columns where table_name = 'catalogos' order by 1`;
      expect(cols.map((c) => c.column_name)).toEqual(['activo', 'configuracion', 'created_at', 'deactivated_at', 'deactivated_by', 'id', 'nombre', 'slug', 'updated_at', 'user_id']);
    });

    it('rechaza diseños desconocidos y estilos de botón inválidos', async () => {
      const { id } = await nuevaTienda();
      for (const c of [{ plantilla: 'barroca' }, { estilo_botones: 'neon' }]) expect((await put(id, 'ana', c)).status, JSON.stringify(c)).toBe(400);
    });
  });

  describe('cambio entre los cuatro diseños', () => {
    it('no elimina productos, visibilidad, reglas de precio ni el resto de la configuración', async () => {
      const { id, slug } = await nuevaTienda({ ...base, plantilla: 'clasico' });
      await request(app).patch(`/api/catalogos/${id}/productos/${P.cadena}/visibilidad`).set(as('ana')).send({ visible: false });
      await request(app).put(`/api/catalogos/${id}/reglas`).set(as('ana')).send({ reglas: [{ alcance: 'catalogo', tipo: 'porcentaje', valor: 10 }] });
      const snapshot = async () => {
        const body = (await pub(slug)).body.data;
        return { productos: body.productos.map((p: any) => [p.id, p.precio]), negocio: body.configuracion.negocio, wa: body.configuracion.whatsapp };
      };
      const antes = await snapshot();
      expect(antes.productos).toHaveLength(2); // la cadena está oculta
      for (const plantilla of ['tienda', 'editorial', 'minimal', 'tienda', 'clasico']) {
        const res = await put(id, 'ana', { plantilla });
        expect(res.status, plantilla).toBe(200);
        expect(res.body.data.configuracion.plantilla).toBe(plantilla);
        expect(await snapshot(), plantilla).toEqual(antes);
      }
      // Los datos de la tienda web sobreviven a un cambio de diseño y regreso
      await put(id, 'ana', { plantilla: 'tienda', bienvenida: 'Bienvenida' });
      await put(id, 'ana', { plantilla: 'minimal' });
      await put(id, 'ana', { plantilla: 'tienda' });
      expect((await pub(slug)).body.data.configuracion.bienvenida).toBe('Bienvenida');
      expect(await prisma.catalogoProducto.count({ where: { catalogoId: id } })).toBe(3);
    });

    it('los diseños anteriores NO reciben campos de la tienda web (contrato intacto)', async () => {
      for (const plantilla of ['clasico', 'editorial', 'minimal'] as const) {
        const { slug } = await nuevaTienda({ ...base, plantilla });
        const c = (await pub(slug)).body.data.configuracion;
        expect(Object.keys(c).sort(), plantilla).toEqual(['color_principal', 'color_secundario', 'logo_url', 'mostrar_precios', 'negocio', 'plantilla', 'whatsapp']);
        expect((await buscar(slug, 'TW')).status, plantilla).toBe(404);
      }
    });
  });

  describe('personalización de la tienda', () => {
    it('guarda bienvenida, eslogan, texto comercial, estilo de botones, ciudad y redes (usuario o enlace)', async () => {
      const { id, slug } = await nuevaTienda();
      const res = await put(id, 'ana', {
        bienvenida: ' Joyas para ti ', eslogan: 'Oro laminado', texto_comercial: 'Ventas por mayor', estilo_botones: 'pildora', ciudad: 'Cali',
        instagram: '@joyas.ana', facebook: 'https://www.facebook.com/joyasana', tiktok: 'https://tiktok.com/@joyasana',
      });
      expect(res.status).toBe(200);
      expect((await pub(slug)).body.data.configuracion).toMatchObject({
        bienvenida: 'Joyas para ti', eslogan: 'Oro laminado', texto_comercial: 'Ventas por mayor', estilo_botones: 'pildora', ciudad: 'Cali',
        instagram: 'joyas.ana', facebook: 'joyasana', tiktok: 'joyasana',
      });
    });

    it('un texto vacío quita el valor y las redes rechazan dominios ajenos o caracteres peligrosos', async () => {
      const { id, slug } = await nuevaTienda();
      await put(id, 'ana', { bienvenida: 'Hola', instagram: 'ana' });
      await put(id, 'ana', { bienvenida: '', instagram: '' });
      expect((await pub(slug)).body.data.configuracion).toMatchObject({ bienvenida: null, instagram: null });
      for (const c of [{ instagram: 'https://evil.example.com/ana' }, { instagram: 'javascript:alert(1)' }, { facebook: 'a b' }, { tiktok: '<script>' }, { bienvenida: 'x'.repeat(281) }]) {
        expect((await put(id, 'ana', c)).status, JSON.stringify(c)).toBe(400);
      }
    });

    it('la portada solo se sube (almacenamiento propio); por PUT únicamente se puede quitar', async () => {
      const { id, slug } = await nuevaTienda();
      const png = await (await import('sharp')).default({ create: { width: 4, height: 4, channels: 3, background: '#fff' } }).png().toBuffer();
      const up = (buf: Buffer, type = 'image/png') => request(app).post(`/api/catalogos/${id}/banner`).set(as('ana')).attach('file', buf, { filename: 'portada.png', contentType: type });
      const ok = await up(png);
      expect(ok.status).toBe(200);
      expect(ok.body.data.banner_url).toMatch(/^https:\/\/abcd\.supabase\.co\/.*banner-/);
      expect((await pub(slug)).body.data.configuracion.banner_url).toBe(ok.body.data.banner_url);
      expect((await up(Buffer.from('no soy una imagen'))).status).toBe(400);
      expect((await up(Buffer.from('gif'), 'image/gif')).status).toBe(400);
      expect((await up(Buffer.alloc(4 * 1024 * 1024 + 10), 'image/png')).status).toBe(413);
      expect((await put(id, 'ana', { banner_url: 'https://evil.example.com/x.png' })).status).toBe(400);
      expect((await put(id, 'ana', { banner_url: null })).status).toBe(200);
      expect((await pub(slug)).body.data.configuracion.banner_url).toBeNull();
      expect((await request(app).post(`/api/catalogos/${id}/banner`).set(as('beto')).attach('file', png, 'p.png')).status).toBe(404); // ajeno
    });
  });

  describe('destacados', () => {
    it('solo acepta productos del catálogo y los oculta/inactivos jamás se publican por esta vía', async () => {
      const { id, slug } = await nuevaTienda();
      expect((await put(id, 'ana', { destacados: [P.fuera] })).status).toBe(400); // existe, pero no está en el catálogo
      expect((await put(id, 'ana', { destacados: ['no-uuid'] })).status).toBe(400);
      expect((await put(id, 'ana', { destacados: [P.anillo, P.anillo, P.arete] })).status).toBe(200);
      expect((await pub(slug)).body.data.configuracion.destacados).toEqual([P.anillo, P.arete]);
      await request(app).patch(`/api/catalogos/${id}/productos/${P.arete}/visibilidad`).set(as('ana')).send({ visible: false });
      expect((await pub(slug)).body.data.configuracion.destacados).toEqual([P.anillo]);
      await prisma.product.update({ where: { id: P.anillo }, data: { isActive: false } });
      expect((await pub(slug)).body.data.configuracion.destacados).toEqual([]);
      await prisma.product.update({ where: { id: P.anillo }, data: { isActive: true } });
    });
  });

  describe('búsqueda por SKU sin exponer el SKU', () => {
    it('devuelve los ids de coincidencias visibles y activas, nunca el SKU', async () => {
      const { id, slug } = await nuevaTienda();
      const sku = `TW-${tag}-anillo`.toUpperCase();
      const res = await buscar(slug, sku.toLowerCase());
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ ids: [P.anillo] });
      expect(JSON.stringify(res.body)).not.toContain(sku);
      expect((await buscar(slug, `TW-${tag}`)).body.data.ids.sort()).toEqual([P.anillo, P.arete, P.cadena].sort());
      // oculto, inactivo y fuera del catálogo no aparecen
      await request(app).patch(`/api/catalogos/${id}/productos/${P.cadena}/visibilidad`).set(as('ana')).send({ visible: false });
      const ids = (await buscar(slug, `TW-${tag}`)).body.data.ids;
      expect(ids).not.toContain(P.cadena);
      expect(ids).not.toContain(P.inactivo);
      expect(ids).not.toContain(P.fuera);
      expect((await buscar(slug, 'a')).body.data.ids).toEqual([]); // demasiado corto
      expect((await buscar(slug, '%')).body.data.ids).toEqual([]);
    });

    it('catálogo inactivo, propietario desactivado o inexistente: mismo 404', async () => {
      const { id, slug } = await nuevaTienda();
      await request(app).post(`/api/catalogos/${id}/toggle`).set(as('ana'));
      expect((await buscar(slug, `TW-${tag}`)).status).toBe(404);
      expect((await buscar('no-existe-zz', 'TW')).status).toBe(404);
      expect((await buscar('Slug Inválido!', 'TW')).status).toBe(404);
    });
  });

  describe('precios, visibilidad y datos internos', () => {
    it('aplica los precios personalizados del catálogo; ocultos e inactivos no se publican', async () => {
      const { id, slug } = await nuevaTienda({ ...base });
      await request(app).put(`/api/catalogos/${id}/reglas`).set(as('ana')).send({ reglas: [{ alcance: 'catalogo', tipo: 'porcentaje', valor: 20 }, { alcance: 'producto', refId: P.arete, tipo: 'fijo', valor: 33_000 }] });
      await request(app).post(`/api/catalogos/${id}/productos`).set(as('ana')).send({ productos: [{ productId: P.fuera }] });
      await request(app).patch(`/api/catalogos/${id}/productos/${P.fuera}/visibilidad`).set(as('ana')).send({ visible: false });
      const productos = (await pub(slug)).body.data.productos as Array<{ id: string; precio: number }>;
      const precio = (pid: string) => productos.find((p) => p.id === pid)?.precio;
      expect(precio(P.anillo)).toBe(120_000); // regla del catálogo sobre el precio detal
      expect(precio(P.arete)).toBe(33_000);
      expect(productos.map((p) => p.id)).not.toContain(P.fuera);
      expect(productos.map((p) => p.id)).not.toContain(P.inactivo);
      const ficha = await request(app).get(`/api/catalogos/p/${slug}/productos/${P.fuera}`);
      expect(ficha.status).toBe(404);
    });

    it('la respuesta pública nunca contiene SKU, precio base, stock, costos ni datos del propietario', async () => {
      const { slug } = await nuevaTienda({ ...base, bienvenida: 'Hola' });
      const bodies = [JSON.stringify((await pub(slug)).body), JSON.stringify((await request(app).get(`/api/catalogos/p/${slug}/productos/${P.anillo}`)).body)];
      for (const b of bodies) {
        for (const forbidden of [`TW-${tag}`.toUpperCase(), 'precioBase', 'precio_base', 'stock', 'cost', 'margen', `ana-${tag}@test.local`, actors.ana.id]) expect(b.toLowerCase(), forbidden).not.toContain(forbidden.toLowerCase());
      }
    });
  });

  describe('consultas públicas (lectura optimizada)', () => {
    it('una ficha solo se consulta desde el catálogo al que pertenece; otro catálogo, propietario desactivado o inactivo: 404', async () => {
      const a = await nuevaTienda();
      const b = await request(app).post('/api/catalogos').set(as('beto')).send({ nombre: 'Otra', configuracion: base, productIds: [P.arete] });
      const slugB = b.body.data.slug as string;
      expect((await request(app).get(`/api/catalogos/p/${a.slug}/productos/${P.anillo}`)).status).toBe(200);
      expect((await request(app).get(`/api/catalogos/p/${slugB}/productos/${P.anillo}`)).status).toBe(404); // existe, pero no en ESE catálogo
      expect((await request(app).get(`/api/catalogos/p/${slugB}/productos/${P.arete}`)).status).toBe(200);
      await prisma.user.update({ where: { id: actors.beto.id }, data: { isActive: false } });
      expect((await pub(slugB)).status).toBe(404);
      expect((await request(app).get(`/api/catalogos/p/${slugB}/productos/${P.arete}`)).status).toBe(404);
      await prisma.user.update({ where: { id: actors.beto.id }, data: { isActive: true } });
      await request(app).post(`/api/catalogos/${a.id}/toggle`).set(as('ana'));
      expect((await request(app).get(`/api/catalogos/p/${a.slug}/productos/${P.anillo}`)).status).toBe(404);
    });
    it('la ficha y la lista devuelven exactamente el mismo producto (precio, imágenes, categoría)', async () => {
      const { id, slug } = await nuevaTienda();
      await request(app).put(`/api/catalogos/${id}/reglas`).set(as('ana')).send({ reglas: [{ alcance: 'categoria', refId: K.anillos, tipo: 'porcentaje', valor: 10 }] });
      const lista = (await pub(slug)).body.data.productos as Array<{ id: string }>;
      for (const p of lista) expect((await request(app).get(`/api/catalogos/p/${slug}/productos/${p.id}`)).body.data.producto).toEqual(p);
    });
  });

  describe('permisos', () => {
    it('un cliente detal no puede crear tiendas web; un mayorista sí; administración crea para un mayorista', async () => {
      expect((await create('detal')).status).toBe(403);
      expect((await create('anon')).status).toBe(401);
      expect((await create('beto')).status).toBe(201);
      const adm = await request(app).post('/api/admin/catalogos').set(as('admin')).send({ nombre: 'Tienda de Ana', ownerId: actors.ana.id, configuracion: base, productIds: [P.anillo] });
      expect(adm.status).toBe(201);
      expect(adm.body.data.userId).toBe(actors.ana.id);
      const detalOwner = await request(app).post('/api/admin/catalogos').set(as('admin')).send({ nombre: 'X', ownerId: actors.detal.id, configuracion: base });
      expect(detalOwner.status).toBe(400);
    });

    it('un mayorista no puede ver ni editar la tienda de otro; el detal no ve ninguna', async () => {
      const { id } = await nuevaTienda();
      expect((await put(id, 'beto', { bienvenida: 'robada' })).status).toBe(404);
      expect((await request(app).get(`/api/catalogos/${id}`).set(as('beto'))).status).toBe(404);
      expect((await request(app).put(`/api/catalogos/${id}`).send({ configuracion: { bienvenida: 'x' } })).status).toBe(401);
      expect((await request(app).get('/api/catalogos').set(as('detal'))).body.data).toEqual([]);
    });
  });
});
