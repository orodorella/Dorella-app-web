import crypto from 'node:crypto';
import type { Request } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

// El web llama a la API desde su servidor y no reenvía la IP del cliente: un contador por IP lo comparten
// todos los usuarios. Estos limitadores usan otra clave (el enlace o la persona) y caen a la IP solo si no hay.
const ipKey = (req: Request) => `ip:${ipKeyGenerator(req.ip ?? '')}`;
const tokenKey = (req: Request) => {
  const token = typeof req.body?.token === 'string' ? req.body.token : '';
  return token ? `t:${crypto.createHash('sha256').update(token).digest('hex').slice(0, 24)}` : ipKey(req);
};
const userKey = (req: Request) => (req.user ? `u:${req.user.id}` : ipKey(req));

export const generalLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 100,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMIT', message: 'Demasiadas solicitudes. Intenta de nuevo en un minuto.' },
  },
});

export const publicLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMIT', message: 'Demasiadas solicitudes. Intenta de nuevo en un minuto.' },
  },
});

export const verifyLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  keyGenerator: tokenKey,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMIT', message: 'Demasiados intentos con este enlace. Intenta de nuevo en un minuto.' },
  },
});

export const resendLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  keyGenerator: userKey,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMIT', message: 'Ya enviamos varios correos. Intenta de nuevo más tarde.' },
  },
});

// Endpoints que comparan la contraseña actual con un token de acceso: sin esto servirían de oráculo de contraseña.
export const passwordGuessLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  keyGenerator: userKey,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMIT', message: 'Demasiados intentos. Intenta de nuevo en unos minutos.' },
  },
});

// El perfil solo sirve de oráculo de contraseña cuando trae `passwordActual`: editar el nombre o la dirección
// no debe gastar el cupo ni compartirlo con el cambio de contraseña.
export const profileLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  keyGenerator: userKey,
  skip: (req) => !(typeof req.body?.passwordActual === 'string' && req.body.passwordActual.length > 0),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMIT', message: 'Demasiados intentos. Intenta de nuevo en unos minutos.' },
  },
});

export const loginLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMIT', message: 'Demasiados intentos de login. Intenta de nuevo en un minuto.' },
  },
});
