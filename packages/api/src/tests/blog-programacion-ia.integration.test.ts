/**
 * Programación de publicaciones + proveedor real de IA (contra un servidor Anthropic SIMULADO en localhost) sobre Postgres
 * local desechable. Garantías: un artículo no aprobado nunca queda programado ni sale; editar cancela; el relleno simulado
 * no existe en producción; límites de consumo y errores controlados. Sin red externa ni claves reales.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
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
const GOOD = {
  titulo: 'Guía real: cómo cuidar tus joyas de oro laminado',
  resumen: 'Consejos prácticos para limpiar, guardar y usar tus piezas de oro laminado 18k y que se conserven bonitas por más tiempo.',
  contenido: '## Limpieza\n\nUsa un paño suave y seco después de cada uso para retirar el sudor y el polvo. '.repeat(6),
  metaTitulo: 'Cuidado del oro laminado 18k', metaDescripcion: 'Guía breve para cuidar tus joyas de oro laminado 18k.',
  faq: [{ pregunta: '¿Puedo mojar mis joyas?', respuesta: 'Conviene evitar el agua, el perfume y las cremas sobre la pieza.' }],
};

describe.skipIf(!TEST_DATABASE_URL)('blog: programación y proveedor real de IA', () => {
  let prisma: PrismaClient;
  let gen: typeof import('../services/blog-generation.service.js');
  let app: express.Express;
  let mock: http.Server;
  const seen: Array<{ headers: http.IncomingHttpHeaders; body: any }> = [];
  let behavior: (n: number) => { status: number; body: unknown } = () => ({ status: 200, body: {} });
  let calls = 0;
  const tag = randomUUID().slice(0, 8);
  const actors: Record<string, { id: string; role: string; tier: string }> = {};
  const admin = (method: 'get' | 'post' | 'put' | 'delete', url: string, body?: object, actor = 'admin') => {
    const r = request(app)[method](`/api/admin/blog${url}`).set('x-actor', actor);
    return body ? r.send(body) : r;
  };
  const mk = async (over: Record<string, unknown> = {}) => (await admin('post', '/articulos', { titulo: `Cuidado de joyas ${randomUUID().slice(0, 6)}`, resumen: RESUMEN, contenido: LONG, ...over })).body.data.id as string;
  const ver = async (id: string) => (await admin('get', `/articulos/${id}`)).body.data;
  const act = async (id: string, accion: string, body: Record<string, unknown> = {}, actor = 'admin') => {
    const extra = accion === 'aprobar' && body.expectedUpdatedAt === undefined ? { expectedUpdatedAt: (await ver(id)).updatedAt } : {};
    return admin('post', `/articulos/${id}/${accion}`, { ...body, ...extra }, actor);
  };
  const approve = async (id: string) => expect((await act(id, 'aprobar')).status).toBe(200);
  const slugOf = async (id: string) => (await prisma.blogArticle.findUniqueOrThrow({ where: { id }, select: { slug: true } })).slug;
  const publicStatus = async (id: string) => (await request(app).get(`/api/blog/articulos/${await slugOf(id)}`)).status;
  const inListing = async (id: string) => JSON.stringify((await request(app).get('/api/blog/articulos?pageSize=24')).body).includes(await slugOf(id));
  const inSlugs = async (id: string) => JSON.stringify((await request(app).get('/api/blog/slugs')).body).includes(await slugOf(id));
  /** Simula que llegó la hora: la publicación programada es solo published_at <= ahora; no hay trabajador que la dispare. */
  const timeArrives = (id: string) => prisma.$executeRaw`UPDATE blog_articles SET published_at = now() - interval '1 minute' WHERE id = ${id}::uuid`;
  const future = (h = 48) => new Date(Date.now() + h * 3_600_000 - 5 * 3_600_000).toISOString().slice(0, 16); // «hora de pared» de Colombia
  /** «AAAA-MM-DDTHH:mm» de Colombia dentro de N días + su instante UTC esperado (UTC = Colombia + 5 h). */
  const bogota = (days: number, hhmm: string) => { const d = new Date(Date.now() + days * 86_400_000); const ymd = d.toISOString().slice(0, 10); return { local: `${ymd}T${hhmm}`, utc: new Date(`${ymd}T${hhmm}:00-05:00`).toISOString() }; };
  const nowPlus = (min: number) => new Date(Date.now() + min * 60_000).toISOString();

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    mock = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        calls++; let body: any = {}; try { body = JSON.parse(raw); } catch { /* */ }
        seen.push({ headers: req.headers, body });
        const out = behavior(calls);
        res.writeHead(out.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(out.body));
      });
    });
    await new Promise<void>((r) => mock.listen(0, '127.0.0.1', r));
    process.env.BLOG_AI_BASE_URL = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`;
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-no-real-0000';
    ({ prisma } = await import('../config/db.js'));
    await resetSettings();
    gen = await import('../services/blog-generation.service.js');
    for (const role of ['admin', 'bodega', 'comercial', 'cliente'] as const) {
      const u = await prisma.user.create({ data: { email: `bps-${role}-${tag}@test.local`, nombre: role, apellido: 'T', passwordHash: 'x', role }, select: { id: true } });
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
  // La configuración vive en app_settings (compartida con otras pruebas): se restaura para no contaminarlas.
  const resetSettings = () => prisma.appSetting.deleteMany({ where: { key: 'blog.generation' } });
  afterAll(async () => { await resetSettings(); await prisma.blogGenerationRun.deleteMany({}); await prisma.blogTopic.deleteMany({}); await new Promise((r) => mock?.close(r)); await prisma?.$disconnect(); });

  describe('programación de publicaciones', () => {
    it('solo se programa un artículo APROBADO; los demás estados responden 409 y no quedan programados', async () => {
      const id = await mk();
      for (const paso of ['borrador', 'en_revision']) {
        const r = await act(id, 'publicar', { programarPara: future() });
        expect(r.status, paso).toBe(409);
        if (paso === 'borrador') expect((await act(id, 'enviar-revision')).status).toBe(200);
      }
      const row = await prisma.blogArticle.findUniqueOrThrow({ where: { id } });
      expect(row.estado).toBe('en_revision');
      expect(row.publishedAt).toBeNull();
      // Rechazado tampoco.
      const rej = await mk(); expect((await act(rej, 'rechazar', { motivo: 'No cumple la guía editorial' })).status).toBe(200);
      expect((await act(rej, 'publicar', { programarPara: future() })).status).toBe(409);
    });

    it('un artículo de IA sin aprobación humana no puede programarse, y la base lo impide aunque se intente por SQL', async () => {
      const t = await admin('post', '/generacion/temas', { tema: `Tema de prueba programación ${tag}`, palabrasClave: ['oro laminado'] });
      await admin('put', '/generacion/config', { enabled: true, frecuenciaHoras: 24, maxPorEjecucion: 1, maxPorDia: 20, maxPorMes: 100, proveedor: 'simulado' });
      const out = (await admin('post', '/generacion/ejecutar', { topicId: t.body.data.id })).body.data[0];
      expect(out.estado).toBe('completada');
      const id = out.articleId as string;
      expect((await act(id, 'publicar', { programarPara: future() })).status).toBe(409);
      await expect(prisma.$executeRaw`UPDATE blog_articles SET estado='publicado', published_at = now() + interval '1 day', approved_at = now() WHERE id = ${id}::uuid`).rejects.toThrow(); // CHECK: IA sin aprobador humano
      await expect(prisma.$executeRaw`UPDATE blog_articles SET estado='publicado', published_at = now() + interval '1 day' WHERE id = ${id}::uuid`).rejects.toThrow(); // CHECK: sin aprobación
      expect((await ver(id)).estado).toBe('borrador');
    });

    it('programa con hora de Colombia: se guarda en UTC, no es público hasta la hora y sale SOLO al llegar (sin trabajador)', async () => {
      const id = await mk(); await approve(id);
      const when = bogota(30, '08:30');
      const r = await act(id, 'publicar', { programarPara: when.local });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.data.programadoPara).toBe(when.utc); expect(when.utc.slice(11, 16)).toBe('13:30');
      const a = await ver(id);
      expect(a.estado).toBe('publicado'); expect(a.programado).toBe(true); expect(a.publishedAt).toBe(when.utc); expect(a.approvedAt).not.toBeNull();
      // Aún no: ni por slug, ni en el listado, ni en el sitemap (slugs).
      expect(await publicStatus(id)).toBe(404); expect(await inListing(id)).toBe(false); expect(await inSlugs(id)).toBe(false);
      expect((await admin('get', '/articulos?estado=publicado')).body.data.items.find((x: any) => x.id === id).programado).toBe(true);
      // Llega la hora.
      await timeArrives(id);
      expect(await publicStatus(id)).toBe(200); expect(await inListing(id)).toBe(true); expect(await inSlugs(id)).toBe(true);
      expect((await ver(id)).programado).toBe(false);
      expect((await ver(id)).eventos.map((e: any) => e.accion)).toContain('programar');
    });

    it('rechaza fechas inválidas: pasado, inminente, >1 año, formato; y programar fuera de «publicar»', async () => {
      const id = await mk(); await approve(id);
      for (const bad of [nowPlus(-60), nowPlus(1), '2020-01-01T10:00', 'mañana a las 8', new Date(Date.now() + 400 * 86_400_000).toISOString()]) {
        expect((await act(id, 'publicar', { programarPara: bad })).status, bad).toBe(400);
      }
      expect((await act(id, 'aprobar', { programarPara: future() })).status).toBe(400);
      expect((await ver(id)).estado).toBe('aprobado');
    });

    it('editar un artículo programado CANCELA la programación y exige nueva aprobación (no sale con texto no revisado)', async () => {
      const id = await mk(); await approve(id);
      expect((await act(id, 'publicar', { programarPara: future() })).status).toBe(200);
      const u = await admin('put', `/articulos/${id}`, { resumen: RESUMEN + ' (cambio posterior a la aprobación)' });
      expect(u.status, JSON.stringify(u.body)).toBe(200);
      const a = await ver(id);
      expect(a.estado).toBe('borrador'); expect(a.publishedAt).toBeNull(); expect(a.approvedAt).toBeNull(); expect(a.programado).toBe(false);
      expect(a.eventos.map((e: any) => e.accion)).toContain('editar_cancela_programacion');
      expect((await act(id, 'publicar')).status).toBe(409);        // ya no está aprobado
      expect(await publicStatus(id)).toBe(404);
    });

    it('cancelar programación: vuelve a «aprobado» conservando la aprobación; despublicar un programado se rechaza', async () => {
      const id = await mk(); await approve(id);
      expect((await act(id, 'publicar', { programarPara: future() })).status).toBe(200);
      const d = await act(id, 'despublicar'); expect(d.status).toBe(409); expect(d.body.error.message).toMatch(/cancela la programación/);
      expect((await act(id, 'cancelar-programacion')).status).toBe(200);
      const a = await ver(id);
      expect(a.estado).toBe('aprobado'); expect(a.publishedAt).toBeNull(); expect(a.approvedAt).not.toBeNull();
      expect((await act(id, 'cancelar-programacion')).status).toBe(409); // ya no hay nada que cancelar
      // Un artículo ya visible no se «cancela»: se despublica.
      const live = await mk(); await approve(live); expect((await act(live, 'publicar')).status).toBe(200);
      expect((await act(live, 'cancelar-programacion')).status).toBe(409);
      expect((await act(live, 'despublicar')).status).toBe(200);
    });

    it('un artículo programado no se puede eliminar; reprogramar (cancelar y volver a programar) funciona', async () => {
      const id = await mk(); await approve(id);
      expect((await act(id, 'publicar', { programarPara: future(24) })).status).toBe(200);
      expect((await admin('delete', `/articulos/${id}`)).status).toBe(409);
      expect((await act(id, 'cancelar-programacion')).status).toBe(200);
      const w = bogota(60, '09:00');
      const again = await act(id, 'publicar', { programarPara: w.local });
      expect(again.status).toBe(200); expect(again.body.data.programadoPara).toBe(w.utc);
    });

    it('solo administración programa o cancela (comercial, bodega y cliente: 403; sin sesión: 401/403)', async () => {
      const id = await mk(); await approve(id);
      for (const who of ['comercial', 'bodega', 'cliente']) expect((await act(id, 'publicar', { programarPara: future() }, who)).status, who).toBe(403);
      expect((await act(id, 'cancelar-programacion', {}, 'comercial')).status).toBe(403);
      expect([401, 403]).toContain((await request(app).post(`/api/admin/blog/articulos/${id}/publicar`).send({ programarPara: future() })).status);
      expect((await ver(id)).estado).toBe('aprobado');
    });
  });

  describe('el relleno simulado no se publica en producción', () => {
    const prev = process.env.NODE_ENV;
    it('en producción: el proveedor simulado no se puede guardar ni usar, y no consume el tema', async () => {
      const t = await admin('post', '/generacion/temas', { tema: `Tema simulado en producción ${tag}` });
      await admin('put', '/generacion/config', { enabled: true, frecuenciaHoras: 24, maxPorEjecucion: 1, maxPorDia: 20, maxPorMes: 200, proveedor: 'simulado' });
      process.env.NODE_ENV = 'production';
      try {
        const save = await admin('put', '/generacion/config', { enabled: true, frecuenciaHoras: 24, maxPorEjecucion: 1, maxPorDia: 20, maxPorMes: 200, proveedor: 'simulado' });
        expect(save.status).toBe(400);
        const cfg = (await admin('get', '/generacion/config')).body.data;
        expect(cfg.proveedoresDisponibles).toEqual(['anthropic']); expect(cfg.simuladoPermitido).toBe(false);
        expect(JSON.stringify(cfg)).not.toContain('sk-ant');
        const out = (await admin('post', '/generacion/ejecutar', { topicId: t.body.data.id })).body.data[0];
        expect(out.estado).toBe('fallida'); expect(out.motivo).toMatch(/deshabilitado en producción/);
        expect((await prisma.blogTopic.findUniqueOrThrow({ where: { id: t.body.data.id } })).fallosSeguidos).toBe(0); // error de configuración: no penaliza el tema
        expect(await prisma.blogArticle.count({ where: { generationRunId: out.runId } })).toBe(0);
      } finally { process.env.NODE_ENV = prev; }
    });

    it('en producción un artículo con proveedor simulado no se publica (requisitos) ni se sirve aunque estuviera «publicado»', async () => {
      const id = await mk(); await approve(id);
      await prisma.blogArticle.update({ where: { id }, data: { proveedorIa: 'simulado' } });
      process.env.NODE_ENV = 'production';
      try {
        const r = await act(id, 'publicar'); expect(r.status).toBe(409); expect(r.body.error.message).toMatch(/simulado no se publican en producción/);
        expect((await ver(id)).problemasPublicacion.join(' ')).toMatch(/simulado/);
      } finally { process.env.NODE_ENV = prev; }
      // Si de algún modo estuviera publicado (p. ej. datos de pruebas), la API pública de PRODUCCIÓN no lo sirve.
      expect((await act(id, 'publicar')).status).toBe(200);
      expect(await publicStatus(id)).toBe(200);
      process.env.NODE_ENV = 'production';
      try { expect(await publicStatus(id)).toBe(404); expect(await inListing(id)).toBe(false); expect(await inSlugs(id)).toBe(false); } finally { process.env.NODE_ENV = prev; }
    });
  });

  describe('proveedor real (Anthropic simulado en localhost)', () => {
    const okReply = (over: Record<string, unknown> = {}, usage = { input_tokens: 900, output_tokens: 2100 }) => ({
      id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', stop_sequence: null,
      content: [{ type: 'text', text: JSON.stringify({ ...GOOD, ...over }) }], usage,
    });
    const cfg = (over: Record<string, unknown> = {}) => admin('put', '/generacion/config', { enabled: true, frecuenciaHoras: 24, maxPorEjecucion: 1, maxPorDia: 20, maxPorMes: 200, proveedor: 'anthropic', ...over });
    const setCfg = async (over: Record<string, unknown> = {}) => { const r = await cfg(over); expect(r.status, JSON.stringify(r.body)).toBe(200); };
    const topic = async () => (await admin('post', '/generacion/temas', { tema: `Cuidado del oro laminado ${randomUUID().slice(0, 5)}`, palabrasClave: ['oro laminado'], instrucciones: 'Tono cercano' })).body.data.id as string;
    const lastRun = async (runId: string) => prisma.blogGenerationRun.findUniqueOrThrow({ where: { id: runId } });
    const waitRun = async (runId: string) => { for (let i = 0; i < 100; i++) { const r = await lastRun(runId); if (r.estado !== 'en_curso') return r; await new Promise((x) => setTimeout(x, 100)); } throw new Error('la ejecución no terminó'); };

    it('desde el panel NO bloquea la petición: responde «en_curso» y termina en segundo plano con un BORRADOR de origen IA', async () => {
      await prisma.blogGenerationRun.deleteMany({}); await setCfg();
      behavior = () => ({ status: 200, body: okReply() });
      const t = await topic(); seen.length = 0;
      const r = await admin('post', '/generacion/ejecutar', { topicId: t });
      expect(r.status).toBe(200); expect(r.body.data[0].estado).toBe('en_curso');
      const run = await waitRun(r.body.data[0].runId);
      expect(run.estado).toBe('completada'); expect(run.proveedor).toBe('anthropic'); expect(run.modelo).toBe('claude-opus-5-5'); expect(run.tokensEstimados).toBe(3000);
      const art = await prisma.blogArticle.findUniqueOrThrow({ where: { id: run.articleId! } });
      expect(art.estado).toBe('borrador'); expect(art.origen).toBe('ia'); expect(art.proveedorIa).toBe('anthropic'); expect(art.approvedAt).toBeNull(); expect(art.publishedAt).toBeNull();
      expect(art.contenido).not.toContain('SIMULADO');
      // La petición real: clave del servidor en el encabezado, modelo, tope de tokens, esquema JSON; sin temperatura.
      expect(seen).toHaveLength(1);
      expect(JSON.stringify(seen[0].headers)).toContain('sk-ant-test-no-real-0000'); // la clave del servidor viaja en el encabezado de autenticación, no en el cuerpo
      expect(JSON.stringify(seen[0].body)).not.toContain('sk-ant');
      expect(seen[0].body).toMatchObject({ model: 'claude-opus-5-5', max_tokens: 12000, output_config: { format: { type: 'json_schema' } } });
      expect(seen[0].body).not.toHaveProperty('temperature');
      expect(JSON.stringify(seen[0].body.messages)).toContain('Cuidado del oro laminado');
      // Y nunca se publica solo: el artículo no es público ni se puede publicar sin aprobación humana.
      expect(await publicStatus(art.id)).toBe(404);
      expect((await act(art.id, 'publicar')).status).toBe(409);
    });

    it('errores del proveedor: credencial (no penaliza el tema), límite de uso, respuesta inválida, HTML y negativa: fallan sin crear artículo ni filtrar detalles', async () => {
      await setCfg();
      const casos: Array<[string, () => { status: number; body: unknown }, RegExp, boolean]> = [
        ['credencial', () => ({ status: 401, body: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key sk-ant-test-no-real-0000' } } }), /rechazó la credencial/, false],
        ['límite de uso', () => ({ status: 429, body: { type: 'error', error: { type: 'rate_limit_error', message: 'rate' } } }), /límite de uso/, true],
        ['JSON inválido', () => ({ status: 200, body: okReply({}, undefined as never) && { ...okReply(), content: [{ type: 'text', text: 'no soy json' }] } }), /JSON/, true],
        ['HTML', () => ({ status: 200, body: okReply({ contenido: GOOD.contenido + '<script>alert(1)</script>' }) }), /HTML/, true],
        ['enlaces', () => ({ status: 200, body: okReply({ contenido: GOOD.contenido + ' https://externo.example/oferta' }) }), /enlaces/, true],
        ['formato (título corto)', () => ({ status: 200, body: okReply({ titulo: 'corto' }) }), /formato esperado/, true],
        ['negativa', () => ({ status: 200, body: { ...okReply(), stop_reason: 'refusal' } }), /rechazó generar/, true],
        ['truncada', () => ({ status: 200, body: { ...okReply(), stop_reason: 'max_tokens' } }), /límite de longitud/, true],
      ];
      for (const [nombre, make, msg, penaliza] of casos) {
        await prisma.blogGenerationRun.deleteMany({});
        behavior = make;
        const t = await topic(); const antes = await prisma.blogArticle.count();
        const r = await admin('post', '/generacion/ejecutar', { topicId: t });
        const run = await waitRun(r.body.data[0].runId);
        expect(run.estado, nombre).toBe('fallida');
        expect(run.error, nombre).toMatch(msg);
        expect(run.error ?? '', nombre).not.toMatch(/sk-ant|x-api-key|invalid/i);
        expect(await prisma.blogArticle.count(), nombre).toBe(antes);
        expect((await prisma.blogTopic.findUniqueOrThrow({ where: { id: t } })).fallosSeguidos, nombre).toBe(penaliza ? 1 : 0);
      }
    }, 60_000);

    it('límites de consumo: presupuesto mensual de tokens y límite por mes detienen las llamadas al proveedor (cero peticiones)', async () => {
      await prisma.blogGenerationRun.deleteMany({}); await setCfg();
      behavior = () => ({ status: 200, body: okReply() });
      const t = await topic();
      await prisma.blogGenerationRun.create({ data: { tipo: 'manual', estado: 'completada', proveedor: 'anthropic', claveEjecucion: `previa-${tag}`, tokensEstimados: 5_000_000, startedAt: new Date(), finishedAt: new Date() } });
      seen.length = 0;
      const out = (await admin('post', '/generacion/ejecutar', { topicId: t })).body.data[0];
      expect(out.estado).toBe('omitida'); expect(out.motivo).toMatch(/Presupuesto mensual de tokens/);
      expect(seen).toHaveLength(0);
      const st = (await admin('get', '/generacion/config')).body.data;
      expect(st.tokensUsados30Dias).toBeGreaterThanOrEqual(5_000_000); expect(st.proveedorRealConfigurado).toBe(true); expect(st.modelo).toBe('claude-opus-5-5');
      await prisma.blogGenerationRun.deleteMany({});
      await setCfg({ maxPorMes: 1 });
      await prisma.blogGenerationRun.create({ data: { tipo: 'manual', estado: 'completada', proveedor: 'anthropic', claveEjecucion: `previa2-${tag}`, tokensEstimados: 10, startedAt: new Date(), finishedAt: new Date() } });
      const out2 = (await admin('post', '/generacion/ejecutar', { topicId: t })).body.data[0];
      expect(out2.estado).toBe('omitida'); expect(out2.motivo).toMatch(/Límite mensual/); expect(seen).toHaveLength(0);
    });

    it('la generación PROGRAMADA (cron/worker) usa el proveedor real con los mismos límites; sin clave falla con mensaje de configuración', async () => {
      await prisma.blogGenerationRun.deleteMany({}); await prisma.blogTopic.deleteMany({}); await setCfg();
      behavior = () => ({ status: 200, body: okReply() });
      await topic();
      const out = await gen.runScheduledGeneration(new Date('2034-02-02T10:00:00Z'));
      expect(out[0].estado).toBe('completada');
      expect((await prisma.blogArticle.findUniqueOrThrow({ where: { id: out[0].articleId! } })).estado).toBe('borrador');
      const key = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
      try {
        await prisma.blogGenerationRun.deleteMany({});
        const sin = await gen.runScheduledGeneration(new Date('2034-02-09T10:00:00Z'));
        expect(sin[0].estado).toBe('fallida'); expect(sin[0].motivo).toMatch(/ANTHROPIC_API_KEY/);
        expect((await admin('get', '/generacion/config')).body.data.proveedorRealConfigurado).toBe(false);
      } finally { process.env.ANTHROPIC_API_KEY = key; }
    });
  });
});
