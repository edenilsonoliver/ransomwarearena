/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Oraculo de comandos: dado o estado do banco IMEDIATAMENTE antes do envio,
 * calcula qual resultado a API deve devolver. E independente do motor (le o
 * banco, nao chama `applyCommand`), entao um desvio indica defeito no servidor
 * ou na propria regra escrita aqui — ambos merecem triagem.
 */
import { validateFileName } from '../../apps/api/src/engine/file-name.js';
import type { World } from './world.js';

export type CommandType =
  | 'FIREWALL_BLOCK'
  | 'DISABLE_NIC'
  | 'CREATE_FILE'
  | 'SAVE_INVESTIGATION_DRAFT'
  | 'SUBMIT_DIAGNOSIS';

export interface Expectation {
  /** Status HTTP esperado. */
  status: number;
  /** `result` do recibo (so quando status 200). */
  result?: string;
  /** Para respostas de erro: o `code` esperado. */
  code?: string;
}

interface AssetRow {
  id: string;
  run_id: string;
  role: string;
  ip: string;
  condition: string;
  alert_deadline_ms: number | null;
  revision: number;
  file_count: number;
}

export function expectedForAssetCommand(
  world: World,
  runId: string,
  cmd: {
    type: 'FIREWALL_BLOCK' | 'DISABLE_NIC' | 'CREATE_FILE';
    assetId: string;
    payload: any;
    expectedAssetRevision?: number;
  },
): Expectation {
  const db = world.handle.db;
  const matchStatus = world.matchStatus();
  if (matchStatus !== 'RUNNING') return { status: 409, code: 'MATCH_NOT_RUNNING' };

  const run = db.prepare('SELECT status FROM match_teams WHERE id = ?').get(runId) as {
    status: string;
  };
  if (run.status !== 'ACTIVE') return { status: 200, result: 'REJECTED_RUN_ENDED' };

  const asset = db
    .prepare(
      `SELECT a.id, a.run_id, a.role, a.ip, a.condition, a.alert_deadline_ms, a.revision,
              (SELECT COUNT(*) FROM virtual_files f WHERE f.asset_id = a.id) AS file_count
         FROM assets a WHERE a.id = ? AND a.run_id = ?`,
    )
    .get(cmd.assetId, runId) as AssetRow | undefined;
  if (!asset) return { status: 200, result: 'REJECTED_WRONG_TEAM' };

  if (cmd.expectedAssetRevision !== undefined && cmd.expectedAssetRevision !== asset.revision) {
    return { status: 200, result: 'REJECTED_STALE_REVISION' };
  }

  const isIt = asset.role === 'SECURITY_CONSOLE' || asset.role === 'SIEM_CONSOLE';
  const gt = world.gameTime();

  if (cmd.type === 'CREATE_FILE') {
    if (asset.condition === 'ENCRYPTED') return { status: 200, result: 'REJECTED_ENCRYPTED' };
    if (isIt) return { status: 200, result: 'REJECTED_NOT_TARGETABLE' };
    const validation = validateFileName(String(cmd.payload?.name ?? ''));
    if (!validation.ok) return { status: 200, result: 'REJECTED_INVALID_NAME' };
    const exists = db
      .prepare('SELECT 1 AS ok FROM virtual_files WHERE asset_id = ? AND normalized_name = ?')
      .get(asset.id, validation.normalized);
    if (!exists && asset.file_count >= 50) return { status: 200, result: 'REJECTED_FILE_LIMIT' };
    return { status: 200, result: 'FILE_CREATED' };
  }

  if (cmd.type === 'FIREWALL_BLOCK' && cmd.payload?.targetIp !== asset.ip) {
    return { status: 200, result: 'REJECTED_TARGET_IP_MISMATCH' };
  }
  if (isIt) return { status: 200, result: 'REJECTED_NOT_TARGETABLE' };
  if (asset.condition === 'ENCRYPTED') return { status: 200, result: 'REJECTED_ENCRYPTED' };
  if (asset.condition !== 'ALERT' || asset.alert_deadline_ms === null || gt >= asset.alert_deadline_ms) {
    return { status: 200, result: 'REJECTED_OUT_OF_WINDOW' };
  }
  return { status: 200, result: 'CONTAINED' };
}

/** Resultado esperado de um SUBMIT_DIAGNOSIS ja bem formado. */
export function expectedForDiagnosis(
  world: World,
  runId: string,
  answer: { patientZeroAssetId: string; vector: string },
): Expectation {
  const db = world.handle.db;
  if (world.matchStatus() !== 'RUNNING') return { status: 409, code: 'MATCH_NOT_RUNNING' };

  const attempts = db
    .prepare(
      'SELECT is_correct, submitted_at_game_ms FROM investigation_attempts WHERE run_id = ? ORDER BY submitted_at_game_ms, rowid',
    )
    .all(runId) as { is_correct: number; submitted_at_game_ms: number }[];
  if (attempts.length >= 3) return { status: 200, result: 'REJECTED_ATTEMPT_LIMIT' };

  const solved = attempts.some((a) => a.is_correct === 1);
  const last = attempts.at(-1);
  if (last && !solved && world.gameTime() < last.submitted_at_game_ms + 60_000) {
    return { status: 200, result: 'REJECTED_COOLDOWN' };
  }
  const truth = world.truth(runId);
  const correct =
    answer.patientZeroAssetId === truth.patientZeroAssetId && answer.vector === truth.vector;
  return { status: 200, result: correct ? 'DIAGNOSIS_CORRECT' : 'DIAGNOSIS_INCORRECT' };
}
