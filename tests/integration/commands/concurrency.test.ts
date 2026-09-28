/**
 * T042 — concorrencia entre jogadores da mesma equipe (FR-064, SC-004).
 * Quickstart cenario 7: apenas o primeiro comando confirmado produz efeito e
 * pontuacao; o segundo recebe o estado atualizado sem pontos adicionais.
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CADENCE } from '../../../apps/api/src/engine/state.js';
import {
  advanceTo,
  assetInAlert,
  createHarness,
  startTwoTeamMatch,
  type Harness,
  type StartedMatch,
} from '../harness.js';

const FIRST_ALERT = DEFAULT_CADENCE.firstAlertMs;

describe('T042 concorrencia no mesmo ativo', () => {
  let h: Harness;
  let match: StartedMatch;

  beforeEach(async () => {
    h = await createHarness();
    match = startTwoTeamMatch(h);
    advanceTo(h, match, FIRST_ALERT);
    h.setGameTime(match.matchId, FIRST_ALERT + 2000);
  });

  afterEach(() => h.cleanup());

  it('FIREWALL_BLOCK e DISABLE_NIC simultaneos: so o primeiro vale', () => {
    const target = assetInAlert(h, match.teamA.runId)!;
    const [p1, p2] = match.teamA.players as [string, string];

    const first = h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'FIREWALL_BLOCK',
        assetId: target.assetId,
        payload: { targetIp: target.ip },
      },
      { runId: match.teamA.runId, matchId: match.matchId, actorId: p1 },
    );

    const second = h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'DISABLE_NIC',
        assetId: target.assetId,
        payload: {} as Record<string, never>,
      },
      { runId: match.teamA.runId, matchId: match.matchId, actorId: p2 },
    );

    expect(first.result).toBe('CONTAINED');
    expect(first.pointsAwarded).toBe(10);
    // O ativo ja saiu de ALERT: a segunda acao nao pontua nem altera o estado.
    expect(second.pointsAwarded).toBe(0);
    expect(second.result).toBe('REJECTED_OUT_OF_WINDOW');

    // Exatamente UMA contencao e UMA pontuacao registradas.
    const events = h.handle.db
      .prepare(
        `SELECT COUNT(*) AS c FROM score_events
          WHERE run_id = ? AND kind IN ('FIREWALL_CONTAINMENT','NIC_CONTAINMENT')`,
      )
      .get(match.teamA.runId) as { c: number };
    expect(events.c).toBe(1);
    expect(h.repo.projectScore(match.teamA.runId)).toBe(10);

    const asset = h.snapshots
      .buildSnapshot(match.teamA.runId)
      .assets.find((a) => a.assetId === target.assetId);
    expect(asset?.connectivity).toBe('ISOLATED_FW');
  });

  it('dois FIREWALL_BLOCK no mesmo ativo pontuam uma unica vez', () => {
    const target = assetInAlert(h, match.teamA.runId)!;
    const [p1, p2] = match.teamA.players as [string, string];

    const a = h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'FIREWALL_BLOCK',
        assetId: target.assetId,
        payload: { targetIp: target.ip },
      },
      { runId: match.teamA.runId, matchId: match.matchId, actorId: p1 },
    );
    const b = h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'FIREWALL_BLOCK',
        assetId: target.assetId,
        payload: { targetIp: target.ip },
      },
      { runId: match.teamA.runId, matchId: match.matchId, actorId: p2 },
    );

    expect(a.pointsAwarded + b.pointsAwarded).toBe(10);
    expect(h.repo.projectScore(match.teamA.runId)).toBe(10);
    // Uma unica regra de firewall por host (FR-036).
    const rules = h.handle.db
      .prepare('SELECT COUNT(*) AS c FROM firewall_rules WHERE asset_id = ?')
      .get(target.assetId) as { c: number };
    expect(rules.c).toBe(1);
  });

  it('a revisao do ativo avanca e invalida o comando concorrente desatualizado', () => {
    const target = assetInAlert(h, match.teamA.runId)!;
    const staleRevision = target.revision;
    const [p1, p2] = match.teamA.players as [string, string];

    h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'FIREWALL_BLOCK',
        assetId: target.assetId,
        expectedAssetRevision: staleRevision,
        payload: { targetIp: target.ip },
      },
      { runId: match.teamA.runId, matchId: match.matchId, actorId: p1 },
    );

    const stale = h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'DISABLE_NIC',
        assetId: target.assetId,
        expectedAssetRevision: staleRevision,
        payload: {} as Record<string, never>,
      },
      { runId: match.teamA.runId, matchId: match.matchId, actorId: p2 },
    );
    expect(stale.result).toBe('REJECTED_STALE_REVISION');
    expect(stale.pointsAwarded).toBe(0);
  });

  it('acoes concorrentes em ativos DIFERENTES nao se bloqueiam', () => {
    const target = assetInAlert(h, match.teamA.runId)!;
    const other = h.snapshots
      .buildSnapshot(match.teamA.runId)
      .assets.find((a) => a.role === 'BUSINESS_PC' && a.assetId !== target.assetId)!;
    const [p1, p2] = match.teamA.players as [string, string];

    const contain = h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'FIREWALL_BLOCK',
        assetId: target.assetId,
        expectedAssetRevision: target.revision,
        payload: { targetIp: target.ip },
      },
      { runId: match.teamA.runId, matchId: match.matchId, actorId: p1 },
    );
    expect(contain.result).toBe('CONTAINED');

    // Revisao antiga de OUTRO ativo continua valida (regra 4 do envelope).
    const file = h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'CREATE_FILE',
        assetId: other.assetId,
        expectedAssetRevision: other.revision,
        payload: { name: 'rafua' },
      },
      { runId: match.teamA.runId, matchId: match.matchId, actorId: p2 },
    );
    expect(file.result).toBe('FILE_CREATED');
  });
});
