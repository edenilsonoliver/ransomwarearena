/**
 * Expiracao de contencoes — o agente malicioso desfaz firewall / bloqueio de NIC
 * apos um tempo sorteado e o host volta a ser alvo.
 *
 * A protecao pelo marcador (RAFUA) e permanente e nunca e desfeita.
 */
import { describe, expect, it } from 'vitest';
import { advanceTime, applyCommand } from '../../../apps/api/src/engine/engine.js';
import {
  DEFAULT_CADENCE,
  type EngineRunState,
  type EngineScheduledEvent,
} from '../../../apps/api/src/engine/state.js';
import { CTX, assetById, buildState } from './fixtures.js';

const {
  firstAlertMs,
  alertIntervalMs,
  containmentWindowMs,
  containmentTtlMinMs,
  containmentTtlMaxMs,
  reattackDelayMs,
  erpAlertDelayMs,
  erpWindowMs,
} = DEFAULT_CADENCE;

type Method = 'FIREWALL' | 'NIC';

interface Contained {
  state: EngineRunState;
  assetId: string;
  containedAtMs: number;
  expire: EngineScheduledEvent;
}

const expireOf = (state: EngineRunState, assetId: string): EngineScheduledEvent[] =>
  state.scheduled.filter((e) => e.kind === 'CONTAINMENT_EXPIRE' && e.assetId === assetId);

/** Deixa o primeiro alvo entrar em ALERT e o contem 1s depois. */
function containFirstTarget(method: Method, base: EngineRunState = buildState()): Contained {
  const alerted = advanceTime(base, firstAlertMs).state;
  const target = alerted.assets.find((a) => a.condition === 'ALERT');
  if (!target) throw new Error('nenhum ativo em alerta');

  const at = firstAlertMs + 1000;
  const out = applyCommand(
    alerted,
    method === 'FIREWALL'
      ? { type: 'FIREWALL_BLOCK', assetId: target.assetId, targetIp: target.ip }
      : { type: 'DISABLE_NIC', assetId: target.assetId },
    at,
    CTX,
  );
  expect(out.result).toBe('CONTAINED');
  const [expire] = expireOf(out.state, target.assetId);
  if (!expire) throw new Error('contencao nao agendou a expiracao');
  return { state: out.state, assetId: target.assetId, containedAtMs: at, expire };
}

describe('agendamento da expiracao', () => {
  it('sorteia a duracao da contencao entre o minimo e o maximo configurados', () => {
    const { containedAtMs, expire } = containFirstTarget('FIREWALL');
    const ttl = expire.dueGameMs - containedAtMs;
    expect(ttl).toBeGreaterThanOrEqual(containmentTtlMinMs);
    expect(ttl).toBeLessThanOrEqual(containmentTtlMaxMs);
    expect(expire.status).toBe('PENDING');
  });

  it('e deterministico para a mesma seed e varia entre seeds', () => {
    const dueFor = (seed: string): number =>
      containFirstTarget('FIREWALL', { ...buildState(), scenarioSeed: seed }).expire.dueGameMs;

    expect(dueFor('seed-a')).toBe(dueFor('seed-a'));
    const distinct = new Set(['s1', 's2', 's3', 's4', 's5', 's6'].map(dueFor));
    expect(distinct.size).toBeGreaterThan(1);
  });

  it('firewall e NIC agendam a expiracao do mesmo modo', () => {
    expect(containFirstTarget('NIC').expire.kind).toBe('CONTAINMENT_EXPIRE');
  });

  it('nao agenda nada quando a expiracao esta desligada (maximo 0)', () => {
    const base = buildState({ cadence: { containmentTtlMaxMs: 0 } });
    const alerted = advanceTime(base, firstAlertMs).state;
    const target = alerted.assets.find((a) => a.condition === 'ALERT')!;
    const out = applyCommand(
      alerted,
      { type: 'DISABLE_NIC', assetId: target.assetId },
      firstAlertMs + 1000,
      CTX,
    );
    expect(out.result).toBe('CONTAINED');
    expect(expireOf(out.state, target.assetId)).toHaveLength(0);
  });
});

describe('quando a contencao expira', () => {
  it.each<Method>(['FIREWALL', 'NIC'])(
    'remove a protecao por %s, avisa a equipe e deixa o host suscetivel',
    (method) => {
      const { state, assetId, expire } = containFirstTarget(method);
      const before = state.assets.find((a) => a.assetId === assetId)!;

      // Um instante antes do prazo nada acontece.
      const early = advanceTime(state, expire.dueGameMs - 1);
      expect(early.events.some((e) => e.type === 'ASSET_PROTECTION_REMOVED')).toBe(false);
      expect(early.state.assets.find((a) => a.assetId === assetId)?.connectivity).toBe(
        before.connectivity,
      );

      const out = advanceTime(state, expire.dueGameMs);
      const after = out.state.assets.find((a) => a.assetId === assetId)!;
      expect(after.connectivity).toBe('CONNECTED');
      expect(after.condition).toBe('NORMAL');
      expect(after.revision).toBe(before.revision + 1);

      const removed = out.events.filter((e) => e.type === 'ASSET_PROTECTION_REMOVED');
      expect(removed).toHaveLength(1);
      expect(removed[0]).toMatchObject({
        gameTimeMs: expire.dueGameMs,
        payload: { assetId, method },
      });
      expect(out.state.scheduled.find((e) => e.id === expire.id)?.status).toBe('PROCESSED');
    },
  );

  it('agenda um novo ataque ao host apos o intervalo de reataque', () => {
    const { state, assetId, expire } = containFirstTarget('FIREWALL');
    const out = advanceTime(state, expire.dueGameMs);
    const again = out.state.scheduled.filter(
      (e) => e.kind === 'ALERT_START' && e.assetId === assetId && e.status === 'PENDING',
    );
    expect(again).toHaveLength(1);
    expect(again[0]?.dueGameMs).toBe(expire.dueGameMs + reattackDelayMs);
  });

  it('o novo ataque recoloca o host em ALERT; recontencao nao pontua de novo', () => {
    const { state, assetId, expire } = containFirstTarget('FIREWALL');
    const scoreAfterFirst = state.score;
    const reattackAt = expire.dueGameMs + reattackDelayMs;

    const attacked = advanceTime(state, reattackAt);
    const host = attacked.state.assets.find((a) => a.assetId === assetId)!;
    expect(host.condition).toBe('ALERT');
    expect(host.alertDeadlineMs).toBe(reattackAt + containmentWindowMs);
    expect(
      attacked.events.some((e) => e.type === 'ASSET_ALERT_STARTED' && e.payload.assetId === assetId),
    ).toBe(true);

    const recontained = applyCommand(
      attacked.state,
      { type: 'DISABLE_NIC', assetId },
      reattackAt + 1000,
      CTX,
    );
    expect(recontained.result).toBe('CONTAINED');
    expect(recontained.pointsAwarded).toBe(0);
    expect(recontained.state.score).toBe(scoreAfterFirst);
    // Cada ciclo agenda a sua propria expiracao.
    expect(expireOf(recontained.state, assetId)).toHaveLength(2);
    expect(expireOf(recontained.state, assetId).filter((e) => e.status === 'PENDING')).toHaveLength(1);
  });

  it('se a equipe nao reconter o host, ele e criptografado no novo ataque', () => {
    const { state, assetId, expire } = containFirstTarget('NIC');
    const reattackAt = expire.dueGameMs + reattackDelayMs;
    const out = advanceTime(state, reattackAt + containmentWindowMs);
    expect(out.state.assets.find((a) => a.assetId === assetId)?.condition).toBe('ENCRYPTED');
    expect(
      out.events.some((e) => e.type === 'ASSET_ENCRYPTED' && e.payload.assetId === assetId),
    ).toBe(true);
  });
});

describe('reprodutibilidade pela seed', () => {
  /** Sorteia a duracao da contencao do 1o alvo, renomeando todos os ids do estado. */
  const ttlWith = (rename: (json: string) => string, seed = 'seed-de-teste'): number => {
    const base = JSON.parse(rename(JSON.stringify({ ...buildState(), scenarioSeed: seed })));
    const alerted = advanceTime(base, firstAlertMs).state;
    const target = alerted.assets.find((a) => a.condition === 'ALERT')!;
    const out = applyCommand(
      alerted,
      { type: 'DISABLE_NIC', assetId: target.assetId },
      firstAlertMs + 1000,
      CTX,
    );
    const expire = out.state.scheduled.find((e) => e.kind === 'CONTAINMENT_EXPIRE')!;
    return expire.dueGameMs - (firstAlertMs + 1000);
  };

  it('a duracao da contencao depende da seed e do host, nao dos UUIDs aleatorios dos ativos', () => {
    // Mesmos hosts logicos com ids completamente diferentes = mesma duracao.
    expect(ttlWith((j) => j)).toBe(ttlWith((j) => j.replaceAll('asset-', 'outro-')));
    // E a seed continua mandando.
    const seeds = ['s1', 's2', 's3', 's4', 's5', 's6'].map((s) => ttlWith((j) => j, s));
    expect(new Set(seeds).size).toBeGreaterThan(1);
  });
});

describe('prazo de criptografia do alerta anterior', () => {
  it('nao criptografa o host no meio de um novo alerta (reataque antes do prazo antigo)', () => {
    // Contencao curta e reataque imediato: o novo alerta comeca ANTES de o prazo
    // do primeiro alerta vencer. Cadencia extrema, mas aceita pela configuracao.
    const base = buildState({
      cadence: {
        containmentWindowMs: 30_000,
        containmentTtlMinMs: 1000,
        containmentTtlMaxMs: 1000,
        reattackDelayMs: 0,
      },
    });
    const { state, assetId } = containFirstTarget('FIREWALL', base);

    const firstDeadline = firstAlertMs + 30_000;
    const reattackAt = firstAlertMs + 1000 + 1000; // contencao + TTL, sem atraso
    expect(reattackAt).toBeLessThan(firstDeadline);
    const secondDeadline = reattackAt + 30_000;

    // O prazo ANTIGO vence com o host em novo alerta: nada acontece.
    const atOldDeadline = advanceTime(state, firstDeadline);
    const mid = atOldDeadline.state.assets.find((a) => a.assetId === assetId)!;
    expect(mid.condition).toBe('ALERT');
    expect(mid.alertDeadlineMs).toBe(secondDeadline);
    expect(atOldDeadline.events.some((e) => e.type === 'ASSET_ENCRYPTED')).toBe(false);

    // O prazo NOVO e o que vale: sem contencao, criptografa nele.
    const atNewDeadline = advanceTime(atOldDeadline.state, secondDeadline);
    expect(atNewDeadline.state.assets.find((a) => a.assetId === assetId)?.condition).toBe(
      'ENCRYPTED',
    );
  });
});

describe('o marcador RAFUA permanece como protecao definitiva', () => {
  it('um host contido que ganhou o marcador mantem a configuracao e nao e reatacado', () => {
    const { state, assetId, expire } = containFirstTarget('FIREWALL');
    const marked = applyCommand(
      state,
      { type: 'CREATE_FILE', assetId, name: 'RAFUA' },
      firstAlertMs + 5000,
      CTX,
    );
    expect(marked.result).toBe('FILE_CREATED');

    const out = advanceTime(marked.state, expire.dueGameMs + reattackDelayMs + containmentWindowMs);
    const host = out.state.assets.find((a) => a.assetId === assetId)!;
    expect(host.connectivity).toBe('ISOLATED_FW');
    expect(host.condition).toBe('NORMAL');
    expect(out.events.some((e) => e.type === 'ASSET_PROTECTION_REMOVED')).toBe(false);
    expect(out.state.scheduled.find((e) => e.id === expire.id)?.status).toBe('SUPPRESSED');
    expect(
      out.state.scheduled.some(
        (e) => e.kind === 'ALERT_START' && e.assetId === assetId && e.status === 'PENDING',
      ),
    ).toBe(false);
  });

  it('o marcador criado apos o aviso suprime o reataque', () => {
    const { state, assetId, expire } = containFirstTarget('NIC');
    const warned = advanceTime(state, expire.dueGameMs);
    expect(warned.events.some((e) => e.type === 'ASSET_PROTECTION_REMOVED')).toBe(true);

    const marked = applyCommand(
      warned.state,
      { type: 'CREATE_FILE', assetId, name: 'rafua' },
      expire.dueGameMs + 1000,
      CTX,
    );
    expect(marked.result).toBe('FILE_CREATED');

    const out = advanceTime(marked.state, expire.dueGameMs + reattackDelayMs + 1000);
    const host = out.state.assets.find((a) => a.assetId === assetId)!;
    expect(host.condition).toBe('NORMAL');
    expect(
      out.events.some((e) => e.type === 'ASSET_ALERT_STARTED' && e.payload.assetId === assetId),
    ).toBe(false);
  });
});

describe('ERP', () => {
  it('reataca o ERP pelo alerta final, com a janela propria do ERP', () => {
    // Todos os PCs vulneraveis criptografados por inacao dispara o alerta do ERP.
    const lastEncryption = firstAlertMs + 8 * alertIntervalMs + containmentWindowMs;
    const trigger = lastEncryption + erpAlertDelayMs;
    const alerted = advanceTime(buildState(), trigger).state;
    const erp = assetById(alerted, 'ERP-01');
    expect(erp.condition).toBe('ALERT');

    const contained = applyCommand(
      alerted,
      { type: 'DISABLE_NIC', assetId: erp.assetId },
      trigger + 1000,
      CTX,
    );
    expect(contained.result).toBe('CONTAINED');
    const [expire] = expireOf(contained.state, erp.assetId);

    const released = advanceTime(contained.state, expire!.dueGameMs);
    const reattack = released.state.scheduled.find(
      (e) => e.assetId === erp.assetId && e.status === 'PENDING' && e.kind !== 'ROUND_TIMEOUT',
    );
    expect(reattack?.kind).toBe('ERP_FINAL_ALERT');

    const at = expire!.dueGameMs + reattackDelayMs;
    const again = advanceTime(released.state, at);
    expect(assetById(again.state, 'ERP-01').alertDeadlineMs).toBe(at + erpWindowMs);
  });
});
