import type { Prisma } from '@prisma/client';
import { prisma } from '../config/db.js';
import { normalizeEmail } from './google-identity.js';

/**
 * Busca la cuenta de un correo sin distinguir mayúsculas.
 *
 * Primero la coincidencia exacta en minúsculas (lo que hacía el acceso con
 * Google). Si no existe, se compara `lower(email)` con igualdad: no se usa el
 * filtro `mode: 'insensitive'` de Prisma, que en PostgreSQL es un ILIKE.
 * Si hay varias cuentas que solo difieren en mayúsculas y ninguna es la exacta,
 * no se elige ninguna.
 */
export async function findUserIdByEmail(
  rawEmail: string,
  db: Prisma.TransactionClient = prisma,
): Promise<{ id: string | null; ambiguous: boolean }> {
  const email = normalizeEmail(rawEmail);
  const exact = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (exact) return { id: exact.id, ambiguous: false };

  const rows = await db.$queryRaw<Array<{ id: string }>>`
    SELECT id::text AS id FROM users WHERE lower(email) = ${email} LIMIT 2
  `;
  if (rows.length > 1) return { id: null, ambiguous: true };
  return { id: rows[0]?.id ?? null, ambiguous: false };
}
