/**
 * Cómo se cambia el correo desde el perfil depende de la API que responda, y la interfaz debe decir la verdad en cada caso.
 * La API informa `verificationAvailable` en el usuario (login, /me y guardar el perfil):
 *  - `undefined`  → API anterior a la etapa A: no lo informa, y el cambio de correo se aplica AL INSTANTE, sin contraseña ni confirmación.
 *  - `true`       → API nueva con los enlaces de verificación activos: el cambio queda PENDIENTE hasta confirmar el correo nuevo
 *                   (exige la contraseña actual y, al confirmarlo, se cierran todas las sesiones).
 *  - `false`      → API nueva con los enlaces apagados: el cambio de correo NO está disponible (la API lo rechazaría).
 * No hace falta ningún cambio en el contrato con la API: se usa un campo que ya existe.
 */
export type EmailChangeMode = 'immediate' | 'pending' | 'unavailable';

export function emailChangeMode(verificationAvailable: boolean | undefined): EmailChangeMode {
  if (verificationAvailable === true) return 'pending';
  if (verificationAvailable === false) return 'unavailable';
  return 'immediate';
}

export const sameEmail = (a: string | null | undefined, b: string | null | undefined) =>
  (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();

/** Campos que se envían a la API al guardar el perfil. La contraseña solo viaja cuando la API la usa. */
export function buildProfilePayload(mode: EmailChangeMode, form: Record<string, string>, currentEmail: string): Record<string, string> {
  const { passwordActual, email, ...rest } = form;
  if (mode === 'unavailable') return rest; // ni el correo ni la contraseña: la API rechazaría el cambio
  const withEmail = email === undefined ? rest : { ...rest, email };
  if (mode === 'immediate') return withEmail; // la API anterior ignora la contraseña
  return email !== undefined && !sameEmail(email, currentEmail) && passwordActual ? { ...withEmail, passwordActual } : withEmail;
}

/** Mensaje tras guardar: solo se menciona un correo de confirmación si la API devolvió un cambio pendiente. */
export function savedMessage(mode: EmailChangeMode, pendingEmail: string | undefined, emailChanged: boolean, newEmail?: string): string {
  if (pendingEmail) {
    return `Te enviamos un correo a ${pendingEmail} para confirmar el cambio. Tu correo actual sigue igual hasta entonces; al confirmarlo cerraremos todas las sesiones abiertas y tendrás que iniciar sesión de nuevo.`;
  }
  if (mode === 'immediate' && emailChanged && newEmail) {
    return `Perfil actualizado. Tu correo ahora es ${newEmail}: úsalo para iniciar sesión.`;
  }
  return 'Perfil actualizado';
}
