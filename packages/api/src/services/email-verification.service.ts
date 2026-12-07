import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { lockEmail, lockUser } from './auth-locks.js';
import { recordAudit } from './audit.service.js';
import { getFrontendBaseUrl } from './email.service.js';
import { displayName, securityNotices, sendSecurityEmailSafely } from './security-email.service.js';
import { findUserIdByEmail } from './user-lookup.js';
import type { Prisma } from '@prisma/client';

export const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
/** El cambio de correo pendiente es más delicado: vence antes. */
export const EMAIL_CHANGE_TTL_MS = 60 * 60 * 1000;
/** Tope de enlaces de verificación por usuario y día (abuso de envíos a un buzón ajeno). */
export const DAILY_LINK_CAP = 5;
/** Solicitudes de cambio de correo por usuario, y hacia una misma dirección, por hora. */
export const HOURLY_CHANGE_CAP = 3;
export const MAX_ATTEMPTS = 5;
/** Un mismo usuario no recibe más de un enlace de este tipo en esta ventana. */
export const LINK_THROTTLE_MS = 5 * 60 * 1000;

export type VerificationMode = 'keep_password' | 'new_password' | 'google_only';

/** Paso 2 del despliegue: solo se envían enlaces cuando el web ya tiene la página de destino. */
export function verificationLinksEnabled() {
  return env.EMAIL_VERIFICATION_LINKS === 'true';
}

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

function maskEmail(email: string) {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}

type Db = Prisma.TransactionClient | typeof prisma;

async function issueToken(db: Db, userId: string, purpose: 'verify' | 'email_change', accountEmail: string, newEmail?: string) {
  const raw = crypto.randomBytes(32).toString('hex');
  // Un cambio de correo nuevo reemplaza al anterior. Los enlaces de verificación NO se anulan entre sí:
  // quien tenga sesión en una cuenta ajena no puede matar el enlace que ya tiene la persona dueña del buzón.
  if (purpose === 'email_change') {
    await db.emailVerificationToken.updateMany({ where: { userId, purpose, usedAt: null }, data: { usedAt: new Date() } });
  }
  await db.emailVerificationToken.create({
    data: {
      userId,
      purpose,
      newEmail: newEmail ?? null,
      accountEmail,
      tokenHash: hashToken(raw),
      expiresAt: new Date(Date.now() + (purpose === 'email_change' ? EMAIL_CHANGE_TTL_MS : VERIFICATION_TTL_MS)),
    },
  });
  return raw;
}

const linkFor = (path: string, raw: string) => {
  const base = getFrontendBaseUrl();
  if (!base) return null;
  const url = new URL(path, base);
  url.searchParams.set('token', raw);
  return url.toString();
};

type LinkTarget = { id: string; email: string; nombre: string };

/**
 * Correo que acredita que quien lo recibe controla el buzón de la cuenta.
 * - Con los enlaces de verificación activos: página con tres opciones (conservar contraseña, nueva, solo Google).
 * - Sin ellos (paso 1): enlace de «restablecer contraseña», que ya existe en el web.
 * Nunca verifica por sí mismo: el enlace solo se consume con un POST que demuestre o reemplace la contraseña.
 */
export async function sendAccountLinkEmail(user: LinkTarget, reason: 'google' | 'register' | 'resend') {
  const useVerifyPage = verificationLinksEnabled();

  // Comprobar los límites y crear el token en una sola transacción con el usuario bloqueado:
  // varias peticiones simultáneas no pueden saltarse el límite de frecuencia.
  const raw = await prisma.$transaction(async (tx) => {
    await lockUser(tx, user.id);
    const since = new Date(Date.now() - LINK_THROTTLE_MS);
    if (useVerifyPage) {
      if (reason !== 'register') {
        const recent = await tx.emailVerificationToken.count({ where: { userId: user.id, purpose: 'verify', usedAt: null, createdAt: { gt: since } } });
        if (recent > 0) return null;
        // El tope diario frena solo los reenvíos pedidos desde una sesión de la cuenta. Un intento de Google
        // (que exige una identidad verificada del dueño del correo) no queda bloqueado por ellos, y los enlaces
        // ya anulados no cuentan: anularlos no sirve para agotar el tope.
        if (reason === 'resend') {
          const day = new Date(Date.now() - 24 * 60 * 60 * 1000);
          const live = await tx.emailVerificationToken.count({ where: { userId: user.id, purpose: 'verify', usedAt: null, createdAt: { gt: day } } });
          if (live >= DAILY_LINK_CAP) return null;
        }
      }
      return issueToken(tx, user.id, 'verify', user.email);
    }
    // Paso 1: el enlace es el de «restablecer contraseña». Solo cuentan los enlaces de ese tipo aún vivos.
    if (await tx.passwordResetToken.count({ where: { userId: user.id, usedAt: null, createdAt: { gt: since } } }) > 0) return null;
    const token = crypto.randomBytes(32).toString('hex');
    // No se anulan los enlaces de recuperación que ya tenga la persona: quien pueda pedirlos sin sesión no debe
    // poder matar el que ella tiene abierto.
    await tx.passwordResetToken.create({
      data: { userId: user.id, tokenHash: hashToken(token), accountEmail: user.email, expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
    });
    return token;
  });
  if (!raw) return false;
  // Un enlace que no llegó a enviarse no debe quedar vivo ni contar para los topes: se anula.
  const voidLink = () => (useVerifyPage
    ? prisma.emailVerificationToken.updateMany({ where: { tokenHash: hashToken(raw) }, data: { usedAt: new Date() } })
    : prisma.passwordResetToken.updateMany({ where: { tokenHash: hashToken(raw) }, data: { usedAt: new Date() } })
  ).catch(() => undefined);
  const url = useVerifyPage ? linkFor('/verificar-correo', raw) : linkFor('/reset-password', raw);
  if (!url) {
    console.error('[auth] No se envía el enlace de verificación: FRONTEND_URL / NEXT_PUBLIC_SITE_URL / SITE_URL no configurado');
    await voidLink();
    return false;
  }

  const copy = reason === 'google'
    ? {
        subject: "Confirma que esta cuenta de D'orella es tuya",
        heading: 'Confirma tu cuenta',
        paragraphs: [
          `Hola ${displayName(user.nombre)},`,
          'Alguien intentó entrar con Google a la cuenta de este correo, que tiene una contraseña sin confirmar.',
          useVerifyPage
            ? 'Para proteger tu cuenta, confirma que es tuya: puedes conservar tu contraseña actual, crear una nueva o usar solo Google.'
            : 'Para proteger tu cuenta, crea una contraseña nueva desde el botón. Después podrás entrar también con Google.',
        ],
        action: { label: useVerifyPage ? 'Confirmar mi cuenta' : 'Crear contraseña nueva', url },
        footer: `Si no fuiste tú, ignora este correo: tu cuenta sigue como estaba. El enlace vence en ${useVerifyPage ? '24 horas' : '1 hora'}.`,
      }
    : {
        subject: "Confirma tu correo en D'orella",
        heading: 'Confirma tu correo',
        paragraphs: [
          `Hola ${displayName(user.nombre)},`,
          "Para proteger tu cuenta de D'orella, confirma que este correo es tuyo.",
        ],
        action: { label: 'Confirmar mi correo', url },
        footer: 'Si no creaste una cuenta en D\'orella, no abras el enlace: ignora este correo. El enlace vence en 24 horas.',
      };
  const delivered = await sendSecurityEmailSafely({ to: user.email, ...copy }, `enlace ${reason}`);
  if (!delivered) await voidLink();
  return delivered;
}

/**
 * Solicitud autenticada de cambio de correo: el correo de la cuenta no cambia hasta confirmar el nuevo.
 * Devuelve null si se superó el tope por usuario o hacia esa dirección (evita usar la tienda para enviar correo a terceros).
 */
export async function issueEmailChangeToken(tx: Prisma.TransactionClient, userId: string, accountEmail: string, newEmail: string) {
  const hour = new Date(Date.now() - 60 * 60 * 1000);
  const [byUser, toRecipient] = await Promise.all([
    tx.emailVerificationToken.count({ where: { userId, purpose: 'email_change', createdAt: { gt: hour } } }),
    tx.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM email_verification_tokens
      WHERE purpose = 'email_change' AND created_at > ${hour} AND lower(new_email) = ${newEmail.toLowerCase()}`,
  ]);
  if (byUser >= HOURLY_CHANGE_CAP || (toRecipient[0]?.n ?? 0) >= HOURLY_CHANGE_CAP) return null;
  return issueToken(tx, userId, 'email_change', accountEmail, newEmail);
}

export async function sendEmailChangeMessages(
  user: { email: string; nombre: string },
  newEmail: string,
  raw: string,
): Promise<boolean> {
  const voidRequest = () =>
    prisma.emailVerificationToken.updateMany({ where: { tokenHash: hashToken(raw) }, data: { usedAt: new Date() } }).catch(() => undefined);
  const url = linkFor('/verificar-correo', raw);
  if (!url) {
    console.error('[auth] No se envía la confirmación de cambio de correo: URL del web no configurada');
    await voidRequest();
    return false;
  }
  const delivered = await sendSecurityEmailSafely({
    to: newEmail,
    subject: "Confirma tu nuevo correo en D'orella",
    heading: 'Confirma tu nuevo correo',
    paragraphs: [
      `Hola ${displayName(user.nombre)},`,
      "Pediste usar este correo en tu cuenta de D'orella. Confírmalo para completar el cambio.",
    ],
    action: { label: 'Confirmar nuevo correo', url },
    footer: 'Si no lo pediste, ignora este correo: no se hará ningún cambio. El enlace vence en 1 hora.',
  }, 'cambio de correo (nuevo)');
  if (!delivered) {
    // Sin entrega no hay solicitud: el enlace no queda vivo. Sigue CONTANDO para el tope por hora a propósito:
    // así no se pueden usar direcciones que el proveedor rechaza para reiniciar el tope.
    await voidRequest();
    return false;
  }
  await sendSecurityEmailSafely(securityNotices.emailChangeRequested(user.email, user.nombre, newEmail), 'cambio de correo (aviso)');
  return true;
}

export async function resendVerification(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, nombre: true, emailVerifiedAt: true, isActive: true },
  });
  if (!user || !user.isActive) return { error: 'NOT_FOUND' as const };
  if (user.emailVerifiedAt) return { already: true as const };
  const sent = await sendAccountLinkEmail(user, 'resend');
  return { already: false as const, sent };
}

type TokenState =
  | { error: 'INVALID_OR_EXPIRED_TOKEN' | 'TOO_MANY_ATTEMPTS' }
  | { token: Prisma.EmailVerificationTokenGetPayload<{ include: { user: true } }> };

async function loadToken(raw: string): Promise<TokenState> {
  const token = await prisma.emailVerificationToken.findUnique({
    where: { tokenHash: hashToken(raw) },
    include: { user: true },
  });
  if (!token || token.usedAt || token.expiresAt <= new Date() || !token.user.isActive) {
    return { error: 'INVALID_OR_EXPIRED_TOKEN' };
  }
  if (token.attempts >= MAX_ATTEMPTS) return { error: 'TOO_MANY_ATTEMPTS' };
  return { token };
}

/** Solo lectura: qué pide el enlace, para que la página muestre las opciones correctas. */
export async function inspectToken(raw: string) {
  const state = await loadToken(raw);
  if ('error' in state) return state;
  const { token } = state;
  return {
    purpose: token.purpose as 'verify' | 'email_change',
    email: maskEmail(token.user.email),
    newEmail: token.newEmail ? maskEmail(token.newEmail) : null,
    hasPassword: token.user.passwordHash !== null,
    alreadyVerified: token.user.emailVerifiedAt !== null,
  };
}

export type VerifyInput = { token: string; mode?: VerificationMode; password?: string; newPassword?: string };

export async function verifyEmailToken(input: VerifyInput) {
  const state = await loadToken(input.token);
  if ('error' in state) return state;
  const { token } = state;
  return token.purpose === 'email_change' ? applyEmailChange(token, input) : verifyAccount(token, input);
}

/** El enlace se emitió para un correo concreto: si la cuenta ya tiene otro, no sirve para verificarla. */
const boundToCurrentEmail = (accountEmail: string | null, current: string) =>
  accountEmail !== null && accountEmail.trim().toLowerCase() === current.trim().toLowerCase();

async function verifyAccount(
  token: Prisma.EmailVerificationTokenGetPayload<{ include: { user: true } }>,
  input: VerifyInput,
) {
  const user = token.user;
  if (!boundToCurrentEmail(token.accountEmail, user.email)) return { error: 'INVALID_OR_EXPIRED_TOKEN' as const };

  if (user.emailVerifiedAt) {
    await prisma.emailVerificationToken.updateMany({ where: { id: token.id, usedAt: null }, data: { usedAt: new Date() } });
    return { kind: 'already_verified' as const };
  }
  // Un clic nunca verifica: hace falta una elección explícita en la misma petición.
  if (!input.mode) return { error: 'MODE_REQUIRED' as const };

  // Cuenta sin contraseña: el correo acredita la cuenta y no hay credencial que conservar.
  const mode: VerificationMode = user.passwordHash === null ? 'google_only' : input.mode;

  if (mode === 'keep_password') {
    if (!input.password) return { error: 'PASSWORD_REQUIRED' as const };
    // El intento se cuenta antes de comparar y fuera de la transacción: un fallo no lo deshace.
    const counted = await prisma.emailVerificationToken.updateMany({
      where: { id: token.id, usedAt: null, attempts: { lt: MAX_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    if (counted.count !== 1) return { error: 'TOO_MANY_ATTEMPTS' as const };
    if (!(await bcrypt.compare(input.password, user.passwordHash!))) return { error: 'WRONG_PASSWORD' as const };
  }
  if (mode === 'new_password' && !input.newPassword) return { error: 'PASSWORD_REQUIRED' as const };
  const newHash = mode === 'new_password' ? await bcrypt.hash(input.newPassword!, 12) : null;

  const applied = await prisma.$transaction(async (tx) => {
    await lockUser(tx, user.id);
    const current = await tx.user.findUnique({ where: { id: user.id }, select: { passwordHash: true, emailVerifiedAt: true, email: true } });
    // Se comprueba ANTES de consumir el enlace: si no se aplica, el enlace sigue vivo.
    if (!current || current.emailVerifiedAt) return false;
    // El correo puede haber cambiado por otra vía mientras se calculaba el hash: el enlace solo vale para el correo
    // con el que se emitió.
    if (!boundToCurrentEmail(token.accountEmail, current.email)) return false;
    // Solo la contraseña comprobada importa, y solo en ese modo.
    if (mode === 'keep_password' && current.passwordHash !== user.passwordHash) return false;
    const consumed = await tx.emailVerificationToken.updateMany({ where: { id: token.id, usedAt: null }, data: { usedAt: new Date() } });
    if (consumed.count !== 1) return false;

    const now = new Date();
    // Los tres modos revocan TODAS las sesiones en la misma transacción (con el usuario bloqueado): `sessionVersion` deja sin
    // valor los tokens de acceso vigentes y se borran los de refresco. Quien registró antes la cuenta (A16) no conserva nada;
    // la persona legítima vuelve a entrar con su contraseña o con Google. Con «conservar mi contraseña» la credencial no cambia.
    const credentials = mode === 'keep_password'
      ? {}
      : mode === 'new_password' ? { passwordHash: newHash, provider: 'email' } : { passwordHash: null, provider: 'google' };
    await tx.user.update({
      where: { id: user.id },
      data: { emailVerifiedAt: now, sessionVersion: { increment: 1 }, ...credentials },
    });
    await tx.refreshToken.deleteMany({ where: { userId: user.id } });
    // Los enlaces de recuperación pendientes solo se anulan cuando cambia la credencial.
    if (mode !== 'keep_password') {
      await tx.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } });
    }
    await tx.emailVerificationToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } });
    await recordAudit({
      actorId: user.id,
      action: 'user.email_verified',
      entityType: 'user',
      entityId: user.id,
      after: { mode, hadPassword: user.passwordHash !== null },
    }, tx);
    return true;
  });
  if (!applied) return { error: 'INVALID_OR_EXPIRED_TOKEN' as const };

  if (mode !== 'keep_password') {
    await sendSecurityEmailSafely(securityNotices.passwordChanged(user.email, user.nombre), 'verificación: credenciales');
  }
  return { kind: 'verified' as const, mode };
}

async function applyEmailChange(
  token: Prisma.EmailVerificationTokenGetPayload<{ include: { user: true } }>,
  input: VerifyInput,
) {
  const newEmail = token.newEmail;
  const user = token.user;
  // Confirmar el correo nuevo no basta: quien confirma también demuestra la contraseña de la cuenta.
  // Así un cambio pedido por otra persona (o por una sesión robada) no se completa con solo abrir el enlace.
  if (!newEmail || !user.passwordHash || !boundToCurrentEmail(token.accountEmail, user.email)) {
    return { error: 'INVALID_OR_EXPIRED_TOKEN' as const };
  }
  if (!input.password) return { error: 'PASSWORD_REQUIRED' as const };
  const counted = await prisma.emailVerificationToken.updateMany({
    where: { id: token.id, usedAt: null, attempts: { lt: MAX_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  });
  if (counted.count !== 1) return { error: 'TOO_MANY_ATTEMPTS' as const };
  if (!(await bcrypt.compare(input.password, user.passwordHash))) return { error: 'WRONG_PASSWORD' as const };

  const result = await prisma.$transaction(async (tx) => {
    await lockUser(tx, user.id);
    await lockEmail(tx, newEmail);
    const live = await tx.emailVerificationToken.findUnique({ where: { id: token.id } });
    if (!live || live.usedAt) return 'INVALID_OR_EXPIRED_TOKEN' as const;
    const fresh = await tx.user.findUnique({ where: { id: user.id }, select: { passwordHash: true, email: true } });
    if (!fresh || fresh.passwordHash !== user.passwordHash || !boundToCurrentEmail(token.accountEmail, fresh.email)) {
      return 'INVALID_OR_EXPIRED_TOKEN' as const;
    }

    const taken = await findUserIdByEmail(newEmail, tx);
    if (taken.ambiguous || (taken.id && taken.id !== user.id)) return 'EMAIL_IN_USE' as const;

    const now = new Date();
    await tx.emailVerificationToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } });
    await tx.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } });
    // A6: el cambio de correo revoca TODAS las sesiones en la misma transacción (con el usuario bloqueado), con los mismos
    // mecanismos que la verificación y la recuperación: `sessionVersion` deja sin valor los tokens de acceso vigentes y se
    // borran los de refresco. Quien tenía una sesión (incluida la de quien pidió el cambio) vuelve a entrar con el correo nuevo.
    await tx.user.update({ where: { id: user.id }, data: { email: newEmail, emailVerifiedAt: now, sessionVersion: { increment: 1 } } });
    await tx.refreshToken.deleteMany({ where: { userId: user.id } });
    await recordAudit({
      actorId: user.id,
      action: 'user.email_changed',
      entityType: 'user',
      entityId: user.id,
      before: { email: user.email },
      after: { email: newEmail, verified: true },
    }, tx);
    return 'OK' as const;
  });
  if (result !== 'OK') return { error: result };

  await sendSecurityEmailSafely(securityNotices.emailChanged(user.email, user.nombre, newEmail), 'cambio de correo aplicado');
  return { kind: 'email_changed' as const };
}

