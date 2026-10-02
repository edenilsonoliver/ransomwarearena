/**
 * Configuracao do Vitest para a SIMULACAO de partida (2 times x 4 jogadores).
 *
 * Fica fora da suite padrao (`vitest.config.ts`) de proposito: uma simulacao
 * completa e mais lenta e produz um relatorio, nao so pass/fail.
 *
 * Rodar:  npx vitest run --config vitest.sim.config.ts
 */
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@acme/contracts': fileURLToPath(
        new URL('./packages/contracts/src/index.ts', import.meta.url),
      ),
    },
  },
  ssr: {
    external: ['node:sqlite', 'better-sqlite3'],
  },
  test: {
    environment: 'node',
    server: {
      deps: { external: [/node:sqlite/, /better-sqlite3/] },
    },
    include: ['tests/simulation/**/*.sim.test.ts'],
    setupFiles: ['tests/simulation/setup.ts'],
    reporters: ['default'],
    pool: 'forks',
    testTimeout: 600_000,
    hookTimeout: 120_000,
  },
});
