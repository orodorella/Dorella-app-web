# Catálogos — diseño «Tienda web»

Cuarto diseño de los catálogos personalizados (junto a Clásico, Editorial y Minimalista, que no cambian). Convierte el enlace
público `/c/<slug>` en una vitrina tipo tienda web del mayorista: cabecera con logo, buscador y categorías; portada; destacados;
cuadrícula; ficha de producto (`/c/<slug>/p/<id>`) y pie de página. Sin carrito, pagos ni pedidos: el contacto es por WhatsApp.

## Decisiones
- **Sin migración.** La opción vive en `catalogos.configuracion` (JSON): `plantilla: 'tienda'` y campos opcionales
  `banner_url, bienvenida, eslogan, texto_comercial, estilo_botones, instagram, facebook, tiktok, ciudad, destacados`.
  Cambiar de diseño no toca productos, reglas de precio, visibilidad ni el resto de la configuración.
- **Mismas rutas y misma lógica.** Se reutiliza `GET /api/catalogos/p/:slug` (precios, visibilidad y lista blanca ya existentes).
  Los diseños anteriores NO reciben los campos nuevos (hay prueba que lo verifica).
- **SKU sin exponerlo.** La búsqueda por código usa `GET /api/catalogos/p/:slug/buscar?q=` (solo tienda web), que devuelve
  únicamente ids de productos visibles/activos del catálogo, nunca el SKU.
- **Categorías** salen de los productos que el catálogo realmente muestra; no hay categorías vacías.
- **Portada**: `POST /api/(admin/)catalogos/:id/banner` (imagen ≤ 4 MB, mismo almacenamiento y validaciones que el logo).
- **Destacados**: solo productos que ya están en el catálogo; si luego se ocultan o desactivan dejan de mostrarse.
- Corrección incluida: `canUseCatalogs` (web) comparaba con `por_mayor/gran_mayor`, pero el cliente guarda `mayorista/granmayorista`;
  los mayoristas no veían «Nuevo» ni «Mis Catálogos». Ahora acepta ambos nombres (el API ya decidía bien).

## Probarlo localmente
Requiere un Postgres LOCAL desechable (nunca producción):
```
# API (pruebas de integración)
TEST_DATABASE_URL=postgresql://…@127.0.0.1:<puerto>/<base_local> pnpm --filter api exec vitest run src/tests/catalog-tienda.integration.test.ts
# Web (unitarias)
pnpm --filter web exec vitest run tests/catalogo-tienda.test.tsx
# Visuales (ver packages/web/e2e/README.md)
E2E_BASE_URL=http://localhost:3502 E2E_API_URL=http://127.0.0.1:3501 pnpm --filter web exec playwright test
```
Para verlo a mano: crear un catálogo con el diseño «Tienda web» desde **Mis Catálogos → Nuevo** (mayorista) o
**Administración → Catálogos** (para un cliente), completar «Opciones de la tienda web» en la pestaña de diseño y abrir el enlace.
