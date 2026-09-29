/**
 * Rotas de sessao (T056) — contracts/rest-api.md.
 *
 * POST/GET /matches, GET /matches/:id, /ready, /start, /pause, /resume,
 * /cancel, /leaderboard. Todas com prefixo `/api`, autenticadas e com CSRF.
 */
import type { FastifyInstance } from 'fastify';
import {
  cancelMatchBodySchema,
  createMatchBodySchema,
  readyBodySchema,
  startMatchBodySchema,
  type LeaderboardRow,
  type RunStatus,
} from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { AuthGuard } from '../identity/auth-middleware.js';
import type { SessionService } from '../identity/session-service.js';
import type { EventPublisher } from '../realtime/event-publisher.js';
import { MatchLifecycle } from './match-lifecycle.js';
import { MatchStartService } from './match-start.js';
import { RunRepository } from './run-repository.js';
import { TerminalResolver } from './terminal-resolver.js';

export interface MatchRoutesDeps {
  handle: DatabaseHandle;
  sessions: SessionService;
  publisher: EventPublisher;
}

export function registerMatchRoutes(app: FastifyInstance, deps: MatchRoutesDeps): void {
  const guard = new AuthGuard(deps.handle, deps.sessions);
  const lifecycle = new MatchLifecycle(deps.handle);
  const starter = new MatchStartService(deps.handle, deps.publisher);
  const repo = new RunRepository(deps.handle);
  const terminal = new TerminalResolver(deps.handle);

  /** Sessoes visiveis ao usuario: as suas como jogador, ou as que facilita. */
  app.get('/api/matches', async (request) => {
    const user = guard.requireUser(request);
    const rows =
      user.role === 'PLAYER'
        ? // Antes do start atomico `match_participants` ainda nao existe, mas o
          // jogador precisa enxergar a sessao em lobby para confirmar prontidao
          // (FR-010). Por isso a visibilidade tambem considera a equipe vigente
          // do usuario; a autorizacao de rodada continua por participacao real.
          (deps.handle.db
            .prepare(
              `SELECT DISTINCT m.id AS matchId, m.title, m.status
                 FROM matches m
                 JOIN match_participants p ON p.match_id = m.id
                WHERE p.user_id = ?
               UNION
               SELECT DISTINCT m.id AS matchId, m.title, m.status
                 FROM matches m
                 JOIN match_teams mt ON mt.match_id = m.id
                 JOIN team_memberships tm ON tm.team_id = mt.team_id
                WHERE tm.user_id = ? AND tm.left_at IS NULL
                  AND m.status IN ('DRAFT','LOBBY')`,
            )
            .all(user.userId, user.userId) as unknown[])
        : (deps.handle.db
            .prepare('SELECT id AS matchId, title, status FROM matches ORDER BY created_at DESC')
            .all() as unknown[]);
    return { matches: rows };
  });

  app.post(
    '/api/matches',
    {
      schema: { body: createMatchBodySchema },
      // A autorizacao roda ANTES da validacao de schema: um usuario sem
      // permissao recebe 403 e nunca um 400 que revele que o corpo foi lido.
      preValidation: async (request) => {
        guard.requireRole(request, 'FACILITATOR');
      },
    },
    async (request, reply) => {
      const user = guard.requireRole(request, 'FACILITATOR');
      const body = request.body as {
        title: string;
        teamIds: string[];
        config?: Record<string, number>;
      };
      const match = lifecycle.create({
        title: body.title,
        teamIds: body.teamIds,
        createdBy: user.userId,
        ...(body.config ? { config: body.config } : {}),
      });
      lifecycle.openLobby(match.matchId);
      return reply.code(201).send({ ...match, status: 'LOBBY' });
    },
  );

  app.get('/api/matches/:id', async (request) => {
    const user = guard.requireUser(request);
    const { id } = request.params as { id: string };
    const match = lifecycle.get(id);

    // Um jogador so ve o lobby da sessao em que participa.
    if (user.role === 'PLAYER') {
      const mine = deps.handle.db
        .prepare('SELECT run_id AS runId FROM match_participants WHERE match_id = ? AND user_id = ?')
        .get(id, user.userId) as { runId: string } | undefined;
      return {
        matchId: match.matchId,
        title: match.title,
        status: match.status,
        rulesVersion: match.rulesVersion,
        myRunId: mine?.runId ?? null,
      };
    }

    const eligibility = lifecycle.startEligibility(id);
    return { ...match, eligibility, runs: lifecycle.runsOf(id) };
  });

  app.post(
    '/api/matches/:id/ready',
    {
      schema: { body: readyBodySchema },
      preValidation: async (request) => {
        guard.requireUser(request);
      },
    },
    async (request) => {
      const user = guard.requireUser(request);
      const { id } = request.params as { id: string };
      const body = (request.body ?? {}) as { rulesAckVersion?: string };
      lifecycle.markReady(id, user.userId, body.rulesAckVersion ?? 'v1');
      return { ready: true };
    },
  );

  app.post(
    '/api/matches/:id/start',
    {
      schema: { body: startMatchBodySchema },
      preValidation: async (request) => {
        guard.requireRole(request, 'FACILITATOR');
      },
    },
    async (request) => {
      const user = guard.requireRole(request, 'FACILITATOR');
      const { id } = request.params as { id: string };
      const body = (request.body ?? {}) as { forceWithAbsent?: boolean };
      const result = starter.start(id, user.userId, {
        ...(body.forceWithAbsent === undefined ? {} : { forceWithAbsent: body.forceWithAbsent }),
      });
      return { started: true, matchId: result.matchId, runs: result.runs.length };
    },
  );

  app.post('/api/matches/:id/pause', async (request) => {
    const user = guard.requireRole(request, 'FACILITATOR');
    const { id } = request.params as { id: string };
    const elapsed = lifecycle.pause(id, user.userId);
    return { status: 'PAUSED', gameTimeMs: elapsed };
  });

  app.post('/api/matches/:id/resume', async (request) => {
    const user = guard.requireRole(request, 'FACILITATOR');
    const { id } = request.params as { id: string };
    lifecycle.resume(id, user.userId);
    return { status: 'RUNNING' };
  });

  app.post(
    '/api/matches/:id/cancel',
    {
      schema: { body: cancelMatchBodySchema },
      preValidation: async (request) => {
        guard.requireRole(request, 'FACILITATOR');
      },
    },
    async (request) => {
      const user = guard.requireRole(request, 'FACILITATOR');
      const { id } = request.params as { id: string };
      const { reason } = request.body as { reason: string };
      lifecycle.cancel(id, user.userId, reason);
      return { status: 'CANCELLED' };
    },
  );

  /**
   * Placar durante a sessao: nome, pontos e estado geral apenas. Sem logs,
   * gabarito ou qualquer detalhe de outra equipe (FR-055).
   */
  app.get('/api/matches/:id/leaderboard', async (request) => {
    guard.requireUser(request);
    const { id } = request.params as { id: string };

    const rows: LeaderboardRow[] = (
      deps.handle.db
        .prepare(
          `SELECT id AS runId, team_name_snapshot AS teamName, score, status
             FROM match_teams WHERE match_id = ? ORDER BY score DESC, team_name_snapshot`,
        )
        .all(id) as { runId: string; teamName: string; score: number; status: RunStatus }[]
    ).map((r) => ({
      runId: r.runId,
      teamName: r.teamName,
      score: r.score,
      status: r.status,
      lostAssetsCount: (
        deps.handle.db
          .prepare(
            `SELECT COUNT(*) AS c FROM assets
              WHERE run_id = ? AND condition = 'ENCRYPTED' AND role IN ('BUSINESS_PC','ERP')`,
          )
          .get(r.runId) as { c: number }
      ).c,
    }));

    return {
      matchId: id,
      allRunsFinished: terminal.allRunsFinished(id),
      rows,
    };
  });

  void repo;
}
