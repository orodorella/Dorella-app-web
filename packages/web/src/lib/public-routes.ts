/**
 * Rutas públicas e indexables cuyo HTML DEBE llegar completo desde el servidor (rastreadores sin JavaScript, buscadores
 * con IA) y que deben responder con su código HTTP REAL (un 404 de verdad si el contenido no existe). El resto de la aplicación
 * conserva su comportamiento: espera a restaurar la sesión antes de pintar. Los catálogos compartidos (/c/…) son públicos y no
 * necesitan sesión: sin esto, el servidor renderizaba `null` y un catálogo inexistente o bloqueado respondía 200 en vez de 404.
 */
export function isPublicSeoPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const p = pathname.split('?')[0];
  return p === '/' || p === '/catalogo' || p === '/catalogo-sin-marca' || p.startsWith('/producto/') || p === '/blog' || p.startsWith('/blog/') || p.startsWith('/c/');
}

/** Tienda/catálogo público de un mayorista (/c/<slug>…): visible sin iniciar sesión y sin necesitar la sesión. */
export function isPublicStorefront(pathname: string | null | undefined): boolean {
  return !!pathname && pathname.split('?')[0].startsWith('/c/');
}
