/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Regressao das correcoes de consistencia apontadas pela simulacao 4x4:
 *  - rodada encerrada nao aceita diagnostico nem rascunho;
 *  - a sessao vira FINISHED quando a ultima rodada termina;
 *  - mudancas "silenciosas" do motor (revisao, status de evento) sao persistidas;
 *  - o SIEM so registra a criptografia de um host quando ela acontece.
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { advanceTime } from '../../../apps/api/src/engine/engine.js';
import { DEFAULT_CADENCE } from '../../../apps/api/src/engine/state.js';
import { RunRepository } from '../../../apps/api/src/modules/matches/run-repository.js';
import {
  advanceTo,
  assetInAlert,
  createHarness,
  startTwoTeamMatch,
  submitCorrectDiagnosis,
  type Harness,
  type StartedMatch,
} from '../harness.js';

const { firstAlertMs, alertIntervalMs, containmentWindowMs, erpAlertDelayMs, erpWindowMs } =
  DEFAULT_CADENCE;

/** Instante em que a equipe inerte perde o ERP (derrota). */
const LOST_ERP_AT =
  firstAlertMs + 8 * alertIntervalMs + containmentWindowMs + erpAlertDelayMs + erpWindowMs;

describe('consistencia do motor e da persistencia', () => {
  let h: Harness;
  let match: StartedMatch;

  const ctxA = () => ({
    runId: match.teamA.runId,
    matchId: match.matchId,
    actorId: match.teamA.players[0]!,
  });
  const runStatus = (runId: string): string =>
    (h.handle.db.prepare('SELECT status FROM match_teams WHERE id = ?').get(runId) as any).status;
  const matchStatus = (): string =>
    (h.handle.db.prepare('SELECT status FROM matches WHERE id = ?').get(match.matchId) as any).status;
  const score = (runId: string): number =>
    (h.handle.db.prepare('SELECT score FROM match_teams WHERE id = ?').get(runId) as any).score;
  const lastSeq = (runId: string): number =>
    (h.handle.db.prepare('SELECT last_sequence AS s FROM match_teams WHERE id = ?').get(runId) as any).s;

  beforeEach(async () => {
    h = await createHarness();
    match = startTwoTeamMatch(h);
  });
  afterEach(() => h.cleanup());

  // ------------------------------------------------------------------ rodada encerrada
  describe('rodada encerrada congela o diagnostico e o rascunho', () => {
    /** So a equipe A avanca ate perder o ERP; a B segue ativa e a sessao RUNNING. */
    function endTeamA(): void {
      h.setGameTime(match.matchId, LOST_ERP_AT);
      h.dispatcher.advanceRun(match.teamA.runId, match.matchId);
      expect(runStatus(match.teamA.runId)).toBe('LOST_ERP');
      expect(matchStatus()).toBe('RUNNING');
    }

    it('SUBMIT_DIAGNOSIS depois do fim e recusado, sem pontos nem eventos', () => {
      endTeamA();
      const scoreBefore = score(match.teamA.runId);
      const seqBefore = lastSeq(match.teamA.runId);
      const truth = h.handle.db
        .prepare('SELECT patient_zero_asset_id AS pz, vector FROM run_scenarios WHERE run_id = ?')
        .get(match.teamA.runId) as any;

      const envelope = {
        commandId: randomUUID(),
        type: 'SUBMIT_DIAGNOSIS' as const,
        payload: {
          patientZeroAssetId: truth.pz,
          vector: truth.vector,
          evidenceIds: [],
          justification: 'resposta certa, mas tarde demais',
        },
      };
      const receipt = h.dispatcher.dispatch(envelope, ctxA());
      expect(receipt).toMatchObject({ accepted: false, result: 'REJECTED_RUN_ENDED', pointsAwarded: 0 });
      expect(score(match.teamA.runId)).toBe(scoreBefore);
      expect(lastSeq(match.teamA.runId)).toBe(seqBefore);
      expect(
        (h.handle.db.prepare('SELECT COUNT(*) AS c FROM investigation_attempts WHERE run_id = ?').get(match.teamA.runId) as any).c,
      ).toBe(0);

      // O recibo e idempotente: o mesmo commandId devolve a mesma recusa.
      expect(h.dispatcher.dispatch(envelope, ctxA())).toEqual(receipt);
    });

    it('SAVE_INVESTIGATION_DRAFT depois do fim e recusado e nada e gravado', () => {
      endTeamA();
      const seqBefore = lastSeq(match.teamA.runId);
      const receipt = h.dispatcher.dispatch(
        {
          commandId: randomUUID(),
          type: 'SAVE_INVESTIGATION_DRAFT',
          payload: { draft: { nota: 'escrito depois do fim' } },
        },
        ctxA(),
      );
      expect(receipt).toMatchObject({ accepted: false, result: 'REJECTED_RUN_ENDED' });
      expect(lastSeq(match.teamA.runId)).toBe(seqBefore);
      expect(
        h.handle.db.prepare('SELECT draft_json FROM investigation_drafts WHERE run_id = ?').get(match.teamA.runId),
      ).toBeUndefined();
    });

    it('a outra equipe, ainda ativa, continua enviando diagnostico normalmente', () => {
      endTeamA();
      const receipt = submitCorrectDiagnosis(h, match, match.teamB.runId, match.teamB.players[0]!);
      expect(receipt.accepted).toBe(true);
      expect(receipt.result).toBe('DIAGNOSIS_CORRECT');
    });
  });

  // ------------------------------------------------------------------ fim da sessao
  describe('a sessao termina quando a ultima rodada termina', () => {
    it('com uma equipe ainda jogando, a sessao continua RUNNING', () => {
      h.setGameTime(match.matchId, LOST_ERP_AT);
      h.dispatcher.advanceRun(match.teamA.runId, match.matchId);
      expect(matchStatus()).toBe('RUNNING');
    });

    it('quando todas terminam a sessao vira FINISHED, o relogio para e os resultados abrem', async () => {
      advanceTo(h, match, LOST_ERP_AT);
      expect(runStatus(match.teamA.runId)).toBe('LOST_ERP');
      expect(runStatus(match.teamB.runId)).toBe('LOST_ERP');
      expect(matchStatus()).toBe('FINISHED');

      const row = h.handle.db
        .prepare('SELECT clock_anchor_utc AS anchor, active_elapsed_ms AS elapsed FROM matches WHERE id = ?')
        .get(match.matchId) as any;
      expect(row.anchor).toBeNull();
      // O tempo registrado e o do fim da ultima rodada (nao fica "atrasado").
      expect(Math.abs(row.elapsed - LOST_ERP_AT)).toBeLessThan(2_000);

      // Congelado: duas leituras separadas no tempo devolvem o mesmo valor.
      const first = h.clock.gameTimeMs(match.matchId);
      await new Promise((r) => setTimeout(r, 25));
      expect(h.clock.gameTimeMs(match.matchId)).toBe(first);

      // Apos FINISHED, comandos de jogo nao sao aceitos.
      expect(() =>
        h.dispatcher.dispatch(
          { commandId: randomUUID(), type: 'DISABLE_NIC', assetId: 'x', payload: {} },
          ctxA(),
        ),
      ).toThrow(/nao esta em execucao/i);
    });
  });

  // ------------------------------------------------------------------ persistencia
  describe('o que o motor usa e o que esta no banco', () => {
    it('ataque suprimido (host ja protegido) persiste a revisao e o status do evento', () => {
      // Plano sequencial: o 2o alvo e atacado sozinho, em 120 s — assim o ataque suprimido
      // e processado isoladamente (o caso "silencioso" que este teste existe para cobrir).
      match = startTwoTeamMatch(h, undefined, { maxAttackWaveSize: 1 });
      const runId = match.teamA.runId;
      const truth = h.handle.db
        .prepare('SELECT target_order_json AS t FROM run_scenarios WHERE run_id = ?')
        .get(runId) as any;
      const target: string = JSON.parse(truth.t)[1]; // 2o alvo: ataque planejado em 120 s

      // Protege o alvo antes do ataque.
      h.setGameTime(match.matchId, 10_000);
      const created = h.dispatcher.dispatch(
        {
          commandId: randomUUID(),
          type: 'CREATE_FILE',
          assetId: target,
          payload: { name: 'rafua' },
        },
        ctxA(),
      );
      expect(created.result).toBe('FILE_CREATED');

      // O tempo anda como no scheduler real: um prazo de cada vez.
      for (const t of [firstAlertMs, firstAlertMs + containmentWindowMs, firstAlertMs + alertIntervalMs, firstAlertMs + alertIntervalMs + 1_000]) {
        h.setGameTime(match.matchId, t);
        h.dispatcher.advanceRun(runId, match.matchId);
      }

      // 1) Nenhum evento vencido continua PENDING no banco.
      const gt = h.clock.gameTimeMs(match.matchId);
      const overdue = h.handle.db
        .prepare("SELECT COUNT(*) AS c FROM scheduled_events WHERE run_id = ? AND status = 'PENDING' AND due_game_ms <= ?")
        .get(runId, gt) as any;
      expect(overdue.c).toBe(0);

      // 2) Reidratar e avancar ao mesmo instante nao muda nada (banco == motor).
      const repo = new RunRepository(h.handle);
      const state = repo.loadState(runId);
      const again = advanceTime(state, gt);
      expect(again.events).toHaveLength(0);
      expect(again.state.assets.map((a) => a.revision)).toEqual(state.assets.map((a) => a.revision));

      // 3) O primeiro comando com a revisao que o jogador ve e aceito.
      const seen = h.snapshots.buildSnapshot(runId).assets.find((a) => a.assetId === target)!;
      const receipt = h.dispatcher.dispatch(
        {
          commandId: randomUUID(),
          type: 'CREATE_FILE',
          assetId: target,
          expectedAssetRevision: seen.revision,
          payload: { name: 'anotacoes' },
        },
        ctxA(),
      );
      expect(receipt.result).toBe('FILE_CREATED');
    });
  });

  // ------------------------------------------------------------------ SIEM
  describe('o SIEM so registra a criptografia quando ela acontece', () => {
    const renameLogs = (runId: string) =>
      h.handle.db
        .prepare(
          "SELECT asset_id, timestamp_utc, available_at_game_ms FROM simulated_logs WHERE run_id = ? AND event_type = 'MASS_FILE_RENAME' ORDER BY available_at_game_ms",
        )
        .all(runId) as { asset_id: string; timestamp_utc: string; available_at_game_ms: number }[];

    it('na largada nao ha nenhum registro de criptografia nem horario de ataque futuro', () => {
      expect(renameLogs(match.teamA.runId)).toHaveLength(0);
      expect(renameLogs(match.teamB.runId)).toHaveLength(0);
    });

    it('o registro nasce no instante exato da criptografia e so para o host criptografado', () => {
      // Plano sequencial: o 1o alerta e de um unico host (determinista).
      match = startTwoTeamMatch(h, undefined, { maxAttackWaveSize: 1 });
      const runId = match.teamA.runId;
      advanceTo(h, match, firstAlertMs);
      const attacked = assetInAlert(h, runId)!;
      expect(renameLogs(runId)).toHaveLength(0); // alerta nao e criptografia

      // Sem acao: criptografa no prazo.
      const encryptedAt = firstAlertMs + containmentWindowMs;
      advanceTo(h, match, encryptedAt);
      const logs = renameLogs(runId);
      expect(logs).toHaveLength(1);
      expect(logs[0]!.asset_id).toBe(attacked.assetId);
      expect(logs[0]!.available_at_game_ms).toBe(encryptedAt);
      expect(Date.parse(logs[0]!.timestamp_utc)).toBe(Date.UTC(2026, 2, 16, 11, 0, 0) + encryptedAt);

      // O 2o alerta e contido a tempo: nenhum registro novo de criptografia.
      advanceTo(h, match, firstAlertMs + alertIntervalMs);
      h.setGameTime(match.matchId, firstAlertMs + alertIntervalMs + 1_000);
      const second = assetInAlert(h, runId)!;
      h.dispatcher.dispatch(
        { commandId: randomUUID(), type: 'DISABLE_NIC', assetId: second.assetId, payload: {} },
        ctxA(),
      );
      advanceTo(h, match, firstAlertMs + alertIntervalMs + containmentWindowMs + 1_000);
      expect(renameLogs(runId)).toHaveLength(1);

      // O registro aparece na consulta do jogador somente a partir do horario.
      const visible = h.handle.db
        .prepare(
          "SELECT COUNT(*) AS c FROM simulated_logs WHERE run_id = ? AND event_type = 'MASS_FILE_RENAME' AND available_at_game_ms <= ?",
        );
      expect((visible.get(runId, encryptedAt - 1) as any).c).toBe(0);
      expect((visible.get(runId, encryptedAt) as any).c).toBe(1);
    });

    it('numa rajada, cada host criptografado ganha o seu registro no seu proprio instante (ms de diferenca)', () => {
      // Procura uma partida cuja 1a onda tenha pelo menos 2 ativos.
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const m = startTwoTeamMatch(h, undefined, { maxAttackWaveSize: 3 });
        const dues = (
          h.handle.db
            .prepare("SELECT due_game_ms AS due, asset_id AS asset FROM scheduled_events WHERE run_id = ? AND kind = 'ALERT_START' ORDER BY due_game_ms")
            .all(m.teamA.runId) as { due: number; asset: string }[]
        );
        const wave = dues.filter((d) => d.due - dues[0]!.due < 1_000);
        if (wave.length < 2) continue;

        // Sem nenhuma acao: toda a rajada e criptografada, cada um no proprio prazo.
        const last = wave[wave.length - 1]!.due + containmentWindowMs;
        h.setGameTime(m.matchId, last);
        h.dispatcher.advanceRun(m.teamA.runId, m.matchId);
        const logs = renameLogs(m.teamA.runId);
        expect(logs).toHaveLength(wave.length);
        expect(logs.map((l) => l.available_at_game_ms)).toEqual(
          wave.map((d) => d.due + containmentWindowMs),
        );
        expect(new Set(logs.map((l) => l.asset_id))).toEqual(new Set(wave.map((d) => d.asset)));
        return;
      }
      throw new Error('nenhuma partida sorteou uma 1a onda com mais de um ativo em 12 tentativas');
    });
  });
});
