/**
 * Fixtures do motor para testes com RELOGIO FALSO.
 *
 * Nenhum teste do motor espera tempo real: o `gameTimeMs` e sempre passado
 * explicitamente, conforme o contrato puro de `engine.ts`.
 */
import {
  DEFAULT_CADENCE,
  type EngineAsset,
  type EngineRunState,
  type RoundCadence,
} from '../../../apps/api/src/engine/state.js';
import { planInitialSchedule } from '../../../apps/api/src/engine/attack-schedule.js';
import type { EngineScheduledEvent } from '../../../apps/api/src/engine/state.js';

export const MARKER = 'rafua';
export const RUN_ID = 'run-1';

/** Inventario fixo dos 13 ativos (secao 5 do documento fonte). */
const INVENTORY: Array<[string, EngineAsset['role'], string, string, string]> = [
  ['FIN-01', 'BUSINESS_PC', 'ACME-FIN-01', '10.10.10.11', 'ana.lima'],
  ['FIN-02', 'BUSINESS_PC', 'ACME-FIN-02', '10.10.10.12', 'bruno.costa'],
  ['FIN-03', 'BUSINESS_PC', 'ACME-FIN-03', '10.10.10.13', 'carla.souza'],
  ['CTB-01', 'BUSINESS_PC', 'ACME-CTB-01', '10.10.20.11', 'diego.alves'],
  ['CTB-02', 'BUSINESS_PC', 'ACME-CTB-02', '10.10.20.12', 'elisa.rocha'],
  ['RH-01', 'BUSINESS_PC', 'ACME-RH-01', '10.10.30.11', 'fabio.melo'],
  ['RH-02', 'BUSINESS_PC', 'ACME-RH-02', '10.10.30.12', 'gabriela.luz'],
  ['RH-03', 'BUSINESS_PC', 'ACME-RH-03', '10.10.30.13', 'henrique.dias'],
  ['RH-04', 'BUSINESS_PC', 'ACME-RH-04', '10.10.30.14', 'isabela.reis'],
  ['SEC-01', 'BUSINESS_PC', 'ACME-SEC-01', '10.10.40.11', 'joana.nunes'],
  ['TI-SEC', 'SECURITY_CONSOLE', 'ACME-TI-SEC', '10.10.90.10', 'operador.seguranca'],
  ['TI-SIEM', 'SIEM_CONSOLE', 'ACME-TI-SIEM', '10.10.90.20', 'analista.siem'],
  ['ERP-01', 'ERP', 'ACME-ERP-01', '10.10.80.10', 'svc.erp'],
];

export function assetIdFor(code: string): string {
  return `asset-${code}`;
}

export function buildAssets(patientZeroCode = 'FIN-02'): EngineAsset[] {
  return INVENTORY.map(([code, role, hostname, ip, user]) => ({
    assetId: assetIdFor(code),
    inventoryCode: code,
    role,
    hostname,
    ip,
    fictionalUser: user,
    condition: 'NORMAL' as const,
    connectivity: 'CONNECTED' as const,
    alertDeadlineMs: null,
    revision: 0,
    // O paciente zero ja possui o marcador desde o inicio (FR-019).
    files: code === patientZeroCode ? [MARKER] : [],
    containmentScored: false,
    attackConsumed: false,
  }));
}

export interface StateOptions {
  patientZeroCode?: string;
  /** Ordem dos PCs vulneraveis; default = ordem do inventario sem o paciente zero. */
  targetOrder?: string[];
  withSchedule?: boolean;
  /** Sobrescritas pontuais da cadencia (o default e `DEFAULT_CADENCE`). */
  cadence?: Partial<RoundCadence>;
}

export function buildState(options: StateOptions = {}): EngineRunState {
  const patientZeroCode = options.patientZeroCode ?? 'FIN-02';
  const assets = buildAssets(patientZeroCode);
  const businessPcs = assets.filter((a) => a.role === 'BUSINESS_PC').map((a) => a.assetId);
  const patientZeroAssetId = assetIdFor(patientZeroCode);
  const targetOrder =
    options.targetOrder ?? businessPcs.filter((id) => id !== patientZeroAssetId);

  let scheduled: EngineScheduledEvent[] = [];
  if (options.withSchedule !== false) {
    scheduled = planInitialSchedule(targetOrder, DEFAULT_CADENCE).map((p, i) => ({
      id: `sched-${i}`,
      kind: p.kind,
      dueGameMs: p.dueGameMs,
      assetId: p.assetId,
      status: 'PENDING' as const,
    }));
  }

  return {
    runId: RUN_ID,
    status: 'ACTIVE',
    score: 0,
    cadence: { ...DEFAULT_CADENCE, ...options.cadence },
    assets,
    scheduled,
    protectionMarker: MARKER,
    scenarioSeed: 'seed-de-teste',
    teamCreatedMarker: false,
    diagnosisSolved: false,
    patientZeroAssetId,
    endedAtGameMs: null,
    endReason: null,
    appliedScoreKeys: [],
  };
}

export const CTX = { actorId: 'user-1', runId: RUN_ID };

export function assetById(state: EngineRunState, code: string): EngineAsset {
  const found = state.assets.find((a) => a.assetId === assetIdFor(code));
  if (!found) throw new Error(`ativo ${code} nao encontrado`);
  return found;
}
