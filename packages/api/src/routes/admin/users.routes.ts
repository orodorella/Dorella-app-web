import { Router, type IRouter } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../../middleware/requireRole.js';
import { recordAudit } from '../../services/audit.service.js';
import { securityNotices, sendSecurityEmailSafely } from '../../services/security-email.service.js';
import { changeCustomerTier, CustomerTierError } from '../../services/customer-tier.service.js';
import { prisma } from '../../config/db.js';
import { env } from '../../config/env.js';
import { parsePagination, buildMeta } from '../../utils/pagination.js';
import { success, error } from '../../utils/response.js';

const router: IRouter = Router();

const ChangeTierSchema = z.object({
  tier: z.enum(['detal', 'por_mayor', 'gran_mayor']),
});

const ChangeRoleSchema = z.object({
  role: z.enum(['cliente', 'admin', 'comercial', 'bodega']),
});

router.use(requireAuth);
router.use(requireRole('admin'));

function isProtectedApproverEmail(email: string) {
  if (!env.ROLE_CHANGE_APPROVER_EMAIL) return false;
  return email.trim().toLowerCase() === env.ROLE_CHANGE_APPROVER_EMAIL.trim().toLowerCase();
}

router.get('/', async (req, res, next) => {
  try {
    const { page, pageSize } = parsePagination(req.query as Record<string, unknown>);
    const search = req.query.search as string | undefined;
    const tierFilter = req.query.tier as string | undefined;

    const where: Record<string, unknown> = {};
    if (search) {
      where.OR = [
        { nombre: { contains: search, mode: 'insensitive' } },
        { apellido: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { empresa: { contains: search, mode: 'insensitive' } },
      ];
    }

    if (tierFilter && ['detal', 'por_mayor', 'gran_mayor'].includes(tierFilter)) {
      where.tier = tierFilter;
    }

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: {
          id: true,
          email: true,
          nombre: true,
          apellido: true,
          telefono: true,
          empresa: true,
          nit: true,
          direccion: true,
          ciudad: true,
          departamento: true,
          role: true,
          tier: true,
          isActive: true,
          emailVerifiedAt: true,
          totalComprasAcumulado: true,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.user.count({ where }),
    ]);

    success(
      res,
      users.map(({ emailVerifiedAt, ...user }) => ({
        ...user,
        emailVerified: emailVerifiedAt !== null,
        totalComprasAcumulado: Number(user.totalComprasAcumulado),
        createdAt: user.createdAt.toISOString(),
        updatedAt: user.updatedAt.toISOString(),
      })),
      200,
      buildMeta(page, pageSize, total),
    );
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        email: true,
        nombre: true,
        apellido: true,
        telefono: true,
        empresa: true,
        nit: true,
        direccion: true,
        ciudad: true,
        departamento: true,
        role: true,
        tier: true,
        isActive: true,
        emailVerifiedAt: true,
        totalComprasAcumulado: true,
        createdAt: true,
        updatedAt: true,
        orders: {
          select: { id: true, orderNumber: true, status: true, total: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
      },
    });

    if (!user) {
      error(res, 404, 'NOT_FOUND', 'Usuario no encontrado');
      return;
    }

    const { emailVerifiedAt, ...detail } = user;
    success(res, {
      ...detail,
      emailVerified: emailVerifiedAt !== null,
      totalComprasAcumulado: Number(user.totalComprasAcumulado),
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
      orders: user.orders.map((order) => ({
        ...order,
        total: Number(order.total),
        createdAt: order.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/orders', async (req, res, next) => {
  try {
    const { page, pageSize } = parsePagination(req.query as Record<string, unknown>);

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where: { userId: req.params.id },
        select: { id: true, orderNumber: true, status: true, total: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.order.count({ where: { userId: req.params.id } }),
    ]);

    success(
      res,
      orders.map((order) => ({ ...order, total: Number(order.total), createdAt: order.createdAt.toISOString() })),
      200,
      buildMeta(page, pageSize, total),
    );
  } catch (err) {
    next(err);
  }
});

router.patch('/:id/tier', async (req, res, next) => {
  try {
    const { tier: newTier } = ChangeTierSchema.parse(req.body);
    success(res, await changeCustomerTier(req.params.id, newTier, req.user!.id, { allowStaffTargets: true }));
  } catch (err) {
    if (err instanceof CustomerTierError) {
      error(res, err.status, err.code, err.message);
      return;
    }
    next(err);
  }
});

router.patch('/:id/role', async (req, res, next) => {
  try {
    const { role: newRole } = ChangeRoleSchema.parse(req.body);

    if (req.params.id === req.user!.id) {
      error(res, 400, 'CANNOT_CHANGE_OWN_ROLE', 'No puedes cambiar tu propio rol.');
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: req.params.id },
      select: { id: true, email: true, role: true, isActive: true, emailVerifiedAt: true },
    });

    if (!user) {
      error(res, 404, 'NOT_FOUND', 'Usuario no encontrado');
      return;
    }

    if (!user.isActive) {
      error(res, 400, 'USER_INACTIVE', 'No se puede cambiar un usuario inactivo.');
      return;
    }

    // Un rol del panel solo se asigna a quien acreditó el correo (la cuenta pudo registrarla otra persona).
    if (newRole !== 'cliente' && !user.emailVerifiedAt) {
      error(res, 409, 'EMAIL_NOT_VERIFIED', 'Esta cuenta no tiene el correo verificado. La persona debe confirmarlo antes de recibir un rol.');
      return;
    }

    if (isProtectedApproverEmail(user.email)) {
      error(res, 400, 'CANNOT_CHANGE_APPROVER_ROLE', 'No se puede cambiar el rol del usuario aprobador.');
      return;
    }

    if (user.role === newRole) {
      error(res, 400, 'SAME_ROLE', 'El usuario ya tiene este rol');
      return;
    }

    const updated = await prisma.user.update({
      where: { id: req.params.id },
      data: { role: newRole },
      select: { id: true, email: true, nombre: true, role: true },
    });

    await recordAudit({ actorId: req.user!.id, action: 'user.role_changed', entityType: 'user', entityId: updated.id, before: { role: user.role }, after: { role: updated.role } });
    const labels: Record<string, string> = { cliente: 'Cliente', admin: 'Administrador', comercial: 'Comercial', bodega: 'Bodega' };
    await sendSecurityEmailSafely(securityNotices.roleChanged(updated.email, updated.nombre, labels[updated.role] ?? updated.role), 'cambio de rol');
    success(res, updated);
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    if (req.params.id === req.user!.id) {
      error(res, 400, 'CANNOT_DELETE_SELF', 'No puedes eliminar tu propia cuenta.');
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: req.params.id },
      select: { id: true, email: true, isActive: true },
    });

    if (!user) {
      error(res, 404, 'NOT_FOUND', 'Usuario no encontrado');
      return;
    }

    if (isProtectedApproverEmail(user.email)) {
      error(res, 400, 'CANNOT_DELETE_APPROVER', 'No se puede eliminar la cuenta del usuario aprobador.');
      return;
    }

    const updated = await prisma.user.update({
      where: { id: req.params.id },
      data: { isActive: false, deactivatedAt: new Date(), deactivatedBy: req.user!.id },
      select: { id: true, isActive: true },
    });

    success(res, updated);
  } catch (err) {
    next(err);
  }
});

export default router;
