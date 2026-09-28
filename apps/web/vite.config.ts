import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * O bundle do frontend nunca deve alcancar `apps/api/src/scenarios` (gabarito).
 * O unico alias permitido aponta para `packages/contracts`, que contem apenas
 * tipos publicos (ver research.md, risco 3).
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@acme/contracts': fileURLToPath(
        new URL('../../packages/contracts/src/index.ts', import.meta.url),
      ),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:3000', changeOrigin: true },
      '/ws': { target: 'ws://localhost:3000', ws: true },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
