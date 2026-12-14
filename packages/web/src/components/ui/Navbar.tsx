'use client';

import { adminHome, isStaffRole } from '@/lib/admin-access';
import { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ShoppingBag, LogIn, LogOut, Menu, X } from 'lucide-react';
import { m, AnimatePresence } from 'framer-motion';
import { useAuth } from '@/context/AuthProvider';
import { useCart } from '@/context/CartProvider';
import { canUseCatalogs } from '@/lib/catalog-access';

export default function Navbar() {
  const { user, logout } = useAuth();
  const { totalItems } = useCart();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  // `externo` marca los enlaces que salen de esta web. Se declara el tipo
  // a mano porque si no TypeScript infiere que solo unos pocos lo tienen.
  const links: { href: string; label: string; externo?: boolean }[] = [
    { href: '/', label: 'Inicio' },
    { href: '/catalogo', label: 'Catálogo' },
    { href: '/academia', label: 'Academia' },
    { href: '/blog', label: 'Blog' },
    { href: 'https://herramientas.dorellajoyeria.com', label: 'Herramientas', externo: true },
    ...(user
      ? [
          { href: '/mis-pedidos', label: 'Mis Pedidos' },
          ...(canUseCatalogs(user) ? [{ href: '/mis-catalogos', label: 'Mis Catálogos' }] : []),
          ...(isStaffRole(user.role) ? [{ href: adminHome(user.role), label: user.role === 'admin' ? 'Admin' : 'Panel' }] : []),
        ]
      : []),
  ];
  // Con muchos enlaces (admin, comercial, mayorista con catálogos) la barra no cabe a 1024 px y el logo quedaba tapado:
  // esos perfiles usan el menú móvil hasta 1280 px y una barra más compacta. Los demás conservan el diseño de siempre.
  const denso = links.length >= 7;

  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`));

  async function handleLogout() {
    await logout();
    setMobileOpen(false);
    router.push('/login');
  }

  return (
    <>
      <nav className="sticky top-0 z-40 border-b border-stone-200 bg-white">
        <div className={`mx-auto flex h-[72px] items-center justify-between gap-6 px-6 ${denso ? 'max-w-[1480px]' : 'max-w-[1200px]'}`}>
          <Link href="/" className="shrink-0 cursor-pointer" onClick={() => setMobileOpen(false)}>
            <span className="font-logo text-[2rem] leading-none text-wine sm:text-[2.5rem]">D&apos;orella</span>
          </Link>

          <div className={`hidden min-w-0 items-center ${denso ? 'gap-5 xl:flex 2xl:gap-8' : 'gap-9 lg:flex'}`}>
            {links.map((link) => {
              const clase = `relative cursor-pointer whitespace-nowrap pb-1 text-[11px] font-medium uppercase ${denso ? 'tracking-[0.14em] 2xl:tracking-[0.18em]' : 'tracking-[0.18em]'} transition-colors duration-300 ${
                isActive(link.href) ? 'text-wine' : 'text-stone-400 hover:text-stone-700'
              }`;

              // Los externos van con <a>: <Link> es para rutas de esta web y
              // con una direccion de fuera el enrutador se confunde.
              if (link.externo) {
                return (
                  <a
                    key={link.href}
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={clase}
                  >
                    {link.label}
                  </a>
                );
              }

              return (
                <Link key={link.href} href={link.href} className={clase}>
                  {link.label}
                  {isActive(link.href) && (
                    <m.div
                      layoutId="nav-underline"
                      className="absolute bottom-0 left-0 right-0 h-[1.5px] bg-wine"
                      transition={{ type: 'spring', stiffness: 500, damping: 35 }}
                    />
                  )}
                </Link>
              );
            })}
          </div>

          <div className="flex shrink-0 items-center gap-4">
            {!user && (
              <Link
                href="/login"
                className="hidden items-center gap-2 text-[11px] font-medium uppercase tracking-[0.12em] text-stone-500 transition-colors hover:text-wine sm:flex"
              >
                <LogIn size={16} />
                Iniciar sesión
              </Link>
            )}

            <Link
              href="/carrito"
              className="relative cursor-pointer p-2 text-stone-400 transition-colors hover:text-wine"
              aria-label={totalItems > 0 ? `Carrito, ${totalItems} producto(s)` : 'Carrito'}
            >
              <ShoppingBag size={20} />
              {totalItems > 0 && (
                <m.span
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  className="absolute -right-0.5 -top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-wine text-[9px] font-bold text-white"
                >
                  {totalItems > 99 ? '99+' : totalItems}
                </m.span>
              )}
            </Link>

            {user && (
              <>
                <Link
                  href="/mi-perfil"
                  className={`group hidden shrink-0 cursor-pointer items-center gap-3 ${denso ? '2xl:flex' : 'xl:flex'}`}
                  onClick={() => setMobileOpen(false)}
                >
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-wine transition-colors group-hover:bg-wine-light">
                    <span className="text-[11px] font-medium text-white" style={{ fontFamily: 'var(--font-serif)' }}>
                      {user.nombre?.charAt(0)?.toUpperCase()}
                    </span>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-medium leading-tight text-stone-600 transition-colors group-hover:text-wine">
                      {user.nombre}
                    </p>
                    <span className="text-[9px] font-semibold uppercase tracking-[0.12em] text-wine">
                      {user.label || user.tier}
                    </span>
                  </div>
                </Link>

                <button
                  onClick={handleLogout}
                  className="hidden cursor-pointer p-2 text-stone-300 transition-colors hover:text-stone-500 sm:block"
                  aria-label="Cerrar sesión"
                >
                  <LogOut size={16} />
                </button>
              </>
            )}

            <button
              onClick={() => setMobileOpen(!mobileOpen)}
              className={`cursor-pointer p-2 text-stone-500 hover:text-stone-700 ${denso ? 'xl:hidden' : 'lg:hidden'}`}
              aria-label="Menú"
            >
              {mobileOpen ? <X size={22} /> : <Menu size={22} />}
            </button>
          </div>
        </div>
      </nav>

      <AnimatePresence>
        {mobileOpen && (
          <m.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
            className={`fixed inset-x-0 top-[72px] z-30 border-b border-stone-200 bg-white shadow-lg ${denso ? 'xl:hidden' : 'lg:hidden'}`}
          >
            <div className="mx-auto max-w-[1200px] space-y-1 px-6 py-4">
              {links.map((link) => {
                const clase = `block cursor-pointer py-3 text-[12px] font-medium uppercase tracking-[0.14em] transition-colors ${
                  isActive(link.href) ? 'text-wine' : 'text-stone-500'
                }`;

                if (link.externo) {
                  return (
                    <a
                      key={link.href}
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setMobileOpen(false)}
                      className={clase}
                    >
                      {link.label}
                    </a>
                  );
                }

                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    onClick={() => setMobileOpen(false)}
                    className={clase}
                  >
                    {link.label}
                  </Link>
                );
              })}

              {user && (
                <>
                  <Link
                    href="/mi-perfil"
                    onClick={() => setMobileOpen(false)}
                    className="block cursor-pointer py-3 text-[12px] font-medium uppercase tracking-[0.14em] text-stone-500"
                  >
                    Mi Perfil
                  </Link>
                  <button
                    onClick={handleLogout}
                    className="block w-full cursor-pointer py-3 text-left text-[12px] font-medium uppercase tracking-[0.14em] text-stone-400"
                  >
                    Cerrar sesión
                  </button>
                </>
              )}

              {!user && (
                <Link
                  href="/login"
                  onClick={() => setMobileOpen(false)}
                  className="flex cursor-pointer items-center gap-2 py-3 text-[12px] font-medium uppercase tracking-[0.14em] text-stone-500"
                >
                  <LogIn size={16} />
                  Iniciar sesión
                </Link>
              )}
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </>
  );
}
