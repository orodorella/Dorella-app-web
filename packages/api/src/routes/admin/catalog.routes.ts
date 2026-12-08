import { Router, type IRouter } from 'express';
import { requireAuth } from '../../middleware/requireRole.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { createCatalogManagementRouter } from '../catalog-management.js';

const router: IRouter = Router();
router.use(requireAuth, requirePermission('catalogs:manage'));
router.use(createCatalogManagementRouter(true));

export default router;
