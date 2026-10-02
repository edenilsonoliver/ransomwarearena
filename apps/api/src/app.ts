/**
 * Montagem da aplicacao Fastify.
 *
 * Ordem importa:
 *   1. cookies (a sessao e opaca em cookie HttpOnly);
 *   2. CORS restrito + CSRF em toda mutacao;
 *   3. rotas de identidade, sessao e rodada;
 *   4. gateway de WebSocket (somente saida de eventos confirmados);
 *   5. scheduler de instancia unica.
 */
import cookie from '@fastify/cookie';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import type { DatabaseHandle } from './db/connection.js';
import { GameScheduler } from './engine/scheduler.js';
import { registerAdminUserRoutes } from './modules/identity/admin-user-routes.js';
import { registerAuthRoutes } from './modules/identity/auth-routes.js';
import { HttpError } from './modules/identity/auth-middleware.js';
import { assertCsrf, corsHeaders } from './modules/identity/csrf-cors.js';
import { SessionService } from './modules/identity/session-service.js';
import { ClockService } from './modules/matches/clock-service.js';
import { CommandDispatcher } from './modules/matches/command-dispatcher.js';
import { registerFacilitatorMonitorRoutes } from './modules/matches/facilitator-monitor-routes.js';
import { registerMatchRoutes } from './modules/matches/match-routes.js';
import { RecoveryService } from './modules/matches/recovery-service.js';
import { HealthCheckService, livenessReport } from './modules/operations/health-check.js';
import { EventPublisher } from './modules/realtime/event-publisher.js';
import { isApiPath, securityHeaders } from './modules/security/csp-sanitization.js';
import { registerWebSocketGateway } from './modules/realtime/ws-gateway.js';
import { registerAdminTeamRoutes } from './modules/teams/admin-team-routes.js';
import { registerResultsRoutes } from './modules/results/results-routes.js';
import { registerSiemRoutes } from './modules/siem/siem-routes.js';
import { registerInvestigationRoutes } from './modules/investigation/investigation-routes.js';
import { registerRunRoutes } from './modules/workstations/run-routes.js';

export interface BuiltApp {
  app: FastifyInstance;
  publisher: EventPublisher;
  scheduler: GameScheduler;
}

/** Rotas isentas do token CSRF (ainda nao existe sessao). */
const CSRF_EXEMPT = new Set(['/api/auth/login']);

export async function buildApp(handle: DatabaseHandle): Promise<BuiltApp> {
  const app = Fastify({
    logger: { level: process.env.ACME_LOG_LEVEL ?? 'info' },
    // Nao registrar o corpo das requisicoes: senhas nunca vao para o log.
    disableRequestLogging: true,
  });

  await app.register(cookie, {});
  await app.register(websocket, {});

  const sessions = new SessionService(handle);
  const publisher = new EventPublisher();
  const clock = new ClockService(handle);
  const dispatcher = new CommandDispatcher(handle, publisher);

  // CSP e vizinhos em TODA resposta, inclusive 4xx/5xx e assets da SPA (T106).
  const isDevelopment = (process.env.NODE_ENV ?? 'development') !== 'production';
  const headers = securityHeaders({ development: isDevelopment });

  // CORS restrito + CSRF de mutacao.
  app.addHook('onRequest', async (request, reply) => {
    for (const [key, value] of Object.entries(headers)) {
      reply.header(key, value);
    }
    // Resposta de API nunca entra em cache: o estado de jogo muda a cada
    // segundo e um snapshot cacheado mostraria o passado como presente.
    if (isApiPath(request.url)) reply.header('Cache-Control', 'no-store');
    for (const [key, value] of Object.entries(corsHeaders(request.headers.origin))) {
      reply.header(key, value);
    }
    if (request.method === 'OPTIONS') return reply.code(204).send();
    if (request.url.startsWith('/ws')) return;
    assertCsrf(
      {
        headers: request.headers as Record<string, string | string[] | undefined>,
        cookies: request.cookies,
      },
      request.method,
      !CSRF_EXEMPT.has(request.url.split('?')[0] ?? request.url),
    );
  });

  // Erros nunca incluem stack trace nem dado de gabarito (rest-api.md).
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({ code: error.code, message: error.message });
    }
    if ((error as { validation?: unknown }).validation) {
      return reply.code(400).send({ code: 'INVALID_INPUT', message: 'Entrada invalida.' });
    }
    // Erros do proprio Fastify com status 4xx (JSON malformado, corpo vazio, tipo de
    // conteudo, corpo grande demais) sao erro do CLIENTE, nunca 500.
    const status = (error as { statusCode?: number }).statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return reply.code(status).send({
        code: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INVALID_INPUT',
        message: 'Entrada invalida.',
      });
    }
    const message = error instanceof Error ? error.message : String(error);
    app.log.error({ err: message }, 'erro nao tratado');
    return reply.code(500).send({ code: 'INTERNAL_ERROR', message: 'Erro interno.' });
  });

  registerAuthRoutes(app, { handle, sessions });
  // Rotas /admin/* em modulos separados das rotas de jogo (rest-api.md).
  registerAdminUserRoutes(app, { handle, sessions });
  registerAdminTeamRoutes(app, { handle, sessions });
  registerFacilitatorMonitorRoutes(app, { handle, sessions });
  // Resultados/debriefing (US4) antes das rotas de sessao: o roteador da
  // Fastify prefere segmento estatico a parametro, mas registrar nesta ordem
  // deixa explicito que `/matches/history` nao e um `/matches/:id`.
  registerResultsRoutes(app, { handle, sessions });
  registerMatchRoutes(app, { handle, sessions, publisher });
  registerRunRoutes(app, { handle, sessions, publisher });
  // Rotas de investigacao da User Story 2 (somente leitura; as mutacoes passam
  // pelo envelope idempotente de comandos).
  registerSiemRoutes(app, { handle, sessions });
  registerInvestigationRoutes(app, { handle, sessions });
  registerWebSocketGateway(app, { handle, sessions, publisher });

  /**
   * Health check tecnico (T108). Substitui o stub `{ status: 'ok' }` por um
   * relatorio com banco/schema/uptime/versao — e NADA sobre equipes, sessoes,
   * pontuacao ou conexoes: o endpoint e publico e nao autenticado, e qualquer
   * numero operacional ali seria canal lateral sobre o andamento do exercicio.
   */
  const health = new HealthCheckService(handle);
  app.get('/api/health', async (_request, reply) => {
    const report = health.report();
    return reply.code(health.statusCode(report)).send(report);
  });
  // Liveness sem tocar o banco: lentidao do SQLite nao deve reiniciar o
  // container e perder o relogio de jogo de uma sessao viva.
  app.get('/api/health/live', async () => livenessReport());

  const scheduler = new GameScheduler({
    handle,
    clock,
    advanceRun: (runId, matchId) => {
      dispatcher.advanceRun(runId, matchId);
    },
  });

  // Recuperacao pos-falha: sessoes interrompidas voltam PAUSADAS (FR-068).
  new RecoveryService(handle).recoverInterruptedMatches();

  return { app, publisher, scheduler };
}
