import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Pruebas estructurales del cableado que las pruebas de la función auxiliar no ven.
const root = path.resolve(__dirname, '../src');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8').split('\r').join('');

const ROUTES = [
  'app/api/[...path]/route.ts', 'app/api/auth/forgot-password/route.ts', 'app/api/auth/login/route.ts',
  'app/api/auth/logout/route.ts', 'app/api/auth/me/route.ts', 'app/api/auth/oauth/google/route.ts',
  'app/api/auth/password/route.ts', 'app/api/auth/profile/route.ts', 'app/api/auth/refresh/route.ts',
  'app/api/auth/register/route.ts', 'app/api/auth/reset-password/route.ts',
];

describe('cada ruta del web que llama a la API reenvía la IP real del cliente', () => {
  it.each(ROUTES)('%s', (rel) => {
    const source = read(rel);
    expect(source).toContain("from '@/lib/proxy-headers'");
    expect(source).toMatch(/proxyHeaders\(request\)/);
  });

  it('no queda ninguna ruta de api/ que llame a la API sin reenviar la IP', () => {
    const dir = path.join(root, 'app/api');
    const found: string[] = [];
    const walk = (d: string) => {
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name === 'route.ts' && fs.readFileSync(full, 'utf8').includes('${API_URL}')) found.push(path.relative(root, full).split(path.sep).join('/'));
      }
    };
    walk(dir);
    expect(found.sort()).toEqual([...ROUTES].sort());
  });
});

describe('analítica fuera de las páginas con token', () => {
  it('el middleware publica la ruta y el layout decide con ella', () => {
    expect(read('middleware.ts')).toContain("requestHeaders.set('x-pathname', pathname)");
    const layout = read('app/layout.tsx');
    expect(layout).toContain("requestHeaders.get('x-pathname')");
    expect(layout).toContain('isSensitivePath(');
  });
});
