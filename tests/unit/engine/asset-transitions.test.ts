/**
 * T036 — transicoes de ativo com relogio falso.
 * NORMAL -> ALERT -> ISOLATED_FW / NIC_DISABLED / ENCRYPTED.
 */
import { describe, expect, it } from 'vitest';
import { advanceTime, applyCommand } from '../../../apps/api/src/engine/engine.js';
import { DEFAULT_CADENCE } from '../../../apps/api/src/engine/state.js';
import { CTX, assetById, assetIdFor, buildState } from './fixtures.js';

const FIRST_ALERT = DEFAULT_CADENCE.firstAlertMs; // 45_000
const WINDOW = DEFAULT_CADENCE.containmentWindowMs; // 10_000

/** Avanca ate o primeiro alerta e devolve o estado com um ativo em ALERT. */
function stateWithFirstAlert() {
  const base = buildState();
  const out = advanceTime(base, FIRST_ALERT);
  return out;
}

describe('T036 transicoes de ativo (relogio falso)', () => {
  it('NORMAL -> ALERT no primeiro alerta, com prazo de 10s', () => {
    const { state, events } = stateWithFirstAlert();
    const alertEvents = events.filter((e) => e.type === 'ASSET_ALERT_STARTED');
    expect(alertEvents).toHaveLength(1);

    const inAlert = state.assets.filter((a) => a.condition === 'ALERT');
    expect(inAlert).toHaveLength(1);
    expect(inAlert[0]?.alertDeadlineMs).toBe(FIRST_ALERT + WINDOW);
  });

  it('o paciente zero nunca entra em alerta nem e criptografado', () => {
    const base = buildState({ patientZeroCode: 'FIN-02' });
    // Avanca a rodada inteira: todos os slots de ataque disparam.
    const { state } = advanceTime(base, DEFAULT_CADENCE.roundDurationMs);
    const pz = assetById(state, 'FIN-02');
    expect(pz.condition).not.toBe('ENCRYPTED');
    expect(pz.condition).not.toBe('ALERT');
  });

  it('ALERT -> ISOLATED_FW por firewall antes do prazo, +10 pontos uma vez', () => {
    const { state } = stateWithFirstAlert();
    const target = state.assets.find((a) => a.condition === 'ALERT');
    expect(target).toBeDefined();

    const out = applyCommand(
      state,
      { type: 'FIREWALL_BLOCK', assetId: target!.assetId, targetIp: target!.ip },
      FIRST_ALERT + 1000,
      CTX,
    );

    expect(out.result).toBe('CONTAINED');
    expect(out.pointsAwarded).toBe(10);
    expect(out.state.score).toBe(10);

    const after = out.state.assets.find((a) => a.assetId === target!.assetId);
    expect(after?.condition).toBe('NORMAL');
    expect(after?.connectivity).toBe('ISOLATED_FW');
    expect(after?.alertDeadlineMs).toBeNull();
    expect(out.events.some((e) => e.type === 'ASSET_ISOLATED')).toBe(true);
  });

  it('ALERT -> NIC_DISABLED pela placa de rede, +5 pontos', () => {
    const { state } = stateWithFirstAlert();
    const target = state.assets.find((a) => a.condition === 'ALERT')!;

    const out = applyCommand(
      state,
      { type: 'DISABLE_NIC', assetId: target.assetId },
      FIRST_ALERT + 500,
      CTX,
    );

    expect(out.result).toBe('CONTAINED');
    expect(out.pointsAwarded).toBe(5);
    const after = out.state.assets.find((a) => a.assetId === target.assetId);
    expect(after?.connectivity).toBe('NIC_DISABLED');
  });

  it('firewall e NIC nao sao cumulativos: o segundo nao pontua novamente', () => {
    const { state } = stateWithFirstAlert();
    const target = state.assets.find((a) => a.condition === 'ALERT')!;

    const first = applyCommand(
      state,
      { type: 'FIREWALL_BLOCK', assetId: target.assetId, targetIp: target.ip },
      FIRST_ALERT + 1000,
      CTX,
    );
    expect(first.pointsAwarded).toBe(10);

    // O ativo ja saiu de ALERT: a segunda tentativa e fora de janela.
    const second = applyCommand(
      first.state,
      { type: 'DISABLE_NIC', assetId: target.assetId },
      FIRST_ALERT + 2000,
      CTX,
    );
    expect(second.pointsAwarded).toBe(0);
    expect(second.state.score).toBe(10);
  });

  it('ALERT -> ENCRYPTED quando o prazo expira sem acao', () => {
    const { state } = stateWithFirstAlert();
    const target = state.assets.find((a) => a.condition === 'ALERT')!;

    const out = advanceTime(state, FIRST_ALERT + WINDOW);
    const after = out.state.assets.find((a) => a.assetId === target.assetId);
    expect(after?.condition).toBe('ENCRYPTED');
    expect(out.events.some((e) => e.type === 'ASSET_ENCRYPTED')).toBe(true);
  });

  it('o marcador criado durante o alerta cancela a criptografia sem dar pontos', () => {
    const { state } = stateWithFirstAlert();
    const target = state.assets.find((a) => a.condition === 'ALERT')!;

    const out = applyCommand(
      state,
      { type: 'CREATE_FILE', assetId: target.assetId, name: 'RAFUA' },
      FIRST_ALERT + 2000,
      CTX,
    );
    expect(out.result).toBe('FILE_CREATED');
    expect(out.pointsAwarded).toBe(0);

    const after = out.state.assets.find((a) => a.assetId === target.assetId);
    expect(after?.condition).toBe('NORMAL');
    expect(after?.alertDeadlineMs).toBeNull();

    // O prazo original passa sem criptografar o ativo.
    const later = advanceTime(out.state, FIRST_ALERT + WINDOW + 1);
    const final = later.state.assets.find((a) => a.assetId === target.assetId);
    expect(final?.condition).toBe('NORMAL');
  });

  it('rejeita comandos sobre um ativo ja criptografado', () => {
    const { state } = stateWithFirstAlert();
    const target = state.assets.find((a) => a.condition === 'ALERT')!;
    const encrypted = advanceTime(state, FIRST_ALERT + WINDOW).state;

    const fw = applyCommand(
      encrypted,
      { type: 'FIREWALL_BLOCK', assetId: target.assetId, targetIp: target.ip },
      FIRST_ALERT + WINDOW + 100,
      CTX,
    );
    expect(fw.result).toBe('REJECTED_ENCRYPTED');

    const file = applyCommand(
      encrypted,
      { type: 'CREATE_FILE', assetId: target.assetId, name: 'rafua' },
      FIRST_ALERT + WINDOW + 100,
      CTX,
    );
    expect(file.result).toBe('REJECTED_ENCRYPTED');
  });

  it('rejeita contencao de host saudavel (fora de alerta) sem alterar pontos', () => {
    const base = buildState();
    const out = applyCommand(
      base,
      { type: 'FIREWALL_BLOCK', assetId: assetIdFor('RH-01'), targetIp: '10.10.30.11' },
      1000,
      CTX,
    );
    expect(out.result).toBe('REJECTED_OUT_OF_WINDOW');
    expect(out.state.score).toBe(0);
  });

  it('rejeita terminais de TI como alvo de contencao e de arquivo', () => {
    const base = buildState();
    const fw = applyCommand(
      base,
      { type: 'FIREWALL_BLOCK', assetId: assetIdFor('TI-SEC'), targetIp: '10.10.90.10' },
      1000,
      CTX,
    );
    expect(fw.result).toBe('REJECTED_NOT_TARGETABLE');

    const file = applyCommand(
      base,
      { type: 'CREATE_FILE', assetId: assetIdFor('TI-SIEM'), name: 'rafua' },
      1000,
      CTX,
    );
    expect(file.result).toBe('REJECTED_NOT_TARGETABLE');
  });

  it('rejeita ativo de outra rodada/equipe', () => {
    const base = buildState();
    const out = applyCommand(
      base,
      { type: 'FIREWALL_BLOCK', assetId: 'asset-de-outra-run', targetIp: '10.10.10.11' },
      1000,
      CTX,
    );
    expect(out.result).toBe('REJECTED_WRONG_TEAM');
  });

  it('rejeita bloqueio de firewall com IP alvo divergente do ativo', () => {
    const { state } = stateWithFirstAlert();
    const target = state.assets.find((a) => a.condition === 'ALERT')!;
    const out = applyCommand(
      state,
      { type: 'FIREWALL_BLOCK', assetId: target.assetId, targetIp: '1.2.3.4' },
      FIRST_ALERT + 1000,
      CTX,
    );
    expect(out.result).toBe('REJECTED_TARGET_IP_MISMATCH');
  });

  it('um ativo ja protegido tem a execucao suprimida (nao entra em alerta)', () => {
    const base = buildState();
    // Protege antecipadamente o primeiro alvo da fila.
    const firstTarget = base.scheduled.find((e) => e.kind === 'ALERT_START')!;
    const protectedState = applyCommand(
      base,
      { type: 'CREATE_FILE', assetId: firstTarget.assetId!, name: 'rafua' },
      1000,
      CTX,
    ).state;

    const out = advanceTime(protectedState, FIRST_ALERT + 100);
    const asset = out.state.assets.find((a) => a.assetId === firstTarget.assetId);
    expect(asset?.condition).toBe('NORMAL');
    // Nenhum evento de alerta publico para esse ativo.
    expect(
      out.events.filter(
        (e) => e.type === 'ASSET_ALERT_STARTED' && e.payload.assetId === firstTarget.assetId,
      ),
    ).toHaveLength(0);
  });

  it('preserva a conectividade isolada ao criar o marcador (console local)', () => {
    const { state } = stateWithFirstAlert();
    const target = state.assets.find((a) => a.condition === 'ALERT')!;
    const contained = applyCommand(
      state,
      { type: 'FIREWALL_BLOCK', assetId: target.assetId, targetIp: target.ip },
      FIRST_ALERT + 1000,
      CTX,
    ).state;

    const out = applyCommand(
      contained,
      { type: 'CREATE_FILE', assetId: target.assetId, name: 'RAFUA' },
      FIRST_ALERT + 3000,
      CTX,
    );
    expect(out.result).toBe('FILE_CREATED');
    const after = out.state.assets.find((a) => a.assetId === target.assetId);
    // FR-027: ativo isolado segue acessivel como console local.
    expect(after?.connectivity).toBe('ISOLATED_FW');
  });

  it('bloqueia comando com expectedAssetRevision desatualizada', () => {
    const { state } = stateWithFirstAlert();
    const target = state.assets.find((a) => a.condition === 'ALERT')!;
    const out = applyCommand(
      state,
      {
        type: 'FIREWALL_BLOCK',
        assetId: target.assetId,
        targetIp: target.ip,
        expectedAssetRevision: target.revision - 1,
      },
      FIRST_ALERT + 1000,
      CTX,
    );
    expect(out.result).toBe('REJECTED_STALE_REVISION');
  });
});
