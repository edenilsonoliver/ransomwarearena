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
    // `node:sqlite` e um builtin experimental que o Vite tenta resolver como
    // pacote; externalizar deixa o import nativo do Node intacto.
    external: ['node:sqlite', 'better-sqlite3'],
  },
  test: {
    environment: 'node',
    server: {
      deps: { external: [/node:sqlite/, /better-sqlite3/] },
    },
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    exclude: ['tests/e2e/**'],
    reporters: ['default'],
    pool: 'forks',
    // Testes HTTP fazem hash de senha real (Argon2) e a pasta do projeto fica no OneDrive:
    // os padroes de 5 s/10 s davam falso negativo quando o disco ou a CPU engasgavam.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
