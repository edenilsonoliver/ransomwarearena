/**
 * T038 — vitoria por protecao (FR-030, FR-033).
 *
 * Exige marcador valido em TODOS os ativos de negocio sobreviventes (10 PCs +
 * ERP), com os 2 terminais de TI excluidos, e ao menos uma criacao valida feita
 * pela propria equipe.
 */
import { describe, expect, it } from 'vitest';
import { advanceTime, applyCommand } from '../../../apps/api/src/engine/engine.js';
import type { EngineRunState } from '../../../apps/api/src/engine/state.js';
import { isProtectionWin } from '../../../apps/api/src/engine/terminal-conditions.js';
import { CTX, assetById, buildState } from './fixtures.js';

/** Cria o marcador em todos os ativos de negocio nao criptografados. */
function protectAllBusiness(state: EngineRunState, gameTimeMs = 1000, name = 'RAFUA') {
  let current = state;
  let lastResult = applyCommand(
    current,
    { type: 'CREATE_FILE', assetId: current.assets[0]!.assetId, name },
    gameTimeMs,
    CTX,
  );
  current = state;

  const targets = state.assets.filter(
    (a) => (a.role === 'BUSINESS_PC' || a.role === 'ERP') && a.condition !== 'ENCRYPTED',
  );
  for (const asset of targets) {
    lastResult = applyCommand(
      current,
      { type: 'CREATE_FILE', assetId: asset.assetId, name },
      gameTimeMs,
      CTX,
    );
    current = lastResult.state;
  }
  return lastResult;
}

/** Estado em que a equipe ja acertou o diagnostico do SIEM. */
function solvedState(): EngineRunState {
  return { ...buildState(), diagnosisSolved: true };
}

describe('marco de protecao sem diagnostico', () => {
  it('proteger todos os sobreviventes NAO encerra a rodada, mas avisa e pontua', () => {
    const out = protectAllBusiness(buildState());

    expect(out.state.status).toBe('ACTIVE');
    expect(out.state.score).toBe(500);
    expect(out.events.filter((e) => e.type === 'ASSETS_PROTECTED')).toHaveLength(1);
    expect(out.events.find((e) => e.type === 'RUN_ENDED')).toBeUndefined();
  });

  it('o marco acontece uma unica vez', () => {
    const protectedState = protectAllBusiness(buildState()).state;
    const target = protectedState.assets.find((a) => a.role === 'BUSINESS_PC')!;
    const again = applyCommand(
      protectedState,
      { type: 'CREATE_FILE', assetId: target.assetId, name: 'rafua' },
      2000,
      CTX,
    );
    expect(again.events.filter((e) => e.type === 'ASSETS_PROTECTED')).toHaveLength(0);
    expect(again.state.score).toBe(500);
  });

  it('o diagnostico correto depois do marco encerra com vitoria, sem pontuar a protecao de novo', () => {
    const protectedState = protectAllBusiness(buildState()).state;
    const out = advanceTime({ ...protectedState, diagnosisSolved: true }, 2000);

    expect(out.state.status).toBe('WON_PROTECTION');
    expect(out.state.score).toBe(500);
    expect(out.events.filter((e) => e.type === 'ASSETS_PROTECTED')).toHaveLength(0);
    expect(out.events.find((e) => e.type === 'RUN_ENDED')?.payload).toMatchObject({
      status: 'WON_PROTECTION',
    });
  });
});

describe('T038 vitoria por protecao (com diagnostico resolvido)', () => {
  it('concede 500 pontos e status WON_PROTECTION uma unica vez', () => {
    const base = solvedState();
    const out = protectAllBusiness(base);

    expect(out.state.status).toBe('WON_PROTECTION');
    expect(out.state.score).toBe(500);

    const ended = out.events.find((e) => e.type === 'RUN_ENDED');
    expect(ended?.payload).toMatchObject({ status: 'WON_PROTECTION', lostAssetsCount: 0 });
    const scoreEvents = out.events.filter((e) => e.type === 'SCORE_CHANGED');
    expect(scoreEvents).toHaveLength(1);
    expect(out.scores.filter((s) => s.kind === 'PROTECTION_WIN')).toHaveLength(1);
  });

  it('nao vence se faltar o marcador em um unico ativo de negocio', () => {
    const base = buildState();
    let current = base;
    const targets = base.assets.filter(
      (a) => a.role === 'BUSINESS_PC' || a.role === 'ERP',
    );
    // Protege todos menos o ERP.
    for (const asset of targets.filter((a) => a.role !== 'ERP')) {
      current = applyCommand(
        current,
        { type: 'CREATE_FILE', assetId: asset.assetId, name: 'rafua' },
        1000,
        CTX,
      ).state;
    }
    expect(isProtectionWin(current)).toBe(false);
    expect(current.status).toBe('ACTIVE');
  });

  it('os terminais de TI estao FORA da verificacao de vitoria', () => {
    const base = solvedState();
    const out = protectAllBusiness(base);
    expect(out.state.status).toBe('WON_PROTECTION');
    // Nenhum console de TI recebeu o marcador.
    expect(assetById(out.state, 'TI-SEC').files).toHaveLength(0);
    expect(assetById(out.state, 'TI-SIEM').files).toHaveLength(0);
  });

  it('nao vence apenas com o marcador pre-existente do paciente zero', () => {
    const base = buildState();
    // Nenhuma criacao pela equipe: teamCreatedMarker permanece falso.
    expect(base.teamCreatedMarker).toBe(false);
    expect(isProtectionWin(base)).toBe(false);
  });

  it('nomes com extensao, ponto final ou espaco nao satisfazem a protecao', () => {
    const base = buildState();
    const target = base.assets.find((a) => a.role === 'BUSINESS_PC' && a.files.length === 0)!;

    const withExt = applyCommand(
      base,
      { type: 'CREATE_FILE', assetId: target.assetId, name: 'rafua.txt' },
      1000,
      CTX,
    );
    // Cria um arquivo comum, sem efeito de protecao.
    expect(withExt.result).toBe('FILE_CREATED');
    expect(withExt.state.teamCreatedMarker).toBe(false);

    for (const bad of ['rafua.', 'rafua ', ' rafua', 'sub/rafua', '..\\rafua']) {
      const out = applyCommand(
        base,
        { type: 'CREATE_FILE', assetId: target.assetId, name: bad },
        1000,
        CTX,
      );
      expect(out.result, `nome ${JSON.stringify(bad)} deveria ser rejeitado`).toBe(
        'REJECTED_INVALID_NAME',
      );
    }
  });

  it('aceita o marcador com qualquer caixa (case-insensitive)', () => {
    const base = buildState();
    const target = base.assets.find((a) => a.role === 'BUSINESS_PC' && a.files.length === 0)!;
    for (const variant of ['RAFUA', 'rafua', 'Rafua', 'rAfUa']) {
      const out = applyCommand(
        base,
        { type: 'CREATE_FILE', assetId: target.assetId, name: variant },
        1000,
        CTX,
      );
      expect(out.result).toBe('FILE_CREATED');
      expect(out.state.teamCreatedMarker, `variante ${variant}`).toBe(true);
    }
  });

  it('vence com ativos perdidos e informa quantos foram perdidos', () => {
    const base = solvedState();
    // Deixa o primeiro PC ser criptografado.
    const afterLoss = advanceTime(base, base.cadence.firstAlertMs + base.cadence.containmentWindowMs);
    const lost = afterLoss.state.assets.filter((a) => a.condition === 'ENCRYPTED');
    expect(lost).toHaveLength(1);

    const out = protectAllBusiness(afterLoss.state, 70_000);
    expect(out.state.status).toBe('WON_PROTECTION');
    const ended = out.events.find((e) => e.type === 'RUN_ENDED');
    expect(ended?.payload).toMatchObject({ status: 'WON_PROTECTION', lostAssetsCount: 1 });
  });

  it('cancela eventos futuros e congela a pontuacao ao vencer', () => {
    const base = solvedState();
    const out = protectAllBusiness(base);
    expect(out.state.scheduled.every((e) => e.status !== 'PENDING')).toBe(true);

    // Nenhum alerta novo depois da vitoria.
    const later = advanceTime(out.state, base.cadence.roundDurationMs);
    expect(later.events.filter((e) => e.type === 'ASSET_ALERT_STARTED')).toHaveLength(0);
    expect(later.state.score).toBe(500);
    expect(later.state.status).toBe('WON_PROTECTION');
  });

  it('rejeita comandos apos o encerramento da rodada', () => {
    const base = solvedState();
    const won = protectAllBusiness(base).state;
    const target = won.assets.find((a) => a.role === 'BUSINESS_PC')!;
    const out = applyCommand(
      won,
      { type: 'CREATE_FILE', assetId: target.assetId, name: 'outro' },
      200_000,
      CTX,
    );
    expect(out.result).toBe('REJECTED_RUN_ENDED');
    expect(out.state.score).toBe(500);
  });

  it('criar o mesmo nome normalizado duas vezes e idempotente', () => {
    const base = buildState();
    const target = base.assets.find((a) => a.role === 'BUSINESS_PC' && a.files.length === 0)!;
    const first = applyCommand(
      base,
      { type: 'CREATE_FILE', assetId: target.assetId, name: 'notas' },
      1000,
      CTX,
    );
    const second = applyCommand(
      first.state,
      { type: 'CREATE_FILE', assetId: target.assetId, name: 'NOTAS' },
      2000,
      CTX,
    );
    const after = second.state.assets.find((a) => a.assetId === target.assetId);
    expect(after?.files.filter((f) => f === 'notas')).toHaveLength(1);
  });
});
