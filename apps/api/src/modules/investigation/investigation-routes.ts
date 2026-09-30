/**
 * `GET /runs/:runId/investigation` (contracts/rest-api.md).
 *
 * Devolve o rascunho compartilhado da PROPRIA equipe e o estado das tentativas
 * de diagnostico (usadas, restantes, cooldown, resolvido). Somente leitura: o
 * salvamento e a submissao passam pelo envelope idempotente de comandos.
 *
 * GUARDRAIL: o DTO tem allowlist explicita e passa pelo tripwire de vazamento.
 * O gabarito nao e lido aqui em nenhuma hipotese — apenas `solved`, que e um
 * booleano sobre o que a equipe ja conseguiu, nao sobre qual e a resposta.
 */
import type { FastifyInstance } from 'fastify';
import type { DatabaseHandle } from '../../db/connection.js';
import { AuthGuard, assertNoForbiddenFields } from '../identity/auth-middleware.js';
import type { SessionService } from '../identity/session-service.js';
import { InvestigationQueryService } from './draft-service.js';

export interface InvestigationRoutesDeps {
  handle: DatabaseHandle;
  sessions: SessionService;
}

export function registerInvestigationRoutes(
  app: FastifyInstance,
  deps: InvestigationRoutesDeps,
): void {
  const guard = new AuthGuard(deps.handle, deps.sessions);
  const investigation = new InvestigationQueryService(deps.handle);

  app.get('/api/runs/:runId/investigation', async (request) => {
    const user = guard.requireUser(request);
    const { runId } = request.params as { runId: string };
    guard.authorizeRun(user, runId);

    const view = investigation.view(runId);
    const dto = {
      runId: view.runId,
      draft: view.draft,
      revision: view.revision,
      updatedAtGameMs: view.updatedAtGameMs,
      attemptsUsed: view.attemptsUsed,
      attemptsRemaining: view.attemptsRemaining,
      maxAttempts: view.maxAttempts,
      cooldownUntilGameMs: view.cooldownUntilGameMs,
      solved: view.solved,
    };
    assertNoForbiddenFields(dto, 'investigation');
    return dto;
  });
}
