/**
 * Academia contra Postgres local desechable (TEST_DATABASE_URL, solo host local).
 * Monta el router real de Academia con un middleware de usuario simulado.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (TEST_DATABASE_URL && !['localhost', '127.0.0.1'].includes(new URL(TEST_DATABASE_URL).hostname)) {
  throw new Error('TEST_DATABASE_URL debe apuntar a una BD local desechable');
}

type Actor = { id: string; role: string; tier: string } | null;

describe.skipIf(!TEST_DATABASE_URL)('Academia: acceso, progreso y respuesta pública', () => {
  let prisma: PrismaClient;
  let app: express.Express;
  const tag = randomUUID().slice(0, 8);
  const ids: Record<string, string> = {};
  const slugs = { mayor: `mayor-${tag}`, gran: `gran-${tag}`, detal: `detal-${tag}`, off: `off-${tag}` };
  let videoMayor = '';
  let videoGran = '';
  let videoOff = '';

  const as = (key: string): Record<string, string> => (key === 'anon' ? {} : { 'x-actor': key });
  const actors: Record<string, Actor> = {};

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    ({ prisma } = await import('../config/db.js'));
    const academyRoutes = (await import('../routes/academy.routes.js')).default;

    for (const [key, role, tier] of [['detal', 'cliente', 'detal'], ['mayor', 'cliente', 'por_mayor'], ['gran', 'cliente', 'gran_mayor'], ['admin', 'admin', 'detal'], ['comercial', 'comercial', 'detal']] as const) {
      const u = await prisma.user.create({ data: { email: `${key}-${tag}@test.local`, nombre: key, apellido: 'T', passwordHash: 'x', role, tier }, select: { id: true } });
      ids[key] = u.id;
      actors[key] = { id: u.id, role, tier };
    }
    const mk = async (slug: string, baseTier: 'detal' | 'por_mayor' | 'gran_mayor', isActive = true) => {
      const c = await prisma.course.create({
        data: { title: slug, slug, baseTier, unlockPrice: 99999, isActive, modules: { create: [{ title: 'M1', order: 1, videos: { create: [{ title: 'V1', youtubeUrl: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', duration: 60, order: 1 }] } }] } },
        include: { modules: { include: { videos: true } } },
      });
      return c.modules[0].videos[0].id;
    };
    videoMayor = await mk(slugs.mayor, 'por_mayor');
    videoGran = await mk(slugs.gran, 'gran_mayor');
    await mk(slugs.detal, 'detal');
    videoOff = await mk(slugs.off, 'por_mayor', false);

    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const key = req.header('x-actor');
      (req as any).user = key ? actors[key] : null;
      next();
    });
    app.use('/api/academy', academyRoutes);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const list = async (actor: string) => {
    const res = await request(app).get('/api/academy/courses').set(as(actor));
    expect(res.status).toBe(200);
    return Object.fromEntries((res.body.data as any[]).filter((c) => c.slug.endsWith(tag)).map((c) => [c.slug, c]));
  };

  it('listado público: sin sesión ve cursos activos, bloqueados y sin datos internos', async () => {
    const byslug = await list('anon');
    expect(Object.keys(byslug).sort()).toEqual([slugs.detal, slugs.gran, slugs.mayor].sort());
    for (const c of Object.values(byslug) as any[]) {
      expect(c.hasAccess).toBe(false);
      expect(c).not.toHaveProperty('unlockPrice');
      expect(c).not.toHaveProperty('_count');
      expect(c).not.toHaveProperty('isActive');
    }
  });

  it('matriz de acceso por nivel (detal heredado cuenta como por_mayor)', async () => {
    const expected: Record<string, Record<string, boolean>> = {
      detal: { [slugs.mayor]: false, [slugs.gran]: false, [slugs.detal]: false },
      mayor: { [slugs.mayor]: true, [slugs.gran]: false, [slugs.detal]: true },
      gran: { [slugs.mayor]: true, [slugs.gran]: true, [slugs.detal]: true },
      admin: { [slugs.mayor]: true, [slugs.gran]: true, [slugs.detal]: true },
    };
    for (const [actor, exp] of Object.entries(expected)) {
      const byslug = await list(actor);
      for (const [slug, has] of Object.entries(exp)) expect(byslug[slug].hasAccess, `${actor}/${slug}`).toBe(has);
    }
  });

  it('detalle: sin sesión 401; inexistente e inactivo 404; sin acceso no recibe módulos ni precio', async () => {
    expect((await request(app).get(`/api/academy/courses/${slugs.mayor}`)).status).toBe(401);
    expect((await request(app).get('/api/academy/courses/no-existe').set(as('mayor'))).status).toBe(404);
    expect((await request(app).get(`/api/academy/courses/${slugs.off}`).set(as('mayor'))).status).toBe(404);

    const blocked = await request(app).get(`/api/academy/courses/${slugs.gran}`).set(as('mayor'));
    expect(blocked.status).toBe(200);
    expect(blocked.body.data.hasAccess).toBe(false);
    expect(blocked.body.data.modules).toEqual([]);
    expect(blocked.body.data).not.toHaveProperty('unlockPrice');

    const ok = await request(app).get(`/api/academy/courses/${slugs.gran}`).set(as('gran'));
    expect(ok.body.data.hasAccess).toBe(true);
    expect(ok.body.data.modules[0].videos[0].youtubeUrl).toContain('youtube.com');
  });

  it('personal no admin (comercial) se trata por su nivel, no como admin', async () => {
    const byslug = await list('comercial');
    expect(byslug[slugs.mayor].hasAccess).toBe(false);
  });

  it('progreso: marca solo con acceso; 401/403/404 en el resto y sin escribir filas', async () => {
    expect((await request(app).put(`/api/academy/videos/${videoMayor}/progress`)).status).toBe(401);
    expect((await request(app).put(`/api/academy/videos/${videoGran}/progress`).set(as('mayor'))).status).toBe(403);
    expect((await request(app).put(`/api/academy/videos/${videoMayor}/progress`).set(as('detal'))).status).toBe(403);
    expect((await request(app).put(`/api/academy/videos/${randomUUID()}/progress`).set(as('mayor'))).status).toBe(404);
    expect((await request(app).put('/api/academy/videos/no-es-uuid/progress').set(as('mayor'))).status).toBe(404);
    expect((await request(app).put(`/api/academy/videos/${videoOff}/progress`).set(as('mayor'))).status).toBe(404);
    expect(await prisma.userVideoProgress.count({ where: { userId: { in: [ids.mayor, ids.detal] } } })).toBe(0);

    const ok = await request(app).put(`/api/academy/videos/${videoMayor}/progress`).set(as('mayor'));
    expect(ok.status).toBe(200);
    // idempotente: repetir no duplica
    await request(app).put(`/api/academy/videos/${videoMayor}/progress`).set(as('mayor'));
    expect(await prisma.userVideoProgress.count({ where: { userId: ids.mayor, videoId: videoMayor } })).toBe(1);

    const detail = await request(app).get(`/api/academy/courses/${slugs.mayor}`).set(as('mayor'));
    expect(detail.body.data.watchedCount).toBe(1);
  });

  describe('desbloqueo por compra deshabilitado (sin apropiación de cursos)', () => {
    const courseIdOf = async (slug: string) => (await prisma.course.findUniqueOrThrow({ where: { slug }, select: { id: true } })).id;

    it('unlock y confirm-unlock responden 410 a todos, no crean pedidos ni accesos', async () => {
      const courseId = await courseIdOf(slugs.gran);
      const mine = { userId: { in: Object.values(ids) } }; // otras suites crean pedidos en paralelo en la misma BD
      const orderBefore = await prisma.order.count({ where: mine });
      const accessBefore = await prisma.userCourseAccess.count({ where: mine });
      for (const actor of ['detal', 'mayor', 'gran', 'admin']) {
        for (const path of ['unlock', 'confirm-unlock']) {
          const res = await request(app).post(`/api/academy/courses/${courseId}/${path}`).set(as(actor)).send({ orderId: randomUUID() });
          expect(res.status, `${actor}/${path}`).toBe(410);
          expect(res.body.error.code).toBe('UNLOCK_DISABLED');
        }
      }
      // solicitudes repetidas: siguen sin efecto
      for (let i = 0; i < 3; i++) await request(app).post(`/api/academy/courses/${courseId}/unlock`).set(as('detal'));
      expect(await prisma.order.count({ where: mine })).toBe(orderBefore);
      expect(await prisma.userCourseAccess.count({ where: mine })).toBe(accessBefore);
    });

    it('sin sesión: 401', async () => {
      const courseId = await courseIdOf(slugs.gran);
      expect((await request(app).post(`/api/academy/courses/${courseId}/confirm-unlock`).send({ orderId: randomUUID() })).status).toBe(401);
    });

    it('pedido propio pendiente o ajeno no concede acceso (ni siquiera existiendo el pedido)', async () => {
      const courseId = await courseIdOf(slugs.gran);
      const mk = (userId: string, status: 'pending' | 'confirmed') => prisma.order.create({
        data: { orderNumber: `T${randomUUID().slice(0, 8)}`.toUpperCase(), userId, status, tierAtPurchase: 'detal', descuentoAplicado: 0, subtotal: 1, total: 1, direccionEnvio: {}, compradorNombre: 'x', compradorApellido: 'y', compradorTelefono: '1', compradorEmail: 'x@test.local', origen: 'tienda' },
        select: { id: true },
      });
      const propioPendiente = await mk(ids.detal, 'pending');
      const ajeno = await mk(ids.mayor, 'confirmed');
      for (const orderId of [propioPendiente.id, ajeno.id]) {
        const res = await request(app).post(`/api/academy/courses/${courseId}/confirm-unlock`).set(as('detal')).send({ orderId });
        expect(res.status).toBe(410);
      }
      expect(await prisma.userCourseAccess.count({ where: { userId: ids.detal } })).toBe(0);
      // el cliente Detal sigue sin acceso al curso
      const detail = await request(app).get(`/api/academy/courses/${slugs.gran}`).set(as('detal'));
      expect(detail.body.data.hasAccess).toBe(false);
    });

    it('un acceso ya existente en la tabla (datos históricos) no cambia el acceso por nivel', async () => {
      const courseId = await courseIdOf(slugs.gran);
      const order = await prisma.order.create({
        data: { orderNumber: `H${randomUUID().slice(0, 8)}`.toUpperCase(), userId: ids.mayor, status: 'confirmed', tierAtPurchase: 'por_mayor', descuentoAplicado: 0, subtotal: 1, total: 1, direccionEnvio: {}, compradorNombre: 'x', compradorApellido: 'y', compradorTelefono: '1', compradorEmail: 'x@test.local', origen: 'tienda' },
        select: { id: true },
      });
      await prisma.userCourseAccess.create({ data: { userId: ids.mayor, courseId, orderId: order.id } });
      const detail = await request(app).get(`/api/academy/courses/${slugs.gran}`).set(as('mayor'));
      expect(detail.body.data.hasAccess).toBe(false); // datos conservados, sin efecto
      expect(await prisma.userCourseAccess.count({ where: { userId: ids.mayor } })).toBe(1);
    });
  });
});
