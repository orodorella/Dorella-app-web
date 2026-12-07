'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { m } from 'framer-motion';
import { ArrowLeft, CheckCircle2, Loader2, ShieldCheck } from 'lucide-react';
import { ApiError, authApi, type VerificationInfo, type VerifyMode } from '@/hooks/useApi';

type Option = { mode: VerifyMode; title: string; help: string };

const OPTIONS: Option[] = [
  {
    mode: 'keep_password',
    title: 'Recuerdo mi contraseña',
    help: 'Elige esta opción solo si tú creaste esta cuenta con esa contraseña. Si alguien más te la dio, elige «Crear una contraseña nueva». Cerramos las demás sesiones: tendrás que iniciar sesión de nuevo.',
  },
  {
    mode: 'new_password',
    title: 'Crear una contraseña nueva',
    help: 'Si no la recuerdas o no creaste tú esta cuenta. Cerramos las demás sesiones.',
  },
  {
    mode: 'google_only',
    title: 'Usaré solo Google',
    help: 'Quitamos la contraseña de la cuenta y entras siempre con Google.',
  },
];

const inputClass =
  'w-full rounded-lg border border-stone-200 px-4 py-3 text-sm transition-all focus:border-wine/30 focus:outline-none focus:ring-1 focus:ring-wine/10';

export default function VerificarCorreoPage() {
  const searchParams = useSearchParams();
  // El token se lee una sola vez: más abajo se borra de la barra de direcciones y Next.js reflejaría ese cambio.
  const initialToken = useRef<string | null>(null);
  if (initialToken.current === null) initialToken.current = searchParams.get('token') || '';
  const token = initialToken.current;
  const [info, setInfo] = useState<VerificationInfo | null>(null);
  const [loadError, setLoadError] = useState('');
  const [mode, setMode] = useState<VerifyMode>('keep_password');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  useEffect(() => {
    // El token no debe quedarse en la barra de direcciones, el historial ni los registros de analítica de páginas posteriores.
    if (token && typeof window !== 'undefined') window.history.replaceState(null, '', window.location.pathname);
  }, [token]);

  useEffect(() => {
    if (!token) {
      setLoadError('El enlace no es válido.');
      return;
    }
    authApi.inspectVerification(token)
      .then((data) => {
        setInfo(data);
        // Sin contraseña no hay nada que conservar.
        if (!data.hasPassword) setMode('google_only');
      })
      .catch(() => setLoadError('El enlace no es válido o ya venció. Pide uno nuevo desde tu perfil.'));
  }, [token]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!info) return;
    setError('');

    const isChange = info.purpose === 'email_change';
    if (isChange && !password) return setError('Escribe la contraseña de tu cuenta.');
    if (!isChange) {
      if (mode === 'keep_password' && !password) return setError('Escribe tu contraseña.');
      if (mode === 'new_password') {
        if (newPassword.length < 8) return setError('La contraseña debe tener al menos 8 caracteres.');
        if (newPassword !== confirmPassword) return setError('Las contraseñas no coinciden.');
      }
    }

    setLoading(true);
    try {
      const result = await authApi.verifyEmail(
        isChange
          ? { token, password }
          : { token, mode, ...(mode === 'keep_password' && { password }), ...(mode === 'new_password' && { newPassword }) },
      );
      if (result.kind === 'email_changed') setDone('Listo: tu correo nuevo quedó confirmado. Por seguridad cerramos todas las sesiones abiertas de esta cuenta: inicia sesión de nuevo con tu correo nuevo.');
      else if (result.kind === 'already_verified') setDone('Esta cuenta ya estaba confirmada.');
      else if (result.mode === 'google_only') setDone('Cuenta confirmada. Entra con Google.');
      else if (result.mode === 'keep_password') setDone('Cuenta confirmada. Por seguridad cerramos todas las sesiones abiertas de esta cuenta: inicia sesión de nuevo con tu contraseña o con Google.');
      else setDone('Cuenta confirmada. Ya puedes entrar con Google y con tu contraseña.');
    } catch (err) {
      const code = err instanceof ApiError ? err.code : '';
      setError(code === 'INVALID_OR_EXPIRED_TOKEN'
        ? 'El enlace ya no es válido. Pide uno nuevo desde tu perfil.'
        : (err as Error).message || 'No pudimos confirmar tu cuenta.');
    } finally {
      setLoading(false);
    }
  }

  const isChange = info?.purpose === 'email_change';

  return (
    <div className="flex min-h-screen items-center justify-center bg-ivory p-4">
      <m.div
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.7, ease: [0.4, 0, 0.2, 1] }}
        className="w-full max-w-md"
      >
        <div className="mb-6 flex justify-start">
          <Link
            href="/login"
            className="inline-flex items-center gap-2 text-[11px] uppercase tracking-[0.16em] text-wine/70 transition-colors hover:text-wine"
          >
            <ArrowLeft size={14} />
            Volver al login
          </Link>
        </div>

        <div className="mb-10 text-center">
          <h1 className="mb-3 text-6xl text-wine" style={{ fontFamily: 'var(--font-script)' }}>
            D&apos;orella
          </h1>
          <p className="text-[10px] uppercase tracking-[0.4em] text-stone-400">Joyería en Oro Laminado 18k</p>
        </div>

        <div className="rounded-lg border border-stone-100 bg-white p-8 shadow-luxury sm:p-10">
          <h2 className="mb-1 text-center text-2xl font-semibold text-stone-800" style={{ fontFamily: 'var(--font-display)' }}>
            {isChange ? 'Confirmar nuevo correo' : 'Confirma tu cuenta'}
          </h2>

          {done ? (
            <div className="mt-6 rounded-2xl border border-gold/20 bg-gold/[0.06] p-5 text-center" role="status">
              <CheckCircle2 size={24} className="mx-auto mb-3 text-gold" />
              <p className="text-sm leading-relaxed text-stone-600">{done}</p>
              <Link
                href="/login"
                className="mt-5 inline-flex items-center justify-center rounded-full bg-wine px-6 py-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-white transition-colors hover:bg-wine-light"
              >
                Ir al login
              </Link>
            </div>
          ) : loadError ? (
            <p className="mt-6 text-center text-sm text-red-600" role="alert">{loadError}</p>
          ) : !info ? (
            <div className="mt-8 flex justify-center"><Loader2 className="animate-spin text-wine" /></div>
          ) : (
            <form onSubmit={submit} className="mt-4 space-y-5">
              {isChange ? (
                <div className="space-y-4">
                  <p className="text-center text-sm leading-relaxed text-stone-500">
                    Vas a usar <strong className="text-stone-700">{info.newEmail}</strong> como correo de tu cuenta
                    <strong className="text-stone-700"> {info.email}</strong>.
                  </p>
                  <div className="space-y-2">
                    <label htmlFor="verify-change-password" className="block text-[10px] font-medium uppercase tracking-[0.15em] text-stone-500">
                      Contraseña de tu cuenta
                    </label>
                    <input id="verify-change-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
                    <p className="text-[11px] leading-relaxed text-stone-400">
                      La pedimos porque cualquiera con acceso a este correo podría haber recibido el enlace. Si no pediste este cambio, ignóralo.
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  <p className="flex items-start gap-2 text-sm leading-relaxed text-stone-500">
                    <ShieldCheck size={18} className="mt-0.5 flex-shrink-0 text-wine/60" />
                    <span>
                      Para proteger la cuenta de <strong className="text-stone-700">{info.email}</strong>, confirma que es tuya.
                    </span>
                  </p>
                  <fieldset className="space-y-3">
                    <legend className="sr-only">Cómo quieres confirmar tu cuenta</legend>
                    {OPTIONS.filter((o) => info.hasPassword || o.mode === 'google_only').map((option) => (
                      <label
                        key={option.mode}
                        className={`block cursor-pointer rounded-lg border p-4 transition-colors ${
                          mode === option.mode ? 'border-wine/40 bg-wine/[0.03]' : 'border-stone-200 hover:border-stone-300'
                        }`}
                      >
                        <span className="flex items-center gap-3">
                          <input
                            type="radio"
                            name="mode"
                            value={option.mode}
                            checked={mode === option.mode}
                            onChange={() => { setMode(option.mode); setError(''); }}
                            className="accent-[#5B0E16]"
                          />
                          <span className="text-sm font-medium text-stone-800">{option.title}</span>
                        </span>
                        <span className="mt-1 block pl-7 text-xs leading-relaxed text-stone-400">{option.help}</span>
                      </label>
                    ))}
                  </fieldset>

                  {mode === 'keep_password' && (
                    <div className="space-y-2">
                      <label htmlFor="verify-password" className="block text-[10px] font-medium uppercase tracking-[0.15em] text-stone-500">
                        Contraseña actual
                      </label>
                      <input id="verify-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
                    </div>
                  )}
                  {mode === 'new_password' && (
                    <div className="space-y-3">
                      <div className="space-y-2">
                        <label htmlFor="verify-new" className="block text-[10px] font-medium uppercase tracking-[0.15em] text-stone-500">Contraseña nueva</label>
                        <input id="verify-new" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Mínimo 8 caracteres" className={inputClass} />
                      </div>
                      <div className="space-y-2">
                        <label htmlFor="verify-confirm" className="block text-[10px] font-medium uppercase tracking-[0.15em] text-stone-500">Repite la contraseña</label>
                        <input id="verify-confirm" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className={inputClass} />
                      </div>
                    </div>
                  )}
                </>
              )}

              {error && <p className="text-center text-sm text-red-600" role="alert">{error}</p>}

              <button
                type="submit"
                disabled={loading}
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-wine py-3.5 text-sm font-semibold uppercase tracking-[0.12em] text-white transition-colors hover:bg-wine-light disabled:opacity-40"
              >
                {loading && <Loader2 size={16} className="animate-spin" />}
                {isChange ? 'Confirmar cambio' : 'Confirmar mi cuenta'}
              </button>
            </form>
          )}
        </div>
      </m.div>
    </div>
  );
}
