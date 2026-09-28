/**
 * Inicializacao dos 13 ativos de uma rodada (T049) — FR-016, FR-019, FR-021.
 *
 * Todos comecam em NORMAL/CONNECTED sem arquivos de protecao, exceto o paciente
 * zero, que ja possui o marcador desde o inicio e nunca e criptografado.
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseHandle } from '../../db/connection.js';
import { OFFICE_INVENTORY, seedFilesFor } from '../../scenarios/inventory.js';

export interface CreatedAsset {
  assetId: string;
  inventoryCode: string;
  role: string;
  hostname: string;
  ip: string;
  fictionalUser: string;
}

/** Cria os 13 ativos da rodada (sem arquivos ainda) e devolve as referencias. */
export function initializeAssets(handle: DatabaseHandle, runId: string): CreatedAsset[] {
  const insert = handle.db.prepare(
    `INSERT INTO assets
       (id, run_id, inventory_code, role, hostname, ip, fictional_user,
        condition, connectivity, alert_deadline_ms, revision)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'NORMAL', 'CONNECTED', NULL, 0)`,
  );

  const created: CreatedAsset[] = [];
  for (const entry of OFFICE_INVENTORY) {
    const assetId = randomUUID();
    insert.run(
      assetId,
      runId,
      entry.inventoryCode,
      entry.role,
      entry.hostname,
      entry.ip,
      entry.fictionalUser,
    );
    created.push({
      assetId,
      inventoryCode: entry.inventoryCode,
      role: entry.role,
      hostname: entry.hostname,
      ip: entry.ip,
      fictionalUser: entry.fictionalUser,
    });
  }
  return created;
}

/**
 * Semeia os arquivos ficticios pre-existentes e, no paciente zero, o marcador
 * de protecao valido (origin = SCENARIO_SEED, `created_by` nulo).
 */
export function seedVirtualFiles(
  handle: DatabaseHandle,
  runId: string,
  assets: readonly CreatedAsset[],
  patientZeroAssetId: string,
  protectionMarker: string,
): void {
  const insert = handle.db.prepare(
    `INSERT INTO virtual_files
       (id, run_id, asset_id, normalized_name, display_name, virtual_directory,
        created_by, created_at_game_ms, origin)
     VALUES (?, ?, ?, ?, ?, 'C:\\', NULL, 0, 'SCENARIO_SEED')`,
  );

  for (const asset of assets) {
    const entry = OFFICE_INVENTORY.find((e) => e.inventoryCode === asset.inventoryCode);
    if (!entry) continue;
    const names = [...seedFilesFor(entry)];
    // O paciente zero ja contem o marcador (FR-019) — e por isso nao e criptografado.
    if (asset.assetId === patientZeroAssetId) names.push(protectionMarker);

    for (const name of names) {
      insert.run(randomUUID(), runId, asset.assetId, name.toLowerCase(), name);
    }
  }
}
