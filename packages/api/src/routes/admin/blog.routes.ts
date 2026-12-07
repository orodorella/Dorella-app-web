import { Router, type IRouter } from 'express';
import { requireAuth } from '../../middleware/requireRole.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { success, error } from '../../utils/response.js';
import * as blog from '../../services/blog.service.js';
import * as gen from '../../services/blog-generation.service.js';
import {
  ArticleListQuerySchema, CategorySchema, CreateArticleSchema, GenerationSettingsSchema, RejectSchema, TopicSchema, TransitionSchema, UpdateArticleSchema,
} from '../../validators/blog.schema.js';
import { z } from 'zod';

const router: IRouter = Router();

// Edición, aprobación y publicación: solo 'blog:manage' (admin). Otros roles no reciben el permiso automáticamente.
router.use(requireAuth);
router.use(requirePermission('blog:manage'));

type Next = (e?: unknown) => void;
const fail = (res: Parameters<typeof error>[0], err: unknown, next: Next) => {
  if (err instanceof blog.BlogError) return error(res, err.status, err.code, err.message);
  next(err);
};
const id = (v: unknown, label?: string) => blog.assertId(v, label);

router.get('/articulos', async (req, res, next) => {
  try {
    const q = ArticleListQuerySchema.parse(req.query);
    const data = await blog.listAdminArticles(q);
    success(res, { items: data.items, conteo: data.conteo }, 200, data.meta);
  } catch (err) { fail(res, err, next); }
});

router.post('/articulos', async (req, res, next) => {
  try { success(res, await blog.createArticle(CreateArticleSchema.parse(req.body), req.user!.id), 201); } catch (err) { fail(res, err, next); }
});

router.get('/articulos/:id', async (req, res, next) => {
  try { success(res, await blog.getAdminArticle(id(req.params.id))); } catch (err) { fail(res, err, next); }
});

router.put('/articulos/:id', async (req, res, next) => {
  try { success(res, await blog.updateArticle(UpdateArticleSchema.parse(req.body), req.user!.id, id(req.params.id))); } catch (err) { fail(res, err, next); }
});

router.delete('/articulos/:id', async (req, res, next) => {
  try { success(res, await blog.deleteArticle(id(req.params.id), req.user!.id)); } catch (err) { fail(res, err, next); }
});

const ACTIONS: Record<string, blog.Accion> = {
  'enviar-revision': 'enviar_revision', aprobar: 'aprobar', rechazar: 'rechazar', publicar: 'publicar', despublicar: 'despublicar', 'volver-borrador': 'volver_borrador', 'cancelar-programacion': 'cancelar_programacion',
};
router.post('/articulos/:id/:accion', async (req, res, next) => {
  try {
    const accion = ACTIONS[String(req.params.accion)];
    if (!accion) return error(res, 404, 'NOT_FOUND', 'Acción no encontrada');
    const parsed = accion === 'rechazar' ? (({ motivo, expectedUpdatedAt }) => ({ nota: motivo, expectedUpdatedAt, programarPara: undefined as string | undefined }))(RejectSchema.parse(req.body)) : TransitionSchema.parse(req.body ?? {});
    success(res, await blog.transitionArticle(id(req.params.id), accion, req.user!.id, parsed.nota, parsed.expectedUpdatedAt, 'programarPara' in parsed ? parsed.programarPara : undefined));
  } catch (err) { fail(res, err, next); }
});

router.get('/categorias', async (_req, res, next) => {
  try { success(res, await blog.listAdminCategories()); } catch (err) { fail(res, err, next); }
});
router.post('/categorias', async (req, res, next) => {
  try { success(res, await blog.saveCategory(CategorySchema.parse(req.body), req.user!.id), 201); } catch (err) { fail(res, err, next); }
});
router.put('/categorias/:id', async (req, res, next) => {
  try { success(res, await blog.saveCategory(CategorySchema.parse(req.body), req.user!.id, id(req.params.id, 'Categoría'))); } catch (err) { fail(res, err, next); }
});

// --- generación con IA (solo borradores)
router.get('/generacion/config', async (_req, res, next) => {
  try {
    success(res, { settings: await gen.getGenerationSettings(), ...(await gen.getProviderStatus()), workerActivo: process.env.BLOG_GENERATION_WORKER === 'true', cronExternoConfigurado: (process.env.BLOG_CRON_SECRET ?? '').length >= 16 });
  } catch (err) { fail(res, err, next); }
});
router.put('/generacion/config', async (req, res, next) => {
  try { success(res, await gen.saveGenerationSettings(GenerationSettingsSchema.parse(req.body), req.user!.id)); } catch (err) { fail(res, err, next); }
});
router.get('/generacion/temas', async (_req, res, next) => {
  try { success(res, await gen.listTopics()); } catch (err) { fail(res, err, next); }
});
router.post('/generacion/temas', async (req, res, next) => {
  try { success(res, await gen.saveTopic(TopicSchema.parse(req.body), req.user!.id), 201); } catch (err) { fail(res, err, next); }
});
router.put('/generacion/temas/:id', async (req, res, next) => {
  try { success(res, await gen.saveTopic(TopicSchema.parse(req.body), req.user!.id, id(req.params.id, 'Tema'))); } catch (err) { fail(res, err, next); }
});
router.delete('/generacion/temas/:id', async (req, res, next) => {
  try { success(res, await gen.deleteTopic(id(req.params.id, 'Tema'))); } catch (err) { fail(res, err, next); }
});
router.get('/generacion/ejecuciones', async (_req, res, next) => {
  try { success(res, await gen.listRuns()); } catch (err) { fail(res, err, next); }
});
router.post('/generacion/ejecutar', async (req, res, next) => {
  try {
    const body = z.object({ topicId: z.string().uuid().optional(), idempotencyKey: z.string().trim().min(8).max(80).optional() }).parse(req.body ?? {});
    success(res, await gen.runManualGeneration(req.user!.id, body));
  } catch (err) { fail(res, err, next); }
});

export default router;
