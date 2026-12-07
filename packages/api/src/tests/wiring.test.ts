import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Pruebas estructurales: comprueban el CABLEADO que las pruebas de comportamiento no ven (index.ts arranca el servidor
// y no se puede importar en una prueba).
// Se descartan las líneas comentadas: un `// app.use(trustedClientIp);` no debe dar por cumplido el cableado.
const src = fs.readFileSync(path.resolve(__dirname, '../index.ts'), 'utf8').split('\r').join('').replace(/^\s*\/\/.*$/gm, '');

describe('orden de montaje en index.ts', () => {
  const at = (needle: string) => src.indexOf(needle);

  it('la IP real del cliente se resuelve ANTES de los limitadores', () => {
    expect(at('app.use(trustedClientIp);')).toBeGreaterThan(-1);
    expect(at('app.use(generalLimiter);')).toBeGreaterThan(-1);
    expect(at('app.use(trustedClientIp);')).toBeLessThan(at('app.use(generalLimiter);'));
  });

  it('ambos van antes de la autenticación y de todas las rutas', () => {
    expect(at('app.use(generalLimiter);')).toBeLessThan(at('app.use(authMiddleware);'));
    expect(at('app.use(authMiddleware);')).toBeLessThan(at("app.use('/api/auth'"));
  });
});
