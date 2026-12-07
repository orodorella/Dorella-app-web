import { env } from '../config/env.js';

type Action = { label: string; url: string };
type SecurityEmail = {
  to: string;
  subject: string;
  heading: string;
  paragraphs: string[];
  action?: Action;
  footer?: string;
};

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Correo transaccional de seguridad. Lanza si falta la configuración o el proveedor rechaza. */
export async function sendSecurityEmail({ to, subject, heading, paragraphs, action, footer }: SecurityEmail) {
  if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is required to send security emails');
  if (!env.EMAIL_FROM) throw new Error('EMAIL_FROM is required to send security emails');

  const footerText = footer ?? 'Si no reconoces esta actividad, contáctanos de inmediato.';
  const text = [
    ...paragraphs,
    ...(action ? ['', `${action.label}: ${action.url}`] : []),
    '',
    footerText,
  ].join('\n');

  const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${escapeHtml(heading)}</title></head>
<body style="margin:0;padding:24px 12px;background:#f8f5ef;color:#24181a;font-family:Inter,Arial,sans-serif;">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #eadfd8;border-radius:16px;overflow:hidden;">
<div style="padding:24px 28px;background:#6f0d1b;color:#ffffff;font-family:Georgia,serif;font-size:26px;">D'orella</div>
<div style="padding:28px;">
<h1 style="margin:0 0 16px;font-family:Georgia,serif;font-size:24px;font-weight:600;">${escapeHtml(heading)}</h1>
${paragraphs.map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.7;">${escapeHtml(p)}</p>`).join('')}
${action ? `<p style="margin:22px 0;"><a href="${escapeHtml(action.url)}" style="display:inline-block;padding:13px 22px;background:#6f0d1b;color:#ffffff;text-decoration:none;border-radius:999px;font-size:12px;font-weight:600;letter-spacing:0.1em;text-transform:uppercase;">${escapeHtml(action.label)}</a></p>
<p style="margin:0 0 14px;font-size:13px;color:#6f6668;word-break:break-all;">Si el botón no funciona, copia este enlace: ${escapeHtml(action.url)}</p>` : ''}
<p style="margin:18px 0 0;font-size:13px;line-height:1.7;color:#6f6668;">${escapeHtml(footerText)}</p>
</div></div></body></html>`;

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, html, text }),
    // Sin tiempo límite, un proveedor lento dejaría colgada la petición de la persona.
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new Error(`Failed to send security email: ${response.status} ${await response.text()}`);
  }
}

/** Los avisos de seguridad nunca bloquean la operación que los origina. */
export async function sendSecurityEmailSafely(email: SecurityEmail, context: string) {
  try {
    await sendSecurityEmail(email);
    return true;
  } catch (err) {
    console.error(`[SECURITY-EMAIL] No se pudo enviar (${context})`, (err as Error).message);
    return false;
  }
}

// El nombre lo elige quien registra la cuenta y puede llegar a un buzón ajeno: se acota y se limpian saltos de línea.
export const displayName = (nombre: string) => nombre.replace(/[\r\n]+/g, ' ').trim().slice(0, 60) || 'cliente';

export const securityNotices = {
  /** `sessionsClosed`: solo se afirma lo que realmente ocurrió. */
  passwordChanged: (to: string, nombre: string, sessionsClosed = true) => ({
    to,
    subject: "Cambió la contraseña de tu cuenta en D'orella",
    heading: 'Cambió tu contraseña',
    paragraphs: [
      `Hola ${displayName(nombre)},`,
      sessionsClosed
        ? 'La contraseña de tu cuenta se cambió y cerramos las sesiones abiertas.'
        : 'La contraseña de tu cuenta se cambió.',
      ...(sessionsClosed ? [] : ['Si no fuiste tú, usa «¿Olvidaste tu contraseña?» en el inicio de sesión: eso restablece la contraseña y cierra todas las sesiones.']),
    ],
  }),
  emailChangeRequested: (to: string, nombre: string, newEmail: string) => ({
    to,
    subject: "Se pidió cambiar el correo de tu cuenta en D'orella",
    heading: 'Solicitud de cambio de correo',
    paragraphs: [
      `Hola ${displayName(nombre)},`,
      `Alguien con tu contraseña pidió cambiar el correo de tu cuenta a ${newEmail}. El cambio no se aplica hasta que se confirme desde ese correo.`,
      'Si no fuiste tú, usa «¿Olvidaste tu contraseña?» en el inicio de sesión: eso restablece la contraseña y cierra todas las sesiones.',
    ],
  }),
  emailChanged: (to: string, nombre: string, newEmail: string) => ({
    to,
    subject: "Cambió el correo de tu cuenta en D'orella",
    heading: 'Cambió el correo de tu cuenta',
    paragraphs: [
      `Hola ${displayName(nombre)},`,
      `El correo de tu cuenta ahora es ${newEmail}. Este correo ya no está asociado a la cuenta.`,
    ],
  }),
  roleChanged: (to: string, nombre: string, roleLabel: string) => ({
    to,
    subject: "Cambió tu rol en D'orella",
    heading: 'Cambió tu rol',
    paragraphs: [`Hola ${displayName(nombre)},`, `Tu rol en D'orella ahora es: ${roleLabel}.`],
  }),
};
