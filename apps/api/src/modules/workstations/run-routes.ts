/**
 * Rotas de rodada (T057) — contracts/rest-api.md.
 *
 * GET  /api/runs/:runId/snapshot
 * GET  /api/runs/:runId/assets/:assetId
 * GET  /api/runs/:runId/assets/:assetId/files
 * POST /api/runs/:runId/commands
 *
 * `runId` e SEMPRE revalidado contra a associacao real do usuario (FR-069) —
 * nunca confiado por vir da URL.
 */
import type { FastifyInstance } from 'fastify';
import { commandEnvelopeSchema, type CommandEnvelope } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import {
  AuthGuard,
  HttpError,
  notFound,
  PLAYER_ALLOWLIST,
  project,
} from '../identity/auth-middleware.js';
import type { SessionService } from '../identity/session-service.js';
import { CommandDispatcher } from '../matches/command-dispatcher.js';
import type { EventPublisher } from '../realtime/event-publisher.js';
import { SnapshotService } from '../realtime/snapshot-service.js';

export interface RunRoutesDeps {
  handle: DatabaseHandle;
  sessions: SessionService;
  publisher: EventPublisher;
}

export function registerRunRoutes(app: FastifyInstance, deps: RunRoutesDeps): void {
  const guard = new AuthGuard(deps.handle, deps.sessions);
  const snapshots = new SnapshotService(deps.handle);
  const dispatcher = new CommandDispatcher(deps.handle, deps.publisher);

  app.get('/api/runs/:runId/snapshot', async (request) => {
    const user = guard.requireUser(request);
    const { runId } = request.params as { runId: string };
    guard.authorizeRun(user, runId);
    return snapshots.buildSnapshot(runId);
  });

  app.get('/api/runs/:runId/assets/:assetId', async (request) => {
    const user = guard.requireUser(request);
    const { runId, assetId } = request.params as { runId: string; assetId: string };
    guard.authorizeRun(user, runId);

    const asset = snapshots
      .buildSnapshot(runId)
      .assets.find((a: { assetId: string }) => a.assetId === assetId);
    if (!asset) throw notFound();
    // Allowlist explicita de campos de jogador (FR-070).
    return project(asset as unknown as Record<string, unknown>, PLAYER_ALLOWLIST.asset);
  });

  app.get('/api/runs/:runId/assets/:assetId/files', async (request) => {
    const user = guard.requireUser(request);
    const { runId, assetId } = request.params as { runId: string; assetId: string };
    guard.authorizeRun(user, runId);

    const files = snapshots.listFiles(runId, assetId);
    // Ativo criptografado: sem explorador, apenas a tela de resgate (FR-041).
    if (files === null) {
      throw new HttpError(409, 'ASSET_NOT_ACCESSIBLE', 'Ativo indisponivel para esta operacao.');
    }
    return { assetId, files };
  });

  app.post(
    '/api/runs/:runId/commands',
    {
      schema: { body: commandEnvelopeSchema },
      preValidation: async (request) => {
        const user = guard.requireUser(request);
        const { runId } = request.params as { runId: string };
        guard.authorizeRun(user, runId);
      },
    },
    async (request) => {
      const user = guard.requireUser(request);
      const { runId } = request.params as { runId: string };
      const { matchId } = guard.authorizeRun(user, runId);
      const envelope = request.body as CommandEnvelope;

      // O ator vem SEMPRE da sessao autenticada, nunca do payload.
      return dispatcher.dispatch(envelope, {
        runId,
        matchId,
        actorId: user.userId,
      });
    },
  );
}
