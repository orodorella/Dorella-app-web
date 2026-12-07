import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { getSupabaseAdmin } from '../config/supabase.js';
import { recordAudit } from './audit.service.js';
import { lockEmail, lockUser } from './auth-locks.js';
import {
  issueEmailChangeToken,
  sendAccountLinkEmail,
  sendEmailChangeMessages,
  verificationLinksEnabled,
} from './email-verification.service.js';
import { securityNotices, sendSecurityEmailSafely } from './security-email.service.js';
import { normalizeEmail, sessionUsedOAuth, verifyGoogleIdentity } from './google-identity.js';
import { findUserIdByEmail } from './user-lookup.js';
import type { Prisma } from '@prisma/client';
import { getFrontendBaseUrl, sendPasswordResetEmail } from './email.service.js';
import type {
  RegisterInput,
  UpdateProfileInput,
  ChangePasswordInput,
  ForgotPasswordInput,
  ResetPasswordInput,
} from '../validators/auth.schema.js';

const ACCESS_TOKEN_EXPIRY = '15m';
const REFRESH_TOKEN_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const PASSWORD_RESET_TOKEN_EXPIRY_MS = 60 * 60 * 1000; // 1 hour

function signAccessToken(user: { id: string; email: string; role: string; tier: string; sessionVersion: number }): string {
  return jwt.sign(
    // `sv` permite invalidar los tokens ya emitidos cuando se revocan las sesiones.
    { sub: user.id, email: user.email, role: user.role, tier: user.tier, sv: user.sessionVersion },
    env.JWT_SECRET,
    { expiresIn: ACCESS_TOKEN_EXPIRY },
  );
}

function signRefreshToken(userId: string, tokenId: string): string {
  return jwt.sign(
    { sub: userId, jti: tokenId },
    env.JWT_REFRESH_SECRET,
    { expiresIn: '7d' },
  );
}

export async function register(input: RegisterInput) {
  const passwordHash = await bcrypt.hash(input.password, 12);

  const created = await prisma.$transaction(async (tx) => {
    await lockEmail(tx, input.email);
    const existing = await findUserIdByEmail(input.email, tx);
    if (existing.id || existing.ambiguous) return null;

    const user = await tx.user.create({
      data: {
        email: input.email,
        passwordHash,
        nombre: input.nombre,
        apellido: input.apellido,
        telefono: input.telefono ?? null,
        empresa: input.empresa ?? null,
        nit: input.nit ?? null,
      },
    });
    // Cuenta y sesión nacen juntas: nadie puede revocar entre ambos pasos.
    return { user, ...(await createRefreshToken(user.id, tx)) };
  });
  if (!created) {
    return { error: 'EMAIL_EXISTS' as const };
  }

  // Paso 2: la cuenta funciona igual; el enlace solo sirve para acreditar el correo después.
  if (verificationLinksEnabled()) {
    try {
      await sendAccountLinkEmail(created.user, 'register');
    } catch (err) {
      // La cuenta ya existe y su sesión está emitida: se puede pedir el enlace después desde el perfil.
      console.error('[auth] No se pudo emitir el enlace de verificación del registro', (err as Error).message);
    }
  }

  return {
    user: stripSensitive(created.user),
    accessToken: signAccessToken(created.user),
    refreshToken: created.refreshToken,
    refreshTokenExpiresAt: created.expiresAt,
  };
}

export async function login(email: string, password: string) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.isActive) {
    return { error: 'INVALID_CREDENTIALS' as const };
  }

  if (!user.passwordHash) {
    return { error: 'OAUTH_USER' as const };
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    return { error: 'INVALID_CREDENTIALS' as const };
  }

  // La sesión solo se crea si la contraseña comprobada sigue vigente.
  const session = await prisma.$transaction(async (tx) => {
    await lockUser(tx, user.id);
    const current = await tx.user.findUnique({ where: { id: user.id } });
    if (!current || !current.isActive || current.passwordHash !== user.passwordHash) return null;
    return { user: current, ...(await createRefreshToken(current.id, tx)) };
  });
  if (!session) {
    return { error: 'INVALID_CREDENTIALS' as const };
  }

  return {
    user: stripSensitive(session.user),
    accessToken: signAccessToken(session.user),
    refreshToken: session.refreshToken,
    refreshTokenExpiresAt: session.expiresAt,
  };
}

export async function refreshAccessToken(token: string) {
  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(token, env.JWT_REFRESH_SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload;
  } catch {
    return { error: 'INVALID_TOKEN' as const };
  }

  const stored = await prisma.refreshToken.findUnique({ where: { token } });
  if (!stored || stored.expiresAt <= new Date()) {
    if (stored) {
      await prisma.refreshToken.deleteMany({ where: { id: stored.id } });
    }
    return { error: 'INVALID_TOKEN' as const };
  }

  // Atomically consume the token. A concurrent refresh/logout may already have
  // revoked it; only the request that deleted a row may issue replacement tokens.
  // Consuming and replacing share one transaction holding the user row, so a
  // concurrent session revocation cannot slip between both steps.
  const rotated = await prisma.$transaction(async (tx) => {
    await lockUser(tx, payload.sub as string);
    const consumed = await tx.refreshToken.deleteMany({ where: { id: stored.id } });
    if (consumed.count !== 1) return null;

    const user = await tx.user.findUnique({ where: { id: payload.sub } });
    if (!user || !user.isActive) return null;

    return { user, ...(await createRefreshToken(user.id, tx)) };
  });
  if (!rotated) return { error: 'INVALID_TOKEN' as const };

  return {
    accessToken: signAccessToken(rotated.user),
    refreshToken: rotated.refreshToken,
    refreshTokenExpiresAt: rotated.expiresAt,
  };
}

export async function logout(token: string) {
  await prisma.refreshToken.deleteMany({ where: { token } });
}

export async function getMe(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    return { error: 'NOT_FOUND' as const };
  }
  return { user: stripSensitive(user) };
}

export async function updateProfile(userId: string, input: UpdateProfileInput, sessionVersion: number) {
  const current = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, nombre: true, passwordHash: true, sessionVersion: true, emailVerifiedAt: true },
  });
  if (!current || current.sessionVersion !== sessionVersion) return { error: 'SESSION_REVOKED' as const };

  // Cambiar solo las mayúsculas no es un cambio de correo: se ignora.
  const wantsEmailChange =
    input.email !== undefined && normalizeEmail(input.email) !== normalizeEmail(current.email);
  if (wantsEmailChange) {
    if (!verificationLinksEnabled()) return { error: 'EMAIL_CHANGE_UNAVAILABLE' as const };
    // Con Google el correo es el de la identidad: cambiarlo rompería el acceso.
    if (!current.passwordHash) return { error: 'EMAIL_CHANGE_NOT_ALLOWED' as const };
    // Una cuenta sin verificar pudo registrarla otra persona con el correo de alguien más: antes de poder
    // moverla a otro correo (y quedar «limpia» y verificada) debe acreditar el correo actual.
    if (!current.emailVerifiedAt) return { error: 'EMAIL_NOT_VERIFIED' as const };
    if (!input.passwordActual) return { error: 'PASSWORD_REQUIRED' as const };
    if (!(await bcrypt.compare(input.passwordActual, current.passwordHash))) return { error: 'WRONG_PASSWORD' as const };
    const taken = await findUserIdByEmail(input.email!);
    if (taken.ambiguous || taken.id) return { error: 'EMAIL_IN_USE' as const };
  }

  const result = await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId);
    const fresh = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { sessionVersion: true, passwordHash: true },
    });
    // La petición se autenticó antes de que se revocaran las sesiones.
    if (fresh.sessionVersion !== sessionVersion) return 'SESSION_REVOKED' as const;

    let pending: string | null = null;
    if (wantsEmailChange) {
      if (fresh.passwordHash !== current.passwordHash) return 'WRONG_PASSWORD' as const;
      await lockEmail(tx, input.email!);
      const taken = await findUserIdByEmail(input.email!, tx);
      if (taken.ambiguous || taken.id) return 'EMAIL_IN_USE' as const;
      // El correo de la cuenta NO cambia aquí: solo al confirmar el correo nuevo.
      pending = await issueEmailChangeToken(tx, userId, current.email, input.email!);
      if (pending === null) return 'TOO_MANY_REQUESTS' as const;
    }

    const user = await tx.user.update({
      where: { id: userId },
      data: {
        ...(input.nombre !== undefined && { nombre: input.nombre }),
        ...(input.telefono !== undefined && { telefono: input.telefono }),
        ...(input.departamento !== undefined && { departamento: input.departamento }),
        ...(input.ciudad !== undefined && { ciudad: input.ciudad }),
        ...(input.direccion !== undefined && { direccion: input.direccion }),
      },
    });
    return { user, pending };
  });
  if (typeof result === 'string') {
    return { error: result };
  }

  if (result.pending && !(await sendEmailChangeMessages(current, input.email!, result.pending))) {
    // No se envió el correo de confirmación: no se afirma que hay un cambio pendiente.
    return { error: 'EMAIL_DELIVERY_FAILED' as const };
  }
  return { user: stripSensitive(result.user), pendingEmail: result.pending ? input.email! : null };
}

export async function changePassword(userId: string, input: ChangePasswordInput) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { error: 'NOT_FOUND' as const };

  if (user.provider === 'google') {
    return { error: 'OAUTH_USER' as const };
  }

  if (!user.passwordHash) {
    return { error: 'OAUTH_USER' as const };
  }

  const valid = await bcrypt.compare(input.passwordActual, user.passwordHash);
  if (!valid) {
    return { error: 'WRONG_PASSWORD' as const };
  }

  const newHash = await bcrypt.hash(input.passwordNueva, 12);
  // Condicionado a la contraseña comprobada: no restituye una anulada entre medias.
  const updated = await prisma.user.updateMany({
    where: { id: userId, passwordHash: user.passwordHash },
    data: { passwordHash: newHash },
  });
  if (updated.count !== 1) return { error: 'WRONG_PASSWORD' as const };
  // Solo se anulan los cambios de correo pendientes (se pidieron con la credencial anterior). Los enlaces de
  // verificación no: quien tenga sesión en una cuenta ajena no puede matar el que ya tiene su dueño.
  await prisma.emailVerificationToken.updateMany({ where: { userId, purpose: 'email_change', usedAt: null }, data: { usedAt: new Date() } });
  // Solo se avisa a buzones ya verificados: una cuenta registrada con el correo de otra persona no debe poder
  // usar los avisos para enviarle correo. Y no se afirma que se cerraron sesiones, porque aquí no se cierran.
  if (user.emailVerifiedAt) {
    await sendSecurityEmailSafely(securityNotices.passwordChanged(user.email, user.nombre, false), 'cambio de contraseña');
  }

  return { success: true as const };
}

export async function forgotPassword(input: ForgotPasswordInput) {
  const email = input.email.trim().toLowerCase();
  const typed = input.email.trim();
  const typedAccount = typed === email
    ? null
    : await prisma.user.findUnique({ where: { email: typed }, select: { id: true } });
  const match = typedAccount ? { id: typedAccount.id, ambiguous: false } : await findUserIdByEmail(email);
  // Con duplicados antiguos que solo difieren en mayúsculas, vale el correo tal como se escribió.
  const where = match.id
    ? { id: match.id }
    : match.ambiguous ? { email: typed } : null;
  const user = where && await prisma.user.findUnique({
    where,
    select: {
      id: true,
      email: true,
      nombre: true,
      isActive: true,
      provider: true,
      passwordHash: true,
    },
  });

  if (env.NODE_ENV === 'development') {
    console.log('[auth:forgot-password]', {
      email,
      foundUser: Boolean(user),
      userId: user?.id,
      isActive: user?.isActive,
      hasPassword: Boolean(user?.passwordHash),
    });
  }

  if (!user || !user.isActive) {
    return { queued: false as const };
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashPasswordResetToken(rawToken);
  const expiresAt = new Date(Date.now() + PASSWORD_RESET_TOKEN_EXPIRY_MS);

  const issued = await prisma.$transaction(async (tx) => {
    await lockUser(tx, user.id);
    const current = await tx.user.findUnique({ where: { id: user.id }, select: { email: true } });
    // El enlace va a `user.email`: si la cuenta cambió de correo entre medias, no se emite.
    if (current?.email !== user.email) return false;

    // No se anulan los enlaces anteriores: esta ruta no exige sesión y cualquiera podría usarla para matar el
    // enlace que la persona dueña del correo ya tiene. Para que no sirva de cañón de correo, hay un tope de enlaces vivos.
    const live = await tx.passwordResetToken.count({ where: { userId: user.id, usedAt: null, expiresAt: { gt: new Date() } } });
    if (live >= 3) return 'CAPPED' as const;

    await tx.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        accountEmail: user.email,
        expiresAt,
      },
    });
    return true;
  });
  if (!issued) {
    return { queued: false as const };
  }
  // Con el tope alcanzado ya hay enlaces vivos en su buzón: no se envía otro.
  if (issued === 'CAPPED') {
    return { queued: true as const };
  }

  if (env.NODE_ENV === 'development') {
    console.log('[auth:forgot-password]', {
      email,
      userId: user.id,
      tokenCreated: true,
    });
  }

  // Un enlace que no se pudo enviar no debe quedar vivo ni contar para el tope de enlaces.
  const voidIssuedToken = () =>
    prisma.passwordResetToken.updateMany({ where: { tokenHash }, data: { usedAt: new Date() } }).catch(() => undefined);

  const frontendBaseUrl = getFrontendBaseUrl();
  if (!frontendBaseUrl) {
    console.error('[auth] Password reset email skipped: FRONTEND_URL / NEXT_PUBLIC_SITE_URL / SITE_URL is not configured', {
      userId: user.id,
      email: user.email,
    });
    await voidIssuedToken();
    return { queued: true as const };
  }

  const resetUrl = new URL('/reset-password', frontendBaseUrl);
  resetUrl.searchParams.set('token', rawToken);

  try {
    if (env.NODE_ENV === 'development') {
      console.log('[auth:forgot-password]', {
        email,
        userId: user.id,
        sendEmailAttempted: true,
      });
    }

    await sendPasswordResetEmail({
      to: user.email,
      nombre: user.nombre,
      resetUrl: resetUrl.toString(),
    });

    if (env.NODE_ENV === 'development') {
      console.log('[auth:forgot-password]', {
        email,
        userId: user.id,
        sendEmailSuccess: true,
      });
    }
  } catch (error) {
    console.error('[auth] Failed to send password reset email', {
      userId: user.id,
      email: user.email,
      message: (error as Error).message,
    });
    await voidIssuedToken();
  }

  return { queued: true as const };
}

export async function resetPassword(input: ResetPasswordInput) {
  const tokenHash = hashPasswordResetToken(input.token);
  const resetToken = await prisma.passwordResetToken.findUnique({
    where: { tokenHash },
    include: {
      user: true,
    },
  });

  if (!resetToken || resetToken.usedAt || resetToken.expiresAt <= new Date()) {
    return { error: 'INVALID_OR_EXPIRED_TOKEN' as const };
  }

  if (!resetToken.user.isActive) {
    return { error: 'INVALID_OR_EXPIRED_TOKEN' as const };
  }

  // El enlace se emitió para un correo. Si la cuenta ya tiene otro (cambio hecho por otra vía), no sirve.
  // Los emitidos antes de la migración no guardan correo: pueden restablecer la contraseña pero nunca verificar.
  const boundEmail = resetToken.accountEmail ?? null;
  if (boundEmail !== null && boundEmail.trim().toLowerCase() !== resetToken.user.email.trim().toLowerCase()) {
    return { error: 'INVALID_OR_EXPIRED_TOKEN' as const };
  }
  const provesMailbox = boundEmail !== null;

  const passwordHash = await bcrypt.hash(input.password, 12);

  const applied = await prisma.$transaction(async (tx) => {
    await lockUser(tx, resetToken.userId);
    const currentUser = await tx.user.findUnique({ where: { id: resetToken.userId }, select: { email: true } });
    if (provesMailbox && currentUser?.email.trim().toLowerCase() !== boundEmail!.trim().toLowerCase()) return false;
    const now = new Date();
    // Se consume aquí: un cambio de correo o un segundo uso pudo anularlo entre medias.
    const consumed = await tx.passwordResetToken.updateMany({
      where: { id: resetToken.id, usedAt: null },
      data: { usedAt: now },
    });
    if (consumed.count !== 1) return false;

    // Usar el enlace demuestra que se controla el correo de la cuenta.
    await tx.user.update({
      where: { id: resetToken.userId },
      data: {
        passwordHash,
        provider: 'email',
        sessionVersion: { increment: 1 },
        ...(provesMailbox && { emailVerifiedAt: now }),
      },
    });
    await tx.passwordResetToken.updateMany({
      where: {
        userId: resetToken.userId,
        usedAt: null,
        id: { not: resetToken.id },
      },
      data: { usedAt: now },
    });
    await tx.refreshToken.deleteMany({
      where: { userId: resetToken.userId },
    });
    // Un cambio de correo o una verificación pendientes se pidieron con la credencial anterior.
    await tx.emailVerificationToken.updateMany({
      where: { userId: resetToken.userId, usedAt: null },
      data: { usedAt: now },
    });
    return true;
  });
  if (!applied) {
    return { error: 'INVALID_OR_EXPIRED_TOKEN' as const };
  }
  await sendSecurityEmailSafely(
    securityNotices.passwordChanged(resetToken.user.email, resetToken.user.nombre),
    'recuperación de contraseña',
  );

  return { success: true as const };
}

export async function googleOAuth(supabaseAccessToken: string, claimedEmail: string | undefined, nombre: string | undefined) {
  const supabase = getSupabaseAdmin();
  const { data, error: supaError } = await supabase.auth.getUser(supabaseAccessToken);
  if (supaError || !data.user) {
    return { error: 'INVALID_OAUTH_TOKEN' as const };
  }

  // El correo sale de la identidad verificada; el del cuerpo solo se contrasta.
  const identity = verifyGoogleIdentity(data.user);
  if ('error' in identity) {
    return { error: identity.error };
  }
  if (!sessionUsedOAuth(supabaseAccessToken)) {
    if (env.GOOGLE_OAUTH_ENFORCE_AMR === 'true') {
      return { error: 'NOT_GOOGLE_IDENTITY' as const };
    }
    console.warn('[SECURITY] Google login: la sesión de Supabase no declara el método oauth (amr)');
  }
  const { email } = identity;
  if (claimedEmail && normalizeEmail(claimedEmail) !== email) {
    return { error: 'EMAIL_MISMATCH' as const };
  }

  const match = await findUserIdByEmail(email);
  if (match.ambiguous) {
    return { error: 'AMBIGUOUS_ACCOUNT' as const };
  }
  const userId = match.id ?? await createGoogleUser(email, nombre?.trim() || email.split('@')[0]!);

  const session = await prisma.$transaction(async (tx) => {
    await lockUser(tx, userId);
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user || normalizeEmail(user.email) !== email) {
      return { error: 'INVALID_OAUTH_TOKEN' as const };
    }
    if (!user.isActive) {
      return { error: 'ACCOUNT_DISABLED' as const };
    }
    if (!user.emailVerifiedAt && user.passwordHash !== null) {
      // Cuenta con contraseña y correo sin verificar (cualquier rol): ni sesión ni cambios.
      // La persona debe acreditar el buzón con el enlace que se le envía.
      return {
        error: 'ACCOUNT_LINK_REQUIRED' as const,
        linkUser: { id: user.id, email: user.email, nombre: user.nombre },
      };
    }
    // Sin contraseña no hay credencial que proteger: la identidad verificada de Google acredita el correo.
    const current = user.emailVerifiedAt ? user : await verifyPasswordlessAccount(tx, user.id);
    return { user: current, ...(await createRefreshToken(current.id, tx)) };
  });
  if ('linkUser' in session && session.linkUser) {
    try {
      await sendAccountLinkEmail(session.linkUser, 'google');
    } catch (err) {
      console.error('[auth] No se pudo emitir el enlace de confirmación tras el intento de Google', (err as Error).message);
    }
    return { error: 'ACCOUNT_LINK_REQUIRED' as const };
  }
  if (session.error !== undefined) {
    return { error: session.error };
  }

  return {
    user: stripSensitive(session.user),
    accessToken: signAccessToken(session.user),
    refreshToken: session.refreshToken,
    refreshTokenExpiresAt: session.expiresAt,
  };
}

async function createGoogleUser(email: string, nombre: string): Promise<string> {
  return prisma.$transaction(async (tx) => {
    await lockEmail(tx, email);
    // Otra petición pudo crearla a la vez; en ese caso se le aplican las mismas reglas.
    const match = await findUserIdByEmail(email, tx);
    if (match.id) return match.id;
    const user = await tx.user.create({
      data: { email, passwordHash: null, nombre, apellido: '', provider: 'google', emailVerifiedAt: new Date() },
    });
    return user.id;
  });
}

/**
 * Cuenta sin contraseña y sin verificar (p. ej. alta de Google anterior a esta versión): la identidad de
 * Google acaba de acreditar el correo. Se revocan sesiones previas, por si el correo se puso a mano.
 */
async function verifyPasswordlessAccount(tx: Prisma.TransactionClient, userId: string) {
  const now = new Date();
  const updated = await tx.user.update({
    where: { id: userId },
    data: { emailVerifiedAt: now, sessionVersion: { increment: 1 } },
  });
  await tx.refreshToken.deleteMany({ where: { userId } });
  await tx.passwordResetToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
  await tx.emailVerificationToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
  await recordAudit({
    actorId: userId,
    action: 'user.email_verified',
    entityType: 'user',
    entityId: userId,
    after: { mode: 'google', hadPassword: false },
  }, tx);
  return updated;
}

async function createRefreshToken(userId: string, db: Prisma.TransactionClient = prisma) {
  const tokenId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_EXPIRY_MS);
  const refreshToken = signRefreshToken(userId, tokenId);

  await db.refreshToken.create({
    data: { userId, token: refreshToken, expiresAt },
  });

  return { refreshToken, expiresAt };
}

function hashPasswordResetToken(token: string) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function stripSensitive(user: {
  id: string;
  email: string;
  nombre: string;
  apellido: string;
  telefono: string | null;
  empresa: string | null;
  nit: string | null;
  direccion: string | null;
  ciudad: string | null;
  departamento: string | null;
  role: string;
  tier: string;
  provider: string;
  isActive: boolean;
  emailVerifiedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: user.id,
    email: user.email,
    nombre: user.nombre,
    apellido: user.apellido,
    telefono: user.telefono,
    empresa: user.empresa,
    nit: user.nit,
    direccion: user.direccion,
    ciudad: user.ciudad,
    departamento: user.departamento,
    role: user.role,
    tier: user.tier,
    provider: user.provider,
    isActive: user.isActive,
    emailVerified: user.emailVerifiedAt != null,
    verificationAvailable: verificationLinksEnabled(),
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}
