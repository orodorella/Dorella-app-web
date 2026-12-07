import { Router, type IRouter } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { success, error } from '../utils/response.js';
import * as blog from '../services/blog.service.js';
import { runScheduledGeneration } from '../services/blog-generation.service.js';
import { PublicListQuerySchema } from '../validators/blog.schema.js';

/** API PÚBLICA del blog: solo lectura de artículos `publicado` (lista blanca de campos). Sin autenticación. */
const router: IRouter = Router();

type Next = (e?: unknown) => void;
const fail = (res: Parameters<typeof error>[0], err: unknown, next: Next) => {
  if (err instanceof blog.BlogError) return error(res, err.status, err.code, err.message);
  next(err);
};

router.get('/articulos', async (req, res, next) => {
  try {
    const q = PublicListQuerySchema.parse(req.query);
    const data = await blog.listPublicArticles(q);
    res.set('Cache-Control', 'public, max-age=30, s-maxage=60');
    success(res, data.items, 200, data.meta);
  } catch (err) { fail(res, err, next); }
});

router.get('/categorias', async (_req, res, next) => {
  try { res.set('Cache-Control', 'public, max-age=60'); success(res, await blog.listPublicCategories()); } catch (err) { fail(res, err, next); }
});

router.get('/slugs', async (_req, res, next) => {
  try { res.set('Cache-Control', 'public, max-age=60'); success(res, await blog.listPublicSlugs()); } catch (err) { fail(res, err, next); }
});

router.get('/articulos/:slug', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'public, max-age=30, s-maxage=60');
    success(res, await blog.getPublicArticle(String(req.params.slug)));
  } catch (err) { fail(res, err, next); }
});

/**
 * Disparador para un cron EXTERNO (Railway/Cloudflare Cron). Requiere BLOG_CRON_SECRET (≥16 caracteres) en el
 * servidor y el encabezado `x-cron-secret`; sin secreto configurado el endpoint no existe (404). Solo ejecuta
 * la generación programada de BORRADORES: respeta `enabled`, la frecuencia y los límites configurados.
 */
router.post('/interno/generar', async (req, res, next) => {
  try {
    const secret = process.env.BLOG_CRON_SECRET;
    if (!secret || secret.length < 16) return error(res, 404, 'NOT_FOUND', 'No encontrado');
    const given = Buffer.from(String(req.header('x-cron-secret') ?? ''));
    const expected = Buffer.from(secret);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return error(res, 401, 'UNAUTHORIZED', 'Credencial inválida');
    success(res, await runScheduledGeneration());
  } catch (err) { fail(res, err, next); }
});

export default router;
