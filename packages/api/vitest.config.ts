import { defineConfig } from 'vitest/config';

/**
 * Las pruebas de integración comparten UNA base Postgres de pruebas y tablas/ajustes globales (productos, lotes, app_settings,
 * bloqueos consultivos de generación…). Ejecutarlas en paralelo produce fallos espurios (también en archivos no relacionados),
 * así que los archivos se ejecutan de uno en uno. Las pruebas sin base de datos siguen siendo rápidas.
 */
export default defineConfig({ test: { fileParallelism: false } });
