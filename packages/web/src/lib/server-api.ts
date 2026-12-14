import { headers } from 'next/headers';
import { proxyHeaders } from '@/lib/proxy-headers';

/**
 * Llamadas a la API desde Server Components. Solo para el servidor (usa next/headers): los componentes de cliente
 * siguen importando `api-client.ts`.
 */
const API_PUBLIC_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
const API_INTERNAL_URL = process.env.API_INTERNAL_URL || API_PUBLIC_URL;

/**
 * Encabezados que identifican a la persona que visita la página, para que los limitadores de la API cuenten por visitante
 * y no por la IP de salida del servidor (que compartirían todas). Es el mismo mecanismo autenticado de las rutas BFF:
 * solo se envía la IP de `cf-connecting-ip` (la fija Cloudflare, el visitante no puede cambiarla) junto con
 * `WEB_PROXY_SECRET`, y la API ignora cualquier IP que no llegue con ese secreto. Sin secreto no se envía nada.
 * Nunca se reenvían `x-forwarded-for` ni encabezados `x-dorella-*` recibidos del visitante.
 */
export async function serverProxyHeaders(): Promise<Record<string, string>> {
  return proxyHeaders({ headers: await headers() });
}

/** La API no pudo responder (red caída, 429, 5xx o respuesta que no es JSON): NO significa «sin resultados». */
export class ApiUnavailableError extends Error {
  constructor(readonly reason: 'network' | 'rate_limited' | 'server_error' | 'invalid_response', readonly status?: number) {
    super(`API no disponible (${reason}${status ? ` ${status}` : ''})`);
    this.name = 'ApiUnavailableError';
  }
}

type ApiBody<T> =
  | { success: true; data: T; meta?: { page: number; pageSize: number; total: number; totalPages?: number; hasNextPage?: boolean } }
  | { success: false; error: { code: string; message: string } };

/**
 * Igual que `serverFetch`, pero distingue un fallo de la API de una respuesta vacía: red caída, 429, 5xx o un cuerpo que
 * no es JSON lanzan `ApiUnavailableError`. Las respuestas de negocio (200, 400, 404…) se devuelven como siempre, de modo
 * que un catálogo legítimamente vacío (`success: true, data: []`) sigue siendo vacío.
 */
export async function serverFetchChecked<T = unknown>(
  path: string,
  options?: RequestInit & { accessToken?: string },
): Promise<ApiBody<T>> {
  const { accessToken, headers: extra, ...init } = options ?? {};
  const requestHeaders: Record<string, string> = { 'Content-Type': 'application/json', ...(extra as Record<string, string> | undefined) };
  if (accessToken) requestHeaders['Authorization'] = `Bearer ${accessToken}`;

  let res: Response;
  try {
    res = await fetch(`${API_INTERNAL_URL}${path}`, { ...init, headers: requestHeaders });
  } catch {
    throw new ApiUnavailableError('network');
  }
  if (res.status === 429) throw new ApiUnavailableError('rate_limited', 429);
  if (res.status >= 500) throw new ApiUnavailableError('server_error', res.status);
  try {
    return (await res.json()) as ApiBody<T>;
  } catch {
    throw new ApiUnavailableError('invalid_response', res.status);
  }
}
