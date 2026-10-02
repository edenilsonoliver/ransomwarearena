/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Testa o testador: planta defeitos conhecidos no banco (dentro de uma transacao
 * revertida) e exige que o checador de invariantes acuse cada um. Sem isto, "zero
 * violacoes" poderia significar apenas que a regra nunca consegue falhar.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Findings } from './findings.js';
import { InvariantChecker } from './invariants.js';
import { World } from './world.js';

describe('meta: os invariantes detectam defeitos plantados', () => {
  let world: World;
  let containedAsset: string;
  let runId: string;
  let patientZero: string;

  beforeAll(async () => {
    world = await World.create({ seedA: 'meta-a', seedB: 'meta-b' });
    await world.enterLobby();
    await world.start();
    runId = world.teams.A.runId;
    patientZero = world.truth(runId).patientZeroAssetId;

    // Primeiro alerta: conter por firewall (gera regra, pontos, eventos e prazo de expiracao).
    world.setWall(world.startedAtWall + 45_000);
    world.tick();
    const alerted = world.handle.db
      .prepare("SELECT id, ip FROM assets WHERE run_id = ? AND condition = 'ALERT'")
      .get(runId) as { id: string; ip: string };
    world.setWall(Date.now() + 1_000);
    const a1 = world.teams.A.players[0]!;
    const res = await a1.call('POST', `/api/runs/${runId}/commands`, {
      commandId: randomUUID(),
      type: 'FIREWALL_BLOCK',
      assetId: alerted.id,
      payload: { targetIp: alerted.ip },
    });
    expect(res.json.result).toBe('CONTAINED');
    containedAsset = alerted.id;
    world.setWall(Date.now() + 1_000);
    world.tick();
  });

  afterAll(async () => {
    await world.close();
  });

  /** Aplica SQL de corrupcao, roda um checador novo e desfaz a corrupcao. */
  function detects(corruption: string[], expectedCodes: string[], opts: { prime?: boolean } = {}): void {
    const db = world.handle.db;
    const findings = new Findings();
    const checker = new InvariantChecker(world, findings, 'meta');
    if (opts.prime) checker.check({ afterTick: true });
    db.exec('BEGIN');
    try {
      for (const sql of corruption) db.exec(sql);
      checker.check({ afterTick: true });
    } finally {
      db.exec('ROLLBACK');
    }
    const ids = findings.all.map((f) => f.id);
    for (const code of expectedCodes) {
      expect(
        ids.some((id) => id.startsWith(code)),
        `${code} deveria ter sido acusado; achados: ${ids.join(', ')}`,
      ).toBe(true);
    }
  }

  it('o estado limpo nao acusa nada (linha de base)', () => {
    const findings = new Findings();
    new InvariantChecker(world, findings, 'meta').check({ afterTick: true });
    expect(findings.all.map((f) => f.id)).toEqual([]);
  });

  it('placar diferente da soma de score_events', () => {
    detects([`UPDATE match_teams SET score = score + 7 WHERE id = '${runId}'`], ['INV_SCORE_SUM']);
  });

  it('ativo em ALERT sem prazo', () => {
    detects(
      [`UPDATE assets SET condition = 'ALERT', alert_deadline_ms = NULL WHERE id = '${containedAsset}'`],
      ['INV_ASSET_DEADLINE_ONLY_IN_ALERT'],
    );
  });

  it('ativo em ALERT sem ENCRYPT_DEADLINE pendente', () => {
    detects(
      [`UPDATE assets SET condition = 'ALERT', alert_deadline_ms = 999999, connectivity = 'CONNECTED' WHERE id = '${containedAsset}'`],
      ['INV_ALERT_HAS_ENCRYPT_DEADLINE'],
    );
  });

  it('ativo contido que nao esta NORMAL', () => {
    detects(
      [`UPDATE assets SET condition = 'ALERT', alert_deadline_ms = 99999 WHERE id = '${containedAsset}'`],
      ['INV_CONTAINED_IS_NORMAL'],
    );
  });

  it('regra de firewall orfa (ativo conectado)', () => {
    const other = world.handle.db
      .prepare("SELECT id, ip FROM assets WHERE run_id = ? AND role = 'BUSINESS_PC' AND id != ? AND id != ? LIMIT 1")
      .get(runId, containedAsset, patientZero) as any;
    detects(
      [
        `INSERT INTO firewall_rules (id, run_id, asset_id, target_ip, created_by, created_at_game_ms)
         VALUES ('orfa', '${runId}', '${other.id}', '${other.ip}', '${world.facilitatorId}', 0)`,
      ],
      ['INV_FIREWALL_RULE_MATCHES_ISOLATION'],
    );
  });

  it('contido sem expiracao pendente e sem marcador (ficaria isolado para sempre)', () => {
    detects(
      [`UPDATE scheduled_events SET status = 'SUPPRESSED' WHERE asset_id = '${containedAsset}' AND kind = 'CONTAINMENT_EXPIRE'`],
      ['INV_CONTAINED_HAS_EXPIRY_OR_MARKER'],
    );
  });

  it('evento agendado vencido que o scheduler nao processou', () => {
    const target = world.handle.db
      .prepare("SELECT id FROM assets WHERE run_id = ? AND role = 'BUSINESS_PC' AND id != ? AND id != ? LIMIT 1")
      .get(runId, containedAsset, patientZero) as any;
    detects(
      [
        `INSERT INTO scheduled_events (id, run_id, due_game_ms, kind, asset_id, status)
         VALUES ('vencido', '${runId}', 1000, 'ALERT_START', '${target.id}', 'PENDING')`,
      ],
      ['INV_NOTHING_OVERDUE_AFTER_TICK'],
    );
  });

  it('rodada encerrada com eventos pendentes', () => {
    detects(
      [`UPDATE match_teams SET status = 'TIMEOUT', ended_at_game_ms = 1 WHERE id = '${runId}'`],
      ['INV_ENDED_NO_PENDING'],
    );
  });

  it('buraco na sequencia de eventos', () => {
    detects(
      [`DELETE FROM domain_events WHERE run_id = '${runId}' AND sequence = 2`],
      ['INV_SEQ_GAPLESS'],
    );
  });

  it('last_sequence diferente do ultimo evento', () => {
    detects(
      [`UPDATE match_teams SET last_sequence = last_sequence + 3 WHERE id = '${runId}'`],
      ['INV_SEQ_LAST_MATCHES'],
    );
  });

  it('contencao pontuando duas vezes no mesmo ativo', () => {
    detects(
      [
        `INSERT INTO score_events (id, run_id, asset_id, kind, points, dedup_key, created_at_game_ms)
         VALUES ('dup', '${runId}', '${containedAsset}', 'NIC_CONTAINMENT', 5, 'dup-key', 0)`,
        `UPDATE match_teams SET score = score + 5 WHERE id = '${runId}'`,
      ],
      ['INV_SCORE_CONTAINMENT_ONCE'],
    );
  });

  it('revisao do ativo diminuindo', () => {
    detects(
      [`UPDATE assets SET revision = revision - 1 WHERE id = '${containedAsset}'`],
      ['INV_ASSET_REVISION_MONOTONIC'],
      { prime: true },
    );
  });

  it('paciente zero atacado', () => {
    detects(
      [`UPDATE assets SET condition = 'ENCRYPTED' WHERE id = '${patientZero}'`],
      ['INV_UNTARGETABLE_UNTOUCHED'],
    );
  });

  it('mais de 3 tentativas de diagnostico e tentativas coladas', () => {
    const rows = [0, 1, 2, 3]
      .map(
        (i) =>
          `INSERT INTO investigation_attempts (id, run_id, actor_id, submitted_json, is_correct, submitted_at_game_ms)
           VALUES ('t${i}', '${runId}', '${world.teams.A.playerIds[0]}', '{}', 0, ${1000 + i * 1000})`,
      );
    detects(rows, ['INV_DIAGNOSIS_MAX_ATTEMPTS', 'INV_DIAGNOSIS_COOLDOWN']);
  });

  it('host com marcador atacado depois de receber a protecao', () => {
    const pc = world.handle.db
      .prepare("SELECT id FROM assets WHERE run_id = ? AND role = 'BUSINESS_PC' AND id != ? AND id != ? LIMIT 1")
      .get(runId, containedAsset, patientZero) as any;
    const marker = world.truth(runId).marker;
    detects(
      [
        `INSERT INTO virtual_files (id, run_id, asset_id, normalized_name, display_name, created_by, created_at_game_ms, origin)
         VALUES ('m1', '${runId}', '${pc.id}', '${marker}', '${marker}', '${world.teams.A.playerIds[0]}', 10, 'PLAYER_CREATED')`,
        `INSERT INTO domain_events (id, run_id, sequence, type, public_payload_json, game_time_ms, created_at)
         VALUES ('e-late', '${runId}', (SELECT last_sequence + 1 FROM match_teams WHERE id = '${runId}'),
                 'ASSET_ALERT_STARTED', '{"assetId":"${pc.id}","deadlineGameMs":99999}', 50000, 'x')`,
        `UPDATE match_teams SET last_sequence = last_sequence + 1 WHERE id = '${runId}'`,
      ],
      ['INV_MARKED_HOST_NEVER_ATTACKED'],
    );
  });

  it('vazamento de campo proibido e da seed em resposta a jogador', () => {
    const findings = new Findings();
    const checker = new InvariantChecker(world, findings, 'meta');
    world.transcript.push({
      who: 'A1',
      method: 'GET',
      url: '/api/runs/x/snapshot',
      status: 200,
      body: JSON.stringify({ ok: true, aninhado: { vector: 'USB' } }),
    });
    world.transcript.push({
      who: 'A2',
      method: 'GET',
      url: '/api/runs/x/algo',
      status: 200,
      body: JSON.stringify({ texto: `contem a seed ${world.seeds.A} por engano` }),
    });
    checker.scanLeaks();
    const ids = findings.all.map((f) => f.id);
    expect(ids.some((i) => i.startsWith('INV_LEAK_HTTP'))).toBe(true);
    expect(ids.some((i) => i.startsWith('INV_LEAK_SEED'))).toBe(true);
    world.transcript.splice(-2, 2);
  });
});
