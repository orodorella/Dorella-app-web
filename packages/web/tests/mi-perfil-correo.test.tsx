import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import MiPerfilPage from '../src/app/(tienda)/mi-perfil/page';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const showToast = vi.hoisted(() => vi.fn());
const updateProfile = vi.hoisted(() => vi.fn());

vi.mock('@/context/AuthProvider', () => ({ useAuth: () => auth.value }));
vi.mock('@/context/ToastProvider', () => ({ useToast: () => ({ showToast }) }));
vi.mock('framer-motion', () => ({
  m: new Proxy({}, {
    get: (_t, tag: string) => ({ children, whileHover, whileTap, initial, animate, transition, ...props }: Record<string, unknown> & { children?: ReactNode }) => {
      void whileHover; void whileTap; void initial; void animate; void transition;
      const Tag = tag as 'div';
      return <Tag {...(props as object)}>{children}</Tag>;
    },
  }),
}));
vi.mock('@/components/shared/ColombiaLocationFields', () => ({ ColombiaLocationFields: () => <div data-testid="ubicacion" /> }));
vi.mock('next/link', () => ({ default: ({ children, href }: { children: ReactNode; href: string }) => <a href={href}>{children}</a> }));

const baseUser = { id: 'u1', nombre: 'Ana', apellido: 'Gómez', email: 'ana@example.com', telefono: '3000000000', departamento: '', ciudad: '', direccion: '', empresa: '', role: 'cliente', provider: 'email' };
function setApi(extra: Record<string, unknown>) {
  auth.value = { user: { ...baseUser, ...extra }, tier: 'detal', tierInfo: { label: 'Detal' }, updateProfile, changePassword: vi.fn() };
}
const emailInput = () => screen.getAllByDisplayValue('ana@example.com')[0] as HTMLInputElement;
function edit(newEmail?: string) {
  render(<MiPerfilPage />);
  fireEvent.click(screen.getAllByRole('button', { name: /Editar/ })[0]!);
  if (newEmail !== undefined) fireEvent.change(emailInput(), { target: { value: newEmail } });
}

beforeEach(() => { showToast.mockReset(); updateProfile.mockReset().mockResolvedValue({ ...baseUser }); });
afterEach(() => cleanup());

describe('mi perfil: cambio de correo según la API que responde', () => {
  it('API ANTERIOR (sin verificationAvailable): cambio inmediato, sin contraseña y sin prometer un correo de confirmación', async () => {
    setApi({});
    edit('nuevo@example.com');
    expect(screen.queryByText(/Contraseña actual \(necesaria/)).toBeNull();
    expect(screen.queryByText(/Te enviaremos un correo/)).toBeNull();
    expect(screen.getByText(/se cambiará de inmediato/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Guardar/ }));
    await waitFor(() => expect(updateProfile).toHaveBeenCalledTimes(1));
    const sent = updateProfile.mock.calls[0]![0] as Record<string, string>;
    expect(sent.email).toBe('nuevo@example.com');
    expect('passwordActual' in sent).toBe(false);
    await waitFor(() => expect(showToast).toHaveBeenCalled());
    expect(String(showToast.mock.calls[0]![0])).toMatch(/nuevo@example\.com/);
    expect(String(showToast.mock.calls[0]![0])).not.toMatch(/Te enviamos un correo|confirmar el cambio/i);
  });

  it('API NUEVA con enlaces activos: pide la contraseña, anuncia el correo de confirmación y avisa del cierre de sesiones', async () => {
    setApi({ verificationAvailable: true, emailVerified: true });
    updateProfile.mockResolvedValue({ ...baseUser, pendingEmail: 'nuevo@example.com' });
    edit('nuevo@example.com');
    expect(screen.getByText(/Contraseña actual \(necesaria para cambiar el correo\)/)).toBeTruthy();
    expect(screen.getByText(/Te enviaremos un correo al nuevo email/)).toBeTruthy();
    fireEvent.change(document.querySelector('input[type="password"]') as HTMLInputElement, { target: { value: 'Clave-1234' } });
    fireEvent.click(screen.getByRole('button', { name: /Guardar/ }));
    await waitFor(() => expect(updateProfile).toHaveBeenCalledTimes(1));
    expect(updateProfile.mock.calls[0]![0]).toMatchObject({ email: 'nuevo@example.com', passwordActual: 'Clave-1234' });
    await waitFor(() => expect(showToast).toHaveBeenCalled());
    expect(String(showToast.mock.calls[0]![0])).toMatch(/Te enviamos un correo a nuevo@example\.com/);
    expect(String(showToast.mock.calls[0]![0])).toMatch(/cerraremos todas las sesiones/);
  });

  it('API NUEVA con enlaces activos pero sin cambiar el correo: no pide contraseña y no la envía', async () => {
    setApi({ verificationAvailable: true, emailVerified: true });
    edit();
    expect(screen.queryByText(/Contraseña actual \(necesaria/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Guardar/ }));
    await waitFor(() => expect(updateProfile).toHaveBeenCalledTimes(1));
    expect('passwordActual' in (updateProfile.mock.calls[0]![0] as object)).toBe(false);
  });

  it('API NUEVA con enlaces apagados: el correo no se puede editar, se explica por qué y no se envía', async () => {
    setApi({ verificationAvailable: false, emailVerified: false });
    edit();
    expect(emailInput().readOnly).toBe(true);
    expect(screen.getByText(/el cambio de correo no está disponible por ahora/i)).toBeTruthy();
    expect(screen.queryByText(/Contraseña actual \(necesaria/)).toBeNull();
    expect(screen.queryByText(/Te enviaremos un correo/)).toBeNull();
    fireEvent.change(emailInput(), { target: { value: 'nuevo@example.com' } }); // aunque se intente escribir
    fireEvent.click(screen.getByRole('button', { name: /Guardar/ }));
    await waitFor(() => expect(updateProfile).toHaveBeenCalledTimes(1));
    const sent = updateProfile.mock.calls[0]![0] as Record<string, string>;
    expect('email' in sent).toBe(false);
    expect('passwordActual' in sent).toBe(false);
    expect(sent.nombre).toBe('Ana');
  });

  it('el aviso «confirma tu correo» solo aparece con la API nueva y los enlaces activos', () => {
    setApi({});
    render(<MiPerfilPage />);
    expect(screen.queryByText(/Tu correo aún no está confirmado/)).toBeNull();
    cleanup();
    setApi({ verificationAvailable: false, emailVerified: false });
    render(<MiPerfilPage />);
    expect(screen.queryByText(/Tu correo aún no está confirmado/)).toBeNull();
    cleanup();
    setApi({ verificationAvailable: true, emailVerified: false });
    render(<MiPerfilPage />);
    expect(screen.getByText(/Tu correo aún no está confirmado/)).toBeTruthy();
  });
});
