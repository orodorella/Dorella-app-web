/**
 * Blog (SEO/GEO) contra Postgres REAL y desechable: flujo editorial, aislamiento público de borradores,
 * generación con IA simulada (solo borradores), anti-duplicados, límites y restricciones de la base.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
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

const LONG = 'Contenido real y verificado sobre el cuidado de la joyería en oro laminado 18k. '.repeat(8);
const RESUMEN = 'Guía práctica y verificada para cuidar tus joyas de oro laminado 18k día a día, sin promesas exageradas.';

describe.skipIf(!TEST_DATABASE_URL)('blog: flujo editorial, público y generación con IA simulada', () => {
  let prisma: PrismaClient;
  let gen: typeof import('../services/blog-generation.service.js');
  let app: express.Express;
  const tag = randomUUID().slice(0, 8);
  const actors: Record<string, { id: string; role: string; tier: string } | null> = {};
  const as = (k: string) => (k === 'anon' ? {} : { 'x-actor': k });
  const admin = (method: 'get' | 'post' | 'put' | 'delete', url: string, body?: object) => {
    const r = request(app)[method](`/api/admin/blog${url}`).set(as('admin'));
    return body ? r.send(body) : r;
  };
  const mk = async (over: Record<string, unknown> = {}) => {
    const r = await admin('post', '/articulos', { titulo: `Cuidado de joyas ${randomUUID().slice(0, 6)}`, resumen: RESUMEN, contenido: LONG, ...over });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.data.id as string;
  };
  /** Aprobar atestigua la versión vista: el ayudante envía el updatedAt actual (salvo que la prueba lo fije). */
  const act = async (id: string, accion: string, body: Record<string, unknown> = {}) => {
    const extra = accion === 'aprobar' && body.expectedUpdatedAt === undefined ? { expectedUpdatedAt: (await admin('get', `/articulos/${id}`)).body.data.updatedAt } : {};
    return admin('post', `/articulos/${id}/${accion}`, { ...body, ...extra });
  };
  const publish = async (id: string) => { expect((await act(id, 'aprobar')).status).toBe(200); const r = await act(id, 'publicar'); expect(r.status, JSON.stringify(r.body)).toBe(200); };
  const slugOf = async (id: string) => (await prisma.blogArticle.findUniqueOrThrow({ where: { id }, select: { slug: true } })).slug;
  const pub = (slug: string) => request(app).get(`/api/blog/articulos/${slug}`);

  async function resetGeneration() {
    await prisma.blogGenerationRun.deleteMany({});
    await prisma.blogTopic.deleteMany({});
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    ({ prisma } = await import('../config/db.js'));
    gen = await import('../services/blog-generation.service.js');
    for (const role of ['admin', 'bodega', 'comercial', 'cliente'] as const) {
      const u = await prisma.user.create({ data: { email: `blog-${role}-${tag}@test.local`, nombre: role, apellido: 'T', passwordHash: 'x', role }, select: { id: true } });
      actors[role] = { id: u.id, role, tier: 'detal' };
    }
    const adminRoutes = (await import('../routes/admin/blog.routes.js')).default;
    const publicRoutes = (await import('../routes/blog-public.routes.js')).default;
    const { errorHandler } = await import('../middleware/errorHandler.js');
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => { const k = req.header('x-actor'); (req as any).user = k ? actors[k] : null; next(); });
    app.use('/api/admin/blog', adminRoutes);
    app.use('/api/blog', publicRoutes);
    app.use(errorHandler);
  });
  afterAll(async () => { await prisma?.$disconnect(); });

  describe('administración y flujo editorial', () => {
    it('crea, edita y guarda borradores sin publicarlos; el slug se genera y es único', async () => {
      const id = await mk({ titulo: `Guía de limpieza ${tag}` });
      const a = (await admin('get', `/articulos/${id}`)).body.data;
      expect(a.estado).toBe('borrador');
      expect(a.slug).toBe(`guia-de-limpieza-${tag}`);
      const dup = await admin('post', '/articulos', { titulo: `Guía de limpieza ${tag}`, resumen: RESUMEN, contenido: LONG });
      expect(dup.status).toBe(201);
      expect((await slugOf(dup.body.data.id))).toBe(`guia-de-limpieza-${tag}-2`);
      const upd = await admin('put', `/articulos/${id}`, { titulo: 'Guía de limpieza actualizada', metaDescripcion: 'Descripción SEO corta', faq: [{ pregunta: '¿Cada cuánto limpiar?', respuesta: 'Después de cada uso, con un paño suave.' }] });
      expect(upd.status).toBe(200);
      const after = (await admin('get', `/articulos/${id}`)).body.data;
      expect(after.titulo).toBe('Guía de limpieza actualizada');
      expect(after.faq).toHaveLength(1);
      expect(after.estado).toBe('borrador');
      expect(after.eventos.map((e: any) => e.accion)).toEqual(expect.arrayContaining(['crear', 'editar']));
    });

    it('valida entradas: slug, imágenes de hosts no permitidos, productos inexistentes, FAQ, longitudes', async () => {
      const base = { titulo: 'Artículo de prueba válido', resumen: RESUMEN, contenido: LONG };
      for (const bad of [
        { slug: 'Slug Inválido' }, { imagenUrl: 'http://evil.com/x.jpg' }, { imagenUrl: 'https://evil.com/x.jpg' }, { imagenUrl: 'javascript:alert(1)' },
        { imagenUrl: 'https://x.supabase.co.evil.com/a.jpg' }, { imagenUrl: '/images/../secreto.jpg' }, { metaTitulo: 'x'.repeat(71) },
        { faq: [{ pregunta: 'ab', respuesta: 'corta' }] }, { relatedProductIds: ['no-uuid'] }, { titulo: 'ab' },
      ]) expect((await admin('post', '/articulos', { ...base, ...bad })).status, JSON.stringify(bad)).toBe(400);
      expect((await admin('post', '/articulos', { ...base, relatedProductIds: [randomUUID()] })).status).toBe(400);
      expect((await admin('post', '/articulos', { ...base, imagenUrl: 'https://abc.supabase.co/storage/v1/object/public/blog/a.jpg', imagenAlt: 'Collar dorado sobre fondo claro' })).status).toBe(201);
      expect((await admin('post', '/articulos', { ...base, imagenUrl: '/images/hero.jpg' })).status).toBe(201);
    });

    it('permisos: solo admin gestiona el blog; anónimo 401, otros roles 403, sin efectos', async () => {
      const id = await mk();
      for (const [actor, status] of [['anon', 401], ['cliente', 403], ['comercial', 403], ['bodega', 403]] as const) {
        const get = request(app).get('/api/admin/blog/articulos').set(as(actor));
        const post = request(app).post(`/api/admin/blog/articulos/${id}/aprobar`).set(as(actor)).send({});
        expect((await get).status, actor).toBe(status);
        expect((await post).status, actor).toBe(status);
      }
      expect((await prisma.blogArticle.findUniqueOrThrow({ where: { id } })).estado).toBe('borrador');
    });

    it('flujo completo: revisión → aprobación → publicación → despublicación, con trazabilidad', async () => {
      const id = await mk();
      expect((await act(id, 'enviar-revision')).body.data.estado).toBe('en_revision');
      expect((await act(id, 'enviar-revision')).status).toBe(409); // ya no está en borrador
      expect((await act(id, 'publicar')).status).toBe(409); // no se publica sin aprobación
      expect((await act(id, 'aprobar')).body.data.estado).toBe('aprobado');
      expect((await act(id, 'publicar')).body.data.estado).toBe('publicado');
      expect((await act(id, 'publicar')).status).toBe(409);
      const slug = await slugOf(id);
      expect((await pub(slug)).status).toBe(200);
      expect((await act(id, 'despublicar')).body.data.estado).toBe('despublicado');
      expect((await pub(slug)).status).toBe(404);
      expect((await act(id, 'publicar')).body.data.estado).toBe('publicado'); // ya estaba aprobado
      await act(id, 'despublicar');
      const a = (await admin('get', `/articulos/${id}`)).body.data;
      expect(a.eventos.map((e: any) => e.accion).reverse()).toEqual(['crear', 'enviar_revision', 'aprobar', 'publicar', 'despublicar', 'publicar', 'despublicar']);
      expect(a.eventos.every((e: any) => e.actorId === actors.admin!.id)).toBe(true);
      expect(await prisma.auditLog.count({ where: { entityId: id, action: { startsWith: 'blog.' } } })).toBeGreaterThanOrEqual(6);
    });

    it('rechazo exige motivo, oculta el artículo y editarlo lo devuelve a borrador (nueva revisión)', async () => {
      const id = await mk();
      expect((await act(id, 'rechazar', {})).status).toBe(400);
      expect((await act(id, 'rechazar', { motivo: 'Faltan fuentes' })).body.data.estado).toBe('rechazado');
      expect((await pub(await slugOf(id))).status).toBe(404);
      expect((await act(id, 'aprobar')).status).toBe(409);
      await admin('put', `/articulos/${id}`, { resumen: `${RESUMEN} Más detalle.` });
      const a = (await admin('get', `/articulos/${id}`)).body.data;
      expect(a.estado).toBe('borrador');
      expect(a.motivoRechazo).toBeNull();
    });

    it('editar un artículo aprobado lo devuelve a borrador (la aprobación no sobrevive a cambios)', async () => {
      const id = await mk();
      await act(id, 'aprobar');
      await admin('put', `/articulos/${id}`, { contenido: `${LONG} Cambio posterior.` });
      expect((await act(id, 'publicar')).status).toBe(409);
      const a = await prisma.blogArticle.findUniqueOrThrow({ where: { id } });
      expect([a.estado, a.approvedAt]).toEqual(['borrador', null]);
    });

    it('no se publica con requisitos incumplidos; el slug publicado no cambia; no se elimina publicado', async () => {
      const short = await mk({ contenido: 'Muy corto', resumen: 'Resumen corto' });
      await act(short, 'aprobar');
      const r = await act(short, 'publicar');
      expect([r.status, r.body.error.code]).toEqual([409, 'NOT_PUBLISHABLE']);
      const noAlt = await mk({ imagenUrl: '/images/hero.jpg' });
      await act(noAlt, 'aprobar');
      expect((await act(noAlt, 'publicar')).body.error.message).toContain('texto alternativo');

      const id = await mk();
      await publish(id);
      expect((await admin('put', `/articulos/${id}`, { slug: 'otro-slug-distinto' })).status).toBe(409);
      expect((await admin('delete', `/articulos/${id}`)).status).toBe(409);
      expect((await admin('put', `/articulos/${id}`, { contenido: 'ahora muy corto' })).status).toBe(409); // el publicado debe seguir siendo válido
      expect((await admin('put', `/articulos/${id}`, { contenido: `${LONG} Edición en vivo.` })).status).toBe(200);
      expect((await prisma.blogArticle.findUniqueOrThrow({ where: { id } })).estado).toBe('publicado');
      await act(id, 'despublicar');
      expect((await admin('delete', `/articulos/${id}`)).status).toBe(200);
    });

    it('transiciones simultáneas: aprobar dos veces a la vez solo aplica una', async () => {
      const id = await mk();
      const rs = await Promise.all([1, 2, 3].map(() => act(id, 'aprobar')));
      expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
      expect(await prisma.blogArticleEvent.count({ where: { articleId: id, accion: 'aprobar' } })).toBe(1);
    });

    it('categorías: crear, editar y asignar; el artículo público muestra la categoría activa', async () => {
      const c = await admin('post', '/categorias', { nombre: `Cuidado ${tag}`, descripcion: 'Consejos de cuidado' });
      expect(c.status).toBe(201);
      expect((await admin('post', '/categorias', { nombre: `Cuidado ${tag}` })).status).toBe(409);
      const id = await mk({ categoryId: c.body.data.id });
      await publish(id);
      const r = await pub(await slugOf(id));
      expect(r.body.data.categoria).toMatchObject({ nombre: `Cuidado ${tag}` });
      const list = await request(app).get('/api/blog/articulos?categoria=' + `cuidado-${tag}`);
      expect(list.body.data).toHaveLength(1);
      expect((await request(app).get('/api/blog/categorias')).body.data.some((x: any) => x.slug === `cuidado-${tag}`)).toBe(true);
    });
  });

  describe('API pública: solo contenido publicado', () => {
    it('borradores, en revisión, aprobados, rechazados y despublicados no se recuperan por slug ni aparecen en listados', async () => {
      const slugs: Record<string, string> = {};
      for (const estado of ['borrador', 'en_revision', 'aprobado', 'rechazado', 'despublicado'] as const) {
        const id = await mk({ titulo: `Artículo en estado ${estado} ${tag}` });
        if (estado === 'en_revision') await act(id, 'enviar-revision');
        if (estado === 'aprobado') await act(id, 'aprobar');
        if (estado === 'rechazado') await act(id, 'rechazar', { motivo: 'No cumple' });
        if (estado === 'despublicado') { await publish(id); await act(id, 'despublicar'); }
        slugs[estado] = await slugOf(id);
      }
      const visible = await mk({ titulo: `Artículo visible ${tag}` }); await publish(visible);
      const list = (await request(app).get('/api/blog/articulos?pageSize=24')).body.data.map((x: any) => x.slug);
      expect(list).toContain(await slugOf(visible));
      const slugsPub = (await request(app).get('/api/blog/slugs')).body.data.map((x: any) => x.slug);
      for (const [estado, slug] of Object.entries(slugs)) {
        const r = await pub(slug);
        expect([estado, r.status, r.body.error?.code]).toEqual([estado, 404, 'NOT_FOUND']);
        expect(list).not.toContain(slug);
        expect(slugsPub).not.toContain(slug);
      }
      expect(JSON.stringify((await pub('no-existe-xyz')).body)).toBe(JSON.stringify((await pub(slugs.borrador)).body)); // misma respuesta: no revela existencia
    });

    it('programación futura: published_at en el futuro no es público todavía', async () => {
      const id = await mk(); await publish(id);
      await prisma.blogArticle.update({ where: { id }, data: { publishedAt: new Date(Date.now() + 3_600_000) } });
      expect((await pub(await slugOf(id))).status).toBe(404);
    });

    it('lista blanca: sin ids de actores, estado, eventos, notas internas, costos ni stock; precios relacionados solo detal', async () => {
      const cat = await prisma.category.create({ data: { nombre: 'Cat blog', slug: `cat-blog-${tag}` } });
      const prod = await prisma.product.create({ data: { sku: `BLOG-${tag}`, nombre: 'Dije para blog', precioBase: 100_000, categoryId: cat.id, stock: 7, imagenes: ['https://x.supabase.co/p.jpg'] } });
      const inactive = await prisma.product.create({ data: { sku: `BLOGI-${tag}`, nombre: 'Inactivo', precioBase: 50_000, categoryId: cat.id, isActive: false } });
      const id = await mk({ relatedProductIds: [prod.id] });
      await prisma.blogArticle.update({ where: { id }, data: { relatedProductIds: [prod.id, inactive.id], motivoRechazo: 'nota interna' } });
      await publish(id);
      const d = (await pub(await slugOf(id))).body.data;
      const text = JSON.stringify(d);
      for (const forbidden of ['createdBy', 'approvedBy', 'estado', 'eventos', 'motivoRechazo', 'nota interna', 'precioBase', 'costo', 'stock', 'sku', 'proveedorIa', 'actorId', 'relatedProductIds']) {
        expect(text, forbidden).not.toContain(forbidden);
      }
      expect(d.productosRelacionados).toEqual([{ id: prod.id, nombre: 'Dije para blog', precio: 100_000, imagen: 'https://x.supabase.co/p.jpg', categoria: { slug: `cat-blog-${tag}`, nombre: 'Cat blog' } }]);
      expect(d.lecturaMin).toBeGreaterThanOrEqual(1);
    });

    it('paginación y filtros inválidos responden 400, nunca 500; slugs malformados 404', async () => {
      for (const q of ['page=0', 'page=abc', 'pageSize=999', 'categoria=Mala Cat']) expect((await request(app).get(`/api/blog/articulos?${q}`)).status, q).toBe(400);
      for (const s of ['A_B', 'x'.repeat(200), '..%2F..%2Fetc']) expect((await pub(s)).status).toBe(404);
    });
  });

  describe('restricciones de la base (defensa en profundidad)', () => {
    it('la base rechaza aprobar/publicar sin aprobación registrada y artículos de IA sin aprobador humano', async () => {
      const id = await mk();
      await expect(prisma.$executeRaw`UPDATE blog_articles SET estado = 'publicado', published_at = now() WHERE id = ${id}::uuid`).rejects.toThrow();
      await expect(prisma.$executeRaw`UPDATE blog_articles SET estado = 'aprobado' WHERE id = ${id}::uuid`).rejects.toThrow();
      const ia = await prisma.blogArticle.create({ data: { slug: `ia-${tag}-${randomUUID().slice(0, 5)}`, titulo: 'Borrador de IA', origen: 'ia', proveedorIa: 'simulado' } });
      await expect(prisma.$executeRaw`UPDATE blog_articles SET estado = 'publicado', published_at = now(), approved_at = now() WHERE id = ${ia.id}::uuid`).rejects.toThrow(); // aprobada sin approved_by
      await expect(prisma.blogArticle.create({ data: { slug: `x-${tag}-${randomUUID().slice(0, 5)}`, titulo: 'Estado inválido', estado: 'otro' } })).rejects.toThrow();
    });
  });

  describe('generación con IA simulada (solo borradores)', () => {
    const topic = (over: Record<string, unknown> = {}) => admin('post', '/generacion/temas', { tema: `Cómo cuidar el oro laminado ${randomUUID().slice(0, 5)}`, palabrasClave: ['oro laminado', 'cuidado'], ...over });
    const config = (over: Record<string, unknown> = {}) => admin('put', '/generacion/config', { enabled: true, frecuenciaHoras: 24, maxPorEjecucion: 1, maxPorDia: 5, maxPorMes: 50, proveedor: 'simulado', ...over });

    it('ejecución manual crea un BORRADOR de IA, registra la corrida y nunca lo publica', async () => {
      await resetGeneration();
      const t = await topic({ instrucciones: 'Tono cercano' });
      expect(t.status).toBe(201);
      const r = await admin('post', '/generacion/ejecutar', { topicId: t.body.data.id });
      expect(r.status).toBe(200);
      expect(r.body.data[0].estado).toBe('completada');
      const a = await prisma.blogArticle.findUniqueOrThrow({ where: { id: r.body.data[0].articleId } });
      expect([a.estado, a.origen, a.proveedorIa, a.createdBy, a.approvedBy, a.publishedAt]).toEqual(['borrador', 'ia', 'simulado', null, null, null]);
      expect(a.contenido).toContain('BORRADOR SIMULADO');
      expect((await pub(a.slug)).status).toBe(404);
      const runs = (await admin('get', '/generacion/ejecuciones')).body.data;
      expect(runs[0]).toMatchObject({ estado: 'completada', tipo: 'manual', proveedor: 'simulado' });
      expect((await admin('get', '/generacion/temas')).body.data[0].ultimaGeneracion).not.toBeNull();
    });

    it('un borrador simulado no se puede publicar mientras conserve el aviso; tras revisarlo humanamente sí', async () => {
      await resetGeneration();
      const t = await topic();
      const out = (await admin('post', '/generacion/ejecutar', { topicId: t.body.data.id })).body.data[0];
      const id = out.articleId as string;
      expect((await act(id, 'publicar')).status).toBe(409); // no está aprobado
      expect((await act(id, 'aprobar')).status).toBe(200);
      const blocked = await act(id, 'publicar');
      expect([blocked.status, blocked.body.error.message]).toEqual([409, expect.stringContaining('simulado')]);
      const a = await prisma.blogArticle.findUniqueOrThrow({ where: { id } });
      await admin('put', `/articulos/${id}`, { contenido: a.contenido.replace(/^.*BORRADOR SIMULADO.*\n+/, '') + LONG });
      expect((await act(id, 'aprobar')).status).toBe(200); // la edición reabrió el borrador: hace falta aprobar de nuevo
      expect((await act(id, 'publicar')).status).toBe(200);
      const done = await prisma.blogArticle.findUniqueOrThrow({ where: { id } });
      expect([done.estado, done.approvedBy]).toEqual(['publicado', actors.admin!.id]);
    });

    it('la programada respeta enabled; con enabled genera borradores; la franja repetida se omite (sin duplicados)', async () => {
      await resetGeneration();
      await config({ enabled: false });
      await topic();
      const off = await gen.runScheduledGeneration(new Date('2030-01-10T10:00:00Z'));
      expect(off).toEqual([expect.objectContaining({ estado: 'omitida' })]);
      expect(await prisma.blogGenerationRun.count()).toBe(0);
      await config({ enabled: true });
      const now = new Date('2030-01-10T10:00:00Z');
      const first = await gen.runScheduledGeneration(now);
      expect(first[0].estado).toBe('completada');
      const again = await gen.runScheduledGeneration(new Date(now.getTime() + 60_000)); // misma franja de 24 h
      expect(again[0]).toMatchObject({ estado: 'omitida', motivo: expect.stringMatching(/duplicada|pendiente/) }); // franja ya procesada / tema con borrador pendiente
      expect(await prisma.blogArticle.count({ where: { generationRunId: { not: null }, origen: 'ia', estado: 'borrador', slug: { contains: 'guia-practica' } } })).toBeGreaterThanOrEqual(1);
      expect(await prisma.blogGenerationRun.count({ where: { tipo: 'programada', estado: 'completada' } })).toBe(1);
    });

    it('ejecuciones programadas simultáneas de la misma franja generan UNA sola vez', async () => {
      await resetGeneration();
      await config({ maxPorDia: 20 });
      await topic(); await topic();
      const now = new Date('2031-03-03T03:00:00Z');
      const res = await Promise.all([1, 2, 3, 4, 5].map(() => gen.runScheduledGeneration(now)));
      const completed = res.flat().filter((o) => o.estado === 'completada');
      expect(completed).toHaveLength(1);
      expect(await prisma.blogGenerationRun.count({ where: { estado: 'completada' } })).toBe(1);
    });

    it('límites de costo: máximo por día y por ejecución; los fallidos también cuentan', async () => {
      await resetGeneration();
      await config({ maxPorDia: 2, maxPorEjecucion: 5 });
      for (let i = 0; i < 3; i++) await topic();
      const out = await gen.runScheduledGeneration(new Date('2032-05-05T05:00:00Z'));
      expect(out.filter((o) => o.estado === 'completada')).toHaveLength(2);
      expect(out.some((o) => o.estado === 'omitida' && /diario/.test(o.motivo ?? ''))).toBe(true);
      const manual = await admin('post', '/generacion/ejecutar', {});
      expect(manual.body.data[0]).toMatchObject({ estado: 'omitida', motivo: expect.stringContaining('diario') }); // el manual también respeta el límite
      await resetGeneration();
      await config({ maxPorDia: 2, maxPorMes: 1 });
      await topic();
      expect((await gen.runScheduledGeneration(new Date('2033-01-01T00:00:00Z')))[0].estado).toBe('completada');
      await topic();
      const second = await gen.runScheduledGeneration(new Date('2033-01-02T01:00:00Z'));
      expect(second.some((o) => o.estado === 'omitida' && /mensual/.test(o.motivo ?? ''))).toBe(true);
    });

    it('un fallo del proveedor se registra, no crea artículo y no rompe el resto', async () => {
      await resetGeneration();
      await config({ maxPorDia: 10 });
      const t = await topic({ tema: 'Tema que falla [[fallar]] a propósito' });
      const before = await prisma.blogArticle.count();
      const r = await admin('post', '/generacion/ejecutar', { topicId: t.body.data.id });
      expect(r.body.data[0]).toMatchObject({ estado: 'fallida' });
      expect(await prisma.blogArticle.count()).toBe(before);
      const run = (await admin('get', '/generacion/ejecuciones')).body.data[0];
      expect([run.estado, run.error]).toEqual(['fallida', 'Fallo simulado del proveedor']);
    });

    it('clave de idempotencia manual: el reenvío no genera otro artículo', async () => {
      await resetGeneration();
      await config({ maxPorDia: 10 });
      const t = await topic();
      const body = { topicId: t.body.data.id, idempotencyKey: `manual-${randomUUID()}` };
      const rs = await Promise.all([1, 2, 3].map(() => admin('post', '/generacion/ejecutar', body)));
      const estados = rs.flatMap((r) => r.body.data.map((o: any) => o.estado));
      expect(estados.filter((e: string) => e === 'completada')).toHaveLength(1);
      expect(await prisma.blogGenerationRun.count({ where: { estado: 'completada' } })).toBe(1);
    });

    it('la programada no acumula borradores del mismo tema (omite el que ya tiene uno pendiente de revisión)', async () => {
      await resetGeneration();
      await config({ maxPorDia: 20, frecuenciaHoras: 1 });
      await topic();
      const t0 = new Date('2034-01-01T00:00:00Z');
      expect((await gen.runScheduledGeneration(t0))[0].estado).toBe('completada');
      const next = await gen.runScheduledGeneration(new Date(t0.getTime() + 2 * 3_600_000)); // otra franja
      expect(next[0]).toMatchObject({ estado: 'omitida', motivo: expect.stringContaining('sin borrador pendiente') });
      expect(await prisma.blogArticle.count({ where: { origen: 'ia', generationRunId: { not: null }, estado: 'borrador' } })).toBeGreaterThanOrEqual(1);
    });

    it('un tema que falla rota al final de la cola, no bloquea a los demás y se pausa tras 3 fallos seguidos', async () => {
      await resetGeneration();
      await config({ maxPorDia: 50, maxPorMes: 100, frecuenciaHoras: 1, maxPorEjecucion: 1 });
      const bad = await topic({ tema: 'Tema que falla siempre [[fallar]]' });
      const good = await topic({ tema: 'Tema que sí funciona bien' });
      const t0 = new Date('2035-01-01T00:00:00Z').getTime();
      const results: string[] = [];
      for (let i = 0; i < 4; i++) results.push((await gen.runScheduledGeneration(new Date(t0 + i * 2 * 3_600_000)))[0].estado);
      expect(results[0]).toBe('fallida'); // el tema defectuoso va primero
      expect(results).toContain('completada'); // y el siguiente SÍ se genera en la ejecución posterior
      const badRow = await prisma.blogTopic.findUniqueOrThrow({ where: { id: bad.body.data.id } });
      expect(badRow.fallosSeguidos).toBeGreaterThanOrEqual(1);
      expect((await prisma.blogTopic.findUniqueOrThrow({ where: { id: good.body.data.id } })).fallosSeguidos).toBe(0);
      // forzar 3 fallos: se pausa
      await prisma.blogTopic.update({ where: { id: bad.body.data.id }, data: { isActive: true, fallosSeguidos: 2 } });
      await admin('post', '/generacion/ejecutar', { topicId: bad.body.data.id, idempotencyKey: `pause-${randomUUID()}` });
      expect((await prisma.blogTopic.findUniqueOrThrow({ where: { id: bad.body.data.id } })).isActive).toBe(false);
      expect((await admin('post', '/generacion/ejecutar', { topicId: bad.body.data.id })).status).toBe(400); // pausado: no se genera
    });

    it('ejecuciones huérfanas (proceso caído) se cierran como fallidas y liberan los límites; el error guardado es controlado', async () => {
      await resetGeneration();
      await config({ maxPorDia: 1, maxPorMes: 5, frecuenciaHoras: 1 });
      const t = await topic();
      await prisma.blogGenerationRun.create({ data: { tipo: 'programada', estado: 'en_curso', proveedor: 'simulado', claveEjecucion: `huerfana-${randomUUID()}`, startedAt: new Date(Date.now() - 30 * 60_000) } });
      const now = new Date(Date.now() + 1000);
      // La huérfana cuenta (1/1) hasta que se cierra; el barrido ocurre antes del conteo pero sigue contando como intento fallido
      const out = await gen.runScheduledGeneration(now);
      expect(out[0].estado).toBe('omitida');
      const orphan = await prisma.blogGenerationRun.findFirstOrThrow({ where: { claveEjecucion: { startsWith: 'huerfana-' } } });
      expect([orphan.estado, orphan.error]).toEqual(['fallida', expect.stringContaining('Interrumpida')]);
      expect(t.status).toBe(201);
    });

    it('la aprobación queda ligada a la versión vista: si otra persona editó, 409 y no se aprueba', async () => {
      const id = await mk();
      const seen = (await admin('get', `/articulos/${id}`)).body.data.updatedAt;
      await admin('put', `/articulos/${id}`, { resumen: `${RESUMEN} Cambio de otra persona.` });
      const stale = await admin('post', `/articulos/${id}/aprobar`, { expectedUpdatedAt: seen });
      expect([stale.status, stale.body.error.code]).toEqual([409, 'STALE_VERSION']);
      expect((await admin('post', `/articulos/${id}/aprobar`, {})).status).toBe(400); // la versión es obligatoria al aprobar
      expect((await prisma.blogArticle.findUniqueOrThrow({ where: { id } })).estado).toBe('borrador');
      const staleEdit = await admin('put', `/articulos/${id}`, { titulo: 'Título nuevo largo', expectedUpdatedAt: seen });
      expect([staleEdit.status, staleEdit.body.error.code]).toEqual([409, 'STALE_VERSION']);
      const fresh = (await admin('get', `/articulos/${id}`)).body.data.updatedAt;
      expect((await admin('post', `/articulos/${id}/aprobar`, { expectedUpdatedAt: fresh })).status).toBe(200);
    });

    it('un artículo que ya estuvo publicado conserva su slug aunque se despublique; el historial muestra quién actuó', async () => {
      const id = await mk(); await publish(id); await act(id, 'despublicar');
      const r = await admin('put', `/articulos/${id}`, { slug: 'slug-distinto-despues' });
      expect([r.status, r.body.error.code]).toEqual([409, 'SLUG_LOCKED']);
      const a = (await admin('get', `/articulos/${id}`)).body.data;
      expect(a.eventos.find((e: any) => e.accion === 'publicar').actor).toBe('admin T');
    });

    it('proveedor no configurado o ajustes inválidos: 400; el módulo de generación no contiene acciones de publicación', async () => {
      expect((await config({ proveedor: 'openai' })).status).toBe(400);
      expect((await config({ maxPorDia: 0 })).status).toBe(400);
      expect((await config({ frecuenciaHoras: 0 })).status).toBe(400);
      expect((await admin('post', '/generacion/temas', { tema: 'abc' })).status).toBe(400);
      for (const f of ['blog-generation.service.ts', 'blog-ai.provider.ts']) {
        const src = readFileSync(new URL(`../services/${f}`, import.meta.url), 'utf8');
        expect(src, f).not.toMatch(/transitionArticle|estado:\s*'(aprobado|publicado)'|approvedAt|publishedAt/);
      }
    });

    it('endpoint interno para cron: 404 sin secreto configurado, 401 con secreto incorrecto, 200 con el correcto', async () => {
      delete process.env.BLOG_CRON_SECRET;
      expect((await request(app).post('/api/blog/interno/generar')).status).toBe(404);
      process.env.BLOG_CRON_SECRET = 'secreto-de-prueba-largo-123';
      expect((await request(app).post('/api/blog/interno/generar')).status).toBe(401);
      expect((await request(app).post('/api/blog/interno/generar').set('x-cron-secret', 'incorrecto-incorrecto-1')).status).toBe(401);
      await resetGeneration();
      await config({ enabled: false });
      const ok = await request(app).post('/api/blog/interno/generar').set('x-cron-secret', 'secreto-de-prueba-largo-123');
      expect([ok.status, ok.body.data[0].estado]).toEqual([200, 'omitida']);
      delete process.env.BLOG_CRON_SECRET;
    });
  });
});
