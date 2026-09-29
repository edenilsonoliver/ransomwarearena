/**
 * Ponto de entrada do servico unico: API + WebSocket + build estatica do React
 * na mesma origem (research.md secao 6).
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildApp } from './app.js';
import { openAndMigrate } from './db/connection.js';
import { acquireInstanceLock } from './db/instance-lock.js';
import { bootstrapFirstAdmin } from './modules/identity/bootstrap-admin.js';

const DB_PATH = process.env.ACME_DB_PATH ?? resolve('data/arena.sqlite');
const PORT = Number.parseInt(process.env.PORT ?? '3000', 10);

async function main(): Promise<void> {
  // Scheduler autoritativo exige instancia unica (research.md secao 9).
  const lock = acquireInstanceLock(DB_PATH);
  const handle = await openAndMigrate(DB_PATH);
  const { app, scheduler } = await buildApp(handle);

  // Primeiro administrador em banco vazio: sem isso nenhuma rota /admin/* e
  // alcancavel e o sistema fica inutilizavel (ver bootstrap-admin.ts).
  const bootstrap = await bootstrapFirstAdmin(handle);
  if (bootstrap.created) {
    app.log.warn(
      `Administrador inicial criado: login "${bootstrap.login}".` +
        (bootstrap.generatedPassword
          ? ` Senha temporaria (exibida uma unica vez): ${bootstrap.generatedPassword}`
          : ' Senha definida por ACME_BOOTSTRAP_PASSWORD.') +
        ' Troca obrigatoria no primeiro acesso.',
    );
  }

  // Servir a SPA construida, quando presente.
  const webDist = process.env.ACME_WEB_DIST ?? resolve('apps/web/dist');
  if (existsSync(webDist)) {
    const staticPlugin = await import('@fastify/static');
    await app.register(staticPlugin.default, { root: webDist, prefix: '/' });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api') || request.url.startsWith('/ws')) {
        return reply.code(404).send({ code: 'NOT_FOUND', message: 'Recurso indisponivel.' });
      }
      return reply.sendFile('index.html');
    });
  }

  scheduler.start();

  const shutdown = async (): Promise<void> => {
    scheduler.stop();
    await app.close();
    handle.close();
    lock.release();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());

  await app.listen({ port: PORT, host: '0.0.0.0' });
  app.log.info(`ACME Ransomware Arena em http://localhost:${PORT}`);
}

main().catch((err: unknown) => {
  console.error('Falha ao iniciar o servico:', err instanceof Error ? err.message : err);
  process.exit(1);
});
