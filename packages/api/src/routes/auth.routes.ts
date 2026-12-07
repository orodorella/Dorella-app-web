import { Router, type IRouter } from 'express';
import {
  RegisterSchema,
  LoginSchema,
  UpdateProfileSchema,
  ChangePasswordSchema,
  ForgotPasswordSchema,
  ResetPasswordSchema,
  GoogleOAuthSchema,
  VerifyEmailSchema,
  InspectTokenSchema,
} from '../validators/auth.schema.js';
import * as authService from '../services/auth.service.js';
import * as emailVerification from '../services/email-verification.service.js';
import { requireAuth } from '../middleware/requireRole.js';
import { loginLimiter, passwordGuessLimiter, profileLimiter, resendLimiter, verifyLimiter } from '../middleware/rateLimiter.js';
import { success, error } from '../utils/response.js';

const router: IRouter = Router();

router.post('/register', loginLimiter, async (req, res, next) => {
  try {
    const input = RegisterSchema.parse(req.body);
    const result = await authService.register(input);

    if ('error' in result) {
      error(res, 409, 'EMAIL_EXISTS', 'Ya existe una cuenta con este email');
      return;
    }

    success(res, { user: result.user, accessToken: result.accessToken, refreshToken: result.refreshToken }, 201);
  } catch (err) {
    next(err);
  }
});

router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const input = LoginSchema.parse(req.body);
    const result = await authService.login(input.email, input.password);

    if ('error' in result) {
      console.warn(`[SECURITY] Failed login attempt for ${input.email} from ${req.ip}: ${result.error}`);
      if (result.error === 'OAUTH_USER') {
        error(res, 400, 'OAUTH_USER', 'Esta cuenta usa Google. Iniciá sesión con Google.');
        return;
      }
      error(res, 401, 'INVALID_CREDENTIALS', 'Email o contraseña incorrectos');
      return;
    }

    success(res, { user: result.user, accessToken: result.accessToken, refreshToken: result.refreshToken });
  } catch (err) {
    next(err);
  }
});

router.post('/refresh', async (req, res, next) => {
  try {
    const token = req.cookies?.refreshToken as string | undefined;
    if (!token) {
      error(res, 401, 'NO_REFRESH_TOKEN', 'No se encontró refresh token');
      return;
    }

    const result = await authService.refreshAccessToken(token);

    if ('error' in result) {
      console.warn(`[SECURITY] Refresh token rejected for user ${req.user?.id || 'unknown'} from ${req.ip}`);
      error(res, 401, 'INVALID_TOKEN', 'Refresh token inválido o expirado');
      return;
    }

    success(res, { accessToken: result.accessToken, refreshToken: result.refreshToken });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', async (req, res, next) => {
  try {
    const token = req.cookies?.refreshToken as string | undefined;
    if (token) {
      await authService.logout(token);
    }
    success(res, { message: 'Sesión cerrada' });
  } catch (err) {
    next(err);
  }
});

router.post('/forgot-password', loginLimiter, async (req, res, next) => {
  try {
    const input = ForgotPasswordSchema.parse(req.body);
    await authService.forgotPassword(input);

    success(res, {
      message: 'Si el correo existe, enviaremos instrucciones para recuperar la contraseña.',
    });
  } catch (err) {
    next(err);
  }
});

router.post('/reset-password', loginLimiter, async (req, res, next) => {
  try {
    const input = ResetPasswordSchema.parse(req.body);
    const result = await authService.resetPassword(input);

    if ('error' in result) {
      error(res, 400, 'INVALID_OR_EXPIRED_TOKEN', 'El enlace de recuperación no es válido o ya expiró');
      return;
    }

    success(res, { message: 'Contraseña actualizada correctamente' });
  } catch (err) {
    next(err);
  }
});

router.post('/oauth/google', async (req, res, next) => {
  try {
    const { access_token, email, nombre } = GoogleOAuthSchema.parse(req.body);
    const result = await authService.googleOAuth(access_token, email, nombre);

    if ('error' in result && result.error) {
      const code = result.error as string;
      const messages: Record<string, string> = {
        INVALID_OAUTH_TOKEN: 'Token de Google inválido',
        EMAIL_MISMATCH: 'El email no coincide con el token',
        ACCOUNT_DISABLED: 'Esta cuenta está desactivada',
        EMAIL_NOT_VERIFIED: 'Tu correo de Google no está verificado',
        NOT_GOOGLE_IDENTITY: 'No se pudo confirmar que entraste con Google',
        ACCOUNT_LINK_REQUIRED: 'Esta cuenta ya existe con contraseña. Te enviamos un correo para confirmar que es tuya; ábrelo y vuelve a entrar con Google.',
        AMBIGUOUS_ACCOUNT: 'Hay más de una cuenta con este correo. Contacta a soporte.',
      };
      console.warn(`[SECURITY] Google login rejected from ${req.ip}: ${code}`);
      const status = code === 'ACCOUNT_LINK_REQUIRED' || code === 'AMBIGUOUS_ACCOUNT' ? 409 : 401;
      error(res, status, code, messages[code] || 'Error de autenticación');
      return;
    }

    const ok = result as { user: typeof result extends { user: infer U } ? U : never; accessToken: string; refreshToken: string };
    success(res, { user: ok.user, accessToken: ok.accessToken, refreshToken: ok.refreshToken });
  } catch (err) {
    next(err);
  }
});

// El enlace se consume solo por POST: los antivirus y vistas previas de correo hacen GET y no deben verificar nada.
router.post('/verify-email/info', verifyLimiter, async (req, res, next) => {
  try {
    if (!emailVerification.verificationLinksEnabled()) {
      error(res, 409, 'VERIFICATION_UNAVAILABLE', 'La verificación de correo todavía no está disponible.');
      return;
    }
    const { token } = InspectTokenSchema.parse(req.body);
    const result = await emailVerification.inspectToken(token);
    if ('error' in result) {
      error(res, 400, result.error, 'El enlace no es válido o ya expiró');
      return;
    }
    success(res, result);
  } catch (err) {
    next(err);
  }
});

router.post('/verify-email', verifyLimiter, async (req, res, next) => {
  try {
    if (!emailVerification.verificationLinksEnabled()) {
      error(res, 409, 'VERIFICATION_UNAVAILABLE', 'La verificación de correo todavía no está disponible.');
      return;
    }
    const input = VerifyEmailSchema.parse(req.body);
    const result = await emailVerification.verifyEmailToken(input);
    if ('error' in result && result.error) {
      const messages: Record<string, [number, string]> = {
        INVALID_OR_EXPIRED_TOKEN: [400, 'El enlace no es válido o ya expiró'],
        TOO_MANY_ATTEMPTS: [429, 'Demasiados intentos con este enlace. Solicita uno nuevo.'],
        MODE_REQUIRED: [400, 'Elige cómo quieres confirmar tu cuenta.'],
        PASSWORD_REQUIRED: [400, 'Escribe la contraseña.'],
        WRONG_PASSWORD: [400, 'La contraseña no es correcta.'],
        EMAIL_IN_USE: [409, 'Ese correo ya está en uso por otra cuenta.'],
        PASSWORD_REQUIRED_CHANGE: [400, 'Escribe la contraseña de tu cuenta.'],
      };
      const [status, message] = messages[result.error] ?? [400, 'No se pudo completar la verificación'];
      error(res, status, result.error, message);
      return;
    }
    success(res, result);
  } catch (err) {
    next(err);
  }
});

router.post('/resend-verification', requireAuth, resendLimiter, async (req, res, next) => {
  try {
    if (!emailVerification.verificationLinksEnabled()) {
      error(res, 409, 'VERIFICATION_UNAVAILABLE', 'La verificación de correo todavía no está disponible.');
      return;
    }
    const result = await emailVerification.resendVerification(req.user!.id);
    if ('error' in result) {
      error(res, 404, 'NOT_FOUND', 'Usuario no encontrado');
      return;
    }
    // La respuesta no revela si hubo límite de frecuencia.
    success(res, { alreadyVerified: result.already });
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const result = await authService.getMe(req.user!.id);

    if ('error' in result) {
      error(res, 404, 'NOT_FOUND', 'Usuario no encontrado');
      return;
    }

    success(res, result.user);
  } catch (err) {
    next(err);
  }
});

router.patch('/profile', requireAuth, profileLimiter, async (req, res, next) => {
  try {
    const input = UpdateProfileSchema.parse(req.body);
    const result = await authService.updateProfile(req.user!.id, input, req.user!.sessionVersion);

    if ('error' in result && result.error) {
      if (result.error === 'SESSION_REVOKED') {
        error(res, 401, 'SESSION_REVOKED', 'Tu sesión se cerró. Inicia sesión de nuevo.');
        return;
      }
      const messages: Record<string, [number, string]> = {
        EMAIL_IN_USE: [409, 'Este email ya está en uso por otra cuenta'],
        EMAIL_CHANGE_UNAVAILABLE: [409, 'Por seguridad, el cambio de correo no está disponible por ahora. Escríbenos y lo hacemos contigo.'],
        EMAIL_CHANGE_NOT_ALLOWED: [409, 'Tu cuenta entra con Google: su correo no se puede cambiar. Crea primero una contraseña con «¿Olvidaste tu contraseña?».'],
        PASSWORD_REQUIRED: [400, 'Para cambiar tu correo escribe tu contraseña actual.'],
        EMAIL_NOT_VERIFIED: [409, 'Antes de cambiar tu correo, confirma el actual desde tu perfil.'],
        WRONG_PASSWORD: [400, 'La contraseña actual es incorrecta'],
        TOO_MANY_REQUESTS: [429, 'Ya pediste varios cambios de correo. Intenta de nuevo más tarde.'],
        EMAIL_DELIVERY_FAILED: [503, 'No pudimos enviar el correo de confirmación. Intenta de nuevo en unos minutos.'],
      };
      const [status, message] = messages[result.error] ?? [409, 'No se pudo actualizar el perfil'];
      error(res, status, result.error, message);
      return;
    }

    success(res, { ...result.user, ...(result.pendingEmail && { pendingEmail: result.pendingEmail }) });
  } catch (err) {
    next(err);
  }
});

router.patch('/password', requireAuth, passwordGuessLimiter, async (req, res, next) => {
  try {
    const input = ChangePasswordSchema.parse(req.body);
    const result = await authService.changePassword(req.user!.id, input);

    if ('error' in result && result.error) {
      const messages: Record<string, string> = {
        NOT_FOUND: 'Usuario no encontrado',
        OAUTH_USER: 'Los usuarios de Google no pueden cambiar contraseña',
        WRONG_PASSWORD: 'La contraseña actual es incorrecta',
      };
      const code = result.error;
      error(res, 400, code, messages[code] || 'Error al cambiar contraseña');
      return;
    }

    success(res, { message: 'Contraseña actualizada' });
  } catch (err) {
    next(err);
  }
});

export default router;
