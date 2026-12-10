/**
 * Espejo (solo para la interfaz) del criterio del API: los catálogos personalizados son para mayoristas y administración.
 * La decisión real la toma el API (services/catalog-access.ts, contra la base); esto solo evita mostrar enlaces inútiles.
 */
/** El API usa por_mayor/gran_mayor; el cliente web los traduce a mayorista/granmayorista (lib/tiers). Se aceptan ambos nombres. */
const WHOLESALE_TIERS = new Set(['por_mayor', 'gran_mayor', 'mayorista', 'granmayorista']);

export function canUseCatalogs(user: { role?: string; tier?: string } | null | undefined): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  return user.role === 'cliente' && WHOLESALE_TIERS.has(user.tier ?? '');
}
