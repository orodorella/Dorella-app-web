/**
 * Criterio de autorización de catálogos personalizados (contratado: acceso para MAYORISTAS).
 *
 *  - CREAR catálogos nuevos (POST /api/catalogos): clientes de nivel `por_mayor` o `gran_mayor`, y administración.
 *    Los clientes `detal` y el personal comercial/bodega NO. (Comercial y bodega tampoco tienen /api/admin/catalogos.)
 *  - Lo ya existente NO se toca: antes de esta regla cualquier usuario autenticado podía crear catálogos (hay datos reales en producción).
 *    Esos catálogos, sus enlaces públicos y su gestión por el propietario siguen igual; retirarlos es una decisión del negocio.
 *  - Administración total (/api/admin/catalogos): permiso `catalogs:manage` (hoy solo admin), sin cambios.
 *  - Un administrador puede crear un catálogo A NOMBRE de un cliente (ownerId), pero solo de uno elegible.
 * La decisión de crear usa el nivel y rol ACTUALES de la base de datos (no los del token): un cambio de nivel surte efecto de inmediato.
 */
export const CATALOG_TIERS = ['por_mayor', 'gran_mayor'] as const;

export interface CatalogActor { role: string; tier: string | null }

export function canOwnCatalogs(actor: CatalogActor | null | undefined): boolean {
  if (!actor) return false;
  if (actor.role === 'admin') return true;
  return actor.role === 'cliente' && actor.tier !== null && (CATALOG_TIERS as readonly string[]).includes(actor.tier);
}
