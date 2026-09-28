/**
 * T043 — isolamento entre equipes e rodadas (FR-017, FR-069, FR-070, SC-007).
 *
 * Nenhuma consulta cruza `run_id` diferente; nenhum snapshot ou evento publico
 * carrega gabarito (paciente zero, vetor, seed, fila futura).
 */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FORBIDDEN_PLAYER_FIELDS } from '@acme/contracts';
import { DEFAULT_CADENCE } from '../../../apps/api/src/engine/state.js';
import { AuthGuard } from '../../../apps/api/src/modules/identity/auth-middleware.js';
import { SessionService } from '../../../apps/api/src/modules/identity/session-service.js';
import {
  advanceTo,
  assetInAlert,
  createHarness,
  startTwoTeamMatch,
  type Harness,
  type StartedMatch,
} from '../harness.js';

const FIRST_ALERT = DEFAULT_CADENCE.firstAlertMs;

describe('T043 isolamento entre equipes e rodadas', () => {
  let h: Harness;
  let match: StartedMatch;
  let guard: AuthGuard;

  beforeEach(async () => {
    h = await createHarness();
    match = startTwoTeamMatch(h);
    guard = new AuthGuard(h.handle, new SessionService(h.handle));
  });

  afterEach(() => h.cleanup());

  it('cada equipe recebe assetIds proprios — nenhum compartilhado', () => {
    const a = h.snapshots.buildSnapshot(match.teamA.runId);
    const b = h.snapshots.buildSnapshot(match.teamB.runId);

    expect(a.assets).toHaveLength(13);
    expect(b.assets).toHaveLength(13);

    const idsA = new Set(a.assets.map((x) => x.assetId));
    for (const asset of b.assets) {
      expect(idsA.has(asset.assetId), 'assetId nunca e compartilhado entre runs').toBe(false);
    }
    // O mesmo inventory_code existe nas duas runs (topologia identica).
    expect(new Set(a.assets.map((x) => x.inventoryCode))).toEqual(
      new Set(b.assets.map((x) => x.inventoryCode)),
    );
  });

  it('um jogador da equipe B nao e autorizado na run da equipe A', () => {
    const playerB = match.teamB.players[0]!;
    const userB = {
      userId: playerB,
      displayName: 'jogadorB1',
      role: 'PLAYER' as const,
      mustChangePassword: false,
      active: true,
    };
    // 404 (nao 403) para nao confirmar a existencia do recurso de outra equipe.
    expect(() => guard.authorizeRun(userB, match.teamA.runId)).toThrowError(/NOT_FOUND|indisponivel/i);
    // Na propria run, e autorizado.
    expect(guard.authorizeRun(userB, match.teamB.runId).runId).toBe(match.teamB.runId);
  });

  it('um comando com assetId de outra equipe e rejeitado', () => {
    advanceTo(h, match, FIRST_ALERT);
    const targetB = assetInAlert(h, match.teamB.runId);
    expect(targetB).toBeDefined();
    h.setGameTime(match.matchId, FIRST_ALERT + 1000);

    // Jogador da equipe A tentando agir sobre um ativo da equipe B.
    const out = h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'FIREWALL_BLOCK',
        assetId: targetB!.assetId,
        payload: { targetIp: targetB!.ip },
      },
      {
        runId: match.teamA.runId,
        matchId: match.matchId,
        actorId: match.teamA.players[0]!,
      },
    );
    expect(out.result).toBe('REJECTED_WRONG_TEAM');
    expect(out.pointsAwarded).toBe(0);
    expect(h.repo.projectScore(match.teamA.runId)).toBe(0);
    expect(h.repo.projectScore(match.teamB.runId)).toBe(0);
  });

  it('o snapshot publico nao contem nenhum campo de gabarito', () => {
    const snapshot = h.snapshots.buildSnapshot(match.teamA.runId);
    const serialized = JSON.stringify(snapshot);
    for (const forbidden of FORBIDDEN_PLAYER_FIELDS) {
      expect(serialized, `campo proibido ${forbidden} vazou no snapshot`).not.toContain(
        `"${forbidden}"`,
      );
    }
    // O paciente zero real existe no banco, mas nao e identificavel no snapshot.
    const scenario = h.handle.db
      .prepare('SELECT patient_zero_asset_id AS pz, vector, seed FROM run_scenarios WHERE run_id = ?')
      .get(match.teamA.runId) as { pz: string; vector: string; seed: string };
    expect(serialized).not.toContain(scenario.seed);
    expect(serialized).not.toContain(scenario.vector);
  });

  it('eventos de dominio publicados nao contem a fila futura de eventos', () => {
    advanceTo(h, match, FIRST_ALERT);
    const rows = h.handle.db
      .prepare('SELECT type, public_payload_json FROM domain_events WHERE run_id = ?')
      .all(match.teamA.runId) as { type: string; public_payload_json: string }[];
    expect(rows.length).toBeGreaterThan(0);

    for (const row of rows) {
      for (const forbidden of FORBIDDEN_PLAYER_FIELDS) {
        expect(
          row.public_payload_json,
          `evento ${row.type} vazou ${forbidden}`,
        ).not.toContain(`"${forbidden}"`);
      }
    }
    // Nenhum evento publico revela quantos alertas faltam.
    const pending = h.handle.db
      .prepare("SELECT COUNT(*) AS c FROM scheduled_events WHERE run_id = ? AND status = 'PENDING'")
      .get(match.teamA.runId) as { c: number };
    expect(pending.c).toBeGreaterThan(0); // existe fila, mas ela nao e publicada
  });

  it('FILE_CREATED nunca indica se o nome era a solucao', () => {
    h.setGameTime(match.matchId, 5000);
    const pc = h.snapshots
      .buildSnapshot(match.teamA.runId)
      .assets.find((a) => a.role === 'BUSINESS_PC' && !a.protected)!;
    h.dispatcher.dispatch(
      {
        commandId: randomUUID(),
        type: 'CREATE_FILE',
        assetId: pc.assetId,
        payload: { name: 'rafua' },
      },
      {
        runId: match.teamA.runId,
        matchId: match.matchId,
        actorId: match.teamA.players[0]!,
      },
    );

    const row = h.handle.db
      .prepare(
        "SELECT public_payload_json AS p FROM domain_events WHERE run_id = ? AND type = 'FILE_CREATED' ORDER BY sequence DESC LIMIT 1",
      )
      .get(match.teamA.runId) as { p: string };
    expect(row.p).not.toContain('isWinningFile');
    expect(JSON.parse(row.p)).toEqual({ assetId: pc.assetId, fileName: 'rafua' });
  });

  it('o fim da rodada de uma equipe nao afeta a outra (FR-014)', () => {
    // Equipe A perde tudo e chega a derrota por ERP; B nao e tocada.
    const encryptAll =
      FIRST_ALERT + 8 * DEFAULT_CADENCE.alertIntervalMs + DEFAULT_CADENCE.containmentWindowMs;
    h.setGameTime(match.matchId, encryptAll + DEFAULT_CADENCE.erpAlertDelayMs + DEFAULT_CADENCE.erpWindowMs);
    h.dispatcher.advanceRun(match.teamA.runId, match.matchId);

    const a = h.snapshots.buildSnapshot(match.teamA.runId);
    expect(a.status).toBe('LOST_ERP');

    // A equipe B permanece ACTIVE ate ser avancada por si propria.
    const bStatus = h.handle.db
      .prepare('SELECT status FROM match_teams WHERE id = ?')
      .get(match.teamB.runId) as { status: string };
    expect(bStatus.status).toBe('ACTIVE');
  });

  it('as duas equipes recebem cenarios privados independentes', () => {
    const a = h.handle.db
      .prepare('SELECT seed, patient_zero_asset_id AS pz FROM run_scenarios WHERE run_id = ?')
      .get(match.teamA.runId) as { seed: string; pz: string };
    const b = h.handle.db
      .prepare('SELECT seed, patient_zero_asset_id AS pz FROM run_scenarios WHERE run_id = ?')
      .get(match.teamB.runId) as { seed: string; pz: string };

    expect(a.seed).not.toBe(b.seed);
    // O paciente zero de cada equipe e um ativo DA PROPRIA run.
    const ownedByA = h.handle.db
      .prepare('SELECT run_id AS runId FROM assets WHERE id = ?')
      .get(a.pz) as { runId: string };
    expect(ownedByA.runId).toBe(match.teamA.runId);
  });
});
