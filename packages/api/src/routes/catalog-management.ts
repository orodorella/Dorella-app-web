import { Router, type IRouter, type Request, type Response, type NextFunction } from 'express';
import Busboy from 'busboy';
import sharp from 'sharp';
import { ZodError, z } from 'zod';
import {
  CreateCatalogoSchema, UpdateCatalogoSchema, AddProductosSchema, ReorderSchema,
  CatalogProductQuerySchema, VisibilitySchema, PriceRulesSchema,
} from '../validators/catalog.schema.js';
import * as catalogService from '../services/catalog.service.js';
import { uploadCatalogLogo } from '../services/storage.service.js';
import { success, error } from '../utils/response.js';

const Uuid = z.string().uuid();
const MAX_LOGO = 2 * 1024 * 1024;
const MAX_BANNER = 4 * 1024 * 1024;
const LOGO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Administración de catálogos. `all = false`: el propietario solo ve y edita los
 * suyos (/api/catalogos). `all = true`: administración sobre todos
 * (/api/admin/catalogos, protegido por el permiso catalogs:manage al montarlo).
 */
export function createCatalogManagementRouter(all: boolean): IRouter {
  const router: IRouter = Router();
  const scope = (req: Request): catalogService.Scope => ({ userId: req.user!.id, all });

  const guard = (fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response, next: NextFunction) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof catalogService.CatalogError) return error(res, err.status, err.code, err.message);
      if (err instanceof ZodError) return next(err);
      next(err);
    }
  };

  // Identificadores mal formados: mismo 404 que un catálogo inexistente (nunca 500).
  router.param('id', (req, res, next, value) => {
    if (!Uuid.safeParse(value).success) return error(res, 404, 'NOT_FOUND', 'Catálogo no encontrado');
    next();
  });
  router.param('productId', (req, res, next, value) => {
    if (!Uuid.safeParse(value).success) return error(res, 404, 'NOT_FOUND', 'Producto no encontrado');
    next();
  });

  router.get('/', guard(async (req, res) => { success(res, await catalogService.getCatalogos(scope(req))); }));

  router.get('/productos', guard(async (req, res) => {
    const input = CatalogProductQuerySchema.parse(req.query);
    const result = await catalogService.getSelectableProductsForCatalog(req.user?.tier ?? null, { ...input, isActive: true });
    success(res, result.data, 200, result.meta);
  }));

  router.post('/', guard(async (req, res) => {
    const input = CreateCatalogoSchema.parse(req.body);
    success(res, catalogService.forOwner(await catalogService.createCatalogo(scope(req), input), scope(req)), 201);
  }));

  router.get('/:id', guard(async (req, res) => {
    const catalogo = await catalogService.getCatalogoById(req.params.id as string, scope(req));
    if (!catalogo) return error(res, 404, 'NOT_FOUND', 'Catálogo no encontrado');
    success(res, catalogo);
  }));

  router.put('/:id', guard(async (req, res) => {
    const input = UpdateCatalogoSchema.parse(req.body);
    success(res, catalogService.forOwner(await catalogService.updateCatalogo(req.params.id as string, scope(req), input), scope(req)));
  }));

  router.delete('/:id', guard(async (req, res) => {
    const result = await catalogService.deleteCatalogo(req.params.id as string, scope(req));
    success(res, { id: result.id, deleted: true });
  }));

  router.post('/:id/toggle', guard(async (req, res) => {
    const result = await catalogService.toggleCatalogo(req.params.id as string, scope(req), req.user!.id);
    success(res, { id: result.id, activo: result.activo });
  }));

  router.post('/:id/bloquear', guard(async (req, res) => {
    const result = await catalogService.lockCatalogo(req.params.id as string, scope(req), req.user!.id);
    success(res, { id: result.id, activo: result.activo });
  }));

  router.post('/:id/productos', guard(async (req, res) => {
    const { productos } = AddProductosSchema.parse(req.body);
    success(res, await catalogService.addProductos(req.params.id as string, scope(req), productos), 201);
  }));

  router.post('/:id/productos/todos', guard(async (req, res) => {
    success(res, await catalogService.addAllActiveProductos(req.params.id as string, scope(req)), 201);
  }));

  // Rutas estáticas antes de /:id/productos/:productId
  router.patch('/:id/productos/orden', guard(async (req, res) => {
    const { orden } = ReorderSchema.parse(req.body);
    await catalogService.reorderProductos(req.params.id as string, scope(req), orden);
    success(res, { reordered: true });
  }));

  router.patch('/:id/productos/:productId/visibilidad', guard(async (req, res) => {
    const { visible } = VisibilitySchema.parse(req.body);
    success(res, await catalogService.setVisibility(req.params.id as string, scope(req), req.params.productId as string, visible));
  }));

  router.delete('/:id/productos/:productId', guard(async (req, res) => {
    success(res, await catalogService.removeProducto(req.params.id as string, scope(req), req.params.productId as string));
  }));

  router.get('/:id/reglas', guard(async (req, res) => {
    success(res, await catalogService.getRules(req.params.id as string, scope(req)));
  }));

  router.put('/:id/reglas', guard(async (req, res) => {
    const { reglas } = PriceRulesSchema.parse(req.body);
    success(res, await catalogService.replaceRules(req.params.id as string, scope(req), reglas));
  }));

  const imageUpload = (kind: 'logo' | 'banner') => (req: Request, res: Response, next: NextFunction) => {
    const maxSize = kind === 'logo' ? MAX_LOGO : MAX_BANNER;
    const noun = kind === 'logo' ? 'El logo' : 'La portada';
    const id = req.params.id as string;
    catalogService.getCatalogoById(id, scope(req)).then((catalogo) => {
      if (!catalogo) return error(res, 404, 'NOT_FOUND', 'Catálogo no encontrado');
      if (!(req.headers['content-type'] || '').includes('multipart/form-data')) return error(res, 400, 'INVALID_CONTENT_TYPE', 'Se esperaba multipart/form-data');

      const busboy = Busboy({ headers: req.headers, limits: { files: 1, fileSize: maxSize } });
      let file: { buffer: Buffer; filename: string; mimetype: string } | null = null;
      let tooLarge = false;
      let failed = false;
      const fail = () => { if (!failed && !res.headersSent) { failed = true; error(res, 400, 'INVALID_UPLOAD', 'La subida está incompleta o mal formada'); } };
      busboy.on('file', (_f, stream, info) => {
        // El flujo del archivo emite su propio «error» si el cuerpo se corta (multipart truncado). Sin este escucha,
        // Node lo trata como excepción no capturada y tumba el proceso de la API.
        stream.on('error', fail);
        if (!LOGO_TYPES.includes(info.mimeType)) { stream.resume(); return; }
        const chunks: Buffer[] = [];
        stream.on('data', (c: Buffer) => chunks.push(c));
        stream.on('limit', () => { tooLarge = true; });
        stream.on('end', () => { file = { buffer: Buffer.concat(chunks), filename: info.filename, mimetype: info.mimeType }; });
      });
      busboy.on('error', fail);
      req.on('aborted', () => { failed = true; });
      req.on('error', fail);
      busboy.on('finish', async () => {
        if (failed) return;
        try {
          if (tooLarge) return error(res, 413, 'FILE_TOO_LARGE', `${noun} no puede superar ${maxSize / 1024 / 1024} MB`);
          if (!file) return error(res, 400, 'NO_VALID_FILE', 'Sube una imagen jpg, png o webp');
          const upload = file as { buffer: Buffer; filename: string; mimetype: string };
          // Un archivo que no es una imagen real (aunque diga serlo) es un error del usuario, no del servidor.
          const meta = await sharp(upload.buffer, { failOn: 'error' }).metadata().catch(() => null);
          if (!meta?.width || !meta.height) return error(res, 400, 'INVALID_IMAGE', 'El archivo no es una imagen válida');
          const url = await uploadCatalogLogo(id, { ...upload, filename: `${kind === 'banner' ? 'banner-' : ''}${Date.now()}-${upload.filename}` });
          if (kind === 'logo') { await catalogService.setLogo(id, scope(req), url); success(res, { logo_url: url }); }
          else { await catalogService.setBanner(id, scope(req), url); success(res, { banner_url: url }); }
        } catch (err) { next(err); }
      });
      req.pipe(busboy);
    }).catch(next);
  };
  router.post('/:id/logo', imageUpload('logo'));
  router.post('/:id/banner', imageUpload('banner'));

  return router;
}
