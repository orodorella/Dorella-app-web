# Rendimiento de la Tienda web — diagnóstico, cambios y mediciones

## Causas reales de la lentitud (medidas, no supuestas)
1. **Cada clic era un viaje completo al servidor.** Abrir una ficha pedía al Worker la página de la ficha (render de servidor → API Railway → Supabase)
   y, después, descargar el JavaScript de esa ruta. Sin `loading.tsx` ni datos en el navegador, la pantalla quedaba congelada ~2,4 s (escritorio) – 3,8 s (móvil).
2. **Tormenta de prefetch.** `next/link` hacía prefetch de la ficha de CADA tarjeta visible (4 al cargar, 7 al cambiar de categoría…). Cada uno era un
   render de servidor + dos llamadas a la API que nunca se reutilizaban: carga duplicada que además competía con el clic real.
3. **La API encadenaba ~6 consultas** por vista pública (catálogo → propietario → reglas → filas → productos → categorías), y la ficha las repetía en
   dos llamadas seguidas (producto y luego catálogo). Con ~150 ms por consulta a la base, eran ~1,1 s por llamada.
4. **Fotos originales sin redimensionar.** `images.unoptimized` sirve el archivo tal cual de Supabase (hay PNG de 275 KB, `Cache-Control: private, no-cache`:
   el navegador las revalida siempre). 8 tarjetas = 655 KB; en móvil esto dominaba el LCP (5,6 s) y hacía lento «volver».
5. **Catálogos grandes montados enteros.** 440 productos = 4.177 nodos DOM y 890 KB de HTML; «volver» tardaba 6,9 s en móvil.
6. Menor: dos peticiones 401 (`/auth/me`, `/auth/refresh`) y errores de consola en cada carga de la tienda pública.

Descartado con medición: el tamaño de JS (174 KB, igual antes y después) y el cálculo de precios (es aritmética en memoria; el costo estaba en las consultas).

## Cambios
| Cambio | Archivos | Efecto |
|---|---|---|
| Navegación dentro de la tienda en el navegador (portada, categorías, búsqueda, ficha, «Atrás/Adelante», scroll) con `history.pushState`; cada vista conserva su URL | `tienda/TiendaApp.tsx` (+ vistas) | clic → ficha 2,4 s → ~20 ms |
| Sin prefetch en tarjetas/enlaces | `TiendaProductCard`, `TiendaLayout`, `TiendaProducto` | 0 peticiones `_rsc` |
| **Validación en segundo plano, sin caché persistente**: al abrir una ficha se consulta la API; si el producto se retiró/ocultó → «ya no está disponible»; si el precio cambió → se actualiza; si el catálogo se desactivó → «ya no está disponible». La portada se revalida si pasó > 60 s o al volver a la pestaña | `TiendaApp.tsx` | consistencia |
| API: 1 consulta de catálogo+propietario, luego reglas y filas (join) **en paralelo** (6 → 2 niveles) | `catalog.service.ts` | API 1,1 s → 0,36 s; respuestas byte a byte idénticas |
| Ficha = una sola llamada (sale del catálogo) en vez de dos encadenadas | `app/c/[slug]/p/[productId]/page.tsx` | menos TTFB en enlaces directos |
| Fotos redimensionadas y cacheadas por Cloudflare (`/cdn-cgi/image/`, srcset) con **retorno automático al original** si falla | `tienda/TiendaImg.tsx` | imágenes 655 KB → 66 KB |
| Segunda foto de la tarjeta solo al apuntar | `TiendaProductCard` | no duplica bytes |
| Cuadrícula por tandas de 24 (IntersectionObserver + botón) | `TiendaHome.tsx` | DOM 4.177 → 438 |
| La tienda pública no restaura sesión | `AuthProvider.tsx`, `public-routes.ts` | 0 errores de consola |

## Mediciones (entorno local aislado, datos ficticios)
Metodología: Chromium (Playwright), contexto nuevo por ejecución (caché fría), 6 ejecuciones por celda (5 en «antes» móvil), p50 y p95.
Escritorio: 20 ms RTT, 10 Mbps. Móvil: Pixel 7, 4G rápido (150 ms RTT, 1,6 Mbps) y CPU 4× más lenta.
Latencias de producción emuladas: +100 ms Worker→API y 150 ms por consulta a la base (calibradas con mediciones públicas de solo lectura:
`/c/inexistente` 0,74–1,25 s, `/api/health` 0,39 s, un catálogo inexistente 0,68–0,78 s). Dos catálogos: 40 productos y 440 productos.
**Limitación:** `/cdn-cgi/image/` se emuló con sharp (redimensionado real, mismo ancho de banda compartido y latencia); los valores reales en
producción medidos con `curl`: una foto de 275 KB → 5,5 KB, `CF-Cache-Status: HIT`, 0,29 s. Las cifras absolutas de producción serán distintas;
las proporciones son lo comparable. No se pudo medir una tienda real en producción (no se crean datos reales).


### joyas-ana-tienda|escritorio   (antes n=6 / después n=6)
| Métrica | p50 antes | p50 después | p95 antes | p95 después |
|---|---|---|---|---|
| Respuesta del servidor (TTFB) | 1490 | 531 | 2461 | 871 |
| Primer contenido (FCP) | 1972 | 864 | 2844 | 1376 |
| Contenido principal (LCP) | 2008 | 888 | 3052 | 1788 |
| Página interactiva | 2223 | 1169 | 3325 | 1937 |
| Clic → ficha visible e interactiva | 2610 | 23 | 3111 | 37 |
| Clic → foto de la ficha cargada | 2610 | 165 | 3111 | 257 |
| Volver al catálogo | 198 | 109 | 280 | 145 |
| Cambio de categoría | 26 | 8 | 33 | 11 |
| Búsqueda (escribir → resultados) | 390 | 292 | 604 | 373 |
| Peso de la carga inicial (KB) | 958 | 364 | 958 | 364 |
|   de ellos, imágenes (KB) | 655 | 66 | 655 | 66 |
| Nodos DOM | 593 | 461 | 600 | 464 |
| Errores de consola | 4 | 0 | 4 | 0 |

### joyas-ana-tienda|movil   (antes n=5 / después n=6)
| Métrica | p50 antes | p50 después | p95 antes | p95 después |
|---|---|---|---|---|
| Respuesta del servidor (TTFB) | 1289 | 654 | 2313 | 737 |
| Primer contenido (FCP) | 3956 | 1780 | 4864 | 2180 |
| Contenido principal (LCP) | 5592 | 1780 | 7844 | 2180 |
| Página interactiva | 6620 | 3462 | 8023 | 4617 |
| Clic → ficha visible e interactiva | 3121 | 101 | 3911 | 162 |
| Clic → foto de la ficha cargada | 3122 | 588 | 3911 | 882 |
| Volver al catálogo | 796 | 436 | 1387 | 846 |
| Cambio de categoría | 136 | 40 | 279 | 101 |
| Búsqueda (escribir → resultados) | 417 | 379 | 660 | 443 |
| Peso de la carga inicial (KB) | 955 | 458 | 955 | 458 |
|   de ellos, imágenes (KB) | 655 | 160 | 655 | 160 |
| Nodos DOM | 603 | 470 | 603 | 470 |
| Errores de consola | 4 | 0 | 4 | 0 |

### tienda-grande|escritorio   (antes n=6 / después n=6)
| Métrica | p50 antes | p50 después | p95 antes | p95 después |
|---|---|---|---|---|
| Respuesta del servidor (TTFB) | 1245 | 487 | 1779 | 517 |
| Primer contenido (FCP) | 1704 | 672 | 2668 | 712 |
| Contenido principal (LCP) | 1744 | 816 | 3068 | 1164 |
| Página interactiva | 1936 | 818 | 4028 | 923 |
| Clic → ficha visible e interactiva | 2415 | 9 | 2810 | 21 |
| Clic → foto de la ficha cargada | 2415 | 147 | 2810 | 217 |
| Volver al catálogo | 439 | 38 | 538 | 48 |
| Cambio de categoría | 264 | 10 | 469 | 15 |
| Búsqueda (escribir → resultados) | 796 | 270 | 1398 | 333 |
| Peso de la carga inicial (KB) | 894 | 353 | 894 | 353 |
|   de ellos, imágenes (KB) | 541 | 43 | 541 | 43 |
| Nodos DOM | 4177 | 438 | 4189 | 438 |
| Errores de consola | 4 | 0 | 4 | 0 |

### tienda-grande|movil   (antes n=5 / después n=6)
| Métrica | p50 antes | p50 después | p95 antes | p95 después |
|---|---|---|---|---|
| Respuesta del servidor (TTFB) | 1795 | 531 | 2181 | 718 |
| Primer contenido (FCP) | 5124 | 1572 | 6244 | 2484 |
| Contenido principal (LCP) | 5124 | 2752 | 15788 | 4188 |
| Página interactiva | 10619 | 2893 | 17450 | 4516 |
| Clic → ficha visible e interactiva | 3821 | 96 | 4898 | 111 |
| Clic → foto de la ficha cargada | 3821 | 645 | 4899 | 899 |
| Volver al catálogo | 6858 | 279 | 9002 | 365 |
| Cambio de categoría | 170 | 75 | 323 | 121 |
| Búsqueda (escribir → resultados) | 673 | 469 | 921 | 518 |
| Peso de la carga inicial (KB) | 887 | 443 | 894 | 443 |
|   de ellos, imágenes (KB) | 541 | 133 | 541 | 133 |
| Nodos DOM | 4189 | 446 | 4189 | 446 |
| Errores de consola | 4 | 0 | 4 | 0 |

## Qué proviene de qué capa
- **Cloudflare/Worker + Next (RSC):** el viaje por clic y el prefetch (causas 1–2) — eliminados.
- **Railway + Supabase:** consultas encadenadas (causa 3) — 6 → 2 niveles.
- **Imágenes (Supabase Storage → navegador):** causa 4 — dominante en móvil.
- **JavaScript del navegador:** hidratación de cientos de tarjetas (causa 5) — por tandas.

## Riesgos y decisiones de caché
- **No hay caché persistente** de catálogos, fichas ni precios (ni ISR, ni `stale-while-revalidate` en el borde, ni `localStorage`). Los datos viven en la memoria de la
  pestaña y se revalidan: ficha al abrirse, portada tras 60 s o al volver a la pestaña. Una pestaña ya abierta puede mostrar durante
  una fracción de segundo (hasta que responde la API) un dato anterior; igual que antes mostraba el dato hasta recargar. Los enlaces directos y recargas siempre usan datos frescos del servidor (`no-store`).
- **Descartado:** cachear respuestas de la API en el Worker o en el borde (precio antiguo, productos retirados o catálogos desactivados visibles hasta expirar).
- **Imágenes:** la caché de Cloudflare es por URL de foto (cada subida genera un nombre nuevo). Las transformaciones tienen cuota/costo en Cloudflare (hoy responden 200);
  si fallan, la foto vuelve al original automáticamente. Para desactivarlas basta cambiar `RESIZE` en `TiendaImg.tsx`.
- Un enlace compartido a una ficha sigue funcionando (servidor), y «Atrás» tras un enlace directo sale de la tienda (comportamiento esperado).
- Los diseños Clásico, Editorial y Minimalista no cambian (solo se beneficia su ficha de la lectura más rápida de la API).
- Sin cambios de variables, migraciones, carrito, pagos ni pedidos.
