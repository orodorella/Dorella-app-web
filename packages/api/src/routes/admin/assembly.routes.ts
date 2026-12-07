import { Router, type IRouter } from 'express';
import { requireAuth } from '../../middleware/requireRole.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { success, error } from '../../utils/response.js';
import { CommissionError, assertUuid } from '../../services/commission.service.js';
import * as assembly from '../../services/assembly.service.js';
import { AssembleSchema, CreateRecipeSchema, EstimateQuerySchema, RevertSchema, UpdateRecipeSchema } from '../../validators/assembly.schema.js';

const router: IRouter = Router();

// Recetas, costos y movimientos de inventario: solo quien tiene 'assemblies:manage' (admin).
router.use(requireAuth);
router.use(requirePermission('assemblies:manage'));

type Next = (e?: unknown) => void;
const fail = (res: Parameters<typeof error>[0], err: unknown, next: Next) => {
  if (err instanceof CommissionError) return error(res, err.status, err.code, err.message);
  next(err);
};
const id = (v: unknown, label: string) => assertUuid(v, label);

router.get('/recetas', async (_req, res, next) => {
  try { success(res, await assembly.listRecipes()); } catch (err) { fail(res, err, next); }
});

router.post('/recetas', async (req, res, next) => {
  try {
    const body = CreateRecipeSchema.parse(req.body);
    const created = await assembly.createRecipe({ ...body, actorId: req.user!.id });
    success(res, await assembly.getRecipe(created.id), 201);
  } catch (err) { fail(res, err, next); }
});

router.get('/recetas/:id', async (req, res, next) => {
  try { success(res, await assembly.getRecipe(id(req.params.id, 'Receta'))); } catch (err) { fail(res, err, next); }
});

router.put('/recetas/:id', async (req, res, next) => {
  try {
    const rid = id(req.params.id, 'Receta');
    await assembly.updateRecipe(rid, { ...UpdateRecipeSchema.parse(req.body), actorId: req.user!.id });
    success(res, await assembly.getRecipe(rid));
  } catch (err) { fail(res, err, next); }
});

router.delete('/recetas/:id', async (req, res, next) => {
  try { success(res, await assembly.deleteRecipe(id(req.params.id, 'Receta'), req.user!.id)); } catch (err) { fail(res, err, next); }
});

router.get('/recetas/:id/estimacion', async (req, res, next) => {
  try {
    const q = EstimateQuerySchema.parse(req.query);
    success(res, await assembly.estimateAssembly(id(req.params.id, 'Receta'), q.cantidad, q.margen));
  } catch (err) { fail(res, err, next); }
});

router.post('/recetas/:id/ensamblar', async (req, res, next) => {
  try {
    const body = AssembleSchema.parse(req.body);
    const result = await assembly.assemble(id(req.params.id, 'Receta'), { ...body, actorId: req.user!.id });
    success(res, { id: result.run.id, duplicado: result.duplicate, cantidad: result.run.cantidad, costoTotal: Number(result.run.costoTotal), costoUnitario: Number(result.run.costoUnitario) }, result.duplicate ? 200 : 201);
  } catch (err) { fail(res, err, next); }
});

router.get('/ensamblajes', async (req, res, next) => {
  try {
    const productId = typeof req.query.productId === 'string' ? id(req.query.productId, 'Producto') : undefined;
    success(res, await assembly.listRuns({ productId }));
  } catch (err) { fail(res, err, next); }
});

router.get('/ensamblajes/:id', async (req, res, next) => {
  try { success(res, await assembly.getRun(id(req.params.id, 'Ensamble'))); } catch (err) { fail(res, err, next); }
});

router.post('/ensamblajes/:id/revertir', async (req, res, next) => {
  try {
    const body = RevertSchema.parse(req.body);
    success(res, await assembly.revertAssembly(id(req.params.id, 'Ensamble'), { motivo: body.motivo, actorId: req.user!.id }));
  } catch (err) { fail(res, err, next); }
});

export default router;
