/**
 * T074 — Handler de `SUBMIT_DIAGNOSIS` (FR-048, FR-049, FR-050, FR-051).
 *
 * Regras:
 *  1. valida a forma da submissao (paciente zero entre os 10 PCs, vetor entre as
 *     3 opcoes, >= 2 evidencias de fontes DIFERENTES pertencentes a rodada,
 *     justificativa <= 1000 caracteres);
 *  2. aplica limite de 3 tentativas e cooldown de 60s por EQUIPE;
 *  3. compara paciente zero + vetor com o gabarito privado;
 *  4. concede 500 pontos UMA UNICA VEZ (dedup_key fixa por rodada);
 *  5. erro devolve mensagem GENERICA, identica para qualquer campo errado.
 *
 * GUARDRAIL (decisao de design travada): este e o UNICO modulo que le
 * `run_scenarios.truth_json`. O gabarito e comparado aqui e descartado; nunca
 * entra em recibo, evento, DTO ou log. O resultado que sai e apenas um booleano
 * mais contadores.
 *
 * GUARDRAIL (FR-050): a mensagem de erro e uma constante. Nao existe ramo que
 * produza texto diferente para "paciente zero errado" e "vetor errado" — nem
 * mesmo variacao de tamanho, que seria canal lateral.
 */
import { randomUUID } from 'node:crypto';
import {
  ATTACK_VECTORS,
  SCORE_POINTS,
  type AttackVector,
  type CommandResult,
  type SubmitDiagnosisPayload,
} from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { HttpError } from '../identity/auth-middleware.js';
import type { ScoreEffect } from '../../engine/state.js';
import { SiemQueryService } from '../siem/siem-routes.js';
import {
  DIAGNOSIS_COOLDOWN_MS,
  MAX_DIAGNOSIS_ATTEMPTS,
  MAX_JUSTIFICATION_LENGTH,
  MIN_EVIDENCE_COUNT,
} from './diagnosis-limits.js';

export { DIAGNOSIS_COOLDOWN_MS, MAX_DIAGNOSIS_ATTEMPTS } from './diagnosis-limits.js';

/**
 * Mensagens de retorno. A de erro e deliberadamente vaga e SEMPRE a mesma —
 * qualquer diferenciacao viraria dica sobre o campo incorreto (FR-050).
 */
export const DIAGNOSIS_MESSAGES = Object.freeze({
  CORRECT: 'Diagnostico confirmado.',
  INCORRECT: 'Diagnostico nao confirmado. Reveja sua analise e tente novamente.',
  COOLDOWN: 'Aguarde antes de enviar uma nova tentativa.',
  LIMIT: 'O numero maximo de tentativas desta rodada foi atingido.',
});

export interface DiagnosisOutcome {
  result: CommandResult;
  accepted: boolean;
  pointsAwarded: number;
  message: string;
  scores: ScoreEffect[];
  /** Payload publico de `DIAGNOSIS_RESULT` (apenas para a equipe autora). */
  eventPayload: {
    correct: boolean;
    attemptsUsed: number;
    attemptsRemaining: number;
    cooldownUntilGameMs: number | null;
    message: string;
  };
}

export class DiagnosisHandler {
  private readonly siem: SiemQueryService;

  constructor(private readonly handle: DatabaseHandle) {
    this.siem = new SiemQueryService(handle);
  }

  /**
   * Avalia uma submissao. DEVE rodar dentro da transacao do comando, junto do
   * recibo de idempotencia — assim uma tentativa nunca e contada duas vezes.
   */
  submit(params: {
    runId: string;
    actorId: string;
    payload: SubmitDiagnosisPayload;
    gameTimeMs: number;
  }): DiagnosisOutcome {
    const { runId, actorId, payload, gameTimeMs } = params;

    this.validateShape(runId, payload);

    // --- Limite e cooldown, por EQUIPE (a rodada e a equipe) ---------------
    const attempts = this.handle.db
      .prepare(
        `SELECT is_correct, submitted_at_game_ms
           FROM investigation_attempts
          WHERE run_id = ?
          ORDER BY submitted_at_game_ms ASC`,
      )
      .all(runId) as { is_correct: number; submitted_at_game_ms: number }[];

    const alreadySolved = attempts.some((a) => a.is_correct === 1);

    if (attempts.length >= MAX_DIAGNOSIS_ATTEMPTS) {
      return this.rejection('REJECTED_ATTEMPT_LIMIT', DIAGNOSIS_MESSAGES.LIMIT, attempts, false);
    }

    const last = attempts.at(-1);
    if (last && !alreadySolved && gameTimeMs < last.submitted_at_game_ms + DIAGNOSIS_COOLDOWN_MS) {
      // Rejeicao por cooldown NAO consome tentativa: nao e registrada.
      return this.rejection('REJECTED_COOLDOWN', DIAGNOSIS_MESSAGES.COOLDOWN, attempts, false);
    }

    // --- Comparacao com o gabarito privado --------------------------------
    const correct = this.matchesTruth(runId, payload.patientZeroAssetId, payload.vector);

    this.handle.db
      .prepare(
        `INSERT INTO investigation_attempts
           (id, run_id, actor_id, submitted_json, is_correct, submitted_at_game_ms)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        runId,
        actorId,
        // Guarda o que a EQUIPE afirmou, para o debriefing — nao o gabarito.
        JSON.stringify({
          suspectAssetId: payload.patientZeroAssetId,
          suspectedEntry: payload.vector,
          suspectedUser: payload.fictionalUser ?? null,
          evidenceIds: payload.evidenceIds,
          justification: payload.justification,
        }),
        correct ? 1 : 0,
        gameTimeMs,
      );

    const attemptsUsed = attempts.length + 1;
    const attemptsRemaining = Math.max(0, MAX_DIAGNOSIS_ATTEMPTS - attemptsUsed);

    if (!correct) {
      const cooldownUntilGameMs = gameTimeMs + DIAGNOSIS_COOLDOWN_MS;
      return {
        result: 'DIAGNOSIS_INCORRECT',
        accepted: true,
        pointsAwarded: 0,
        message: DIAGNOSIS_MESSAGES.INCORRECT,
        scores: [],
        eventPayload: {
          correct: false,
          attemptsUsed,
          attemptsRemaining,
          cooldownUntilGameMs,
          message: DIAGNOSIS_MESSAGES.INCORRECT,
        },
      };
    }

    // --- Acerto: 500 pontos UMA UNICA VEZ por equipe/rodada ---------------
    // A `dedupKey` fixa faz a idempotencia contabil: um segundo acerto insere
    // nada (UNIQUE(dedup_key)) e devolve pointsAwarded = 0.
    const dedupKey = `${runId}:diagnosis`;
    const alreadyScored = this.handle.db
      .prepare('SELECT 1 AS ok FROM score_events WHERE dedup_key = ?')
      .get(dedupKey) as { ok: number } | undefined;

    const scores: ScoreEffect[] = alreadyScored
      ? []
      : [
          {
            kind: 'DIAGNOSIS_CORRECT',
            points: SCORE_POINTS.DIAGNOSIS_CORRECT,
            assetId: null,
            dedupKey,
          },
        ];

    return {
      result: 'DIAGNOSIS_CORRECT',
      accepted: true,
      pointsAwarded: alreadyScored ? 0 : SCORE_POINTS.DIAGNOSIS_CORRECT,
      message: DIAGNOSIS_MESSAGES.CORRECT,
      scores,
      eventPayload: {
        correct: true,
        attemptsUsed,
        attemptsRemaining,
        // Resolvido: nao ha cooldown a cumprir.
        cooldownUntilGameMs: null,
        message: DIAGNOSIS_MESSAGES.CORRECT,
      },
    };
  }

  /** Rejeicao que nao registra tentativa nem altera pontuacao. */
  private rejection(
    result: CommandResult,
    message: string,
    attempts: { is_correct: number; submitted_at_game_ms: number }[],
    correct: boolean,
  ): DiagnosisOutcome {
    const last = attempts.at(-1);
    const solved = attempts.some((a) => a.is_correct === 1);
    return {
      result,
      accepted: false,
      pointsAwarded: 0,
      message,
      scores: [],
      eventPayload: {
        correct,
        attemptsUsed: attempts.length,
        attemptsRemaining: Math.max(0, MAX_DIAGNOSIS_ATTEMPTS - attempts.length),
        cooldownUntilGameMs:
          last && !solved ? last.submitted_at_game_ms + DIAGNOSIS_COOLDOWN_MS : null,
        message,
      },
    };
  }

  /**
   * Validacao de forma (FR-048). Estas mensagens PODEM ser especificas: elas
   * falam da estrutura do formulario, nunca da correcao da resposta.
   */
  private validateShape(runId: string, payload: SubmitDiagnosisPayload): void {
    if (!ATTACK_VECTORS.includes(payload.vector)) {
      throw new HttpError(400, 'INVALID_VECTOR', 'Vetor de entrada invalido.');
    }

    if ((payload.justification ?? '').length > MAX_JUSTIFICATION_LENGTH) {
      throw new HttpError(
        400,
        'JUSTIFICATION_TOO_LONG',
        'A justificativa excede 1000 caracteres.',
      );
    }

    // O paciente zero informado precisa ser um PC de negocio DESTA rodada.
    const asset = this.handle.db
      .prepare(
        `SELECT role FROM assets WHERE id = ? AND run_id = ?`,
      )
      .get(payload.patientZeroAssetId, runId) as { role: string } | undefined;
    if (!asset || asset.role !== 'BUSINESS_PC') {
      throw new HttpError(
        400,
        'INVALID_PATIENT_ZERO',
        'O paciente zero informado nao e um computador elegivel desta rodada.',
      );
    }

    const evidenceIds = [...new Set(payload.evidenceIds ?? [])];
    if (evidenceIds.length < MIN_EVIDENCE_COUNT) {
      throw new HttpError(
        400,
        'INSUFFICIENT_EVIDENCE',
        'Selecione ao menos duas evidencias de fontes diferentes.',
      );
    }

    // Pertencimento a rodada (FR-049): evidencia de outra equipe nao vale.
    const owned = this.siem.countOwned(runId, evidenceIds);
    if (owned !== evidenceIds.length) {
      throw new HttpError(
        400,
        'EVIDENCE_NOT_IN_RUN',
        'Uma das evidencias nao pertence a esta rodada.',
      );
    }

    const sources = this.siem.evidenceSources(runId, evidenceIds);
    if (sources.length < MIN_EVIDENCE_COUNT) {
      throw new HttpError(
        400,
        'EVIDENCE_SAME_SOURCE',
        'As evidencias precisam vir de fontes diferentes.',
      );
    }
  }

  /**
   * Compara com o gabarito. O valor lido morre nesta funcao: so o booleano sai.
   */
  private matchesTruth(runId: string, assetId: string, vector: AttackVector): boolean {
    const row = this.handle.db
      .prepare(
        'SELECT patient_zero_asset_id AS pz, vector FROM run_scenarios WHERE run_id = ?',
      )
      .get(runId) as { pz: string; vector: AttackVector } | undefined;
    if (!row) {
      throw new HttpError(409, 'SCENARIO_MISSING', 'Cenario da rodada indisponivel.');
    }
    return row.pz === assetId && row.vector === vector;
  }
}
