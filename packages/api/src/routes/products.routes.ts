import { Router, type IRouter } from 'express';
import { z } from 'zod';
import { ProductQuerySchema } from '../validators/product.schema.js';
import * as inventoryService from '../services/inventory.service.js';
import { publicLimiter } from '../middleware/rateLimiter.js';
import { success, error } from '../utils/response.js';

const router: IRouter = Router();

router.get('/', publicLimiter, async (req, res, next) => {
  try {
    const parsed = ProductQuerySchema.safeParse(req.query);
    const filters = parsed.success
      ? {
          categoria: parsed.data.categoria,
          search: parsed.data.search,
          soloDisponibles: parsed.data.soloDisponibles,
          sort: parsed.data.sort,
        }
      : {};

    const tier = req.user?.tier ?? null;
    const result = await inventoryService.getProducts(tier, filters, req.query as Record<string, unknown>);

    success(res, result.data, 200, result.meta);
  } catch (err) {
    next(err);
  }
});

router.get('/featured', async (req, res, next) => {
  try {
    const tier = req.user?.tier ?? null;
    const products = await inventoryService.getFeaturedProducts(tier);
    success(res, products);
  } catch (err) {
    next(err);
  }
});

// Revalidación del carrito: disponibilidad actual de los productos guardados en el navegador.
// Solo devuelve unidades vendibles y si el producto sigue publicado; nunca precios ni stock físico/reservado.
const AvailabilitySchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(200) });
router.post('/disponibilidad', publicLimiter, async (req, res, next) => {
  try {
    const parsed = AvailabilitySchema.safeParse(req.body);
    if (!parsed.success) {
      error(res, 400, 'VALIDATION_ERROR', 'Lista de productos inválida');
      return;
    }
    success(res, await inventoryService.getAvailability(parsed.data.ids));
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const tier = req.user?.tier ?? null;
    const product = await inventoryService.getProductById(req.params.id, tier);

    if (!product) {
      error(res, 404, 'NOT_FOUND', 'Producto no encontrado');
      return;
    }

    success(res, product);
  } catch (err) {
    next(err);
  }
});

export default router;
