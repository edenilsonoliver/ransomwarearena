/**
 * T089 — o gabarito de uma equipe FINALIZADA nao pode ser exposto antes do
 * encerramento GLOBAL da sessao (FR-015, FR-055; edge case do spec.md:
 * "Uma equipe termina sua rodada muito antes das demais").
 *
 * Os testes exercitam a camada de leitura real (`ResultsGate`, `ResultsService`)
 * contra o banco real, com a equipe A vencendo por protecao enquanto a equipe B
 * continua ACTIVE.
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FORBIDDEN_PLAYER_FIELDS } from '@acme/contracts';
import { DEFAULT_CADENCE } from '../../../apps/api/src/engine/state.js';
import { ResultsGate } from '../../../apps/api/src/modules/results/results-gate.js';
import { ResultsService } from '../../../apps/api/src/modules/results/results-service.js';
import { HistoryService } from '../../../apps/api/src/modules/results/history-service.js';
import { PROTECTION_MARKER_V1 } from '../../../apps/api/src/scenarios/private-scenario.js';
import {
  advanceTo,
  createHarness,
  startTwoTeamMatch,
  submitCorrectDiagnosis,
  type Harness,
  type StartedMatch,
} from '../harness.js';

/**
 * Leva a run indicada a WON_PROTECTION: marcador nos 11 ativos + diagnostico
 * correto (+500 de protecao, +500 de diagnostico).
 */
function winByProtection(h: Harness, match: StartedMatch, side: 'teamA' | 'teamB'): void {
  const runId = match[side].runId;
  const actorId = match[side].players[0]!;
  const business = h.snapshots
    .buildSnapshot(runId)
    .assets.filter((a) => a.role === 'BUSINESS_PC' || a.role === 'ERP');
  for (const asset of business) {
    h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'CREATE_FILE',
        assetId: asset.assetId,
        payload: { name: PROTECTION_MARKER_V1 },
      },
      { runId, matchId: match.matchId, actorId },
    );
  }
  submitCorrectDiagnosis(h, match, runId, actorId);
}

describe('T089 nenhum gabarito antes do encerramento global', () => {
  let h: Harness;
  let match: StartedMatch;
  let gate: ResultsGate;
  let results: ResultsService;

  beforeEach(async () => {
    h = await createHarness();
    match = startTwoTeamMatch(h);
    gate = new ResultsGate(h.handle);
    results = new ResultsService(h.handle);
    h.setGameTime(match.matchId, 5_000);
  });

  afterEach(() => h.cleanup());

  describe('portao fechado: uma equipe terminou, a outra ainda joga', () => {
    beforeEach(() => {
      winByProtection(h, match, 'teamA');
    });

    it('a equipe A esta terminada mas a equipe B ainda esta ACTIVE', () => {
      const statuses = h.handle.db
        .prepare('SELECT id, status FROM match_teams WHERE match_id = ?')
        .all(match.matchId) as { id: string; status: string }[];
      const a = statuses.find((s) => s.id === match.teamA.runId);
      const b = statuses.find((s) => s.id === match.teamB.runId);
      expect(a?.status).toBe('WON_PROTECTION');
      expect(b?.status).toBe('ACTIVE');
    });

    it('o portao permanece FECHADO mesmo com uma equipe ja finalizada', () => {
      const decision = gate.evaluate(match.matchId);
      expect(decision.published).toBe(false);
      expect(decision.reason).toBe('RUNS_STILL_ACTIVE');
      expect(decision.pendingRunCount).toBe(1);
    });

    it('o servico de resultados RECUSA montar o debriefing com o portao fechado', () => {
      expect(() => results.buildResults(match.matchId, match.teamA.runId)).toThrowError(
        /RESULTS_NOT_PUBLISHED|indisponiv/i,
      );
    });

    it('o portao nao aceita sinalizacao do cliente para abrir', () => {
      // Nao existe parametro/override: a decisao depende unicamente do estado
      // persistido em `match_teams`/`matches` lido no servidor.
      const decision = gate.evaluate(match.matchId);
      expect(decision.published).toBe(false);
      // Mesmo se o cliente "soubesse" o runId proprio, o portao nao muda.
      expect(gate.evaluate(match.matchId).published).toBe(false);
    });

    it('o gabarito da equipe A nao aparece em nenhuma projecao publica disponivel', () => {
      const truthRow = h.handle.db
        .prepare('SELECT patient_zero_asset_id AS pz, vector, seed FROM run_scenarios WHERE run_id = ?')
        .get(match.teamA.runId) as { pz: string; vector: string; seed: string };

      // A unica leitura permitida com o portao fechado e o placar.
      const board = results.buildLeaderboard(match.matchId);
      const serialized = JSON.stringify(board);
      expect(serialized).not.toContain(truthRow.pz);
      expect(serialized).not.toContain(truthRow.seed);
      expect(serialized).not.toContain(PROTECTION_MARKER_V1);
      for (const field of FORBIDDEN_PLAYER_FIELDS) {
        expect(serialized).not.toContain(`"${field}"`);
      }
    });

    it('o placar mostra nome, pontos e estado geral — e nada mais (FR-055)', () => {
      const board = results.buildLeaderboard(match.matchId);
      expect(board.allRunsFinished).toBe(false);
      expect(board.resultsPublished).toBe(false);
      expect(board.rows).toHaveLength(2);
      for (const row of board.rows) {
        expect(Object.keys(row).sort()).toEqual(
          ['lostAssetsCount', 'runId', 'score', 'status', 'teamName'].sort(),
        );
      }
      // O placar nao carrega classificacao final nem desempate: isso e do
      // resultado definitivo, publicado apenas apos o encerramento global.
      expect(board).not.toHaveProperty('ranking');
      expect(board).not.toHaveProperty('debriefing');
    });

    it('a equipe A nao obtem o debriefing da PROPRIA rodada antes do fim global', () => {
      // Edge case explicito do spec.md: terminar antes nao antecipa o gabarito.
      expect(() => results.buildResults(match.matchId, match.teamA.runId)).toThrow();
    });
  });

  describe('portao aberto: todas as equipes terminaram', () => {
    beforeEach(() => {
      winByProtection(h, match, 'teamA');
      winByProtection(h, match, 'teamB');
    });

    it('o portao ABRE quando nenhuma run continua ACTIVE', () => {
      const decision = gate.evaluate(match.matchId);
      expect(decision.published).toBe(true);
      expect(decision.reason).toBe('ALL_RUNS_TERMINAL');
      expect(decision.pendingRunCount).toBe(0);
    });

    it('cada equipe recebe o debriefing da PROPRIA rodada, com gabarito', () => {
      const view = results.buildResults(match.matchId, match.teamA.runId);
      expect(view.debriefing).not.toBeNull();
      expect(view.debriefing?.runId).toBe(match.teamA.runId);
      const truth = h.handle.db
        .prepare('SELECT patient_zero_asset_id AS pz, vector FROM run_scenarios WHERE run_id = ?')
        .get(match.teamA.runId) as { pz: string; vector: string };
      expect(view.debriefing?.patientZero.assetId).toBe(truth.pz);
      expect(view.debriefing?.vector).toBe(truth.vector);
      expect(view.debriefing?.protectionMarker).toBe(PROTECTION_MARKER_V1);
    });

    it('o debriefing de uma equipe NUNCA inclui o gabarito de outra (FR-017)', () => {
      const viewA = results.buildResults(match.matchId, match.teamA.runId);
      const truthB = h.handle.db
        .prepare('SELECT patient_zero_asset_id AS pz, seed FROM run_scenarios WHERE run_id = ?')
        .get(match.teamB.runId) as { pz: string; seed: string };

      const serialized = JSON.stringify(viewA);
      expect(serialized).not.toContain(truthB.pz);
      expect(serialized).not.toContain(truthB.seed);
      // A classificacao final cita a equipe B, mas apenas com dados de placar.
      const rowB = viewA.ranking.find((r) => r.runId === match.teamB.runId);
      expect(rowB).toBeDefined();
      expect(Object.keys(rowB!).sort()).toEqual(
        [
          'runId',
          'teamName',
          'score',
          'status',
          'encryptedBusinessAssets',
          'endedAtGameMs',
          'position',
          'sharedPosition',
          'tiebreakApplied',
        ].sort(),
      );
    });

    it('a seed bruta nunca sai, mesmo no debriefing pos-encerramento', () => {
      const view = results.buildResults(match.matchId, match.teamA.runId);
      const seed = (
        h.handle.db
          .prepare('SELECT seed FROM run_scenarios WHERE run_id = ?')
          .get(match.teamA.runId) as { seed: string }
      ).seed;
      const serialized = JSON.stringify(view);
      expect(serialized).not.toContain(seed);
      expect(serialized).not.toContain('"seed"');
      expect(serialized).not.toContain('"targetOrder"');
      expect(serialized).not.toContain('"truth"');
    });

    it('um runId de fora da sessao e recusado', () => {
      expect(() => results.buildResults(match.matchId, randomUUID())).toThrowError(
        /NOT_FOUND|indisponiv/i,
      );
    });

    it('sem runId (visao de facilitador) vem a classificacao sem debriefing de equipe', () => {
      const view = results.buildResults(match.matchId, null);
      expect(view.ranking).toHaveLength(2);
      expect(view.debriefing).toBeNull();
    });

    it('a composicao da pontuacao do debriefing bate com a pontuacao final', () => {
      const view = results.buildResults(match.matchId, match.teamA.runId);
      const total = view.debriefing!.scoreBreakdown.reduce((acc, row) => acc + row.points, 0);
      expect(total).toBe(view.debriefing!.finalScore);
      expect(view.debriefing!.scoreBreakdown.some((r) => r.kind === 'PROTECTION_WIN')).toBe(true);
    });

    it('a linha do tempo traz o desfecho do ERP e os arquivos de protecao criados', () => {
      const view = results.buildResults(match.matchId, match.teamA.runId);
      const d = view.debriefing!;
      expect(d.outcome).toBe('WON_PROTECTION');
      expect(d.erpOutcome).toBe('SURVIVED');
      expect(d.protectionFilesCreated.length).toBeGreaterThan(0);
      expect(d.lostAssets).toEqual([]);
      expect(Array.isArray(d.containments)).toBe(true);
      expect(Array.isArray(d.evidence)).toBe(true);
    });
  });

  describe('portao aberto pelo tempo comum expirado', () => {
    it('o portao abre quando o tempo comum da sessao expira (FR-015)', () => {
      // Nenhuma equipe agiu; o relogio passa do fim da rodada. Sem contencao, o
      // ERP e criptografado antes do prazo final, de modo que o motor encerra as
      // duas runs em LOST_ERP (a derrota tem precedencia sobre o TIMEOUT).
      advanceTo(h, match, DEFAULT_CADENCE.roundDurationMs + 1_000);
      const decision = gate.evaluate(match.matchId);
      expect(decision.published).toBe(true);
      const statuses = (
        h.handle.db
          .prepare('SELECT status FROM match_teams WHERE match_id = ?')
          .all(match.matchId) as { status: string }[]
      ).map((r) => r.status);
      expect(statuses.every((s) => s === 'LOST_ERP' || s === 'TIMEOUT')).toBe(true);
      expect(statuses.every((s) => s !== 'ACTIVE')).toBe(true);
    });

    it('com o tempo comum expirado o debriefing fica disponivel as duas equipes', () => {
      advanceTo(h, match, DEFAULT_CADENCE.roundDurationMs + 1_000);
      for (const side of ['teamA', 'teamB'] as const) {
        const view = results.buildResults(match.matchId, match[side].runId);
        expect(view.debriefing?.runId).toBe(match[side].runId);
        expect(view.debriefing?.erpOutcome).toBe('ENCRYPTED');
      }
    });

    it('sessao CANCELLED nao publica resultados competitivos (FR-009)', () => {
      h.lifecycle.cancel(match.matchId, match.facilitatorId, 'teste');
      const decision = gate.evaluate(match.matchId);
      expect(decision.published).toBe(false);
      expect(decision.reason).toBe('MATCH_CANCELLED');
    });
  });

  describe('historico por equipe/sessao (T094, FR-056)', () => {
    it('lista melhores pontuacoes por sessao sem somar rodadas distintas', () => {
      winByProtection(h, match, 'teamA');
      winByProtection(h, match, 'teamB');
      const history = new HistoryService(h.handle);
      const rows = history.forTeam(match.teamA.teamId);
      expect(rows).toHaveLength(1);
      const row = rows[0]!;
      expect(row.matchId).toBe(match.matchId);
      expect(row.bestScore).toBe(1000);
      expect(row.scenarioVersion).toBe('v1');
      expect(row.difficulty.roundDurationMs).toBe(DEFAULT_CADENCE.roundDurationMs);
      // Nao existe campo de total agregado entre sessoes.
      expect(history).not.toHaveProperty('totalScore');
      expect(row).not.toHaveProperty('cumulativeScore');
    });

    it('o historico nao carrega gabarito de nenhuma rodada', () => {
      winByProtection(h, match, 'teamA');
      winByProtection(h, match, 'teamB');
      const history = new HistoryService(h.handle);
      const serialized = JSON.stringify(history.forTeam(match.teamA.teamId));
      expect(serialized).not.toContain(PROTECTION_MARKER_V1);
      for (const field of FORBIDDEN_PLAYER_FIELDS) {
        expect(serialized).not.toContain(`"${field}"`);
      }
    });

    it('o historico de uma sessao ainda em andamento nao expoe resultado final', () => {
      const history = new HistoryService(h.handle);
      const rows = history.forMatch(match.matchId);
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.resultsPublished === false)).toBe(true);
    });
  });
});
