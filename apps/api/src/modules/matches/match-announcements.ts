/**
 * Avisos de ciclo de vida da sessao aos jogadores (pausa e retomada).
 *
 * O relogio do HUD anda localmente entre sincronizacoes; sem um evento, a pausa
 * so seria percebida quando o cliente relesse o snapshot. Aqui cada rodada ATIVA
 * da sessao recebe `MATCH_PAUSED` / `MATCH_RESUMED` como evento de dominio
 * numerado e gravado — logo tambem chega, por replay, a quem estava desconectado.
 *
 * Rodadas ja encerradas nao recebem nada (nenhum evento depois de RUN_ENDED).
 */
import type { DatabaseHandle } from '../../db/connection.js';
import { RunRepository, type PersistedEvent } from './run-repository.js';

export type LifecycleEventType = 'MATCH_PAUSED' | 'MATCH_RESUMED';

/**
 * Grava o evento em cada rodada ativa da sessao. DEVE rodar na mesma transacao
 * da mudanca de estado; o chamador publica o retorno apos o commit.
 */
export function recordLifecycleEvent(
  handle: DatabaseHandle,
  matchId: string,
  type: LifecycleEventType,
  gameTimeMs: number,
): PersistedEvent[] {
  const repo = new RunRepository(handle);
  const runs = handle.db
    .prepare("SELECT id FROM match_teams WHERE match_id = ? AND status = 'ACTIVE'")
    .all(matchId) as { id: string }[];

  const persisted: PersistedEvent[] = [];
  for (const run of runs) {
    persisted.push(...repo.appendDomainEvents(run.id, [{ type, gameTimeMs, payload: {} }]));
  }
  return persisted;
}
