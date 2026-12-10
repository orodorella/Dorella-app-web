# Pruebas visuales de la tienda web (Playwright)

Solo contra un entorno **local y aislado** con datos ficticios; jamás contra producción.

1. Base Postgres local desechable con el esquema completo (migraciones 0001–0050).
2. Sembrar datos ficticios: usuarios `ana@dorella.test` (por_mayor), `beto@dorella.test`, `detal@dorella.test`, `admin@dorella.test`
   y catálogos con los slugs que usa `tienda.spec.ts` (`joyas-ana-tienda`, `tienda-minima`, `tienda-vacia`, `catalogo-clasico`,
   `catalogo-editorial`, `catalogo-minimal`, `tienda-beto`).
3. Levantar API y web (`next build` + `next start`) con variables locales y definir `E2E_BASE_URL` y `E2E_API_URL`.
4. `pnpm --filter web exec playwright test` — las capturas quedan en `e2e/capturas/` (no se versionan).
