/**
 * El servidor del web llama a la API en nombre de cada visitante, así que la API solo ve la IP de salida del
 * servidor y sus limitadores por IP cuentan a todas las personas como una sola. Con `WEB_PROXY_SECRET`
 * configurado (el mismo valor en la API), se envía la IP real del visitante junto con el secreto; la API solo la
 * usa si el secreto coincide. Sin el secreto no se envía nada y todo funciona como antes.
 */
export function proxyHeaders(request: { headers: { get(name: string): string | null } }): Record<string, string> {
  const secret = process.env.WEB_PROXY_SECRET;
  if (!secret) return {};
  // Solo el encabezado de Cloudflare, que el cliente no puede fijar. «x-forwarded-for» lo elige quien llama y
  // permitiría rotar de IP: en otro alojamiento sin ese encabezado no se envía nada y todo sigue como antes.
  const ip = request.headers.get('cf-connecting-ip')?.trim();
  return ip ? { 'x-dorella-proxy-secret': secret, 'x-dorella-client-ip': ip } : {};
}
