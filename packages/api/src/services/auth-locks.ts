import type { Prisma } from '@prisma/client';
import { normalizeEmail } from './google-identity.js';

/** Serializa las operaciones que crean o revocan credenciales de un mismo usuario. */
export async function lockUser(tx: Prisma.TransactionClient, userId: string) {
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
}

/**
 * Serializa las altas y cambios que usan un mismo correo, sin distinguir
 * mayúsculas. El índice único de la base sí las distingue.
 */
export async function lockEmail(tx: Prisma.TransactionClient, email: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${normalizeEmail(email)}, 0))`;
}
