import { Router, type IRouter } from 'express';
import { z } from 'zod';
import * as catalogService from '../services/catalog.service.js';
import { success, error } from '../utils/response.js';

/** Vista pública de un catálogo (sin sesión). Todo fallo de acceso es el mismo 404. */
const router: IRouter = Router();
const notFound = (res: Parameters<typeof error>[0]) => error(res, 404, 'NOT_FOUND', 'Catálogo no encontrado');
const SlugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100);

router.get('/:slug', async (req, res, next) => {
  try {
    const slug = SlugSchema.safeParse(req.params.slug);
    if (!slug.success) return notFound(res);
    const catalogo = await catalogService.getCatalogoPublico(slug.data);
    if (!catalogo) return notFound(res);
    success(res, catalogo);
  } catch (err) { next(err); }
});

// Búsqueda por SKU (tienda web): devuelve solo ids; el SKU no se publica.
router.get('/:slug/buscar', async (req, res, next) => {
  try {
    const slug = SlugSchema.safeParse(req.params.slug);
    const q = z.string().max(60).safeParse(req.query.q ?? '');
    if (!slug.success || !q.success) return notFound(res);
    const data = await catalogService.buscarPorSkuPublico(slug.data, q.data);
    if (!data) return notFound(res);
    success(res, data);
  } catch (err) { next(err); }
});

router.get('/:slug/productos/:productId', async (req, res, next) => {
  try {
    const slug = SlugSchema.safeParse(req.params.slug);
    const productId = z.string().uuid().safeParse(req.params.productId);
    if (!slug.success || !productId.success) return notFound(res);
    const data = await catalogService.getProductoPublico(slug.data, productId.data);
    if (!data) return notFound(res);
    success(res, data);
  } catch (err) { next(err); }
});

export default router;
