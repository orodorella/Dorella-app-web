/**
 * Páginas cuya dirección lleva un token de un solo uso (recuperar contraseña, confirmar correo). En ellas no se
 * carga analítica de terceros: podría leer la dirección completa antes de que la página la limpie.
 */
const SENSITIVE_PATHS = ['/verificar-correo', '/reset-password'];

export function isSensitivePath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return SENSITIVE_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}
