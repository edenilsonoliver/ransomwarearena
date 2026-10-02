/**
 * Cenarios de `quickstart.md` validados no stack real (banco + motor + eventos).
 *
 * Cenario 2 — conter por firewall
 * Cenario 3 — perder um ativo por inacao
 * Cenario 4 — vitoria por protecao
 * Cenario 5 — derrota por ERP
 * Cenario 7 — concorrencia (coberto tambem em commands/concurrency.test.ts)
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AnyDomainEvent } from '@acme/contracts';
import { DEFAULT_CADENCE } from '../../../apps/api/src/engine/state.js';
import { PROTECTION_MARKER_V1 } from '../../../apps/api/src/scenarios/private-scenario.js';
import {
  advanceTo,
  assetInAlert,
  createHarness,
  hasMarker,
  startTwoTeamMatch,
  submitCorrectDiagnosis,
  type Harness,
  type StartedMatch,
} from '../harness.js';

const { firstAlertMs, alertIntervalMs, containmentWindowMs, erpAlertDelayMs, erpWindowMs } =
  DEFAULT_CADENCE;

/** Instante em que o n-esimo alerta (1-based) expira sem contencao (plano sequencial). */
const encryptionTimeOf = (n: number): number =>
  firstAlertMs + (n - 1) * alertIntervalMs + containmentWindowMs;

/**
 * Instante em que o ULTIMO PC planejado de uma run expira sem contencao. O plano
 * agrupa ataques em ondas sorteadas pela seed da equipe, entao esse horario vem da
 * agenda real da run, nao de uma conta fixa.
 */
const lastPlannedEncryption = (h: Harness, runId: string): number =>
  ((
    h.handle.db
      .prepare("SELECT MAX(due_game_ms) AS due FROM scheduled_events WHERE run_id = ? AND kind = 'ALERT_START'")
      .get(runId) as { due: number }
  ).due) + containmentWindowMs;

describe('quickstart: cenarios de ponta a ponta', () => {
  let h: Harness;
  let match: StartedMatch;
  const received: AnyDomainEvent[] = [];

  beforeEach(async () => {
    h = await createHarness();
    match = startTwoTeamMatch(h);
    received.length = 0;
  });

  afterEach(() => h.cleanup());

  const ctxA = () => ({
    runId: match.teamA.runId,
    matchId: match.matchId,
    actorId: match.teamA.players[0]!,
  });

  it('cenario 2: contencao por firewall concede 10 pontos e isola o host', () => {
    // Assina o canal da equipe para conferir a difusao pos-commit.
    h.publisher.subscribe(match.teamA.runId, (e) => received.push(e));

    advanceTo(h, match, firstAlertMs);
    const target = assetInAlert(h, match.teamA.runId)!;
    expect(received.some((e) => e.type === 'ASSET_ALERT_STARTED')).toBe(true);

    h.setGameTime(match.matchId, firstAlertMs + 3000);
    const receipt = h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'FIREWALL_BLOCK',
        assetId: target.assetId,
        payload: { targetIp: target.ip },
      },
      ctxA(),
    );

    expect(receipt).toMatchObject({ accepted: true, result: 'CONTAINED', pointsAwarded: 10 });

    const asset = h.snapshots
      .buildSnapshot(match.teamA.runId)
      .assets.find((a) => a.assetId === target.assetId);
    expect(asset?.connectivity).toBe('ISOLATED_FW');
    expect(asset?.condition).toBe('NORMAL');

    // O evento ASSET_ISOLATED foi difundido a equipe apos o commit.
    const isolated = received.find((e) => e.type === 'ASSET_ISOLATED');
    expect(isolated?.payload).toMatchObject({ method: 'FIREWALL', pointsAwarded: 10 });

    // Uma regra de firewall registrada para o host.
    expect(h.snapshots.buildSnapshot(match.teamA.runId).firewallRules).toHaveLength(1);
  });

  it('cenario 3: alerta expirado sem acao criptografa o ativo e bloqueia os arquivos', () => {
    h.publisher.subscribe(match.teamA.runId, (e) => received.push(e));

    advanceTo(h, match, firstAlertMs);
    const target = assetInAlert(h, match.teamA.runId)!;

    advanceTo(h, match, encryptionTimeOf(1));
    const asset = h.snapshots
      .buildSnapshot(match.teamA.runId)
      .assets.find((a) => a.assetId === target.assetId);
    expect(asset?.condition).toBe('ENCRYPTED');
    expect(received.some((e) => e.type === 'ASSET_ENCRYPTED')).toBe(true);

    // O explorador de arquivos deixa de ser utilizavel (FR-041).
    expect(h.snapshots.listFiles(match.teamA.runId, target.assetId)).toBeNull();
  });

  it('cenario 4: proteger tudo e marco (+500); diagnostico correto fecha a vitoria e cancela eventos futuros', () => {
    h.publisher.subscribe(match.teamA.runId, (e) => received.push(e));
    h.setGameTime(match.matchId, 5000);

    const snapshot = h.snapshots.buildSnapshot(match.teamA.runId);
    const business = snapshot.assets.filter(
      (a) => a.role === 'BUSINESS_PC' || a.role === 'ERP',
    );
    expect(business).toHaveLength(11); // 10 PCs + ERP

    for (const asset of business) {
      h.dispatcher.dispatch(
        {
          commandId: randomUUID(),
          type: 'CREATE_FILE',
          assetId: asset.assetId,
          payload: { name: PROTECTION_MARKER_V1.toUpperCase() },
        },
        ctxA(),
      );
    }

    // Proteger tudo e um marco: +500 e aviso, mas a rodada CONTINUA.
    const protectedSnap = h.snapshots.buildSnapshot(match.teamA.runId);
    expect(protectedSnap.status).toBe('ACTIVE');
    expect(protectedSnap.score).toBe(500);
    expect(received.filter((e) => e.type === 'ASSETS_PROTECTED')).toHaveLength(1);
    expect(received.find((e) => e.type === 'RUN_ENDED')).toBeUndefined();

    // O diagnostico correto fecha a vitoria.
    submitCorrectDiagnosis(h, match, match.teamA.runId, match.teamA.players[0]!);

    const final = h.snapshots.buildSnapshot(match.teamA.runId);
    expect(final.status).toBe('WON_PROTECTION');
    expect(final.score).toBe(1000);

    const ended = received.find((e) => e.type === 'RUN_ENDED');
    expect(ended?.payload).toMatchObject({ status: 'WON_PROTECTION', lostAssetsCount: 0 });

    // Nenhum alerta novo depois da vitoria.
    received.length = 0;
    advanceTo(h, match, firstAlertMs + alertIntervalMs);
    expect(received.filter((e) => e.type === 'ASSET_ALERT_STARTED')).toHaveLength(0);

    // Os terminais de TI nunca receberam o marcador.
    const it = final.assets.filter(
      (a) => a.role === 'SECURITY_CONSOLE' || a.role === 'SIEM_CONSOLE',
    );
    expect(it).toHaveLength(2);
    expect(it.every((a) => !hasMarker(h, a.assetId))).toBe(true);

    // O placar reflete a pontuacao sem expor gabarito.
    expect(h.repo.projectScore(match.teamA.runId)).toBe(1000);
  });

  it('cenario 5: perder os 9 PCs leva ao alerta final do ERP e a derrota', () => {
    h.publisher.subscribe(match.teamA.runId, (e) => received.push(e));

    // Inacao total na equipe A: os 9 PCs vulneraveis sao criptografados.
    // Somente a run de A avanca, para isolar o desfecho de B.
    const advanceA = (t: number): void => {
      h.setGameTime(match.matchId, t);
      h.dispatcher.advanceRun(match.teamA.runId, match.matchId);
    };

    advanceA(lastPlannedEncryption(h, match.teamA.runId));
    const afterPcs = h.snapshots.buildSnapshot(match.teamA.runId);
    expect(afterPcs.assets.filter((a) => a.condition === 'ENCRYPTED')).toHaveLength(9);
    // O paciente zero segue intacto.
    expect(
      afterPcs.assets.filter((a) => a.role === 'BUSINESS_PC' && hasMarker(h, a.assetId)),
    ).toHaveLength(1);

    // O ERP entra em alerta final.
    advanceA(lastPlannedEncryption(h, match.teamA.runId) + erpAlertDelayMs);
    const erpAlert = h.snapshots
      .buildSnapshot(match.teamA.runId)
      .assets.find((a) => a.role === 'ERP');
    expect(erpAlert?.condition).toBe('ALERT');

    // Sem contencao em 10s: derrota. Apenas a run da equipe A e avancada aqui,
    // para demonstrar que o desfecho de uma equipe nao depende da outra.
    h.setGameTime(match.matchId, lastPlannedEncryption(h, match.teamA.runId) + erpAlertDelayMs + erpWindowMs);
    h.dispatcher.advanceRun(match.teamA.runId, match.matchId);

    const final = h.snapshots.buildSnapshot(match.teamA.runId);
    expect(final.status).toBe('LOST_ERP');
    const ended = received.find((e) => e.type === 'RUN_ENDED');
    expect(ended?.payload).toMatchObject({ status: 'LOST_ERP' });

    // A equipe B nao foi afetada pelo encerramento da equipe A (FR-014).
    const b = h.handle.db
      .prepare('SELECT status FROM match_teams WHERE id = ?')
      .get(match.teamB.runId) as { status: string };
    expect(b.status).toBe('ACTIVE');
  });

  it('o ERP salvo por isolamento mantem a rodada em andamento', () => {
    advanceTo(h, match, lastPlannedEncryption(h, match.teamA.runId) + erpAlertDelayMs);
    const erp = h.snapshots
      .buildSnapshot(match.teamA.runId)
      .assets.find((a) => a.role === 'ERP')!;
    expect(erp.condition).toBe('ALERT');

    h.setGameTime(match.matchId, lastPlannedEncryption(h, match.teamA.runId) + erpAlertDelayMs + 2000);
    const receipt = h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'FIREWALL_BLOCK',
        assetId: erp.assetId,
        payload: { targetIp: erp.ip },
      },
      ctxA(),
    );
    expect(receipt).toMatchObject({ result: 'CONTAINED', pointsAwarded: 10 });

    const final = h.snapshots.buildSnapshot(match.teamA.runId);
    expect(final.status).toBe('ACTIVE');
    expect(final.score).toBe(10);
  });

  it('a pontuacao e recomputavel a partir de score_events apos "reinicio"', () => {
    advanceTo(h, match, firstAlertMs);
    const target = assetInAlert(h, match.teamA.runId)!;
    h.setGameTime(match.matchId, firstAlertMs + 1000);
    h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'DISABLE_NIC',
        assetId: target.assetId,
        payload: {} as Record<string, never>,
      },
      ctxA(),
    );

    // Corrompe a projecao e reprojeta a partir da fonte contabil (SC-010).
    h.handle.db.prepare('UPDATE match_teams SET score = 9999 WHERE id = ?').run(match.teamA.runId);
    expect(h.repo.projectScore(match.teamA.runId)).toBe(5);
  });
});
