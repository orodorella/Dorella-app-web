import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import { env } from './config/env.js';
import { authMiddleware } from './middleware/auth.js';
import { generalLimiter } from './middleware/rateLimiter.js';
import { trustedClientIp } from './middleware/clientIp.js';
import { errorHandler } from './middleware/errorHandler.js';
import { success } from './utils/response.js';
import authRoutes from './routes/auth.routes.js';
import productsRoutes from './routes/products.routes.js';
import categoriesRoutes from './routes/categories.routes.js';
import adminProductsRoutes from './routes/admin/products.routes.js';
import adminCategoriesRoutes from './routes/admin/categories.routes.js';
import ordersRoutes from './routes/orders.routes.js';
import adminOrdersRoutes from './routes/admin/orders.routes.js';
import adminUsersRoutes from './routes/admin/users.routes.js';
import adminDashboardRoutes from './routes/admin/dashboard.routes.js';
import adminSalesRoutes from './routes/admin/sales.routes.js';
import adminCommissionsRoutes from './routes/admin/commissions.routes.js';
import adminFinanceRoutes from './routes/admin/finance.routes.js';
import adminExpensesRoutes from './routes/admin/expenses.routes.js';
import adminAcademyRoutes from './routes/admin/academy.routes.js';
import academyRoutes from './routes/academy.routes.js';
import adminCatalogRoutes from './routes/admin/catalog.routes.js';
import adminAssemblyRoutes from './routes/admin/assembly.routes.js';
import adminBlogRoutes from './routes/admin/blog.routes.js';
import blogPublicRoutes from './routes/blog-public.routes.js';
import { startBlogGenerationWorker } from './services/blog-generation.service.js';
import catalogRoutes from './routes/catalog.routes.js';
import paymentsRoutes from './routes/payments.routes.js';
import { startReservationCleanup } from './services/inventory-reservation.service.js';
import { startFifoCostingWorker } from './services/lot.service.js';

const app: ReturnType<typeof express> = express();

// Railway terminates TLS and forwards the real client IP through one trusted
// proxy hop. This must be set before express-rate-limit reads req.ip.
app.set('trust proxy', 1);

app.use(helmet());
app.use(cors({
  origin: env.CORS_ORIGIN,
  credentials: true,
}));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));
app.use(trustedClientIp);
app.use(generalLimiter);
app.use(authMiddleware);

app.get('/api/health', (_req, res) => {
  success(res, { status: 'ok', timestamp: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api/products', productsRoutes);
app.use('/api/categories', categoriesRoutes);
app.use('/api/admin/ensamblados', adminAssemblyRoutes);
app.use('/api/admin/blog', adminBlogRoutes);
app.use('/api/blog', blogPublicRoutes);
app.use('/api/admin/products', adminProductsRoutes);
app.use('/api/admin/categories', adminCategoriesRoutes);
app.use('/api/orders', ordersRoutes);
app.use('/api/admin/orders', adminOrdersRoutes);
app.use('/api/admin/users', adminUsersRoutes);
app.use('/api/admin/dashboard', adminDashboardRoutes);
app.use('/api/admin/sales', adminSalesRoutes);
app.use('/api/admin/commissions', adminCommissionsRoutes);
app.use('/api/admin/finance', adminFinanceRoutes);
app.use('/api/admin/expenses', adminExpensesRoutes);
app.use('/api/admin/academy', adminAcademyRoutes);
app.use('/api/academy', academyRoutes);
app.use('/api/admin/catalogos', adminCatalogRoutes);
app.use('/api/catalogos', catalogRoutes);
app.use('/api/payments', paymentsRoutes);

app.use(errorHandler);

app.listen(env.PORT, () => {
  console.log(`API running on http://localhost:${env.PORT}`);
  startReservationCleanup();
  // Costeo FIFO automático de pedidos pagados (idempotente, con reintentos); no depende de abrir reportes.
  startFifoCostingWorker();
  // Generación programada de BORRADORES del blog: solo con BLOG_GENERATION_WORKER=true.
  startBlogGenerationWorker();
});

export default app;
