# Catálogos personalizados: criterios de autorización

Servicio contratado para **clientes mayoristas**. Implementación: `packages/api/src/services/catalog-access.ts` (única fuente de verdad) y
`routes/catalog.routes.ts`. La web solo oculta botones y enlaces (`packages/web/src/lib/catalog-access.ts`); la decisión real es del API.

## Punto de partida (importante)
Antes de esta regla, **cualquier usuario autenticado** podía crear y gestionar catálogos (`/api/catalogos` solo exigía sesión; el enlace «Mis Catálogos» se
mostraba a todos). Por tanto **ya puede haber catálogos reales de clientes detal**. Esta etapa restringe solo la **creación de catálogos nuevos** y **no toca lo existente**.

| Quién | Crear un catálogo nuevo (`POST /api/catalogos`) | Ver/gestionar los propios ya existentes | Administración total (`/api/admin/catalogos`) |
|---|---|---|---|
| Cliente `por_mayor` o `gran_mayor` activo | Sí | Sí | No |
| Cliente `detal` | **No** (403 `CATALOG_ACCESS_RESTRICTED`) | Sí (si ya tenía) | No |
| Comercial / bodega | **No** | Sí (si ya tenían) | No |
| Administrador (`catalogs:manage`) | Sí | Sí | Sí: ver todos, bloquear, crear a nombre de un mayorista |
| Sin sesión | No (401) | No (401) | No |

Reglas:
- La decisión de crear usa el **nivel, rol y estado actuales de la base de datos**, no los del token: un cambio de nivel o una desactivación surte efecto de inmediato.
- Un administrador puede crear un catálogo a nombre de un cliente (`ownerId`) solo si ese cliente es elegible (`OWNER_NOT_ELIGIBLE` si es detal o personal).
- Los catálogos existentes, sus enlaces públicos (`/c/<slug>`) y su gestión por el propietario **siguen igual**, aunque el propietario sea detal o haya bajado de nivel.
  Retirarlos (404 público / bloqueo) es una **decisión del negocio**: el administrador puede bloquearlos uno a uno, o se puede añadir una regla de revocación global (cambio pequeño).
- Nadie opera sobre catálogos ajenos (404). El enlace público no requiere sesión y nunca expone `precio_base`, costos ni descuentos por nivel (precio = base detal + reglas del catálogo).
- Un catálogo bloqueado por administración no puede reactivarlo su propietario.

## Consulta de solo lectura sugerida antes de publicar (la ejecuta una persona en el SQL Editor)
Cuántos catálogos existen hoy y de qué tipo de propietario (no modifica nada):
```sql
SELECT u.role, u.tier, c.activo, count(*) AS catalogos
FROM catalogos c JOIN users u ON u.id = c.user_id
GROUP BY 1, 2, 3 ORDER BY 4 DESC;
```
Si aparecen catálogos activos de `detal`/personal, decidir con el negocio si se respetan (comportamiento actual) o se retiran.

Pruebas: `catalog-acceso-mayorista.integration.test.ts`, `catalog.integration.test.ts`, `permisos-rutas-nuevas.integration.test.ts`.
