import { describe, expect, it } from 'vitest';
import type { User } from '@supabase/supabase-js';
import { sessionUsedOAuth, verifyGoogleIdentity } from '../services/google-identity.js';

// Contrato con la respuesta de supabase.auth.getUser: solo se leen estos campos. Los datos son sintéticos;
// la forma replica la que guarda auth.identities (la consulta 10 de producción comprobó identity_data.email y
// identity_data.email_verified en las 499 identidades). Lo que NO se puede probar sin un token real es que getUser
// devuelva esa misma forma: lo cubre la puerta manual (ver PRUEBAS-GOOGLE-Y-RESEND.md).
const base = (over: Record<string, unknown> = {}) =>
  ({
    id: '00000000-0000-0000-0000-000000000001',
    email: 'Persona@Ejemplo.test',
    email_confirmed_at: '2026-01-01T00:00:00Z',
    is_anonymous: false,
    app_metadata: { provider: 'google', providers: ['google'] },
    user_metadata: {},
    identities: [{ provider: 'google', identity_data: { email: 'persona@ejemplo.test', email_verified: true } }],
    ...over,
  }) as unknown as User;

const jwt = (payload: unknown) => `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;

describe('contrato de identidad de Google (forma de getUser)', () => {
  it('acepta email_verified booleano y devuelve el correo normalizado', () => {
    expect(verifyGoogleIdentity(base())).toEqual({ email: 'persona@ejemplo.test' });
  });
  it('acepta email_verified como cadena "true" (como lo lee la consulta 10)', () => {
    const user = base({ identities: [{ provider: 'google', identity_data: { email: 'persona@ejemplo.test', email_verified: 'true' } }] });
    expect(verifyGoogleIdentity(user)).toEqual({ email: 'persona@ejemplo.test' });
  });
  it.each([
    ['email_verified ausente', { email: 'persona@ejemplo.test' }],
    ['email_verified false', { email: 'persona@ejemplo.test', email_verified: false }],
    ['email_verified "false"', { email: 'persona@ejemplo.test', email_verified: 'false' }],
    ['correo de identidad distinto', { email: 'otra@ejemplo.test', email_verified: true }],
    ['identidad sin correo', { email_verified: true }],
  ])('rechaza: %s', (_name, identity_data) => {
    expect(verifyGoogleIdentity(base({ identities: [{ provider: 'google', identity_data }] }))).toHaveProperty('error');
  });
  it('rechaza si no hay identidad de google (solo email)', () => {
    expect(verifyGoogleIdentity(base({ identities: [{ provider: 'email', identity_data: { email: 'persona@ejemplo.test', email_verified: true } }] }))).toHaveProperty('error');
  });
  it('rechaza identities ausente, cuenta sin confirmar y anónima', () => {
    expect(verifyGoogleIdentity(base({ identities: undefined }))).toHaveProperty('error');
    expect(verifyGoogleIdentity(base({ email_confirmed_at: null }))).toHaveProperty('error');
    expect(verifyGoogleIdentity(base({ is_anonymous: true }))).toHaveProperty('error');
  });
  it('ignora user_metadata (lo puede escribir el propio usuario)', () => {
    const user = base({ identities: [], user_metadata: { email_verified: true, provider: 'google' } });
    expect(verifyGoogleIdentity(user)).toHaveProperty('error');
  });
  it('con identidades google + email, basta una de google que coincida', () => {
    const user = base({
      identities: [
        { provider: 'email', identity_data: { email: 'persona@ejemplo.test', email_verified: false } },
        { provider: 'google', identity_data: { email: 'persona@ejemplo.test', email_verified: true } },
      ],
    });
    expect(verifyGoogleIdentity(user)).toEqual({ email: 'persona@ejemplo.test' });
  });
});

describe('contrato del claim amr (solo importa si GOOGLE_OAUTH_ENFORCE_AMR se activa: A12)', () => {
  it('detecta method=oauth', () => expect(sessionUsedOAuth(jwt({ amr: [{ method: 'oauth', timestamp: 1 }] }))).toBe(true));
  it.each([
    ['amr con password', { amr: [{ method: 'password' }] }],
    ['amr ausente', {}],
    ['amr no es lista', { amr: 'oauth' }],
    ['amr con null', { amr: [null] }],
  ])('no lo da por bueno: %s', (_n, payload) => expect(sessionUsedOAuth(jwt(payload))).toBe(false));
  it('un token ilegible no lanza', () => expect(sessionUsedOAuth('no-es-un-jwt')).toBe(false));
});
