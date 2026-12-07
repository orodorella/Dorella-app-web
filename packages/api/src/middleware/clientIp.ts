import crypto from 'node:crypto';
import net from 'node:net';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';

const safeEqual = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

/**
 * El web llama a la API desde su servidor: sin esto, TODAS las personas llegan con la misma IP de salida y los
 * limitadores por IP las tratan como una sola (una sola persona puede agotar el cupo de todas).
 *
 * Con `WEB_PROXY_SECRET` definido, el web envía la IP real del cliente junto con ese secreto. La API solo la usa
 * si el secreto coincide y el valor es una IP válida; en cualquier otro caso (sin secreto configurado, secreto
 * ausente o distinto, IP inválida) se ignora y se mantiene la IP del socket. Debe montarse ANTES de los limitadores.
 */
export function trustedClientIp(req: Request, _res: Response, next: NextFunction): void {
  const secret = env.WEB_PROXY_SECRET;
  if (secret) {
    const given = req.headers['x-dorella-proxy-secret'];
    const ip = req.headers['x-dorella-client-ip'];
    if (typeof given === 'string' && safeEqual(given, secret) && typeof ip === 'string' && net.isIP(ip.trim())) {
      Object.defineProperty(req, 'ip', { value: ip.trim(), configurable: true });
    }
  }
  next();
}
