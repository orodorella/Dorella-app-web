import { describe, expect, it } from 'vitest';
import { buildProfilePayload, emailChangeMode, savedMessage, sameEmail } from '../src/lib/email-change';

describe('modo de cambio de correo según lo que informa la API', () => {
  it('API anterior (no informa nada) = cambio inmediato; con la API nueva depende de los enlaces de verificación', () => {
    expect(emailChangeMode(undefined)).toBe('immediate');
    expect(emailChangeMode(true)).toBe('pending');
    expect(emailChangeMode(false)).toBe('unavailable');
  });

  it('compara el correo sin espacios ni mayúsculas', () => {
    expect(sameEmail(' Ana@Example.com ', 'ana@example.com')).toBe(true);
    expect(sameEmail('otra@example.com', 'ana@example.com')).toBe(false);
  });
});

describe('qué se envía a la API al guardar el perfil', () => {
  const form = { nombre: 'Ana', email: 'nuevo@example.com', telefono: '300', passwordActual: 'Clave-1234' };

  it('cambio inmediato (API anterior): envía el correo y NUNCA la contraseña (la API la ignora)', () => {
    expect(buildProfilePayload('immediate', form, 'ana@example.com')).toEqual({ nombre: 'Ana', email: 'nuevo@example.com', telefono: '300' });
  });

  it('pendiente de confirmación: con correo distinto envía la contraseña; con el mismo correo no', () => {
    expect(buildProfilePayload('pending', form, 'ana@example.com')).toEqual({ nombre: 'Ana', email: 'nuevo@example.com', telefono: '300', passwordActual: 'Clave-1234' });
    expect(buildProfilePayload('pending', { ...form, email: 'ANA@example.com' }, 'ana@example.com')).toEqual({ nombre: 'Ana', email: 'ANA@example.com', telefono: '300' });
    expect(buildProfilePayload('pending', { ...form, passwordActual: '' }, 'ana@example.com')).toEqual({ nombre: 'Ana', email: 'nuevo@example.com', telefono: '300' });
  });

  it('cambio no disponible: el correo y la contraseña no se envían nunca', () => {
    expect(buildProfilePayload('unavailable', form, 'ana@example.com')).toEqual({ nombre: 'Ana', telefono: '300' });
  });
});

describe('mensaje tras guardar', () => {
  it('solo promete confirmación por correo cuando la API devolvió un cambio pendiente', () => {
    expect(savedMessage('pending', 'nuevo@example.com', true)).toMatch(/Te enviamos un correo a nuevo@example\.com/);
    expect(savedMessage('pending', 'nuevo@example.com', true)).toMatch(/cerraremos todas las sesiones/);
    expect(savedMessage('immediate', undefined, true, 'nuevo@example.com')).not.toMatch(/Te enviamos un correo|confirmar/i);
    expect(savedMessage('immediate', undefined, true, 'nuevo@example.com')).toMatch(/nuevo@example\.com/);
    expect(savedMessage('immediate', undefined, false)).toBe('Perfil actualizado');
    expect(savedMessage('unavailable', undefined, false)).toBe('Perfil actualizado');
  });
});
