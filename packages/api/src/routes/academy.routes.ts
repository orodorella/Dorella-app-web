import { Router, type IRouter } from 'express';
import { requireAuth } from '../middleware/requireRole.js';
import * as academyService from '../services/academy.service.js';
import { success, error } from '../utils/response.js';

const router: IRouter = Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── Public: Course catalog ──────────────────────────────────────────

router.get('/courses', async (req, res, next) => {
  try {
    const userRole = (req as any).user?.role;
    const userTier = userRole === 'admin' ? 'gran_mayor' : (req as any).user?.tier;
    const courses = await academyService.listPublishedCourses(userRole, userTier);
    success(res, courses);
  } catch (err) {
    next(err);
  }
});

// ── Public: Course detail (requires auth) ───────────────────────────

router.get('/courses/:slug', requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).user?.id;
    const userRole = (req as any).user?.role;
    const userTier = userRole === 'admin' ? 'gran_mayor' : (req as any).user?.tier;
    const slug = req.params.slug as string;
    const course = await academyService.getCourseDetail(slug, userId, userRole, userTier);
    if (!course) { error(res, 404, 'NOT_FOUND', 'Curso no encontrado'); return; }
    success(res, course);
  } catch (err) {
    next(err);
  }
});

// ── Compra individual de cursos: DESHABILITADA ──────────────────────
// La compra de cursos no hace parte del alcance de Academia (el acceso depende
// del nivel del cliente). Estas rutas antes creaban pedidos y concedían acceso
// sin comprobar pago; se cierran sin borrar datos (user_course_accesses y los
// pedidos ACD-* existentes se conservan). Ningún consumidor las usaba.
const unlockDisabled = (_req: import('express').Request, res: import('express').Response) => {
  error(res, 410, 'UNLOCK_DISABLED', 'La compra individual de cursos no está disponible');
};
router.post('/courses/:id/unlock', requireAuth, unlockDisabled);
router.post('/courses/:id/confirm-unlock', requireAuth, unlockDisabled);

// ── Video progress ──────────────────────────────────────────────────

router.put('/videos/:id/progress', requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).user?.id;
    const videoId = req.params.id as string;
    const userRole = (req as any).user?.role;
    const userTier = userRole === 'admin' ? 'gran_mayor' : (req as any).user?.tier;
    if (!UUID_RE.test(videoId)) { error(res, 404, 'NOT_FOUND', 'Video no encontrado'); return; }
    const progress = await academyService.markVideoWatchedChecked(userId, userRole, userTier, videoId);
    if (progress === 'not_found') { error(res, 404, 'NOT_FOUND', 'Video no encontrado'); return; }
    if (progress === 'forbidden') { error(res, 403, 'FORBIDDEN', 'No tienes acceso a este curso'); return; }
    success(res, progress);
  } catch (err) {
    next(err);
  }
});

export default router;
