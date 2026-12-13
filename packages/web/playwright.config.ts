import { defineConfig, devices } from '@playwright/test';

/**
 * Pruebas visuales de la tienda web. Requieren un entorno LOCAL con datos ficticios (ver e2e/README.md):
 *   E2E_BASE_URL (web), E2E_API_URL (API). Nunca apuntar a producción.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  retries: 0,
  workers: 1,
  reporter: [['list'], ['json', { outputFile: 'e2e/resultados/resultados.json' }]],
  use: { baseURL: process.env.E2E_BASE_URL || 'http://localhost:3502', locale: 'es-CO', trace: 'off' },
  projects: [
    { name: 'escritorio', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'movil', use: { ...devices['Pixel 7'] } },
  ],
});
