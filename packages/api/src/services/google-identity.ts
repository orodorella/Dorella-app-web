import type { User as SupabaseUser } from '@supabase/supabase-js';

export type GoogleIdentityRejection =
  | 'EMAIL_NOT_VERIFIED'
  | 'NOT_GOOGLE_IDENTITY';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Decide si el usuario que devolvió `supabase.auth.getUser` prueba, a través de
 * Google, que controla un correo. Devuelve ese correo normalizado.
 *
 * Solo se leen campos que gestiona Supabase Auth. `user_metadata` queda fuera a
 * propósito: el propio usuario puede escribirlo con la clave pública.
 * Tampoco sirve `app_metadata.provider`, que solo guarda el primer proveedor.
 */
export function verifyGoogleIdentity(
  user: SupabaseUser,
): { email: string } | { error: GoogleIdentityRejection } {
  if (!user.email || !user.email_confirmed_at || user.is_anonymous) {
    return { error: 'EMAIL_NOT_VERIFIED' };
  }

  const email = normalizeEmail(user.email);
  const google = (user.identities ?? []).filter(
    (identity) =>
      identity.provider === 'google' &&
      typeof identity.identity_data?.email === 'string' &&
      normalizeEmail(identity.identity_data.email) === email,
  );

  if (google.length === 0) return { error: 'NOT_GOOGLE_IDENTITY' };

  const verified = google.some((identity) => {
    const flag: unknown = identity.identity_data?.email_verified;
    return flag === true || flag === 'true';
  });

  return verified ? { email } : { error: 'EMAIL_NOT_VERIFIED' };
}

/**
 * Indica si la sesión de Supabase se abrió con OAuth (claim `amr`). Solo debe
 * llamarse DESPUÉS de que `getUser` haya aceptado el token: aquí no se verifica
 * la firma. `amr` no dice qué proveedor OAuth fue.
 */
export function sessionUsedOAuth(accessToken: string): boolean {
  try {
    const payload = JSON.parse(Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as {
      amr?: unknown;
    };
    return (
      Array.isArray(payload.amr) &&
      payload.amr.some((entry) => (entry as { method?: unknown } | null)?.method === 'oauth')
    );
  } catch {
    return false;
  }
}
