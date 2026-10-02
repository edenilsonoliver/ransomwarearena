/**
 * Expiracao de contencoes ponta a ponta, com banco real: o agente malicioso
 * desfaz o firewall / bloqueio de NIC, a equipe e avisada em tempo real, a regra
 * de firewall some e o host volta a ser alvo. O marcador permanece intocado.
 */
import { randomUUID } from 'node:crypto';
import type { AnyDomainEvent } from '@acme/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CADENCE } from '../../../apps/api/src/engine/state.js';
import {
  advanceTo,
  assetInAlert,
  createHarness,
  hasMarker,
  startTwoTeamMatch,
  type Harness,
  type StartedMatch,
} from '../harness.js';

const { firstAlertMs, reattackDelayMs, containmentWindowMs } = DEFAULT_CADENCE;

describe('expiracao de contencao (integracao)', () => {
  let h: Harness;
  let match: StartedMatch;
  let received: AnyDomainEvent[];

  const ctx = () => ({
    runId: match.teamA.runId,
    matchId: match.matchId,
    actorId: match.teamA.players[0]!,
  });

  const snapshotAsset = (assetId: string) =>
    h.snapshots.buildSnapshot(match.teamA.runId).assets.find((a) => a.assetId === assetId)!;

  const firewallRules = (assetId: string): number =>
    (
      h.handle.db
        .prepare('SELECT COUNT(*) AS c FROM firewall_rules WHERE asset_id = ?')
        .get(assetId) as { c: number }
    ).c;

  const pendingExpiry = (assetId: string): number | undefined =>
    (
      h.handle.db
        .prepare(
          `SELECT due_game_ms FROM scheduled_events
            WHERE asset_id = ? AND kind = 'CONTAINMENT_EXPIRE' AND status = 'PENDING'`,
        )
        .get(assetId) as { due_game_ms: number } | undefined
    )?.due_game_ms;

  /** Leva o primeiro alvo a ALERT e o contem; devolve o ativo e o prazo sorteado. */
  function containFirstTarget(type: 'FIREWALL_BLOCK' | 'DISABLE_NIC') {
    advanceTo(h, match, firstAlertMs);
    h.setGameTime(match.matchId, firstAlertMs + 2000);
    const target = assetInAlert(h, match.teamA.runId)!;
    const receipt = h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type,
        assetId: target.assetId,
        payload: type === 'FIREWALL_BLOCK' ? { targetIp: target.ip } : ({} as Record<string, never>),
      },
      ctx(),
    );
    expect(receipt.result).toBe('CONTAINED');
    const dueMs = pendingExpiry(target.assetId);
    expect(dueMs).toBeDefined();
    return { target, dueMs: dueMs! };
  }

  beforeEach(async () => {
    h = await createHarness();
    match = startTwoTeamMatch(h);
    received = [];
    h.publisher.subscribe(match.teamA.runId, (e) => received.push(e));
  });

  afterEach(() => h.cleanup());

  it('firewall: a regra some, o host volta a CONNECTED e a equipe e avisada', () => {
    const { target, dueMs } = containFirstTarget('FIREWALL_BLOCK');
    expect(snapshotAsset(target.assetId).connectivity).toBe('ISOLATED_FW');
    expect(firewallRules(target.assetId)).toBe(1);

    advanceTo(h, match, dueMs);

    expect(snapshotAsset(target.assetId).connectivity).toBe('CONNECTED');
    expect(firewallRules(target.assetId)).toBe(0);
    expect(h.snapshots.buildSnapshot(match.teamA.runId).firewallRules).toHaveLength(0);

    const removed = received.filter((e) => e.type === 'ASSET_PROTECTION_REMOVED');
    expect(removed).toHaveLength(1);
    expect(removed[0]?.payload).toEqual({ assetId: target.assetId, method: 'FIREWALL' });

    // O aviso tambem fica no replay para quem reconecta.
    const replay = h.snapshots.replayEvents(match.teamA.runId, 0);
    expect(replay.some((e) => e.type === 'ASSET_PROTECTION_REMOVED')).toBe(true);
  });

  it('NIC: o aviso informa o metodo e a outra equipe nao recebe nada', () => {
    const otherTeam: AnyDomainEvent[] = [];
    h.publisher.subscribe(match.teamB.runId, (e) => otherTeam.push(e));

    const { target, dueMs } = containFirstTarget('DISABLE_NIC');
    advanceTo(h, match, dueMs);

    expect(snapshotAsset(target.assetId).connectivity).toBe('CONNECTED');
    expect(
      received.find((e) => e.type === 'ASSET_PROTECTION_REMOVED')?.payload,
    ).toEqual({ assetId: target.assetId, method: 'NIC' });
    expect(otherTeam.some((e) => e.type === 'ASSET_PROTECTION_REMOVED')).toBe(false);
  });

  it('o host e atacado de novo e pode ser recontido por firewall sem pontuar outra vez', () => {
    const { target, dueMs } = containFirstTarget('FIREWALL_BLOCK');
    const scoreBefore = h.repo.projectScore(match.teamA.runId);

    const reattackAt = dueMs + reattackDelayMs;
    advanceTo(h, match, reattackAt);
    expect(snapshotAsset(target.assetId).condition).toBe('ALERT');

    h.setGameTime(match.matchId, reattackAt + 1000);
    const again = h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'FIREWALL_BLOCK',
        assetId: target.assetId,
        payload: { targetIp: target.ip },
      },
      ctx(),
    );
    expect(again.result).toBe('CONTAINED');
    expect(again.pointsAwarded).toBe(0);
    expect(h.repo.projectScore(match.teamA.runId)).toBe(scoreBefore);
    // A regra de firewall foi registrada de novo (a anterior havia sido removida).
    expect(firewallRules(target.assetId)).toBe(1);
    // E o novo ciclo ganha a propria expiracao.
    expect(pendingExpiry(target.assetId)).toBeGreaterThan(reattackAt);
  });

  it('sem nova contencao, o host reatacado e criptografado', () => {
    const { target, dueMs } = containFirstTarget('FIREWALL_BLOCK');
    advanceTo(h, match, dueMs + reattackDelayMs + containmentWindowMs);
    expect(snapshotAsset(target.assetId).condition).toBe('ENCRYPTED');
  });

  it('o marcador RAFUA mantem a configuracao e nenhum aviso e emitido', () => {
    const { target, dueMs } = containFirstTarget('DISABLE_NIC');
    h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'CREATE_FILE',
        assetId: target.assetId,
        payload: { name: 'RAFUA' },
      },
      ctx(),
    );

    advanceTo(h, match, dueMs + reattackDelayMs + containmentWindowMs);

    const asset = snapshotAsset(target.assetId);
    expect(asset.connectivity).toBe('NIC_DISABLED');
    expect(asset.condition).toBe('NORMAL');
    expect(hasMarker(h, target.assetId)).toBe(true);
    expect(received.some((e) => e.type === 'ASSET_PROTECTION_REMOVED')).toBe(false);
  });
});
