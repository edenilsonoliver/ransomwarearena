/**
 * Idempotencia de comandos (T030) — FR-065, command-envelope.md.
 *
 * 1. O hash do payload deve corresponder ao recibo ja armazenado para o mesmo
 *    (run_id, commandId).
 * 2. Mesmo commandId + mesmo conteudo -> devolve a resposta original, SEM
 *    executar de novo, mesmo apos o encerramento da rodada.
 * 3. Mesmo commandId + conteudo diferente -> 409 (conflito).
 */
import { createHash } from 'node:crypto';
import type { CommandEnvelope, CommandReceipt } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { HttpError } from '../identity/auth-middleware.js';

/**
 * Hash canonico do comando. Inclui tipo, ativo, revisao esperada e payload —
 * tudo que define o EFEITO pretendido. Chaves ordenadas para estabilidade.
 */
export function hashCommandPayload(envelope: CommandEnvelope): string {
  const canonical = canonicalize({
    type: envelope.type,
    assetId: envelope.assetId ?? null,
    expectedAssetRevision: envelope.expectedAssetRevision ?? null,
    payload: envelope.payload,
  });
  return createHash('sha256').update(canonical).digest('hex');
}

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`).join(',')}}`;
}

export const commandConflict = (): HttpError =>
  new HttpError(
    409,
    'COMMAND_ID_CONFLICT',
    'Este commandId ja foi usado com um conteudo diferente.',
  );

export class CommandIdempotency {
  constructor(private readonly handle: DatabaseHandle) {}

  /**
   * Procura um recibo existente.
   * - `null`: comando novo, pode executar.
   * - recibo: retry identico, devolver como esta.
   * - lanca 409: mesmo commandId com payload diferente.
   */
  findExisting(runId: string, commandId: string, payloadHash: string): CommandReceipt | null {
    const row = this.handle.db
      .prepare(
        'SELECT payload_hash, result_json FROM command_receipts WHERE run_id = ? AND command_id = ?',
      )
      .get(runId, commandId) as { payload_hash: string; result_json: string } | undefined;

    if (!row) return null;
    if (row.payload_hash !== payloadHash) throw commandConflict();
    return JSON.parse(row.result_json) as CommandReceipt;
  }

  /** Grava o recibo. Deve rodar na MESMA transacao do efeito do comando. */
  store(
    runId: string,
    actorId: string,
    commandId: string,
    payloadHash: string,
    receipt: CommandReceipt,
  ): void {
    this.handle.db
      .prepare(
        `INSERT INTO command_receipts
           (run_id, actor_id, command_id, payload_hash, result_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        runId,
        actorId,
        commandId,
        payloadHash,
        JSON.stringify(receipt),
        new Date().toISOString(),
      );
  }
}
