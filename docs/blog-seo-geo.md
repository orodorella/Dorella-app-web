# Blog, SEO y GEO (Fase 3)

## Flujo editorial
`borrador → en_revision → aprobado → publicado ⇄ despublicado`; `rechazado` (con motivo). Solo `publicado` es público.
- Aprobar y publicar son acciones **humanas** (permiso `blog:manage`, solo admin). Hay un CHECK en la base (`blog_articles_*_chk`) que impide
  aprobado/publicado sin aprobación registrada y, para artículos de IA, sin aprobador humano.
- Editar un artículo aprobado/rechazado/despublicado/**programado** lo devuelve a borrador (nueva aprobación). Uno publicado y visible se edita en vivo y debe seguir cumpliendo los requisitos.
- Requisitos para publicar: título ≥ 10, resumen ≥ 50, contenido ≥ 300 caracteres, imagen con texto alternativo, meta descripción ≤ 160 y sin el aviso del borrador simulado.
- Trazabilidad: `blog_article_events` + `audit_log` en cada acción.

## Programación de publicaciones (hora de Colombia)
- En un artículo **aprobado** (o despublicado), «Programar publicación…» fija fecha y hora. El panel y el API interpretan una fecha sin zona
  como **hora de Colombia** (America/Bogota, UTC−5 todo el año); también se acepta un instante ISO con `Z` u offset. Se guarda en UTC.
- Mínimo 2 minutos y máximo 1 año hacia adelante.
- Mecánica sin trabajador y **sin migración**: programar = publicar con `published_at` futuro. Toda consulta pública exige `published_at <= ahora`, así que
  el artículo aparece solo cuando llega la hora (el blog es dinámico; el sitemap puede tardar hasta 10 min en listarlo).
- Garantías de aprobación humana: solo se programa lo **aprobado por una persona** (`blog:manage`, admin); la base rechaza (CHECK) publicado sin aprobación y, para
  IA, sin aprobador humano. **Editar un artículo programado cancela la programación**, borra la aprobación y lo devuelve a borrador (no sale texto no revisado).
- «Cancelar programación» lo devuelve a aprobado (conserva la aprobación). Un programado no se puede despublicar ni eliminar sin cancelar antes.
- Trazabilidad: eventos `programar`, `cancelar_programacion`, `editar_cancela_programacion`.

## Generación con IA (solo borradores)
- Temas y palabras clave: `/admin/blog/generacion`. Configuración (frecuencia, máx. por ejecución/día/mes, proveedor) en `app_settings['blog.generation']`.
- Proveedores (`blog-ai.provider.ts`): **`anthropic`** (real, `fetch` nativo contra la API de mensajes, **sin dependencias nuevas**: `blog-ai-anthropic.ts`) y `simulado` (solo pruebas locales). No se usa el SDK oficial a propósito: arrastra `@opentelemetry/api` al lockfile compartido y eso cambiaba el Worker de Cloudflare de la web (medido: +52 archivos, +183 KB).
- **El simulador solo existe con `NODE_ENV` explícito `test` o `development`** (falla cerrado: «sin definir» u otro valor cuenta como producción; defina `NODE_ENV=production` en Railway): no se puede guardar como proveedor, su ejecución falla con un mensaje de configuración y,
  como defensa adicional, un artículo con `proveedor_ia='simulado'` no pasa los requisitos de publicación ni se sirve por la API pública. Además
  ningún texto con el aviso «BORRADOR SIMULADO» se puede publicar en ningún entorno.
- La salida del modelo se trata como **no confiable**: se pide JSON con esquema, se valida con Zod y se descarta si trae HTML o enlaces. Los errores del
  proveedor se traducen a mensajes seguros (nunca la clave ni el cuerpo de la petición); los registros del servidor redactan cadenas tipo clave.
- Límites de consumo: máx. por ejecución/día/mes (cuentan los intentos fallidos), tope de tokens por artículo (`BLOG_AI_MAX_OUTPUT_TOKENS`),
  **presupuesto mensual de tokens** (`BLOG_AI_MONTHLY_TOKEN_BUDGET`, por defecto 400.000; consumo real entrada+salida), 1 reintento acotado (429/5xx/tiempo/conexión, respetando `retry-after` hasta 5 s) y tiempo máximo de 180 s por intento.
- Desde el panel la generación con el proveedor real corre **en segundo plano** (la petición responde «en curso»; el resultado aparece en «Ejecuciones»).
- Anti-duplicados: clave `prog:<franja>:<n>` única en `blog_generation_runs` + bloqueo consultivo.
- Un error de configuración (clave ausente/rechazada) no penaliza el tema; los demás fallos sí (se pausa tras 3 seguidos).

### Variables de entorno de la IA (servidor Express; nunca en el frontend)
| Variable | Uso |
|---|---|
| `ANTHROPIC_API_KEY` | Obligatoria para el proveedor real. Secreto de Railway. |
| `BLOG_AI_MODEL` | Opcional. Por defecto `claude-opus-5-5`. Alternativas más económicas: `claude-sonnet-5-5`, `claude-haiku-5-5`. |
| `BLOG_AI_MAX_OUTPUT_TOKENS` | Opcional. Tope de SALIDA por artículo (incluye el razonamiento del modelo): 1.000–16.000; por defecto 12.000. |
| `BLOG_AI_MONTHLY_TOKEN_BUDGET` | Opcional. Por defecto 400.000 tokens/30 días. |
| `BLOG_AI_BASE_URL` | Solo pruebas locales; en producción solo se acepta `https://api.anthropic.com`. |
| `BLOG_AI_API_VERSION` | Opcional. Por defecto `2026-10-21` (la que envía el cliente oficial actual). Ajustable si la prueba de humo real lo exigiera. |
| `BLOG_AI_AUTH_HEADER` | Opcional. `authorization` (Bearer, por defecto) o `x-api-key`. Ídem. |
| `BLOG_GENERATION_WORKER` / `BLOG_CRON_SECRET` | Programación de la generación (abajo). **Sin definir = generación automática apagada.** |

## Programación automática de la generación (qué activar en producción)
Elegir UNA opción:
1. **Trabajador interno**: variable `BLOG_GENERATION_WORKER=true` en el servicio Express (revisa cada 10 min y respeta `enabled`/frecuencia).
2. **Cron externo** (recomendado en Railway/Cloudflare): definir `BLOG_CRON_SECRET` (≥ 16 caracteres) y programar `POST /api/blog/interno/generar` con el encabezado `x-cron-secret`.
Además: activar «Generación programada» en el panel y tener al menos un tema activo. Por defecto TODO está apagado.

## SEO / GEO técnico
- Dominio canónico centralizado en `packages/web/src/lib/seo.ts` (`NEXT_PUBLIC_SITE_URL`; por defecto `https://dorellajoyeria.com`). No redirige nada.
  La documentación de despliegue aún menciona `www.dorella.co`: **decisión pendiente del negocio** antes de publicar.
- `robots.txt`, `sitemap.xml` (revalida cada 10 min), `llms.txt`, canonical/Open Graph/Twitter por página, JSON-LD (Organization, WebSite, BlogPosting,
  BreadcrumbList, FAQPage, Product con precio público y disponibilidad sí/no), `X-Robots-Tag: noindex` en áreas privadas.
- Corrección crítica: `AuthProvider` devolvía `null` mientras restauraba la sesión, dejando vacío el HTML del servidor en todo el sitio; ahora las rutas
  públicas (`lib/public-routes.ts`, que ahora incluye los catálogos compartidos `/c/…`) se renderizan completas y devuelven su código HTTP real (404 si un catálogo no existe o está bloqueado).
- Las páginas del blog son dinámicas (sin caché de datos): un artículo despublicado desaparece al instante.
- No se prometen posiciones ni presencia en respuestas de IA.
