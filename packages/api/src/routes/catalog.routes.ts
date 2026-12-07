import { Router, type IRouter } from 'express';
import { requireAuth } from '../middleware/requireRole.js';
import catalogPublicRoutes from './catalog-public.routes.js';
import { createCatalogManagementRouter } from './catalog-management.js';
import { canOwnCatalogs } from '../services/catalog-access.js';
import { prisma } from '../config/db.js';
import { error } from '../utils/response.js';

const router: IRouter = Router();

// Público (sin sesión): debe ir antes de requireAuth.
router.use('/p', catalogPublicRoutes);

// CREAR un catálogo nuevo: solo clientes mayoristas (o administración). Se valida contra la BASE (nivel/rol vigentes), no contra el
// token. NO se toca lo que ya existe: los catálogos creados antes de esta regla (y sus enlaces públicos) siguen funcionando y su
// propietario puede seguir gestionándolos; la decisión de retirarlos es del negocio. Ver services/catalog-access.ts.
router.post('/', requireAuth, async (req, res, next) => {
  try {
    const u = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { role: true, tier: true, isActive: true } });
    if (!u || !u.isActive || !canOwnCatalogs(u)) return error(res, 403, 'CATALOG_ACCESS_RESTRICTED', 'Crear catálogos personalizados está disponible solo para clientes mayoristas');
    next();
  } catch (err) { next(err); }
});

// Propietario: solo sus catálogos.
router.use(requireAuth, createCatalogManagementRouter(false));

export default router;
