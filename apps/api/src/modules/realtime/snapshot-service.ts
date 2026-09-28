/**
 * Snapshot publico da rodada e replay de eventos (T033) — realtime-events.md.
 *
 * Ao (re)conectar, o cliente busca este snapshot com a sequencia `S` e depois
 * assina eventos com `sequence > S`. Toda saida passa pela allowlist de campos
 * de jogador e pela varredura anti-vazamento.
 */
import type { AnyDomainEvent, PublicAsset, RunSnapshot } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { assertNoForbiddenFields } from '../identity/auth-middleware.js';
import { ClockService } from '../matches/clock-service.js';
import { FirewallService } from '../firewall/firewall-block-handler.js';
import { RunRepository } from '../matches/run-repository.js';
import { hasProtectionMarker } from '../../engine/asset-transitions.js';

/** Janela de retencao para replay; fora dela o cliente precisa de novo snapshot. */
export const REPLAY_RETENTION = 500;

export class SnapshotService {
  private readonly clock: ClockService;
  private readonly firewall: FirewallService;
  private readonly repo: RunRepository;

  constructor(private readonly handle: DatabaseHandle) {
    this.clock = new ClockService(handle);
    this.firewall = new FirewallService(handle);
    this.repo = new RunRepository(handle);
  }

  /** Snapshot autorizado da PROPRIA equipe do usuario. */
  buildSnapshot(runId: string, connectedTeammates: string[] = []): RunSnapshot {
    const run = this.repo.runRow(runId);
    if (!run) throw new Error(`Run ${runId} nao encontrada.`);

    const state = this.repo.loadState(runId);
    const gameTimeMs = this.clock.gameTimeMs(run.match_id);
    const matchStatus = this.clock.status(run.match_id);

    const assets: PublicAsset[] = state.assets.map((a) => ({
      assetId: a.assetId,
      inventoryCode: a.inventoryCode,
      role: a.role,
      hostname: a.hostname,
      ip: a.ip,
      fictionalUser: a.fictionalUser,
      condition: a.condition,
      connectivity: a.connectivity,
      alertDeadlineMs: a.alertDeadlineMs,
      revision: a.revision,
      fileCount: a.files.length,
      // Booleano derivado: informa que o ativo esta protegido, sem revelar QUAL
      // arquivo cumpre esse papel (FR-040).
      protected: hasProtectionMarker(a, state.protectionMarker),
    }));

    const lost = assets.filter(
      (a) => (a.role === 'BUSINESS_PC' || a.role === 'ERP') && a.condition === 'ENCRYPTED',
    ).length;
    const saved = assets.filter(
      (a) => (a.role === 'BUSINESS_PC' || a.role === 'ERP') && a.condition !== 'ENCRYPTED',
    ).length;

    const snapshot: RunSnapshot = {
      runId,
      matchId: run.match_id,
      teamName: run.team_name_snapshot,
      status: state.status,
      matchStatus,
      score: state.score,
      gameTimeMs,
      roundDurationMs: state.cadence.roundDurationMs,
      serverTimeUtc: new Date().toISOString(),
      sequence: this.repo.currentSequence(runId),
      assets,
      firewallRules: this.firewall.listRules(runId),
      lostAssetsCount: lost,
      savedAssetsCount: saved,
      connectedTeammates,
    };

    // Guardrail: nada de gabarito, seed, vetor ou fila futura pode sair aqui.
    assertNoForbiddenFields(snapshot, 'snapshot');
    return snapshot;
  }

  /** Eventos com `sequence > afterSequence`, para fechar a corrida do snapshot. */
  replayEvents(runId: string, afterSequence: number): AnyDomainEvent[] {
    const rows = this.handle.db
      .prepare(
        `SELECT id, sequence, type, public_payload_json, game_time_ms
           FROM domain_events
          WHERE run_id = ? AND sequence > ?
          ORDER BY sequence
          LIMIT ?`,
      )
      .all(runId, afterSequence, REPLAY_RETENTION) as {
      id: string;
      sequence: number;
      type: string;
      public_payload_json: string;
      game_time_ms: number;
    }[];

    return rows.map((r) => {
      const event = {
        eventId: r.id,
        sequence: r.sequence,
        runId,
        type: r.type,
        gameTimeMs: r.game_time_ms,
        payload: JSON.parse(r.public_payload_json),
      } as AnyDomainEvent;
      assertNoForbiddenFields(event.payload, `replay.${r.type}`);
      return event;
    });
  }

  /**
   * True se o cursor do cliente e antigo demais para replay — nesse caso o
   * servidor exige um novo snapshot completo.
   */
  cursorTooOld(runId: string, afterSequence: number): boolean {
    const current = this.repo.currentSequence(runId);
    return current - afterSequence > REPLAY_RETENTION;
  }

  /** Arquivos visiveis de um ativo — bloqueado se criptografado (FR-041). */
  listFiles(runId: string, assetId: string): { fileId: string; displayName: string; virtualDirectory: string; createdAtGameMs: number }[] | null {
    const asset = this.handle.db
      .prepare('SELECT condition FROM assets WHERE id = ? AND run_id = ?')
      .get(assetId, runId) as { condition: string } | undefined;
    if (!asset) return null;
    // Ativo criptografado: sem explorador, apenas a tela de resgate.
    if (asset.condition === 'ENCRYPTED') return null;

    return (
      this.handle.db
        .prepare(
          `SELECT id, display_name, virtual_directory, created_at_game_ms
             FROM virtual_files WHERE run_id = ? AND asset_id = ?
            ORDER BY created_at_game_ms, display_name`,
        )
        .all(runId, assetId) as {
        id: string;
        display_name: string;
        virtual_directory: string;
        created_at_game_ms: number;
      }[]
    ).map((r) => ({
      fileId: r.id,
      displayName: r.display_name,
      virtualDirectory: r.virtual_directory,
      createdAtGameMs: r.created_at_game_ms,
    }));
  }
}
