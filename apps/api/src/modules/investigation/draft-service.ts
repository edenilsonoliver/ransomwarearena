/**
 * T073 — Rascunho compartilhado de investigacao (`SAVE_INVESTIGATION_DRAFT`).
 *
 * Um rascunho por RODADA (`investigation_drafts.run_id` e PK): todos os membros
 * da equipe editam o mesmo documento e cada salvamento incrementa `revision`.
 * O debounce e responsabilidade do cliente (contracts/command-envelope.md); o
 * servidor apenas registra o ultimo estado e quem o salvou.
 *
 * GUARDRAIL (nomes neutros): o rascunho guarda o PALPITE da equipe, que por
 * coincidencia tem a mesma forma do gabarito. Se as chaves se chamassem
 * `patientZeroAssetId`/`vector`, o tripwire `assertNoForbiddenFields` passaria a
 * disparar em dados legitimos do jogador e a tentacao seria enfraquece-lo. Por
 * isso o armazenamento usa chaves neutras (`suspectAssetId`, `suspectedEntry`,
 * ...) e o tripwire continua significando exatamente "vazou gabarito".
 */
import type { DatabaseHandle } from '../../db/connection.js';
import { HttpError } from '../identity/auth-middleware.js';
import { DIAGNOSIS_COOLDOWN_MS, MAX_DIAGNOSIS_ATTEMPTS } from './diagnosis-limits.js';

/** Limite defensivo: um rascunho nao e um deposito de dados arbitrarios. */
const MAX_DRAFT_BYTES = 8_192;

export interface DraftView {
  runId: string;
  draft: unknown;
  revision: number;
  updatedAtGameMs: number;
}

export interface InvestigationView extends DraftView {
  attemptsUsed: number;
  attemptsRemaining: number;
  maxAttempts: number;
  cooldownUntilGameMs: number | null;
  solved: boolean;
}

export class DraftService {
  constructor(private readonly handle: DatabaseHandle) {}

  /**
   * Grava o rascunho e devolve a nova revisao. DEVE rodar dentro da transacao do
   * comando (o chamador agrupa com o recibo de idempotencia).
   */
  save(runId: string, actorId: string, draft: unknown, gameTimeMs: number): number {
    const serialized = JSON.stringify(draft ?? {});
    if (serialized.length > MAX_DRAFT_BYTES) {
      throw new HttpError(400, 'DRAFT_TOO_LARGE', 'Rascunho excede o tamanho permitido.');
    }

    const existing = this.handle.db
      .prepare('SELECT revision FROM investigation_drafts WHERE run_id = ?')
      .get(runId) as { revision: number } | undefined;

    if (!existing) {
      this.handle.db
        .prepare(
          `INSERT INTO investigation_drafts
             (run_id, draft_json, revision, updated_by, updated_at_game_ms)
           VALUES (?, ?, 1, ?, ?)`,
        )
        .run(runId, serialized, actorId, gameTimeMs);
      return 1;
    }

    const next = existing.revision + 1;
    this.handle.db
      .prepare(
        `UPDATE investigation_drafts
            SET draft_json = ?, revision = ?, updated_by = ?, updated_at_game_ms = ?
          WHERE run_id = ?`,
      )
      .run(serialized, next, actorId, gameTimeMs, runId);
    return next;
  }
}

/** Leitura do painel de investigacao (`GET /runs/:runId/investigation`). */
export class InvestigationQueryService {
  constructor(private readonly handle: DatabaseHandle) {}

  view(runId: string): InvestigationView {
    const draftRow = this.handle.db
      .prepare(
        `SELECT draft_json, revision, updated_at_game_ms
           FROM investigation_drafts WHERE run_id = ?`,
      )
      .get(runId) as
      | { draft_json: string; revision: number; updated_at_game_ms: number }
      | undefined;

    const attempts = this.handle.db
      .prepare(
        `SELECT is_correct, submitted_at_game_ms
           FROM investigation_attempts
          WHERE run_id = ?
          ORDER BY submitted_at_game_ms ASC`,
      )
      .all(runId) as { is_correct: number; submitted_at_game_ms: number }[];

    const last = attempts.at(-1);
    const solved = attempts.some((a) => a.is_correct === 1);
    // Um acerto encerra a necessidade de cooldown: nao ha mais o que tentar.
    const cooldownUntilGameMs =
      last && !solved ? last.submitted_at_game_ms + DIAGNOSIS_COOLDOWN_MS : null;

    return {
      runId,
      draft: draftRow ? (JSON.parse(draftRow.draft_json) as unknown) : {},
      revision: draftRow?.revision ?? 0,
      updatedAtGameMs: draftRow?.updated_at_game_ms ?? 0,
      attemptsUsed: attempts.length,
      attemptsRemaining: Math.max(0, MAX_DIAGNOSIS_ATTEMPTS - attempts.length),
      maxAttempts: MAX_DIAGNOSIS_ATTEMPTS,
      cooldownUntilGameMs,
      solved,
    };
  }
}
