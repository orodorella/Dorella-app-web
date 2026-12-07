/**
 * Acceso con Google (S3), apropiación previa de cuentas (S4) y verificación de correo.
 * Supabase y el envío de correo se simulan; la base debe ser la aislada `dorella_test`.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import type { Express } from 'express';

const supa = vi.hoisted(() => ({ users: new Map<string, unknown>() }));
vi.mock('../config/supabase.js', () => ({
  getSupabaseAdmin: () => ({
    auth: {
      getUser: async (token: string) =>
        supa.users.has(token)
          ? { data: { user: supa.users.get(token) }, error: null }
          : { data: { user: null }, error: new Error('token inválido') },
    },
  }),
}));
vi.mock('../middleware/rateLimiter.js', () => {
  const pass = (_req: unknown, _res: unknown, next: () => void) => next();
  return { loginLimiter: pass, passwordGuessLimiter: pass, profileLimiter: pass, resendLimiter: pass, verifyLimiter: pass, generalLimiter: pass, publicLimiter: pass };
});

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (TEST_DATABASE_URL) {
  const url = new URL(TEST_DATABASE_URL);
  if (url.hostname !== '127.0.0.1' || url.port !== '55440' || url.pathname !== '/dorella_test') {
    throw new Error('Solo la base aislada dorella_test');
  }
}

// Cada alta y cada comprobación de contraseña usa bcrypt (coste 12): varias seguidas pueden pasar de los 5 s por defecto.
vi.setConfig({ testTimeout: 30_000 });

const PASSWORD = 'Clave-Ficticia-123!';
const NEW_PASSWORD = 'Clave-Nueva-456!';
type Mail = { to: string; subject: string; text: string };

describe.skipIf(!TEST_DATABASE_URL)('identidad de Google, apropiación previa y verificación de correo', () => {
  let prisma: PrismaClient;
  let app: Express;
  let request: typeof import('supertest');
  let bcrypt: typeof import('bcryptjs').default;
  let env: Record<string, unknown>;
  const run = randomUUID().slice(0, 8);
  const mail: Mail[] = [];
  let counter = 0;

  const newEmail = (tag: string) => `${tag}-${++counter}-${run}@dorella.test`;

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    vi.stubGlobal('fetch', async (_url: unknown, init?: { body?: string }) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { to?: string[]; subject?: string; text?: string };
      mail.push({ to: (body.to ?? []).join(','), subject: body.subject ?? '', text: body.text ?? '' });
      return new Response('{"id":"simulado"}', { status: 200 });
    });
    const express = (await import('express')).default;
    const cookieParser = (await import('cookie-parser')).default;
    request = (await import('supertest')).default as unknown as typeof import('supertest');
    bcrypt = (await import('bcryptjs')).default;
    ({ prisma } = await import('../config/db.js'));
    env = (await import('../config/env.js')).env as unknown as Record<string, unknown>;
    const router = (await import('../routes/auth.routes.js')).default;
    const adminUsers = (await import('../routes/admin/users.routes.js')).default;
    const { authMiddleware } = await import('../middleware/auth.js');
    const { errorHandler } = await import('../middleware/errorHandler.js');
    app = express();
    app.use(express.json(), cookieParser(), authMiddleware);
    app.use('/api/auth', router);
    app.use('/api/admin/users', adminUsers);
    app.use(errorHandler);
  }, 60_000); // importa toda la aplicación: con la caché fría supera los 10 s por defecto
  afterEach(() => {
    vi.restoreAllMocks();
    delete env.GOOGLE_OAUTH_ENFORCE_AMR;
    delete env.EMAIL_VERIFICATION_LINKS;
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await prisma?.$disconnect();
  });
  const linksOn = () => { env.EMAIL_VERIFICATION_LINKS = 'true'; };

  // ---------- utilidades ----------
  const fakeJwt = (method: string) =>
    ['x', Buffer.from(JSON.stringify({ amr: [{ method }], n: randomUUID() })).toString('base64url'), 'x'].join('.');

  /** Usuario con la forma que documenta Supabase para una identidad de Google. */
  const googleUser = (email: string) => ({
    id: randomUUID(),
    email,
    email_confirmed_at: new Date().toISOString(),
    is_anonymous: false,
    app_metadata: { provider: 'google', providers: ['google'] },
    user_metadata: {},
    identities: [{ provider: 'google', identity_data: { email, email_verified: true } }],
  });
  const issue = (user: unknown, method = 'oauth') => {
    const token = fakeJwt(method);
    supa.users.set(token, user);
    return token;
  };
  const google = (email: string, user: unknown = googleUser(email), method = 'oauth') =>
    request(app).post('/api/auth/oauth/google').send({ access_token: issue(user, method), email, nombre: 'Persona' });
  const register = (email: string, password = PASSWORD) =>
    request(app).post('/api/auth/register').send({ email, password, nombre: 'Persona' });
  /** Registro y verificación directa en la base: para escenarios que parten de una cuenta ya verificada. */
  const registerVerified = async (email: string, password = PASSWORD) => {
    const res = await register(email, password);
    await prisma.user.update({ where: { email }, data: { emailVerifiedAt: new Date() } });
    return res;
  };
  const login = (email: string, password = PASSWORD) =>
    request(app).post('/api/auth/login').send({ email, password });
  const refresh = (token: string) =>
    request(app).post('/api/auth/refresh').set('Cookie', `refreshToken=${token}`);
  const me = (accessToken: string) => request(app).get('/api/auth/me').set('Authorization', `Bearer ${accessToken}`);
  const patchProfile = (accessToken: string, body: Record<string, string>) =>
    request(app).patch('/api/auth/profile').set('Authorization', `Bearer ${accessToken}`).send(body);
  const forgot = async (email: string) => {
    const before = mail.length;
    await request(app).post('/api/auth/forgot-password').send({ email }).expect(200);
    return tokenIn(mail.slice(before), 'reset-password');
  };
  const reset = (token: string, password: string) =>
    request(app).post('/api/auth/reset-password').send({ token, password });
  const verify = (body: Record<string, unknown>) => request(app).post('/api/auth/verify-email').send(body);
  const info = (token: string) => request(app).post('/api/auth/verify-email/info').send({ token });
  const resend = (accessToken: string) =>
    request(app).post('/api/auth/resend-verification').set('Authorization', `Bearer ${accessToken}`);

  /** Extrae el token del primer enlace de la ruta indicada entre los correos dados. */
  const tokenIn = (mails: Mail[], path: 'reset-password' | 'verificar-correo'): string | null => {
    for (const m of mails) {
      const hit = m.text.match(new RegExp(`/${path}\\?token=([a-f0-9]{64})`));
      if (hit) return hit[1]!;
    }
    return null;
  };
  const mailsTo = (email: string, since = 0) => mail.slice(since).filter((m) => m.to.toLowerCase() === email.toLowerCase());
  const row = (email: string) => prisma.user.findUniqueOrThrow({ where: { email } });
  const countByEmail = async (email: string) => {
    const rows = await prisma.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM users WHERE lower(email) = ${email.toLowerCase()}`;
    return rows[0]!.n;
  };
  const sessions = (userId: string) => prisma.refreshToken.count({ where: { userId } });
  const seed = async (email: string, extra: Record<string, unknown> = {}) =>
    prisma.user.create({
      data: {
        email,
        nombre: 'Semilla',
        apellido: '',
        passwordHash: await bcrypt.hash(PASSWORD, 4),
        ...extra,
      },
    });
  const expectRejected = (res: { status: number; body: { data?: unknown; error?: { code: string } } }, code: string) => {
    expect(res.body.error?.code).toBe(code);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(res.body.data).toBeUndefined();
  };
  /** Foto de lo que un intento fallido NO debe modificar. */
  const snapshot = async (email: string) => {
    const user = await row(email);
    return {
      passwordHash: user.passwordHash, provider: user.provider, verified: user.emailVerifiedAt,
      sessionVersion: user.sessionVersion, sessions: await sessions(user.id),
      verificationTokens: await prisma.emailVerificationToken.count({ where: { userId: user.id } }),
    };
  };

  // ---------- S3 ----------
  describe('S3: solo una identidad de Google verificada', () => {
    it('control: un correo nuevo crea la cuenta como verificada y emite sesión', async () => {
      const email = newEmail('nuevo');
      const res = await google(email);
      expect(res.status).toBe(200);
      expect(res.body.data.accessToken).toBeTruthy();
      const user = await row(email);
      expect(user.provider).toBe('google');
      expect(user.passwordHash).toBeNull();
      expect(user.emailVerifiedAt).not.toBeNull();
    });

    const base = (email: string) => googleUser(email);
    const bad: Array<[string, (email: string) => unknown, string]> = [
      ['proveedor Email, sin identidad de Google', (e) => ({ ...base(e), app_metadata: { provider: 'email', providers: ['email'] }, identities: [{ provider: 'email', identity_data: { email: e, email_verified: true } }] }), 'NOT_GOOGLE_IDENTITY'],
      ['otro proveedor OAuth con correo verificado', (e) => ({ ...base(e), identities: [{ provider: 'github', identity_data: { email: e, email_verified: true } }] }), 'NOT_GOOGLE_IDENTITY'],
      ['app_metadata dice google pero no hay identidad', (e) => ({ ...base(e), identities: [] }), 'NOT_GOOGLE_IDENTITY'],
      ['identities ausente', (e) => ({ ...base(e), identities: undefined }), 'NOT_GOOGLE_IDENTITY'],
      ['identidad de Google de OTRO correo', (e) => ({ ...base(e), identities: [{ provider: 'google', identity_data: { email: `otro-${e}`, email_verified: true } }] }), 'NOT_GOOGLE_IDENTITY'],
      ['correo de la cuenta sin confirmar', (e) => ({ ...base(e), email_confirmed_at: null }), 'EMAIL_NOT_VERIFIED'],
      ['Google con email_verified falso', (e) => ({ ...base(e), identities: [{ provider: 'google', identity_data: { email: e, email_verified: false } }] }), 'EMAIL_NOT_VERIFIED'],
      ['solo user_metadata dice que está verificado', (e) => ({ ...base(e), user_metadata: { email_verified: true, provider: 'google' }, identities: [{ provider: 'google', identity_data: { email: e } }] }), 'EMAIL_NOT_VERIFIED'],
      ['usuario anónimo', (e) => ({ ...base(e), is_anonymous: true }), 'EMAIL_NOT_VERIFIED'],
    ];

    for (const role of ['cliente', 'admin'] as const) {
      it.each(bad)(`rechaza sobre una cuenta ${role} existente: %s`, async (_name, build, code) => {
        const email = newEmail(`s3-${role}`);
        const user = await seed(email, { role });
        expectRejected(await google(email, build(email)), code);
        const after = await row(email);
        expect(after.passwordHash).toBe(user.passwordHash);
        expect(after.emailVerifiedAt).toBeNull();
        expect(await sessions(user.id)).toBe(0);
      });
    }

    it('un rechazo no crea cuentas', async () => {
      const email = newEmail('s3-sin-cuenta');
      expectRejected(await google(email, { ...googleUser(email), identities: [] }), 'NOT_GOOGLE_IDENTITY');
      expect(await countByEmail(email)).toBe(0);
    });

    it('correo del cuerpo distinto al del token: no entra a la cuenta admin del cuerpo', async () => {
      const victim = newEmail('s3-admin-victima');
      const attacker = newEmail('s3-atacante');
      const user = await seed(victim, { role: 'admin' });
      const res = await request(app).post('/api/auth/oauth/google')
        .send({ access_token: issue(googleUser(attacker)), email: victim, nombre: 'x' });
      expectRejected(res, 'EMAIL_MISMATCH');
      expect(await sessions(user.id)).toBe(0);
      expect(await countByEmail(attacker)).toBe(0);
    });

    it('compatibilidad: cuenta Email con Google vinculado después entra aunque app_metadata.provider sea email', async () => {
      const email = newEmail('s3-vinculada');
      const user = { ...googleUser(email), app_metadata: { provider: 'email', providers: ['email', 'google'] } };
      user.identities.unshift({ provider: 'email', identity_data: { email, email_verified: true } });
      expect((await google(email, user)).status).toBe(200);
    });

    it('acepta el correo del cuerpo con otras mayúsculas y también sin correo en el cuerpo', async () => {
      const email = newEmail('s3-cuerpo');
      const upper = await request(app).post('/api/auth/oauth/google')
        .send({ access_token: issue(googleUser(email)), email: email.toUpperCase(), nombre: 'x' });
      expect(upper.status).toBe(200);
      const none = await request(app).post('/api/auth/oauth/google').send({ access_token: issue(googleUser(email)) });
      expect(none.status).toBe(200);
      expect(await countByEmail(email)).toBe(1);
    });

    it('token que Supabase rechaza, y cuerpo mal formado', async () => {
      expectRejected(await request(app).post('/api/auth/oauth/google').send({ access_token: 'falso' }), 'INVALID_OAUTH_TOKEN');
      for (const body of [{}, { access_token: 5 }, { access_token: '' }, { access_token: 'a', email: { equals: 'x' } }, { access_token: 'a'.repeat(20000) }]) {
        const res = await request(app).post('/api/auth/oauth/google').send(body);
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('amr: por defecto no bloquea; con la exigencia activada solo entra una sesión OAuth', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const email = newEmail('s3-amr');
      expect((await google(email, googleUser(email), 'password')).status).toBe(200);
      env.GOOGLE_OAUTH_ENFORCE_AMR = 'true';
      expectRejected(await google(email, googleUser(email), 'password'), 'NOT_GOOGLE_IDENTITY');
      expect((await google(email, googleUser(email), 'oauth')).status).toBe(200);
    });
  });

  // ---------- S4, paso 1: sin enlaces de verificación (compatible con el web actual) ----------
  describe('S4 paso 1: cuenta con contraseña sin verificar y Google', () => {
    it('R-U1: un intento de Google no emite sesión ni modifica nada y avisa al correo de la cuenta', async () => {
      const email = newEmail('u1');
      const attacker = await register(email);
      const before = await snapshot(email);
      const since = mail.length;

      const res = await google(email);
      expectRejected(res, 'ACCOUNT_LINK_REQUIRED');
      expect(res.status).toBe(409);
      expect(await snapshot(email)).toEqual({ ...before, verificationTokens: before.verificationTokens });
      // El aviso va solo al correo de la cuenta, con el enlace de «restablecer contraseña» que ya existe en el web.
      const sent = mailsTo(email, since);
      expect(sent).toHaveLength(1);
      expect(tokenIn(sent, 'reset-password')).toBeTruthy();
      expect(tokenIn(sent, 'verificar-correo')).toBeNull();
      // Compromiso asumido y documentado: el acceso del registrante dura hasta que el dueño complete el enlace.
      expect((await login(email)).status).toBe(200);
      expect((await refresh(attacker.body.data.refreshToken)).status).toBe(200);
    });

    it('R-U1: el límite de frecuencia evita enviar un segundo correo seguido', async () => {
      const email = newEmail('u1-limite');
      await register(email);
      const since = mail.length;
      await google(email);
      await google(email);
      await google(email);
      expect(mailsTo(email, since)).toHaveLength(1);
    });

    it.each(['cliente', 'admin', 'comercial', 'bodega'])('R-U1: mismo trato para el rol %s', async (role) => {
      const email = newEmail(`u1-${role}`);
      const user = await seed(email, { role });
      const before = await snapshot(email);
      const since = mail.length;
      expectRejected(await google(email), 'ACCOUNT_LINK_REQUIRED');
      expect(await snapshot(email)).toEqual(before);
      expect(await sessions(user.id)).toBe(0);
      expect(mailsTo(email, since)).toHaveLength(1);
    });

    it('al completar el enlace, el atacante pierde el acceso y la persona entra con Google y con su nueva contraseña', async () => {
      const email = newEmail('u1-completo');
      const attacker = await register(email);
      const stolen: string = attacker.body.data.accessToken;
      await google(email);
      const token = tokenIn(mailsTo(email), 'reset-password');
      expect((await reset(token!, NEW_PASSWORD)).status).toBe(200);

      expect((await login(email)).body.data).toBeUndefined(); // contraseña del atacante
      expect((await refresh(attacker.body.data.refreshToken)).status).toBe(401);
      expect((await me(stolen)).status).toBe(401);
      const owner = await google(email);
      expect(owner.status).toBe(200);
      expect(owner.body.data.user.emailVerified).toBe(true);
      expect((await login(email, NEW_PASSWORD)).status).toBe(200);
      expect((await google(email)).status).toBe(200); // convive con la contraseña, sin perderla
    });

    it.each(['cliente', 'admin', 'comercial', 'bodega'])('R-U2: cuenta %s solo de Google sin verificar: Google la verifica y revoca sesiones previas', async (role) => {
      const email = newEmail(`u2-${role}`);
      const user = await seed(email, { role, provider: 'google', passwordHash: null });
      await prisma.refreshToken.create({ data: { userId: user.id, token: `viejo-${randomUUID()}`, expiresAt: new Date(Date.now() + 60_000) } });
      const res = await google(email);
      expect(res.status).toBe(200);
      expect(res.body.data.user).toMatchObject({ id: user.id, role, emailVerified: true });
      const after = await row(email);
      expect(after.emailVerifiedAt).not.toBeNull();
      expect(after.sessionVersion).toBe(1);
      expect(await sessions(user.id)).toBe(1); // solo la nueva
      expect(await prisma.auditLog.count({ where: { entityId: user.id, action: 'user.email_verified' } })).toBe(1);
      expect((await google(email)).status).toBe(200);
    });

    it('P7: la contraseña de un usuario existente funciona igual y el login no lo marca como verificado', async () => {
      const email = newEmail('p7-clave');
      await seed(email);
      expect((await login(email)).status).toBe(200);
      expect((await row(email)).emailVerifiedAt).toBeNull();
      expect((await login(email, 'incorrecta')).body.error.code).toBe('INVALID_CREDENTIALS');
    });

    it('P8: cuenta desactivada: ni sesión, ni cambios, ni correo', async () => {
      const email = newEmail('p8');
      await seed(email, { isActive: false });
      const before = await snapshot(email);
      const since = mail.length;
      expectRejected(await google(email), 'ACCOUNT_DISABLED');
      expect(await snapshot(email)).toEqual(before);
      expect(mailsTo(email, since)).toHaveLength(0);
    });

    it('el aviso no se envía si la identidad de Google no es válida', async () => {
      const email = newEmail('sin-aviso');
      await register(email);
      const since = mail.length;
      expectRejected(await google(email, { ...googleUser(email), identities: [] }), 'NOT_GOOGLE_IDENTITY');
      expect(mailsTo(email, since)).toHaveLength(0);
    });

    it('/me informa si el correo está verificado', async () => {
      const email = newEmail('me');
      const session = await register(email);
      expect((await me(session.body.data.accessToken)).body.data.emailVerified).toBe(false);
    });

    it('sin enlaces activos: el registro no envía correo y /resend-verification no está disponible', async () => {
      const email = newEmail('sin-enlaces');
      const since = mail.length;
      const session = await register(email);
      expect(mailsTo(email, since)).toHaveLength(0);
      expectRejected(await resend(session.body.data.accessToken), 'VERIFICATION_UNAVAILABLE');
    });
  });

  // ---------- Privilegios ----------
  describe('privilegios sensibles y cuentas sin verificar', () => {
    const adminSession = async () => {
      const email = newEmail('gate-admin');
      await seed(email, { role: 'admin', emailVerifiedAt: new Date() });
      return { email, token: (await login(email)).body.data.accessToken as string };
    };
    const setRole = (token: string, id: string, role: string) =>
      request(app).patch(`/api/admin/users/${id}/role`).set('Authorization', `Bearer ${token}`).send({ role });

    it('ruta de admin: no asigna rol a una cuenta sin verificar y no cambia nada', async () => {
      const { token } = await adminSession();
      const target = await seed(newEmail('gate-sin'));
      const since = mail.length;
      const res = await setRole(token, target.id, 'comercial');
      expectRejected(res, 'EMAIL_NOT_VERIFIED');
      expect(res.status).toBe(409);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).role).toBe('cliente');
      expect(mailsTo(target.email, since)).toHaveLength(0);
    });

    it('ruta de admin: con el correo verificado asigna el rol y avisa a la persona', async () => {
      const { token } = await adminSession();
      const target = await seed(newEmail('gate-ok'), { emailVerifiedAt: new Date() });
      const since = mail.length;
      const res = await setRole(token, target.id, 'comercial');
      expect(res.status).toBe(200);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).role).toBe('comercial');
      const notice = mailsTo(target.email, since);
      expect(notice).toHaveLength(1);
      expect(notice[0]!.text).toContain('Comercial');
    });

    it('código del aprobador: se rechaza al solicitar y también al aplicar si dejó de estar verificada', async () => {
      const service = await import('../services/admin-user-change-verification.service.js');
      const admin = await seed(newEmail('gate-aprobador'), { role: 'admin', emailVerifiedAt: new Date() });
      const adminUser = { id: admin.id, email: admin.email, nombre: 'Admin', role: 'admin' as const };

      const unverified = await seed(newEmail('gate-codigo-sin'));
      await expect(service.requestSensitiveUserChangeVerification({
        adminUser, targetUserId: unverified.id, changeType: 'role', requestedValue: 'bodega',
      })).rejects.toMatchObject({ code: 'EMAIL_NOT_VERIFIED' });

      const target = await seed(newEmail('gate-codigo'), { emailVerifiedAt: new Date() });
      const since = mail.length;
      const requested = await service.requestSensitiveUserChangeVerification({
        adminUser, targetUserId: target.id, changeType: 'role', requestedValue: 'bodega',
      });
      const code = mail.slice(since).map((m) => m.text.match(/Código de autorización: (\d+)/)?.[1]).find(Boolean)!;
      await prisma.user.update({ where: { id: target.id }, data: { emailVerifiedAt: null } });
      await expect(service.confirmSensitiveUserChangeVerification({
        adminUser, targetUserId: target.id, verificationId: requested.verificationId, code,
      })).rejects.toMatchObject({ code: 'EMAIL_NOT_VERIFIED' });
      expect((await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).role).toBe('cliente');

      await prisma.user.update({ where: { id: target.id }, data: { emailVerifiedAt: new Date() } });
      const done = await service.confirmSensitiveUserChangeVerification({
        adminUser, targetUserId: target.id, verificationId: requested.verificationId, code,
      });
      expect(done).toMatchObject({ role: 'bodega' });
      expect(mailsTo(target.email, since).some((m) => m.text.includes('Bodega'))).toBe(true);
    });

    it('lo que NO se bloquea (decisión de negocio): el nivel mayorista sigue asignable a cuentas sin verificar', async () => {
      const { changeCustomerTier } = await import('../services/customer-tier.service.js');
      const admin = await seed(newEmail('gate-nivel-admin'), { role: 'admin', emailVerifiedAt: new Date() });
      const target = await seed(newEmail('gate-nivel'));
      expect(await changeCustomerTier(target.id, 'por_mayor', admin.id)).toMatchObject({ tier: 'por_mayor' });
    });
  });

  // ---------- Paso 2: enlaces de verificación ----------
  describe('S4 paso 2: verificación por enlace', () => {
    /** Cuenta del atacante con el enlace ya enviado al correo de la cuenta (que lee la víctima). */
    const pendingLink = async (tag: string) => {
      linksOn();
      const email = newEmail(tag);
      const since = mail.length;
      const attacker = await register(email);
      const token = tokenIn(mailsTo(email, since), 'verificar-correo');
      expect(token).toBeTruthy();
      return { email, token: token!, attacker, user: await row(email) };
    };

    it('el registro envía un enlace y la cuenta funciona igual mientras tanto', async () => {
      const { email, attacker } = await pendingLink('v1');
      expect(attacker.status).toBe(201);
      expect((await me(attacker.body.data.accessToken)).status).toBe(200);
      expect((await row(email)).emailVerifiedAt).toBeNull();
      const stored = await prisma.emailVerificationToken.findMany({ where: { userId: attacker.body.data.user.id } });
      expect(stored).toHaveLength(1);
      expect(stored[0]!.tokenHash).toMatch(/^[a-f0-9]{64}$/); // solo se guarda el hash
    });

    it('un clic o un GET no verifica; solo un POST con elección', async () => {
      const { email, token } = await pendingLink('v-clic');
      expect((await request(app).get(`/api/auth/verify-email?token=${token}`)).status).toBe(404);
      expectRejected(await verify({ token }), 'MODE_REQUIRED');
      const seen = await info(token);
      expect(seen.body.data).toMatchObject({ purpose: 'verify', hasPassword: true, alreadyVerified: false });
      expect(seen.body.data.email).toMatch(/^v\*\*\*@dorella\.test$/);
      expect((await row(email)).emailVerifiedAt).toBeNull();
    });

    it('conservar la contraseña: exige la actual, verifica y revoca las demás sesiones (A16)', async () => {
      const { email, token, attacker } = await pendingLink('v-keep');
      expectRejected(await verify({ token, mode: 'keep_password' }), 'PASSWORD_REQUIRED');
      expectRejected(await verify({ token, mode: 'keep_password', password: 'otra-clave-123' }), 'WRONG_PASSWORD');
      expect((await row(email)).emailVerifiedAt).toBeNull();
      const ok = await verify({ token, mode: 'keep_password', password: PASSWORD });
      expect(ok.status).toBe(200);
      expect(ok.body.data).toMatchObject({ kind: 'verified', mode: 'keep_password' });
      expect((await row(email)).emailVerifiedAt).not.toBeNull();
      expect((await refresh(attacker.body.data.refreshToken)).status).toBe(401); // A16: la sesión anterior ya no vale
      expect((await me(attacker.body.data.accessToken)).status).toBe(401);
      expect((await google(email)).status).toBe(200);
      expectRejected(await verify({ token, mode: 'keep_password', password: PASSWORD }), 'INVALID_OR_EXPIRED_TOKEN');
    });

    it('5 contraseñas erróneas invalidan el enlace aunque después se escriba la correcta', async () => {
      const { email, token } = await pendingLink('v-intentos');
      for (let i = 0; i < 5; i++) expectRejected(await verify({ token, mode: 'keep_password', password: `mala-${i}-contraseña` }), 'WRONG_PASSWORD');
      const blocked = await verify({ token, mode: 'keep_password', password: PASSWORD });
      expect(blocked.status).toBe(429);
      expect(blocked.body.error.code).toBe('TOO_MANY_ATTEMPTS');
      expect((await row(email)).emailVerifiedAt).toBeNull();
    });

    it('adivinar en paralelo no multiplica los intentos: como mucho 5 comparaciones por enlace', async () => {
      const { email, token } = await pendingLink('v-paralelo');
      const results = await Promise.all(Array.from({ length: 15 }, (_, i) => verify({ token, mode: 'keep_password', password: `mala-${i}-contraseña` })));
      const compared = results.filter((r) => r.body.error?.code === 'WRONG_PASSWORD').length;
      expect(compared).toBeLessThanOrEqual(5);
      expect(results.every((r) => ['WRONG_PASSWORD', 'TOO_MANY_ATTEMPTS'].includes(r.body.error?.code))).toBe(true);
      expect((await row(email)).emailVerifiedAt).toBeNull();
    });

    it('contraseña nueva: reemplaza la del registrante, revoca sus sesiones y avisa', async () => {
      const { email, token, attacker } = await pendingLink('v-nueva');
      const since = mail.length;
      const res = await verify({ token, mode: 'new_password', newPassword: NEW_PASSWORD });
      expect(res.body.data).toMatchObject({ kind: 'verified', mode: 'new_password' });
      expect((await login(email)).body.data).toBeUndefined();
      expect((await login(email, NEW_PASSWORD)).status).toBe(200);
      expect((await refresh(attacker.body.data.refreshToken)).status).toBe(401);
      expect((await me(attacker.body.data.accessToken)).status).toBe(401);
      expect(mailsTo(email, since).some((m) => m.subject.includes('contraseña'))).toBe(true);
      expectRejected(await verify({ token, mode: 'new_password', newPassword: 'x'.repeat(10) }), 'INVALID_OR_EXPIRED_TOKEN');
    });

    it('solo Google: anula la contraseña a petición de la persona y revoca sesiones', async () => {
      const { email, token, attacker } = await pendingLink('v-google');
      expect((await verify({ token, mode: 'google_only' })).body.data).toMatchObject({ kind: 'verified', mode: 'google_only' });
      const user = await row(email);
      expect(user).toMatchObject({ passwordHash: null, provider: 'google' });
      expect((await login(email)).body.error.code).toBe('OAUTH_USER');
      expect((await refresh(attacker.body.data.refreshToken)).status).toBe(401);
      expect((await google(email)).status).toBe(200);
      expect(await prisma.auditLog.count({ where: { entityId: user.id, action: 'user.email_verified' } })).toBe(1);
    });

    it('la víctima que abre el enlace del atacante sin saber su contraseña no verifica esa cuenta', async () => {
      const { email, token, attacker } = await pendingLink('v-victima');
      expectRejected(await verify({ token }), 'MODE_REQUIRED');
      expectRejected(await verify({ token, mode: 'keep_password', password: 'no-la-se-123' }), 'WRONG_PASSWORD');
      expect((await row(email)).emailVerifiedAt).toBeNull();
      expect((await me(attacker.body.data.accessToken)).status).toBe(200); // el atacante sigue igual: no se verificó nada
      await verify({ token, mode: 'new_password', newPassword: NEW_PASSWORD });
      expect((await me(attacker.body.data.accessToken)).status).toBe(401);
    });

    it('un enlace caducado, de cuenta desactivada o inventado no sirve', async () => {
      const { user, token } = await pendingLink('v-caduca');
      await prisma.emailVerificationToken.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expectRejected(await verify({ token, mode: 'google_only' }), 'INVALID_OR_EXPIRED_TOKEN');
      expectRejected(await info(token), 'INVALID_OR_EXPIRED_TOKEN');
      expectRejected(await verify({ token: 'f'.repeat(64), mode: 'google_only' }), 'INVALID_OR_EXPIRED_TOKEN');

      const second = await pendingLink('v-inactiva');
      await prisma.user.update({ where: { id: second.user.id }, data: { isActive: false } });
      expectRejected(await verify({ token: second.token, mode: 'google_only' }), 'INVALID_OR_EXPIRED_TOKEN');
    });

    it('con los enlaces activos, un intento de Google envía la página de confirmación y no el enlace de recuperación', async () => {
      linksOn();
      const email = newEmail('v-google-link');
      await seed(email);
      const since = mail.length;
      expectRejected(await google(email), 'ACCOUNT_LINK_REQUIRED');
      const sent = mailsTo(email, since);
      expect(tokenIn(sent, 'verificar-correo')).toBeTruthy();
      expect(tokenIn(sent, 'reset-password')).toBeNull();
    });

    it('reenviar: solo con sesión, una vez por ventana, y no revela el límite', async () => {
      const { email, attacker } = await pendingLink('v-reenvio');
      const since = mail.length;
      const first = await resend(attacker.body.data.accessToken);
      const second = await resend(attacker.body.data.accessToken);
      expect(first.body.data).toEqual({ alreadyVerified: false });
      expect(second.body.data).toEqual({ alreadyVerified: false });
      expect(mailsTo(email, since).length).toBeLessThanOrEqual(1);
      expect((await request(app).post('/api/auth/resend-verification')).status).toBe(401);
    });

    it('una cuenta ya verificada: el enlace viejo se consume sin cambios', async () => {
      const { email, token } = await pendingLink('v-ya');
      await prisma.user.update({ where: { email }, data: { emailVerifiedAt: new Date() } });
      expect((await verify({ token })).body.data).toEqual({ kind: 'already_verified' });
      expect((await row(email)).passwordHash).not.toBeNull();
    });
  });

  // ---------- Cambio de correo ----------
  describe('cambio de correo con verificación', () => {
    const owner = async (tag: string) => {
      const email = newEmail(tag);
      const session = await registerVerified(email);
      return { email, token: session.body.data.accessToken as string, id: session.body.data.user.id as string };
    };

    it('sin los enlaces activos se rechaza con un mensaje claro y no cambia nada', async () => {
      const { token, email } = await owner('c-off');
      const res = await patchProfile(token, { email: newEmail('c-off-nuevo'), passwordActual: PASSWORD });
      expectRejected(res, 'EMAIL_CHANGE_UNAVAILABLE');
      expect(res.status).toBe(409);
      expect((await row(email)).email).toBe(email);
    });

    it('guardar el perfil sin cambiar el correo (o solo sus mayúsculas) sigue funcionando', async () => {
      const { token, email } = await owner('c-igual');
      expect((await patchProfile(token, { nombre: 'Nuevo', email })).status).toBe(200);
      expect((await patchProfile(token, { email: email.toUpperCase() })).status).toBe(200);
      expect((await row(email)).nombre).toBe('Nuevo');
      expect(await prisma.emailVerificationToken.count({ where: { userId: (await row(email)).id, purpose: 'email_change' } })).toBe(0);
    });

    it('exige la contraseña actual; las cuentas solo de Google no pueden cambiarlo', async () => {
      linksOn();
      const { token, email } = await owner('c-clave');
      const target = newEmail('c-clave-nuevo');
      expectRejected(await patchProfile(token, { email: target }), 'PASSWORD_REQUIRED');
      expectRejected(await patchProfile(token, { email: target, passwordActual: 'incorrecta-123' }), 'WRONG_PASSWORD');
      expect((await row(email)).email).toBe(email);

      const g = await google(newEmail('c-google'));
      const blocked = await patchProfile(g.body.data.accessToken, { email: target, passwordActual: PASSWORD });
      expectRejected(blocked, 'EMAIL_CHANGE_NOT_ALLOWED');
      expect(blocked.status).toBe(409);
    });

    it('queda pendiente hasta confirmar el correo nuevo; entonces cambia, verifica y avisa al anterior', async () => {
      linksOn();
      const { token, email, id } = await owner('c-ok');
      const target = newEmail('c-ok-nuevo');
      const since = mail.length;
      const res = await patchProfile(token, { email: target, passwordActual: PASSWORD });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ email, pendingEmail: target });
      expect((await row(email)).email).toBe(email);
      expect(mailsTo(target, since)).toHaveLength(1);
      expect(mailsTo(email, since).some((m) => m.text.includes(target))).toBe(true); // aviso de solicitud al correo actual

      const link = tokenIn(mailsTo(target, since), 'verificar-correo')!;
      const seen = await info(link);
      expect(seen.body.data).toMatchObject({ purpose: 'email_change', hasPassword: true });
      const forgotOld = await forgot(email); // enlace al correo viejo, anterior al cambio
      const applied = await verify({ token: link, password: PASSWORD });
      expect(applied.body.data).toEqual({ kind: 'email_changed' });
      const user = await prisma.user.findUniqueOrThrow({ where: { id } });
      expect(user.email).toBe(target);
      expect(user.emailVerifiedAt).not.toBeNull();
      expectRejected(await reset(forgotOld!, 'Otra-Clave-123!'), 'INVALID_OR_EXPIRED_TOKEN');
      expect(mailsTo(email, since).some((m) => m.subject.includes('Cambió el correo'))).toBe(true);
      expectRejected(await verify({ token: link, password: PASSWORD }), 'INVALID_OR_EXPIRED_TOKEN');
      expect((await login(target)).status).toBe(200);
    });

    it('un correo que ya existe (incluso en otras mayúsculas) se rechaza al pedir y al confirmar', async () => {
      linksOn();
      const { token } = await owner('c-ocupado');
      const taken = newEmail('c-ocupado-existente');
      await seed(taken);
      expectRejected(await patchProfile(token, { email: taken.toUpperCase(), passwordActual: PASSWORD }), 'EMAIL_IN_USE');

      const target = newEmail('c-ocupado-tarde');
      const since = mail.length;
      await patchProfile(token, { email: target, passwordActual: PASSWORD });
      const link = tokenIn(mailsTo(target, since), 'verificar-correo')!;
      await seed(target.toUpperCase()); // alguien lo toma entretanto
      const res = await verify({ token: link, password: PASSWORD });
      expectRejected(res, 'EMAIL_IN_USE');
      expect(res.status).toBe(409);
    });

    it('carrera: registrar el correo nuevo mientras se confirma deja una sola cuenta con él', async () => {
      linksOn();
      for (let i = 0; i < 4; i++) {
        const { token } = await owner('c-carrera');
        const target = newEmail('c-carrera-nuevo');
        const since = mail.length;
        await patchProfile(token, { email: target, passwordActual: PASSWORD });
        const link = tokenIn(mailsTo(target, since), 'verificar-correo')!;
        const [a, b] = await Promise.all([verify({ token: link, password: PASSWORD }), register(target.toUpperCase())]);
        expect(['200/409', '409/201']).toContain(`${a.status}/${b.status}`);
        expect(await countByEmail(target)).toBe(1);
      }
    }, 60_000);

    it('una solicitud nueva anula la anterior', async () => {
      linksOn();
      const { token } = await owner('c-reemplazo');
      const first = newEmail('c-reemplazo-a');
      const second = newEmail('c-reemplazo-b');
      const since = mail.length;
      await patchProfile(token, { email: first, passwordActual: PASSWORD });
      await patchProfile(token, { email: second, passwordActual: PASSWORD });
      expectRejected(await verify({ token: tokenIn(mailsTo(first, since), 'verificar-correo')!, password: PASSWORD }), 'INVALID_OR_EXPIRED_TOKEN');
      expect((await verify({ token: tokenIn(mailsTo(second, since), 'verificar-correo')!, password: PASSWORD })).status).toBe(200);
    });

    it('una petición ya autenticada no cambia nada si las sesiones se revocan antes de guardar', async () => {
      linksOn();
      const { token, email, id } = await owner('c-vuelo');
      const target = newEmail('c-vuelo-nuevo');
      const client = prisma as unknown as { $transaction: (...args: unknown[]) => Promise<unknown> };
      const original = client.$transaction;
      client.$transaction = async (...args) => {
        client.$transaction = original;
        await prisma.user.update({ where: { id }, data: { sessionVersion: { increment: 1 } } });
        return original.apply(prisma, args);
      };
      try {
        expectRejected(await patchProfile(token, { email: target, passwordActual: PASSWORD }), 'SESSION_REVOKED');
      } finally {
        client.$transaction = original;
      }
      expect(await prisma.emailVerificationToken.count({ where: { userId: id, purpose: 'email_change' } })).toBe(0);
      expect((await row(email)).email).toBe(email);
    });
  });

  // ---------- Notificaciones ----------
  describe('avisos de seguridad', () => {
    it('recuperar y cambiar la contraseña avisan al correo de la cuenta; un fallo de envío no rompe la operación', async () => {
      const email = newEmail('n-clave');
      const session = await register(email);
      const token = await forgot(email);
      const since = mail.length;
      expect((await reset(token!, NEW_PASSWORD)).status).toBe(200);
      expect(mailsTo(email, since).some((m) => m.subject.includes('contraseña'))).toBe(true);

      const login2 = await login(email, NEW_PASSWORD);
      const since2 = mail.length;
      const changed = await request(app).patch('/api/auth/password')
        .set('Authorization', `Bearer ${login2.body.data.accessToken}`)
        .send({ passwordActual: NEW_PASSWORD, passwordNueva: 'Tercera-Clave-789!' });
      expect(changed.status).toBe(200);
      expect(mailsTo(email, since2).some((m) => m.subject.includes('contraseña'))).toBe(true);

      vi.spyOn(console, 'error').mockImplementation(() => {});
      const client = globalThis as unknown as { fetch: unknown };
      const keep = client.fetch;
      client.fetch = async () => { throw new Error('red caída'); };
      try {
        expect((await request(app).patch('/api/auth/password')
          .set('Authorization', `Bearer ${(await login(email, 'Tercera-Clave-789!')).body.data.accessToken}`)
          .send({ passwordActual: 'Tercera-Clave-789!', passwordNueva: 'Cuarta-Clave-000!' })).status).toBe(200);
      } finally {
        client.fetch = keep;
      }
      expect(session.status).toBe(201);
    });
  });

  // ---------- tokens de acceso y revocación de sesiones ----------
  describe('R1: los tokens de acceso anteriores dejan de valer al revocar las sesiones', () => {
    it('al completar el enlace, quien registró antes no puede leer la cuenta ni cambiarla', async () => {
      const email = newEmail('r1');
      const attacker = await register(email);
      const stolen: string = attacker.body.data.accessToken;
      expect((await me(stolen)).status).toBe(200);
      await google(email);
      expect((await reset((await forgot(email))!, NEW_PASSWORD)).status).toBe(200);
      expect((await me(stolen)).status).toBe(401);
      expect((await patchProfile(stolen, { nombre: 'Atacante' })).status).toBe(401);
      expect((await row(email)).nombre).toBe('Persona');
    });

    it('una petición que ya pasó la autenticación no se aplica si las sesiones se revocan antes de guardarla', async () => {
      const email = newEmail('r1-vuelo');
      const attacker = await register(email);
      const client = prisma as unknown as { $transaction: (...args: unknown[]) => Promise<unknown> };
      const original = client.$transaction;
      client.$transaction = async (...args) => {
        client.$transaction = original;
        expect((await reset((await forgot(email))!, NEW_PASSWORD)).status).toBe(200);
        return original.apply(prisma, args);
      };
      try {
        expectRejected(await patchProfile(attacker.body.data.accessToken, { nombre: 'Atacante' }), 'SESSION_REVOKED');
      } finally {
        client.$transaction = original;
      }
      expect((await row(email)).nombre).toBe('Persona');
    });

    it('recuperar la contraseña también invalida los tokens de acceso anteriores y deja usar los nuevos', async () => {
      const email = newEmail('r1-reset');
      const before = await register(email);
      expect((await reset((await forgot(email))!, NEW_PASSWORD)).status).toBe(200);
      expect((await me(before.body.data.accessToken)).status).toBe(401);
      const after = await login(email, NEW_PASSWORD);
      expect((await me(after.body.data.accessToken)).status).toBe(200);
      const rotated = await refresh(after.body.data.refreshToken);
      expect((await me(rotated.body.data.accessToken)).status).toBe(200);
    });

    it('compatibilidad: un token emitido antes del despliegue (sin versión) sigue valiendo hasta que se revoque', async () => {
      const jwt = (await import('jsonwebtoken')).default;
      const email = newEmail('r1-previo');
      const user = await seed(email, { provider: 'google', passwordHash: null });
      const legacy = jwt.sign({ sub: user.id, email, role: 'cliente', tier: 'detal' }, env.JWT_SECRET as string, { expiresIn: '15m' });
      expect((await me(legacy)).status).toBe(200);
      await google(email); // verifica la cuenta sin contraseña y revoca sesiones
      expect((await me(legacy)).status).toBe(401);
    });
  });

  describe('A16: confirmar con «conservar mi contraseña» revoca las demás sesiones', () => {
    /** Cuenta con TRES sesiones abiertas (la de quien registró y dos inicios más) y el enlace ya enviado. */
    const pending = async (tag: string) => {
      linksOn();
      const email = newEmail(tag);
      const since = mail.length;
      const first = await register(email);
      const token = tokenIn(mailsTo(email, since), 'verificar-correo')!;
      expect(token).toBeTruthy();
      const sessionsBefore = [first, await login(email), await login(email)];
      const userId: string = first.body.data.user.id;
      expect(await sessions(userId)).toBe(3);
      return { email, token, userId, sessionsBefore };
    };
    const keep = (token: string) => verify({ token, mode: 'keep_password', password: PASSWORD });
    /** Un par de tokens que ya no debe servir para nada. */
    const expectDead = async (tokens: { accessToken: string; refreshToken: string }) => {
      expect((await me(tokens.accessToken)).status).toBe(401);
      expect((await refresh(tokens.refreshToken)).status).toBe(401);
    };

    it('revoca todas las sesiones y los tokens de acceso anteriores; la persona legítima vuelve a entrar con normalidad', async () => {
      const { email, token, userId, sessionsBefore } = await pending('a16-ok');
      for (const s of sessionsBefore) expect((await me(s.body.data.accessToken)).status).toBe(200);
      const versionBefore = (await row(email)).sessionVersion;

      const ok = await keep(token);
      expect(ok.status).toBe(200);
      expect(ok.body.data).toMatchObject({ kind: 'verified', mode: 'keep_password' });

      const after = await row(email);
      expect(after.emailVerifiedAt).not.toBeNull();
      expect(after.sessionVersion).toBe(versionBefore + 1);
      expect(await sessions(userId)).toBe(0);
      for (const s of sessionsBefore) await expectDead(s.body.data);
      expect((await patchProfile(sessionsBefore[0]!.body.data.accessToken, { nombre: 'Atacante' })).status).toBe(401);
      expect((await row(email)).nombre).toBe('Persona');

      // La persona legítima: contraseña intacta, entra, su sesión rota y funciona, y Google también.
      expect(after.passwordHash).not.toBeNull();
      const again = await login(email);
      expect(again.status).toBe(200);
      expect((await me(again.body.data.accessToken)).status).toBe(200);
      const rotated = await refresh(again.body.data.refreshToken);
      expect(rotated.status).toBe(200);
      expect((await me(rotated.body.data.accessToken)).status).toBe(200);
      expect((await google(email)).status).toBe(200);
      expect(await prisma.auditLog.count({ where: { entityId: userId, action: 'user.email_verified' } })).toBe(1);
    });

    it('una confirmación que falla NO revoca nada (contraseña errónea, sin elección, enlace caducado)', async () => {
      const { email, token, userId, sessionsBefore } = await pending('a16-falla');
      const before = await snapshot(email);
      expectRejected(await verify({ token }), 'MODE_REQUIRED');
      expectRejected(await verify({ token, mode: 'keep_password' }), 'PASSWORD_REQUIRED');
      expectRejected(await verify({ token, mode: 'keep_password', password: 'no-es-la-clave-1' }), 'WRONG_PASSWORD');
      await prisma.emailVerificationToken.updateMany({ where: { userId }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expectRejected(await keep(token), 'INVALID_OR_EXPIRED_TOKEN');
      const after = await snapshot(email);
      expect({ ...after, verificationTokens: 0 }).toEqual({ ...before, verificationTokens: 0 });
      for (const s of sessionsBefore) expect((await me(s.body.data.accessToken)).status).toBe(200);
    });

    it('una cuenta que ya estaba verificada no revoca sesiones al abrir otro enlace', async () => {
      const { email, token, userId, sessionsBefore } = await pending('a16-ya');
      await prisma.user.update({ where: { email }, data: { emailVerifiedAt: new Date() } });
      const versionBefore = (await row(email)).sessionVersion;
      const res = await keep(token);
      expect(res.body.data).toMatchObject({ kind: 'already_verified' });
      expect((await row(email)).sessionVersion).toBe(versionBefore);
      expect(await sessions(userId)).toBe(3);
      for (const s of sessionsBefore) expect((await me(s.body.data.accessToken)).status).toBe(200);
    });

    it('un solo uso: repetir el mismo enlace no vuelve a revocar las sesiones nuevas', async () => {
      const { email, token } = await pending('a16-uso');
      expect((await keep(token)).status).toBe(200);
      const fresh = await login(email);
      expectRejected(await keep(token), 'INVALID_OR_EXPIRED_TOKEN');
      expect((await me(fresh.body.data.accessToken)).status).toBe(200);
    });

    it('carrera con renovaciones de sesión: ningún token emitido durante la carrera sobrevive a la confirmación', async () => {
      const { token, userId, sessionsBefore } = await pending('a16-refresh');
      const olds = sessionsBefore.map((s) => s.body.data.refreshToken as string);
      const [verified, ...refreshes] = await Promise.all([keep(token), ...olds.flatMap((t) => [refresh(t), refresh(t), refresh(t)])]);
      expect(verified.status).toBe(200);
      expect(refreshes.every((r) => [200, 401].includes(r.status))).toBe(true); // nunca 500
      for (const r of refreshes) if (r.status === 200) await expectDead(r.body.data);
      for (const s of sessionsBefore) await expectDead(s.body.data);
      expect(await sessions(userId)).toBe(0);
    });

    it('carrera con inicios de sesión: nunca queda un token de acceso muerto con un refresco vivo', async () => {
      const { email, token, sessionsBefore } = await pending('a16-login');
      const [verified, ...logins] = await Promise.all([keep(token), login(email), login(email), login(email), login(email)]);
      expect(verified.status).toBe(200);
      for (const l of logins) {
        expect([200, 401]).toContain(l.status);
        if (l.status !== 200) continue;
        const access = (await me(l.body.data.accessToken)).status;
        const renewal = (await refresh(l.body.data.refreshToken)).status;
        // Si el acceso emitido ya no vale (se creó antes de confirmar), su refresco tampoco puede valer.
        if (access === 401) expect(renewal).toBe(401);
      }
      for (const s of sessionsBefore) await expectDead(s.body.data);
      const fresh = await login(email);
      expect((await me(fresh.body.data.accessToken)).status).toBe(200);
    });

    it('una petición que ya pasó la autenticación no se aplica si la confirmación revoca antes de guardarla', async () => {
      const { email, token, sessionsBefore } = await pending('a16-vuelo');
      const client = prisma as unknown as { $transaction: (...args: unknown[]) => Promise<unknown> };
      const original = client.$transaction;
      client.$transaction = async (...args) => {
        client.$transaction = original;
        expect((await keep(token)).status).toBe(200);
        return original.apply(prisma, args);
      };
      try {
        expectRejected(await patchProfile(sessionsBefore[0]!.body.data.accessToken, { nombre: 'Atacante' }), 'SESSION_REVOKED');
      } finally {
        client.$transaction = original;
      }
      expect((await row(email)).nombre).toBe('Persona');
    });

    it('«nueva contraseña» y «solo Google» siguen revocando todo y avisando (sin regresión)', async () => {
      for (const [tag, body] of [['a16-nueva', { mode: 'new_password', newPassword: NEW_PASSWORD }], ['a16-gonly', { mode: 'google_only' }]] as const) {
        const { email, token, userId, sessionsBefore } = await pending(tag);
        const res = await verify({ token, ...body });
        expect(res.status).toBe(200);
        for (const s of sessionsBefore) await expectDead(s.body.data);
        expect(await sessions(userId)).toBe(0);
        expect((await google(email)).status).toBe(200);
      }
    });
  });

  describe('A6: confirmar el cambio de correo revoca todas las sesiones anteriores', () => {
    /** Cuenta verificada con TRES sesiones abiertas y un cambio de correo pendiente (enlace ya enviado al correo nuevo). */
    const pending = async (tag: string) => {
      linksOn();
      const email = newEmail(tag);
      const first = await registerVerified(email);
      const sessionsBefore = [first, await login(email), await login(email)];
      const userId: string = first.body.data.user.id;
      const target = newEmail(`${tag}-nuevo`);
      const since = mail.length;
      const asked = await patchProfile(first.body.data.accessToken, { email: target, passwordActual: PASSWORD });
      expect(asked.status).toBe(200);
      const link = tokenIn(mailsTo(target, since), 'verificar-correo')!;
      expect(link).toBeTruthy();
      expect(await sessions(userId)).toBe(3);
      return { email, target, link, userId, sessionsBefore };
    };
    const confirm = (link: string) => verify({ token: link, password: PASSWORD });
    const expectDead = async (tokens: { accessToken: string; refreshToken: string }) => {
      expect((await me(tokens.accessToken)).status).toBe(401);
      expect((await refresh(tokens.refreshToken)).status).toBe(401);
    };

    it('revoca los tokens de acceso y de refresco anteriores; la persona entra de nuevo con el correo nuevo', async () => {
      const { email, target, link, userId, sessionsBefore } = await pending('a6-ok');
      for (const s of sessionsBefore) expect((await me(s.body.data.accessToken)).status).toBe(200);
      const versionBefore = (await row(email)).sessionVersion;

      const applied = await confirm(link);
      expect(applied.status).toBe(200);
      expect(applied.body.data).toEqual({ kind: 'email_changed' });

      const after = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
      expect(after.email).toBe(target);
      expect(after.emailVerifiedAt).not.toBeNull();
      expect(after.sessionVersion).toBe(versionBefore + 1);
      expect(await sessions(userId)).toBe(0);
      for (const s of sessionsBefore) await expectDead(s.body.data);
      expect((await patchProfile(sessionsBefore[0]!.body.data.accessToken, { nombre: 'Intruso' })).status).toBe(401);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).nombre).toBe('Persona');

      // Con el correo nuevo: entra, su sesión funciona y rota; con el anterior ya no hay cuenta.
      expect((await login(email)).status).toBe(401);
      const again = await login(target);
      expect(again.status).toBe(200);
      expect((await me(again.body.data.accessToken)).status).toBe(200);
      const rotated = await refresh(again.body.data.refreshToken);
      expect(rotated.status).toBe(200);
      expect((await me(rotated.body.data.accessToken)).status).toBe(200);
      const entry = await prisma.auditLog.findFirstOrThrow({ where: { entityId: userId, action: 'user.email_changed' } });
      expect(entry.before).toMatchObject({ email });
      expect(entry.after).toMatchObject({ email: target, verified: true });
    });

    it('una confirmación que falla NO revoca nada (sin contraseña, errónea, caducado, correo tomado, intentos agotados)', async () => {
      const { email, target, link, userId, sessionsBefore } = await pending('a6-falla');
      const before = await snapshot(email);
      expectRejected(await verify({ token: link }), 'PASSWORD_REQUIRED');
      expectRejected(await verify({ token: link, password: 'no-es-la-clave-1' }), 'WRONG_PASSWORD');
      await seed(target.toUpperCase()); // alguien toma el correo nuevo entretanto
      expectRejected(await confirm(link), 'EMAIL_IN_USE');
      expect({ ...(await snapshot(email)), verificationTokens: 0 }).toEqual({ ...before, verificationTokens: 0 });
      for (const s of sessionsBefore) expect((await me(s.body.data.accessToken)).status).toBe(200);
      expect((await row(email)).email).toBe(email);

      // Caducado
      await prisma.emailVerificationToken.updateMany({ where: { userId, purpose: 'email_change' }, data: { expiresAt: new Date(Date.now() - 1000) } });
      const user = await row(email);
      expectRejected(await confirm(link), 'INVALID_OR_EXPIRED_TOKEN');
      expect((await row(email)).sessionVersion).toBe(user.sessionVersion);
      expect(await sessions(userId)).toBe(3);
    });

    it('cinco contraseñas erróneas bloquean el enlace y no revocan nada', async () => {
      const { email, link, userId } = await pending('a6-intentos');
      const versionBefore = (await row(email)).sessionVersion;
      for (let i = 0; i < 5; i++) expectRejected(await verify({ token: link, password: `mala-${i}-contraseña` }), 'WRONG_PASSWORD');
      const blocked = await confirm(link);
      expect(blocked.body.error.code).toBe('TOO_MANY_ATTEMPTS');
      expect((await row(email)).sessionVersion).toBe(versionBefore);
      expect(await sessions(userId)).toBe(3);
      expect((await row(email)).email).toBe(email);
    });

    it('un solo uso: repetir el enlace no vuelve a revocar las sesiones nuevas', async () => {
      const { target, link } = await pending('a6-uso');
      expect((await confirm(link)).status).toBe(200);
      const fresh = await login(target);
      expectRejected(await confirm(link), 'INVALID_OR_EXPIRED_TOKEN');
      expect((await me(fresh.body.data.accessToken)).status).toBe(200);
    });

    it('dos confirmaciones simultáneas del mismo enlace: una sola se aplica y la versión sube una sola vez', async () => {
      const { email, link, userId } = await pending('a6-doble');
      const versionBefore = (await row(email)).sessionVersion;
      const results = await Promise.all([confirm(link), confirm(link), confirm(link)]);
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      expect(results.every((r) => [200, 400, 409, 429].includes(r.status))).toBe(true);
      const after = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
      expect(after.sessionVersion).toBe(versionBefore + 1);
      expect(await sessions(userId)).toBe(0);
    });

    it('carrera con renovaciones de sesión: ningún token emitido durante la carrera sobrevive', async () => {
      const { link, userId, sessionsBefore } = await pending('a6-refresh');
      const olds = sessionsBefore.map((s) => s.body.data.refreshToken as string);
      const [applied, ...refreshes] = await Promise.all([confirm(link), ...olds.flatMap((t) => [refresh(t), refresh(t), refresh(t)])]);
      expect(applied.status).toBe(200);
      expect(refreshes.every((r) => [200, 401].includes(r.status))).toBe(true); // nunca 500
      for (const r of refreshes) if (r.status === 200) await expectDead(r.body.data);
      for (const s of sessionsBefore) await expectDead(s.body.data);
      expect(await sessions(userId)).toBe(0);
    });

    it('carrera con inicios de sesión: nunca queda un acceso muerto con un refresco vivo', async () => {
      const { email, target, link, sessionsBefore } = await pending('a6-login');
      const [applied, ...logins] = await Promise.all([confirm(link), login(email), login(email), login(target), login(target)]);
      expect(applied.status).toBe(200);
      for (const l of logins) {
        expect([200, 401]).toContain(l.status);
        if (l.status !== 200) continue;
        const access = (await me(l.body.data.accessToken)).status;
        const renewal = (await refresh(l.body.data.refreshToken)).status;
        if (access === 401) expect(renewal).toBe(401);
      }
      for (const s of sessionsBefore) await expectDead(s.body.data);
      const fresh = await login(target);
      expect((await me(fresh.body.data.accessToken)).status).toBe(200);
    });

    it('una petición que ya pasó la autenticación no se aplica si el cambio de correo revoca antes de guardarla', async () => {
      const { email, link, userId, sessionsBefore } = await pending('a6-vuelo');
      const client = prisma as unknown as { $transaction: (...args: unknown[]) => Promise<unknown> };
      const original = client.$transaction;
      client.$transaction = async (...args) => {
        client.$transaction = original;
        expect((await confirm(link)).status).toBe(200);
        return original.apply(prisma, args);
      };
      try {
        expectRejected(await patchProfile(sessionsBefore[0]!.body.data.accessToken, { nombre: 'Intruso' }), 'SESSION_REVOKED');
      } finally {
        client.$transaction = original;
      }
      expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).nombre).toBe('Persona');
      expect((await row(email).catch(() => null))).toBeNull(); // el correo anterior ya no pertenece a la cuenta
    });

    it('carrera con un alta del mismo correo: si se confirma se revoca todo; si pierde (409) no se revoca nada', async () => {
      for (let i = 0; i < 4; i++) {
        const { email, target, link, userId, sessionsBefore } = await pending(`a6-alta${i}`);
        const versionBefore = (await row(email)).sessionVersion;
        const [a, b] = await Promise.all([confirm(link), register(target.toUpperCase())]);
        expect(['200/409', '409/201']).toContain(`${a.status}/${b.status}`);
        expect(await countByEmail(target)).toBe(1);
        const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
        if (a.status === 200) {
          expect(user.sessionVersion).toBe(versionBefore + 1);
          expect(await sessions(userId)).toBe(0);
          for (const s of sessionsBefore) await expectDead(s.body.data);
        } else {
          expect(user.sessionVersion).toBe(versionBefore);
          expect(await sessions(userId)).toBe(3);
        }
      }
    }, 60_000);

    it('sin regresión: recuperación de contraseña, Google y registro nuevo siguen funcionando tras un cambio de correo', async () => {
      const { target, link } = await pending('a6-regresion');
      expect((await confirm(link)).status).toBe(200);
      expect((await reset((await forgot(target))!, NEW_PASSWORD)).status).toBe(200);
      expect((await login(target, NEW_PASSWORD)).status).toBe(200);
      const g = newEmail('a6-google-nuevo');
      expect((await google(g)).status).toBe(200);
      expect((await register(newEmail('a6-registro-nuevo'))).status).toBe(201);
    });
  });

  describe('R2 y R6: registros simultáneos y bloqueos', () => {
    it('registros simultáneos con otras mayúsculas dejan una sola cuenta y el dueño puede entrar con Google', async () => {
      for (let i = 0; i < 3; i++) {
        const email = newEmail('r2');
        const variants = [email.replace('r2', 'R2'), email.toUpperCase(), email];
        const results = await Promise.all(variants.map((value) => register(value)));
        expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
        expect(await countByEmail(email)).toBe(1);
        // La única cuenta tiene contraseña sin verificar: Google pide acreditar el correo, no se bloquea para siempre.
        expectRejected(await google(email), 'ACCOUNT_LINK_REQUIRED');
      }
    }, 60_000);

    it('el registro crea cuenta y sesión en la misma transacción', async () => {
      const email = newEmail('r6');
      const jwt = (await import('jsonwebtoken')).default;
      const sign = jwt.sign.bind(jwt) as (...args: unknown[]) => string;
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(jwt, 'sign').mockImplementation(((payload: { jti?: string }, ...rest: unknown[]) => {
        if (payload.jti) throw new Error('fallo provocado al emitir la sesión');
        return sign(payload, ...rest);
      }) as never);
      expect((await register(email)).status).toBe(500);
      expect(await countByEmail(email)).toBe(0);
    });

    /** Retiene la fila del usuario desde otra transacción y comprueba que la operación espera. */
    const waitsForUserLock = async (userId: string, operation: () => PromiseLike<{ status: number }>) => {
      let release!: () => void;
      const held = new Promise<void>((resolve) => { release = resolve; });
      let locked!: () => void;
      const isLocked = new Promise<void>((resolve) => { locked = resolve; });
      const holder = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
        locked();
        await held;
      }, { timeout: 15_000 });
      await isLocked;
      let finished = false;
      const pending = Promise.resolve(operation()).then((res) => { finished = true; return res; });
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const finishedWhileLocked = finished;
      release();
      await holder;
      const res = await pending;
      return { finishedWhileLocked, status: res.status };
    };

    it.each(['refresh', 'login', 'google', 'recuperación'])('%s espera el bloqueo del usuario', async (kind) => {
      const email = newEmail('bloqueo');
      const created = await register(email);
      const resetToken = kind === 'recuperación' ? await forgot(email) : null;
      // Cuenta ya verificada: así Google no escribe en la fila y solo el bloqueo explica la espera.
      if (kind === 'google') {
        await prisma.user.update({ where: { id: created.body.data.user.id }, data: { emailVerifiedAt: new Date() } });
      }
      const operations: Record<string, () => PromiseLike<{ status: number }>> = {
        refresh: () => refresh(created.body.data.refreshToken),
        login: () => login(email),
        google: () => google(email),
        'recuperación': () => reset(resetToken!, NEW_PASSWORD),
      };
      expect(await waitsForUserLock(created.body.data.user.id, operations[kind]!)).toEqual({ finishedWhileLocked: false, status: 200 });
    });
  });

  describe('P5: operaciones simultáneas con la recuperación de contraseña', () => {
    it('un login que ya comprobó la contraseña no deja sesión si el dueño la reemplaza en medio', async () => {
      const email = newEmail('p5-login');
      const user = await seed(email);
      const token = await forgot(email);
      const real = bcrypt.compare.bind(bcrypt);
      let completed: { status: number } | undefined;
      vi.spyOn(bcrypt, 'compare').mockImplementationOnce((async (a: string, b: string) => {
        const ok = await real(a, b);
        completed = await reset(token!, NEW_PASSWORD);
        return ok;
      }) as never);
      const attacker = await login(email);
      expect(completed?.status).toBe(200);
      expect(attacker.body.data).toBeUndefined();
      expect(await sessions(user.id)).toBe(0);
    });

    it('refresh repetidos en paralelo con el reemplazo de contraseña no conservan ninguna sesión del atacante', async () => {
      for (let i = 0; i < 10; i++) {
        const email = newEmail('p5-refresh');
        const attacker = await register(email);
        const token = await forgot(email);
        let current: string = attacker.body.data.refreshToken;
        let stop = false;
        const chain = (async () => {
          while (!stop) {
            const res = await refresh(current);
            if (res.status !== 200) break;
            current = res.body.data.refreshToken;
          }
        })();
        await new Promise((resolve) => setTimeout(resolve, i * 3));
        expect((await reset(token!, NEW_PASSWORD)).status).toBe(200);
        stop = true;
        await chain;
        expect((await refresh(current)).status).toBe(401);
        expect(await sessions(attacker.body.data.user.id)).toBe(0);
      }
    }, 60_000);

    it('cambiar la contraseña con la clave anterior en medio del reemplazo no la restituye', async () => {
      const email = newEmail('p5-clave');
      const attacker = await register(email);
      const token = await forgot(email);
      const real = bcrypt.compare.bind(bcrypt);
      vi.spyOn(bcrypt, 'compare').mockImplementationOnce((async (a: string, b: string) => {
        const ok = await real(a, b);
        expect((await reset(token!, NEW_PASSWORD)).status).toBe(200);
        return ok;
      }) as never);
      const res = await request(app).patch('/api/auth/password')
        .set('Authorization', `Bearer ${attacker.body.data.accessToken}`)
        .send({ passwordActual: PASSWORD, passwordNueva: 'Clave-Atacante-999!' });
      expect(res.status).toBe(400);
      expect(await bcrypt.compare(NEW_PASSWORD, (await row(email)).passwordHash!)).toBe(true);
    });

    it('un cambio de correo que se confirma mientras se genera un enlace de recuperación no deja un enlace válido para el correo viejo', async () => {
      linksOn();
      const own = newEmail('p5-forgot-propio');
      const target = newEmail('p5-forgot-nuevo');
      const attacker = await registerVerified(own);
      const since = mail.length;
      await patchProfile(attacker.body.data.accessToken, { email: target, passwordActual: PASSWORD });
      const link = tokenIn(mailsTo(target, since), 'verificar-correo')!;
      const client = prisma as unknown as { $transaction: (...args: unknown[]) => Promise<unknown> };
      const original = client.$transaction;
      let intercepted = false;
      client.$transaction = async (...args) => {
        client.$transaction = original;
        intercepted = true;
        expect((await verify({ token: link, password: PASSWORD })).status).toBe(200);
        return original.apply(prisma, args);
      };
      const sentBefore = mail.length;
      try {
        await request(app).post('/api/auth/forgot-password').send({ email: own }).expect(200);
      } finally {
        client.$transaction = original;
      }
      expect(intercepted).toBe(true);
      expect(tokenIn(mail.slice(sentBefore), 'reset-password')).toBeNull();
      expect(await prisma.passwordResetToken.count({ where: { userId: attacker.body.data.user.id, usedAt: null } })).toBe(0);
    });

    it('dos primeros accesos simultáneos con Google crean una sola cuenta', async () => {
      const email = newEmail('p5-doble');
      const results = await Promise.all([google(email), google(email), google(email)]);
      expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(await countByEmail(email)).toBe(1);
    });
  });

  // ---------- ronda 3 de la revisión independiente ----------
  describe('Ronda 3: cambio de correo y enlaces de verificación', () => {
    const emailChange = async (tag: string, target: string = newEmail(`${tag}-nuevo`)) => {
      linksOn();
      const email = newEmail(tag);
      const session = await registerVerified(email);
      const since = mail.length;
      const res = await patchProfile(session.body.data.accessToken, { email: target, passwordActual: PASSWORD });
      expect(res.status).toBe(200);
      return { email, target, session, link: tokenIn(mailsTo(target, since), 'verificar-correo')!, id: session.body.data.user.id as string };
    };

    it('A1: un cambio de correo pendiente no sobrevive a recuperar la contraseña', async () => {
      const { email, target, link } = await emailChange('r3-reset');
      expect((await reset((await forgot(email))!, NEW_PASSWORD)).status).toBe(200);
      expectRejected(await verify({ token: link, password: PASSWORD }), 'INVALID_OR_EXPIRED_TOKEN');
      expectRejected(await verify({ token: link, password: NEW_PASSWORD }), 'INVALID_OR_EXPIRED_TOKEN');
      expect((await row(email)).email).toBe(email);
      expect(await countByEmail(target)).toBe(0);
    });

    it('A1: ni a cambiar la contraseña con la sesión abierta', async () => {
      const { email, link, session } = await emailChange('r3-cambio');
      const changed = await request(app).patch('/api/auth/password')
        .set('Authorization', `Bearer ${session.body.data.accessToken}`)
        .send({ passwordActual: PASSWORD, passwordNueva: NEW_PASSWORD });
      expect(changed.status).toBe(200);
      expectRejected(await verify({ token: link, password: NEW_PASSWORD }), 'INVALID_OR_EXPIRED_TOKEN');
      expect((await row(email)).email).toBe(email);
    });

    it('M2: quien recibe un cambio pedido por otra persona no lo completa con solo abrir el enlace ni sin la contraseña de esa cuenta', async () => {
      linksOn();
      const victim = newEmail('r3-victima');
      const attacker = await registerVerified(newEmail('r3-atacante'));
      const since = mail.length;
      expect((await patchProfile(attacker.body.data.accessToken, { email: victim, passwordActual: PASSWORD })).status).toBe(200);
      const link = tokenIn(mailsTo(victim, since), 'verificar-correo')!;
      expectRejected(await verify({ token: link }), 'PASSWORD_REQUIRED');
      expectRejected(await verify({ token: link, password: 'no-la-se-123' }), 'WRONG_PASSWORD');
      expect(await countByEmail(victim)).toBe(0);
      // Solo quien conoce la contraseña de la cuenta (el atacante) podría confirmarlo; la víctima no.
      const own = await prisma.user.findUniqueOrThrow({ where: { id: attacker.body.data.user.id } });
      expect(own.email).not.toBe(victim);
    });

    it('el enlace de cambio vence en una hora y se cuentan los intentos de contraseña', async () => {
      const { link, id } = await emailChange('r3-ttl');
      const stored = await prisma.emailVerificationToken.findFirstOrThrow({ where: { userId: id, purpose: 'email_change' } });
      const minutes = (stored.expiresAt.getTime() - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(55);
      expect(minutes).toBeLessThanOrEqual(60);
      for (let i = 0; i < 5; i++) expectRejected(await verify({ token: link, password: `mala-${i}-contraseña` }), 'WRONG_PASSWORD');
      const blocked = await verify({ token: link, password: PASSWORD });
      expect(blocked.status).toBe(429);
    });

    it('el aviso de cambio aplicado guarda el correo anterior en la auditoría', async () => {
      const { email, target, link, id } = await emailChange('r3-auditoria');
      expect((await verify({ token: link, password: PASSWORD })).status).toBe(200);
      const entry = await prisma.auditLog.findFirstOrThrow({ where: { entityId: id, action: 'user.email_changed' } });
      expect(entry.before).toEqual({ email });
      expect(entry.after).toEqual({ email: target, verified: true });
    });

    it('M4: tope de solicitudes de cambio por usuario y hacia una misma dirección', async () => {
      linksOn();
      const session = await registerVerified(newEmail('r3-tope'));
      for (let i = 0; i < 3; i++) {
        expect((await patchProfile(session.body.data.accessToken, { email: newEmail('r3-tope-dest'), passwordActual: PASSWORD })).status).toBe(200);
      }
      const fourth = await patchProfile(session.body.data.accessToken, { email: newEmail('r3-tope-dest'), passwordActual: PASSWORD });
      expect(fourth.status).toBe(429);
      expect(fourth.body.error.code).toBe('TOO_MANY_REQUESTS');

      const target = newEmail('r3-tercero');
      const since = mail.length;
      for (let i = 0; i < 3; i++) {
        const other = await registerVerified(newEmail('r3-tope-otro'));
        expect((await patchProfile(other.body.data.accessToken, { email: target, passwordActual: PASSWORD })).status).toBe(200);
      }
      const last = await registerVerified(newEmail('r3-tope-ultimo'));
      expect((await patchProfile(last.body.data.accessToken, { email: target.toUpperCase(), passwordActual: PASSWORD })).status).toBe(429);
      expect(mailsTo(target, since)).toHaveLength(3);
    }, 30_000);

    it('M3: reenviar no anula el enlace que ya tiene la persona dueña del buzón', async () => {
      linksOn();
      const email = newEmail('r3-reenvio');
      const since = mail.length;
      const attacker = await register(email);
      const victimLink = tokenIn(mailsTo(email, since), 'verificar-correo')!;
      await prisma.emailVerificationToken.updateMany({ where: { userId: attacker.body.data.user.id }, data: { createdAt: new Date(Date.now() - 10 * 60_000) } });
      const sinceResend = mail.length;
      expect((await resend(attacker.body.data.accessToken)).status).toBe(200);
      expect(tokenIn(mailsTo(email, sinceResend), 'verificar-correo')).toBeTruthy();
      // El enlace anterior sigue sirviendo.
      expect((await verify({ token: victimLink, mode: 'new_password', newPassword: NEW_PASSWORD })).status).toBe(200);
    });

    it('H4: si la contraseña cambia mientras se procesa «conservar», el enlace sigue vivo', async () => {
      linksOn();
      const email = newEmail('r3-h4');
      const since = mail.length;
      const session = await register(email);
      const link = tokenIn(mailsTo(email, since), 'verificar-correo')!;
      const real = bcrypt.compare.bind(bcrypt);
      vi.spyOn(bcrypt, 'compare').mockImplementationOnce((async (a: string, b: string) => {
        const ok = await real(a, b);
        await prisma.user.update({ where: { id: session.body.data.user.id }, data: { passwordHash: await bcrypt.hash('otra-clave-9999', 4) } });
        return ok;
      }) as never);
      expectRejected(await verify({ token: link, mode: 'keep_password', password: PASSWORD }), 'INVALID_OR_EXPIRED_TOKEN');
      const stored = await prisma.emailVerificationToken.findFirstOrThrow({ where: { userId: session.body.data.user.id } });
      expect(stored.usedAt).toBeNull();
      expect((await row(email)).emailVerifiedAt).toBeNull();
    });

    it('H5: reenvíos simultáneos no superan el límite de frecuencia', async () => {
      linksOn();
      const email = newEmail('r3-h5');
      const session = await register(email);
      await prisma.emailVerificationToken.updateMany({ where: { userId: session.body.data.user.id }, data: { createdAt: new Date(Date.now() - 10 * 60_000) } });
      const since = mail.length;
      await Promise.all(Array.from({ length: 12 }, () => resend(session.body.data.accessToken)));
      expect(mailsTo(email, since)).toHaveLength(1);
    });

    it('tope diario de enlaces por usuario', async () => {
      linksOn();
      const email = newEmail('r3-diario');
      const session = await register(email);
      const id = session.body.data.user.id as string;
      for (let i = 0; i < 4; i++) {
        await prisma.emailVerificationToken.create({ data: { userId: id, purpose: 'verify', tokenHash: `diario-${randomUUID()}`, expiresAt: new Date(Date.now() + 60_000), createdAt: new Date(Date.now() - (10 + i) * 60_000) } });
      }
      await prisma.emailVerificationToken.updateMany({ where: { userId: id }, data: { createdAt: new Date(Date.now() - 10 * 60_000) } });
      const since = mail.length;
      await resend(session.body.data.accessToken);
      expect(mailsTo(email, since)).toHaveLength(0);
    });

    it('B1: un enlace de recuperación reciente no suprime el enlace de verificación', async () => {
      linksOn();
      const email = newEmail('r3-b1');
      await seed(email);
      await forgot(email);
      const since = mail.length;
      expectRejected(await google(email), 'ACCOUNT_LINK_REQUIRED');
      expect(tokenIn(mailsTo(email, since), 'verificar-correo')).toBeTruthy();
    });

    it('B6: si falla la emisión del enlace de registro, la cuenta y la sesión se conservan', async () => {
      linksOn();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const original = prisma.emailVerificationToken.create.bind(prisma.emailVerificationToken);
      const delegate = prisma.emailVerificationToken as unknown as { create: unknown };
      delegate.create = async () => { delegate.create = original; throw new Error('fallo provocado'); };
      try {
        const email = newEmail('r3-b6');
        const res = await register(email);
        expect(res.status).toBe(201);
        expect(res.body.data.accessToken).toBeTruthy();
        expect(await countByEmail(email)).toBe(1);
      } finally {
        delegate.create = original;
      }
    });

    it('B3: el web sabe si la verificación está disponible', async () => {
      const off = await register(newEmail('r3-b3-off'));
      expect(off.body.data.user.verificationAvailable).toBe(false);
      linksOn();
      const on = await register(newEmail('r3-b3-on'));
      expect(on.body.data.user.verificationAvailable).toBe(true);
    });

    it('M1: quitar un rol (volver a cliente) no exige correo verificado; asignarlo sí', async () => {
      const adminEmail = newEmail('r3-m1-admin');
      await seed(adminEmail, { role: 'admin', emailVerifiedAt: new Date() });
      const token = (await login(adminEmail)).body.data.accessToken as string;
      const staff = await seed(newEmail('r3-m1-personal'), { role: 'comercial' });
      const setRole = (id: string, role: string) =>
        request(app).patch(`/api/admin/users/${id}/role`).set('Authorization', `Bearer ${token}`).send({ role });
      const down = await setRole(staff.id, 'cliente');
      expect(down.status).toBe(200);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: staff.id } })).role).toBe('cliente');
      expectRejected(await setRole(staff.id, 'bodega'), 'EMAIL_NOT_VERIFIED');

      const service = await import('../services/admin-user-change-verification.service.js');
      const admin = await prisma.user.findUniqueOrThrow({ where: { email: adminEmail } });
      const second = await seed(newEmail('r3-m1-bodega'), { role: 'bodega' });
      await expect(service.requestSensitiveUserChangeVerification({
        adminUser: { id: admin.id, email: admin.email, nombre: 'Admin', role: 'admin' },
        targetUserId: second.id, changeType: 'role', requestedValue: 'cliente',
      })).resolves.toMatchObject({ requestedValue: 'cliente' });
    });
  });

  // ---------- ronda 4 de la revisión independiente ----------
  describe('Ronda 4: enlaces atados al correo, recuperación sin sesión y avisos', () => {
    const sha = async (raw: string) => (await import('node:crypto')).createHash('sha256').update(raw).digest('hex');

    it('A-1: un enlace de recuperación pedido antes de un cambio de correo hecho por otra vía no verifica la cuenta', async () => {
      const own = newEmail('r4-a1');
      const victim = newEmail('r4-a1-victima');
      await register(own);
      const token = await forgot(own); // llega al buzón del atacante
      // La API ANTERIOR cambia el correo sin tocar enlaces ni verificación: se simula con una escritura directa.
      await prisma.user.update({ where: { email: own }, data: { email: victim } });
      expectRejected(await reset(token!, 'Clave-Atacante-999!'), 'INVALID_OR_EXPIRED_TOKEN');
      expect((await row(victim)).emailVerifiedAt).toBeNull();
      expectRejected(await google(victim), 'ACCOUNT_LINK_REQUIRED'); // la víctima no recibe sesión en la cuenta del atacante
    });

    it('A-1: un enlace anterior a la migración (sin correo guardado) restablece la contraseña pero nunca verifica', async () => {
      const email = newEmail('r4-legado');
      const user = await seed(email);
      const raw = randomUUID().replace(/-/g, '').padEnd(64, 'a').slice(0, 64);
      await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: await sha(raw), expiresAt: new Date(Date.now() + 60_000) } });
      expect((await reset(raw, NEW_PASSWORD)).status).toBe(200);
      const after = await row(email);
      expect(await bcrypt.compare(NEW_PASSWORD, after.passwordHash!)).toBe(true);
      expect(after.emailVerifiedAt).toBeNull();
    });

    it('A-1: un enlace de verificación emitido antes de un cambio de correo externo no verifica', async () => {
      linksOn();
      const own = newEmail('r4-a1-verif');
      const victim = newEmail('r4-a1-verif-victima');
      const since = mail.length;
      await register(own);
      const link = tokenIn(mailsTo(own, since), 'verificar-correo')!;
      await prisma.user.update({ where: { email: own }, data: { email: victim } });
      expectRejected(await verify({ token: link, mode: 'new_password', newPassword: NEW_PASSWORD }), 'INVALID_OR_EXPIRED_TOKEN');
      expect((await row(victim)).emailVerifiedAt).toBeNull();
    });

    it('A-1: un cambio de correo pendiente tampoco sirve si el correo de la cuenta ya cambió por otra vía', async () => {
      linksOn();
      const email = newEmail('r4-a1-cambio');
      const session = await registerVerified(email);
      const target = newEmail('r4-a1-cambio-nuevo');
      const since = mail.length;
      await patchProfile(session.body.data.accessToken, { email: target, passwordActual: PASSWORD });
      const link = tokenIn(mailsTo(target, since), 'verificar-correo')!;
      await prisma.user.update({ where: { email }, data: { email: newEmail('r4-a1-otro') } });
      expectRejected(await verify({ token: link, password: PASSWORD }), 'INVALID_OR_EXPIRED_TOKEN');
      expect(await countByEmail(target)).toBe(0);
    });

    it('A-2: cambiar la contraseña con la sesión del atacante no mata el enlace de verificación de la víctima', async () => {
      linksOn();
      const email = newEmail('r4-a2');
      const since = mail.length;
      const attacker = await register(email);
      const victimLink = tokenIn(mailsTo(email, since), 'verificar-correo')!;
      const changed = await request(app).patch('/api/auth/password')
        .set('Authorization', `Bearer ${attacker.body.data.accessToken}`)
        .send({ passwordActual: PASSWORD, passwordNueva: 'Clave-Atacante-999!' });
      expect(changed.status).toBe(200);
      expect((await verify({ token: victimLink, mode: 'new_password', newPassword: NEW_PASSWORD })).status).toBe(200);
    });

    it('A-2: anular enlaces no agota el tope diario y el intento de Google de la víctima sigue recibiendo enlace', async () => {
      linksOn();
      const email = newEmail('r4-a2-tope');
      const attacker = await register(email);
      const id = attacker.body.data.user.id as string;
      for (let i = 0; i < 4; i++) {
        await prisma.emailVerificationToken.create({ data: { userId: id, accountEmail: email, purpose: 'verify', tokenHash: `tope-${randomUUID()}`, expiresAt: new Date(Date.now() + 60_000) } });
      }
      await prisma.emailVerificationToken.updateMany({ where: { userId: id }, data: { createdAt: new Date(Date.now() - 10 * 60_000) } });
      let since = mail.length;
      await resend(attacker.body.data.accessToken);
      expect(mailsTo(email, since)).toHaveLength(0); // 5 vivos: el reenvío por sesión está topado
      await request(app).patch('/api/auth/password').set('Authorization', `Bearer ${attacker.body.data.accessToken}`)
        .send({ passwordActual: PASSWORD, passwordNueva: 'Clave-Atacante-999!' });
      since = mail.length;
      expectRejected(await google(email), 'ACCOUNT_LINK_REQUIRED');
      expect(tokenIn(mailsTo(email, since), 'verificar-correo')).toBeTruthy();
    });

    it('A-2: «olvidé mi contraseña» sin sesión no anula el enlace anterior y tiene tope de 3 enlaces vivos', async () => {
      const email = newEmail('r4-a2-forgot');
      await seed(email);
      const first = await forgot(email);
      const second = await forgot(email);
      const third = await forgot(email);
      expect([first, second, third].every(Boolean)).toBe(true);
      const since = mail.length;
      expect(await forgot(email)).toBeNull(); // tope: no se envía un cuarto
      expect(mailsTo(email, since)).toHaveLength(0);
      expect((await reset(first!, NEW_PASSWORD)).status).toBe(200); // el primero sigue vivo
    });

    it('A-2 (paso 1): el enlace que pidió otra persona sigue sirviéndole a la víctima tras su intento de Google', async () => {
      const email = newEmail('r4-a2-paso1');
      await register(email);
      const link = await forgot(email); // lo pide cualquiera; llega al buzón de la víctima
      const since = mail.length;
      expectRejected(await google(email), 'ACCOUNT_LINK_REQUIRED');
      expect(mailsTo(email, since)).toHaveLength(0); // ya tiene un enlace reciente
      expect((await reset(link!, NEW_PASSWORD)).status).toBe(200);
      expect((await google(email)).status).toBe(200);
    });

    it('M-1: el aviso del cambio de contraseña no afirma que se cerraron sesiones; el de la recuperación sí', async () => {
      const email = newEmail('r4-m1');
      const session = await registerVerified(email);
      let since = mail.length;
      await request(app).patch('/api/auth/password').set('Authorization', `Bearer ${session.body.data.accessToken}`)
        .send({ passwordActual: PASSWORD, passwordNueva: NEW_PASSWORD });
      const changed = mailsTo(email, since).find((m) => m.subject.includes('contraseña'))!;
      expect(changed.text).not.toContain('cerramos');
      expect(changed.text).toContain('¿Olvidaste tu contraseña?');
      since = mail.length;
      await reset((await forgot(email))!, 'Tercera-Clave-789!');
      expect(mailsTo(email, since).find((m) => m.subject.includes('contraseña') && m.text.includes('cerramos'))).toBeTruthy();
    });

    it('M-2: una cuenta sin verificar no puede pedir cambio de correo', async () => {
      linksOn();
      const email = newEmail('r4-m2');
      const session = await register(email);
      const since = mail.length;
      const res = await patchProfile(session.body.data.accessToken, { email: newEmail('r4-m2-nuevo'), passwordActual: PASSWORD });
      expectRejected(res, 'EMAIL_NOT_VERIFIED');
      expect(res.status).toBe(409);
      expect(await prisma.emailVerificationToken.count({ where: { userId: session.body.data.user.id, purpose: 'email_change' } })).toBe(0);
      expect(mail.slice(since).filter((m) => m.to !== email)).toHaveLength(0);
    });

    it('M-3: una cuenta sin verificar no envía avisos de contraseña a su buzón; una verificada sí', async () => {
      const unverified = newEmail('r4-m3-sin');
      const a = await register(unverified);
      const since = mail.length;
      await request(app).patch('/api/auth/password').set('Authorization', `Bearer ${a.body.data.accessToken}`)
        .send({ passwordActual: PASSWORD, passwordNueva: NEW_PASSWORD });
      expect(mailsTo(unverified, since)).toHaveLength(0);

      const verified = newEmail('r4-m3-con');
      const b = await registerVerified(verified);
      const since2 = mail.length;
      await request(app).patch('/api/auth/password').set('Authorization', `Bearer ${b.body.data.accessToken}`)
        .send({ passwordActual: PASSWORD, passwordNueva: NEW_PASSWORD });
      expect(mailsTo(verified, since2)).toHaveLength(1);
    });

    it('M-3: el nombre que elige quien registra se acota en los correos a terceros', async () => {
      linksOn();
      const email = newEmail('r4-nombre');
      const since = mail.length;
      const res = await request(app).post('/api/auth/register')
        .send({ email, password: PASSWORD, nombre: `${'Soporte oficial '.repeat(12)}\nhttps://trampa.example` });
      expect(res.status).toBe(201);
      const greeting = mailsTo(email, since)[0]!.text.split('\n')[0]!;
      expect(greeting.length).toBeLessThanOrEqual('Hola ,'.length + 60);
      expect(greeting).not.toContain('trampa');
    });

    it('B-1: los textos dicen cuánto vive cada enlace', async () => {
      const step1 = newEmail('r4-b1-paso1');
      await seed(step1);
      let since = mail.length;
      await google(step1);
      expect(mailsTo(step1, since)[0]!.text).toContain('1 hora');

      linksOn();
      const step2 = newEmail('r4-b1-paso2');
      await seed(step2);
      since = mail.length;
      await google(step2);
      expect(mailsTo(step2, since)[0]!.text).toContain('24 horas');

      const owner = newEmail('r4-b1-cambio');
      const session = await registerVerified(owner);
      const target = newEmail('r4-b1-cambio-nuevo');
      since = mail.length;
      await patchProfile(session.body.data.accessToken, { email: target, passwordActual: PASSWORD });
      expect(mailsTo(target, since)[0]!.text).toContain('1 hora');
      expect(mailsTo(target, since)[0]!.text).not.toContain('24 horas');
    });

    it('B-2: con el indicador apagado, los enlaces ya enviados quedan inertes (verificación y cambio de correo)', async () => {
      linksOn();
      const email = newEmail('r4-b2');
      const session = await registerVerified(email);
      const target = newEmail('r4-b2-nuevo');
      const since = mail.length;
      await patchProfile(session.body.data.accessToken, { email: target, passwordActual: PASSWORD });
      const link = tokenIn(mailsTo(target, since), 'verificar-correo')!;
      delete env.EMAIL_VERIFICATION_LINKS;
      const applied = await verify({ token: link, password: PASSWORD });
      expect(applied.status).toBe(409);
      expect(applied.body.error.code).toBe('VERIFICATION_UNAVAILABLE');
      expect((await info(link)).body.error.code).toBe('VERIFICATION_UNAVAILABLE');
      expect(await countByEmail(target)).toBe(0);
    });

    it('B-4: si falla la emisión del enlace tras un intento de Google, la respuesta sigue siendo 409', async () => {
      const email = newEmail('r4-b4');
      await seed(email);
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const client = prisma as unknown as { $transaction: (...args: unknown[]) => Promise<unknown> };
      const original = client.$transaction;
      let calls = 0;
      client.$transaction = async (...args) => {
        calls += 1;
        if (calls === 2) { client.$transaction = original; throw new Error('fallo provocado al emitir el enlace'); }
        return original.apply(prisma, args);
      };
      try {
        expectRejected(await google(email), 'ACCOUNT_LINK_REQUIRED');
      } finally {
        client.$transaction = original;
      }
    });

    it('B-7: el panel de personal indica si el correo está verificado', async () => {
      const adminEmail = newEmail('r4-b7-admin');
      await seed(adminEmail, { role: 'admin', emailVerifiedAt: new Date() });
      const token = (await login(adminEmail)).body.data.accessToken as string;
      const sin = await seed(newEmail('r4-b7-sin'));
      const con = await seed(newEmail('r4-b7-con'), { emailVerifiedAt: new Date() });
      const detail = (id: string) => request(app).get(`/api/admin/users/${id}`).set('Authorization', `Bearer ${token}`);
      expect((await detail(sin.id)).body.data.emailVerified).toBe(false);
      expect((await detail(con.id)).body.data.emailVerified).toBe(true);
      const list = await request(app).get(`/api/admin/users?search=${sin.email.slice(0, 18)}`).set('Authorization', `Bearer ${token}`);
      expect(list.body.data.find((u: { id: string }) => u.id === sin.id).emailVerified).toBe(false);
      expect(list.body.data.every((u: Record<string, unknown>) => !('emailVerifiedAt' in u))).toBe(true);
    });
  });

  // ---------- ronda 5 de la revisión independiente ----------
  describe('Ronda 5: carrera de verificación, entrega fallida, disparador de correo y nombres', () => {
    /** Ejecuta `action` con el envío de correo caído y lo restaura siempre. */
    const withMailDown = async <T,>(action: () => Promise<T>): Promise<T> => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const g = globalThis as unknown as { fetch: unknown };
      const keep = g.fetch;
      g.fetch = async () => { throw new Error('proveedor de correo caído'); };
      try { return await action(); } finally { g.fetch = keep; }
    };

    it('N1: si el correo cambia por otra vía mientras se calcula el hash, el enlace de verificación no verifica el correo nuevo', async () => {
      linksOn();
      const own = newEmail('r5-n1');
      const victim = newEmail('r5-n1-victima');
      const since = mail.length;
      await register(own);
      const link = tokenIn(mailsTo(own, since), 'verificar-correo')!;
      const real = bcrypt.hash.bind(bcrypt);
      vi.spyOn(bcrypt, 'hash').mockImplementationOnce((async (a: string, b: number) => {
        await prisma.user.update({ where: { email: own }, data: { email: victim } }); // escritura externa en medio
        return real(a, b);
      }) as never);
      expectRejected(await verify({ token: link, mode: 'new_password', newPassword: NEW_PASSWORD }), 'INVALID_OR_EXPIRED_TOKEN');
      expect((await row(victim)).emailVerifiedAt).toBeNull();
      const stored = await prisma.emailVerificationToken.findFirstOrThrow({ where: { user: { email: victim } } });
      expect(stored.usedAt).toBeNull(); // no se consumió
    });

    it('N3: tres envíos fallidos de «olvidé mi contraseña» no dejan a la persona sin poder recibir un enlace', async () => {
      const email = newEmail('r5-n3');
      const user = await seed(email);
      await withMailDown(async () => { for (let i = 0; i < 3; i++) await request(app).post('/api/auth/forgot-password').send({ email }).expect(200); });
      expect(await prisma.passwordResetToken.count({ where: { userId: user.id, usedAt: null } })).toBe(0);
      const token = await forgot(email);
      expect(token).toBeTruthy();
      expect((await reset(token!, NEW_PASSWORD)).status).toBe(200);
    });

    it('N3: un enlace de verificación que no se pudo enviar se anula y el siguiente intento sí lo envía', async () => {
      linksOn();
      const email = newEmail('r5-n3-verif');
      await seed(email);
      await withMailDown(async () => { expectRejected(await google(email), 'ACCOUNT_LINK_REQUIRED'); });
      const user = await row(email);
      expect(await prisma.emailVerificationToken.count({ where: { userId: user.id, usedAt: null } })).toBe(0);
      const since = mail.length;
      expectRejected(await google(email), 'ACCOUNT_LINK_REQUIRED');
      expect(tokenIn(mailsTo(email, since), 'verificar-correo')).toBeTruthy();
    });

    it('N3/B1: una solicitud de cambio de correo que no se pudo enviar no queda viva, pero SIGUE contando para el tope por hora', async () => {
      linksOn();
      const session = await registerVerified(newEmail('r5-n3-cambio'));
      const id = session.body.data.user.id as string;
      await withMailDown(async () => {
        for (let i = 0; i < 3; i++) await patchProfile(session.body.data.accessToken, { email: newEmail('r5-n3-destino'), passwordActual: PASSWORD });
      });
      expect(await prisma.emailVerificationToken.count({ where: { userId: id, purpose: 'email_change', usedAt: null } })).toBe(0);
      // Contarlas es el lado seguro: impide usar direcciones que el proveedor rechaza para reiniciar el tope.
      const fourth = await patchProfile(session.body.data.accessToken, { email: newEmail('r5-n3-destino'), passwordActual: PASSWORD });
      expect(fourth.status).toBe(429);
    });

    it('B2: si no se pudo enviar el correo de confirmación, el perfil no afirma que hay un cambio pendiente', async () => {
      linksOn();
      const session = await registerVerified(newEmail('r5-b2'));
      const res = await withMailDown(() => patchProfile(session.body.data.accessToken, { email: newEmail('r5-b2-destino'), passwordActual: PASSWORD }));
      expect(res.status).toBe(503);
      expect(res.body.error?.code).toBe('EMAIL_DELIVERY_FAILED');
      expect(res.body.data?.pendingEmail).toBeUndefined();
    });

    it('B4: si falta la URL del web, la solicitud de cambio de correo tampoco queda viva', async () => {
      linksOn();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const session = await registerVerified(newEmail('r5-b4'));
      const keep = { FRONTEND_URL: env.FRONTEND_URL, NEXT_PUBLIC_SITE_URL: env.NEXT_PUBLIC_SITE_URL, SITE_URL: env.SITE_URL };
      env.FRONTEND_URL = ''; env.NEXT_PUBLIC_SITE_URL = ''; env.SITE_URL = '';
      try {
        const res = await patchProfile(session.body.data.accessToken, { email: newEmail('r5-b4-destino'), passwordActual: PASSWORD });
        expect(res.status).toBe(503);
        expect(res.body.error?.code).toBe('EMAIL_DELIVERY_FAILED');
      } finally {
        Object.assign(env, keep);
      }
      expect(await prisma.emailVerificationToken.count({ where: { userId: session.body.data.user.id, purpose: 'email_change', usedAt: null } })).toBe(0);
    });

    it('N4: el nombre elegido por quien registra se acota también en el correo de recuperación', async () => {
      const email = newEmail('r5-n4');
      await seed(email, { nombre: `${'Soporte oficial '.repeat(12)}\nhttps://trampa.example` });
      const since = mail.length;
      await forgot(email);
      const greeting = mailsTo(email, since)[0]!.text.split('\n')[0]!;
      expect(greeting.length).toBeLessThanOrEqual('Hola ,'.length + 60);
      expect(greeting).not.toContain('trampa');
    });

    describe('N2: disparador de base de datos sobre el correo', () => {
      const verifiedAccount = async (tag: string) => {
        const email = newEmail(tag);
        const user = await seed(email, { emailVerifiedAt: new Date() });
        return { email, id: user.id };
      };

      it('una escritura directa que cambia el correo borra la verificación', async () => {
        const { id } = await verifiedAccount('r5-n2-sql');
        const moved = newEmail('r5-n2-sql-nuevo');
        await prisma.$executeRaw`UPDATE users SET email = ${moved} WHERE id = ${id}::uuid`;
        expect((await prisma.user.findUniqueOrThrow({ where: { id } })).emailVerifiedAt).toBeNull();
      });

      it('lo mismo si lo cambia la API anterior (escritura de Prisma solo del correo)', async () => {
        const { email, id } = await verifiedAccount('r5-n2-api');
        await prisma.user.update({ where: { email }, data: { email: newEmail('r5-n2-api-nuevo') } });
        expect((await prisma.user.findUniqueOrThrow({ where: { id } })).emailVerifiedAt).toBeNull();
      });

      it('cambiar solo espacios al inicio o al final (lo que normaliza la API) conserva la verificación', async () => {
        const { email, id } = await verifiedAccount('r5-n2-espacios');
        await prisma.$executeRaw`UPDATE users SET email = ' ' || email || ' ' WHERE id = ${id}::uuid`;
        expect((await prisma.user.findUniqueOrThrow({ where: { id } })).emailVerifiedAt).not.toBeNull();
        expect(email.length).toBeGreaterThan(0);
      });

      it('la función del disparador fija su search_path', async () => {
        const rows = await prisma.$queryRaw<Array<{ proconfig: string[] | null }>>`
          SELECT proconfig FROM pg_proc WHERE proname = 'users_clear_email_verification'`;
        expect(rows[0]?.proconfig?.join(',')).toContain('search_path=pg_catalog');
      });

      it('cambiar solo las mayúsculas conserva la verificación', async () => {
        const { email, id } = await verifiedAccount('r5-n2-caso');
        await prisma.user.update({ where: { email }, data: { email: email.toUpperCase() } });
        expect((await prisma.user.findUniqueOrThrow({ where: { id } })).emailVerifiedAt).not.toBeNull();
      });

      it('si el correo y la verificación se escriben a la vez (cambio de correo de la API nueva) la verificación se conserva', async () => {
        const { email, id } = await verifiedAccount('r5-n2-nueva');
        const stamp = new Date(Date.now() + 5_000);
        await prisma.user.update({ where: { email }, data: { email: newEmail('r5-n2-nueva-destino'), emailVerifiedAt: stamp } });
        expect((await prisma.user.findUniqueOrThrow({ where: { id } })).emailVerifiedAt?.getTime()).toBe(stamp.getTime());
      });

      it('escenario de la revisión: cuenta verificada por el atacante cuyo correo se mueve a mano ya no deja entrar a la víctima con Google', async () => {
        const own = newEmail('r5-n2-esc');
        const victim = newEmail('r5-n2-esc-victima');
        await register(own);
        expect((await reset((await forgot(own))!, 'Clave-Atacante-999!')).status).toBe(200); // verifica con su propio buzón
        expect((await row(own)).emailVerifiedAt).not.toBeNull();
        await prisma.user.update({ where: { email: own }, data: { email: victim } }); // la API anterior, o soporte por SQL
        expectRejected(await google(victim), 'ACCOUNT_LINK_REQUIRED');
      });
    });
  });

  // ---------- mayúsculas, duplicados antiguos y comodines ----------
  describe('P6: variantes del mismo correo', () => {
    it('el registro rechaza una variante en mayúsculas; el cambio solo de mayúsculas se ignora', async () => {
      const email = newEmail('p6');
      const first = await register(email);
      expect((await register(email.toUpperCase())).body.error.code).toBe('EMAIL_EXISTS');
      expect((await patchProfile(first.body.data.accessToken, { email: email.toUpperCase() })).status).toBe(200);
      expect((await row(email)).email).toBe(email);
      expect(await countByEmail(email)).toBe(1);
    });

    it('Google entra en la cuenta guardada con mayúsculas en vez de crear otra', async () => {
      const email = newEmail('p6-mixto');
      const stored = email.replace('p6', 'P6');
      const user = await seed(stored, { provider: 'google', passwordHash: null });
      const res = await google(email);
      expect(res.status).toBe(200);
      expect(res.body.data.user.id).toBe(user.id);
      expect(await countByEmail(email)).toBe(1);
    });

    it('con duplicados antiguos usa la coincidencia exacta; si no hay exacta, no elige ninguna', async () => {
      const email = newEmail('p6-dup');
      await seed(email.replace('p6', 'P6'), { provider: 'google', passwordHash: null });
      await seed(email.replace('dup', 'DUP'), { provider: 'google', passwordHash: null });
      expectRejected(await google(email), 'AMBIGUOUS_ACCOUNT');
      const exact = await seed(email, { provider: 'google', passwordHash: null });
      const res = await google(email);
      expect(res.body.data.user.id).toBe(exact.id);
    });

    it('«_» no actúa como comodín en Google ni en la recuperación, y «%» no llega a la búsqueda', async () => {
      const real = `comodinXa-${run}@dorella.test`.toLowerCase();
      const pattern = real.replace('x', '_');
      const user = await seed(real);
      expect(await forgot(pattern)).toBeNull();
      const res = await google(pattern);
      expect(res.status).toBe(200);
      expect(res.body.data.user.id).not.toBe(user.id);
      expect((await row(real)).passwordHash).toBe(user.passwordHash);
      expect((await request(app).post('/api/auth/forgot-password').send({ email: 'porc%@dorella.test' })).status).toBe(400);
    });

    it('B5: la recuperación cambia la cuenta que se escribió, no su variante en minúsculas', async () => {
      const lower = newEmail('b5');
      const mixed = lower.replace('b5', 'B5');
      const wanted = await seed(mixed);
      const other = await seed(lower, { provider: 'google', passwordHash: null });
      const token = await forgot(mixed);
      expect(token).toBeTruthy();
      expect((await reset(token!, NEW_PASSWORD)).status).toBe(200);
      expect((await login(mixed, NEW_PASSWORD)).status).toBe(200);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: other.id } })).passwordHash).toBeNull();
      expect((await prisma.user.findUniqueOrThrow({ where: { id: wanted.id } })).emailVerifiedAt).not.toBeNull();
    });
  });

  // ---------- identidades de Google sin cuenta en public.users (8 en producción, consulta 16) ----------
  describe('identidad válida de Supabase sin cuenta local', () => {
    it('el primer acceso crea una cuenta mínima: cliente, nivel detal, sin contraseña, verificada y sin datos ajenos', async () => {
      const email = newEmail('sl-crea');
      const res = await google(email);
      expect(res.status).toBe(200);
      const user = await row(email);
      expect(user.role).toBe('cliente');
      expect(user.tier).toBe('detal');
      expect(user.provider).toBe('google');
      expect(user.passwordHash).toBeNull();
      expect(user.isActive).toBe(true);
      expect(user.emailVerifiedAt).not.toBeNull();
      expect(user.telefono ?? null).toBeNull();
      expect(user.nit ?? null).toBeNull();
      expect(res.body.data.user.role).toBe('cliente');
      expect(res.body.data.user.tier).toBe('detal');
    });

    it('un segundo acceso reutiliza la cuenta creada (no duplica) y las sesiones son independientes', async () => {
      const email = newEmail('sl-repite');
      const first = await google(email);
      const second = await google(email);
      expect(first.body.data.user.id).toBe(second.body.data.user.id);
      expect(await countByEmail(email)).toBe(1);
    });

    it('un correo con mayúsculas en la identidad se guarda en minúsculas y no crea otra cuenta si ya existe', async () => {
      const email = newEmail('sl-mayus');
      const res = await google(email.toUpperCase());
      expect(res.status).toBe(200);
      expect(await countByEmail(email)).toBe(1);
      expect((await prisma.user.findFirstOrThrow({ where: { email: { equals: email, mode: 'insensitive' } } })).email).toBe(email);
    });

    it('una identidad válida NUNCA recibe rol de personal ni nivel mayorista al crearse, aunque el correo se parezca al de un admin', async () => {
      const admin = newEmail('sl-admin');
      await seed(admin, { role: 'admin', emailVerifiedAt: new Date() });
      const similar = admin.replace('@', '.otro@');
      const res = await google(similar);
      expect(res.status).toBe(200);
      const created = await row(similar);
      expect(created.role).toBe('cliente');
      expect(created.tier).toBe('detal');
      expect(created.id).not.toBe((await row(admin)).id);
    });

    it('cuenta local con otro correo (p. ej. lo cambió en su perfil): la identidad crea una cuenta nueva y NO toca ni se vincula a la existente', async () => {
      const nuevoCorreoLocal = newEmail('sl-cambiado');
      const correoDeGoogle = newEmail('sl-viejo-google');
      const existente = await seed(nuevoCorreoLocal, { tier: 'por_mayor', emailVerifiedAt: new Date() });
      const res = await google(correoDeGoogle);
      expect(res.status).toBe(200);
      expect(res.body.data.user.id).not.toBe(existente.id);
      const intacta = await prisma.user.findUniqueOrThrow({ where: { id: existente.id } });
      expect(intacta.tier).toBe('por_mayor');
      expect(intacta.email).toBe(nuevoCorreoLocal);
      expect(await sessions(existente.id)).toBe(0);
      // La cuenta nueva parte de cero: sin el nivel ni el historial de la anterior.
      expect((await row(correoDeGoogle)).tier).toBe('detal');
    });

    it('cuenta local DESACTIVADA con identidad válida: no entra y no se crea otra cuenta', async () => {
      const email = newEmail('sl-inactiva');
      const user = await seed(email, { isActive: false, passwordHash: null, provider: 'google' });
      expectRejected(await google(email), 'ACCOUNT_DISABLED');
      expect(await countByEmail(email)).toBe(1);
      expect(await sessions(user.id)).toBe(0);
    });

    it('identidad rechazada (correo no verificado por Google) sin cuenta local: no se crea nada', async () => {
      const email = newEmail('sl-noverif');
      const user = { ...googleUser(email), identities: [{ provider: 'google', identity_data: { email, email_verified: false } }] };
      expectRejected(await google(email, user), 'EMAIL_NOT_VERIFIED');
      expect(await countByEmail(email)).toBe(0);
    });

    it('el correo del cuerpo no coincide con la identidad y no hay cuenta: no se crea ninguna', async () => {
      const real = newEmail('sl-real');
      const otro = newEmail('sl-otro');
      const res = await request(app).post('/api/auth/oauth/google').send({ access_token: issue(googleUser(real)), email: otro, nombre: 'x' });
      expectRejected(res, 'EMAIL_MISMATCH');
      expect(await countByEmail(real)).toBe(0);
      expect(await countByEmail(otro)).toBe(0);
    });

    it('un nombre muy largo o con saltos de línea no rompe la creación de la cuenta', async () => {
      const email = newEmail('sl-nombre');
      const res = await request(app).post('/api/auth/oauth/google').send({ access_token: issue(googleUser(email)), email, nombre: ['Ana', 'María'].join(String.fromCharCode(10)).repeat(40).slice(0, 200) });
      expect([200, 400]).toContain(res.status);
      if (res.status === 200) expect(await countByEmail(email)).toBe(1);
    });
  });
});
