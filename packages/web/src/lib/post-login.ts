import { adminHome } from '@/lib/admin-access';

const KEY = 'dorella:post-login';

/**
 * Solo rutas internas ("/algo"). Rechaza "//host", "/\host", esquemas y rutas
 * de autenticación, para que `?from=` no sirva de redirección abierta.
 */
export function safeReturnPath(value: string | null | undefined): string | null {
  if (!value || value.length > 300) return null;
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  if (/[\u0000-\u001f]/.test(value)) return null;
  if (/^\/(login|registro|callback|reset-password)(\/|\?|$)/.test(value)) return null;
  return value;
}

/** Guarda el destino antes de salir a Google (el retorno pasa por /callback). */
export function rememberReturnTo(value: string | null | undefined) {
  const safe = safeReturnPath(value);
  try {
    if (safe) sessionStorage.setItem(KEY, safe);
    else sessionStorage.removeItem(KEY);
  } catch { /* sin sessionStorage: se usa el destino por defecto */ }
}

export function consumeReturnTo(): string | null {
  try {
    const value = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return safeReturnPath(value);
  } catch {
    return null;
  }
}

/** Personal va a su panel salvo que haya un destino válido; el resto, al destino o al catálogo. */
export function postLoginPath(role: string | null | undefined, from: string | null | undefined): string {
  const safe = safeReturnPath(from);
  if (safe) return safe;
  return adminHome(role);
}
