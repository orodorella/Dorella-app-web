/**
 * Espejo (solo para la interfaz) del criterio del API: los catálogos personalizados son para mayoristas y administración.
 * La decisión real la toma el API (services/catalog-access.ts, contra la base); esto solo evita mostrar enlaces inútiles.
 */
export function canUseCatalogs(user: { role?: string; tier?: string } | null | undefined): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  return user.role === 'cliente' && (user.tier === 'por_mayor' || user.tier === 'gran_mayor');
}
