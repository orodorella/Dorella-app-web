import { describe, expect, it } from 'vitest';
import { consumeReturnTo, postLoginPath, rememberReturnTo, safeReturnPath } from '../src/lib/post-login';

describe('safeReturnPath', () => {
  it('acepta rutas internas', () => {
    expect(safeReturnPath('/academia/ventas')).toBe('/academia/ventas');
    expect(safeReturnPath('/catalogo?x=1')).toBe('/catalogo?x=1');
  });
  it.each(['//evil.com', '/\\evil.com', 'https://evil.com', 'javascript:alert(1)', 'academia', '', null, undefined, '/login', '/login?from=/x', '/registro', '/callback', '/reset-password/abc', '/a\nb', `/${'a'.repeat(400)}`])(
    'rechaza %s',
    (value) => expect(safeReturnPath(value as string)).toBeNull(),
  );
});

describe('postLoginPath', () => {
  it('con destino válido lo usa; sin él, personal va al panel y clientes al catálogo', () => {
    expect(postLoginPath('cliente', '/academia/x')).toBe('/academia/x');
    expect(postLoginPath('admin', '/academia/x')).toBe('/academia/x');
    expect(postLoginPath('admin', null)).toBe('/admin');
    expect(postLoginPath('cliente', '//evil.com')).toBe('/catalogo');
  });
});

describe('destino recordado para el retorno de Google', () => {
  it('se guarda, se consume una sola vez y descarta valores inseguros', () => {
    rememberReturnTo('/academia/x');
    expect(consumeReturnTo()).toBe('/academia/x');
    expect(consumeReturnTo()).toBeNull();
    rememberReturnTo('//evil.com');
    expect(consumeReturnTo()).toBeNull();
  });
});
