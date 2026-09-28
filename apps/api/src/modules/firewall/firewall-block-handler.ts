/**
 * Firewall simulado (T050) — FR-034, FR-035, FR-036.
 *
 * A DECISAO de conter (janela de alerta, elegibilidade do alvo, pontuacao) e do
 * motor puro (`engine/asset-transitions.ts`). Este modulo apenas registra a
 * regra simulada resultante e serve o console da equipe.
 *
 * Rejeicoes de alvo (host saudavel, criptografado, de outra equipe, terminal de
 * TI) sao produzidas pelo motor SEM penalidade de pontos.
 */
import { randomUUID } from 'node:crypto';
import type { PublicFirewallRule } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';

export interface RecordRuleInput {
  runId: string;
  assetId: string;
  targetIp: string;
  actorId: string;
  createdAtGameMs: number;
}

export class FirewallService {
  constructor(private readonly handle: DatabaseHandle) {}

  /**
   * Registra a regra de bloqueio. UNIQUE(asset_id) garante uma regra por host;
   * uma duplicata nao gera erro nem pontuacao adicional (FR-036).
   */
  recordRule(input: RecordRuleInput): void {
    const exists = this.handle.db
      .prepare('SELECT 1 AS ok FROM firewall_rules WHERE asset_id = ?')
      .get(input.assetId) as { ok: number } | undefined;
    if (exists) return;

    this.handle.db
      .prepare(
        `INSERT INTO firewall_rules
           (id, run_id, asset_id, target_ip, action, direction, enabled, created_by, created_at_game_ms)
         VALUES (?, ?, ?, ?, 'BLOCK', 'BOTH', 1, ?, ?)`,
      )
      .run(
        randomUUID(),
        input.runId,
        input.assetId,
        input.targetIp,
        input.actorId,
        input.createdAtGameMs,
      );
  }

  /** Regras ativas da rodada, para o console compartilhado da equipe. */
  listRules(runId: string): PublicFirewallRule[] {
    return (
      this.handle.db
        .prepare(
          `SELECT id, asset_id, target_ip, enabled, created_at_game_ms
             FROM firewall_rules WHERE run_id = ? ORDER BY created_at_game_ms`,
        )
        .all(runId) as {
        id: string;
        asset_id: string;
        target_ip: string;
        enabled: number;
        created_at_game_ms: number;
      }[]
    ).map((r) => ({
      ruleId: r.id,
      assetId: r.asset_id,
      targetIp: r.target_ip,
      action: 'BLOCK' as const,
      direction: 'BOTH' as const,
      enabled: r.enabled === 1,
      createdAtGameMs: r.created_at_game_ms,
    }));
  }

  /** Nome sugerido automaticamente para a regra, conforme o console do jogo. */
  static suggestRuleName(hostname: string): string {
    return `BLOQUEIO-${hostname.toUpperCase()}`;
  }
}
