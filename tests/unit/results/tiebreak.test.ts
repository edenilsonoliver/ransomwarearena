/**
 * T088 — Critérios de desempate da classificação final (FR-054).
 *
 * Ordem: (1) maior pontuação; (2) menor quantidade de ativos de negócio
 * criptografados; (3) menor tempo de conclusão, considerado APENAS entre as
 * equipes empatadas que venceram por proteção; (4) persistindo o empate, as
 * equipes compartilham a posição.
 *
 * O teste exercita a função PURA `rankRuns` — sem banco, sem HTTP.
 */
import { describe, expect, it } from 'vitest';
import { rankRuns, type RankableRun } from '../../../apps/api/src/modules/results/ranking-service.js';

function run(partial: Partial<RankableRun> & { runId: string }): RankableRun {
  return {
    teamName: partial.runId.toUpperCase(),
    score: 0,
    status: 'TIMEOUT',
    encryptedBusinessAssets: 0,
    endedAtGameMs: null,
    ...partial,
  };
}

describe('rankRuns — critério 1: maior pontuação', () => {
  it('ordena por pontuação decrescente', () => {
    const ranked = rankRuns([
      run({ runId: 'a', score: 500 }),
      run({ runId: 'b', score: 1010 }),
      run({ runId: 'c', score: 15 }),
    ]);
    expect(ranked.map((r) => r.runId)).toEqual(['b', 'a', 'c']);
    expect(ranked.map((r) => r.position)).toEqual([1, 2, 3]);
  });

  it('nao aplica nenhum desempate quando as pontuacoes diferem', () => {
    // A equipe com MENOS pontos perdeu menos ativos e terminou antes; nada
    // disso importa, porque a pontuacao e o primeiro critério e ja decide.
    const ranked = rankRuns([
      run({ runId: 'menos-pontos', score: 500, encryptedBusinessAssets: 0, endedAtGameMs: 1 }),
      run({ runId: 'mais-pontos', score: 1000, encryptedBusinessAssets: 9, endedAtGameMs: 999_999 }),
    ]);
    expect(ranked[0]?.runId).toBe('mais-pontos');
    expect(ranked[0]?.tiebreakApplied).toBeNull();
  });
});

describe('rankRuns — critério 2: menor quantidade de ativos criptografados', () => {
  it('empate em pontos e resolvido por menos ativos de negocio criptografados', () => {
    const ranked = rankRuns([
      run({ runId: 'perdeu-5', score: 510, encryptedBusinessAssets: 5 }),
      run({ runId: 'perdeu-2', score: 510, encryptedBusinessAssets: 2 }),
    ]);
    expect(ranked.map((r) => r.runId)).toEqual(['perdeu-2', 'perdeu-5']);
    expect(ranked.map((r) => r.position)).toEqual([1, 2]);
    expect(ranked[0]?.tiebreakApplied).toBe('ENCRYPTED_ASSETS');
    expect(ranked[1]?.tiebreakApplied).toBe('ENCRYPTED_ASSETS');
  });

  it('o critério de ativos precede o de tempo', () => {
    // `lenta` perdeu menos ativos porem terminou depois: ela ganha, porque o
    // numero de ativos criptografados e avaliado ANTES do tempo.
    const ranked = rankRuns([
      run({
        runId: 'rapida',
        score: 1010,
        status: 'WON_PROTECTION',
        encryptedBusinessAssets: 4,
        endedAtGameMs: 10_000,
      }),
      run({
        runId: 'lenta',
        score: 1010,
        status: 'WON_PROTECTION',
        encryptedBusinessAssets: 1,
        endedAtGameMs: 500_000,
      }),
    ]);
    expect(ranked.map((r) => r.runId)).toEqual(['lenta', 'rapida']);
    expect(ranked[0]?.tiebreakApplied).toBe('ENCRYPTED_ASSETS');
  });
});

describe('rankRuns — critério 3: tempo apenas entre vencedoras por protecao', () => {
  it('desempata por menor tempo quando AMBAS venceram por protecao', () => {
    const ranked = rankRuns([
      run({
        runId: 'tarde',
        score: 1010,
        status: 'WON_PROTECTION',
        encryptedBusinessAssets: 3,
        endedAtGameMs: 400_000,
      }),
      run({
        runId: 'cedo',
        score: 1010,
        status: 'WON_PROTECTION',
        encryptedBusinessAssets: 3,
        endedAtGameMs: 120_000,
      }),
    ]);
    expect(ranked.map((r) => r.runId)).toEqual(['cedo', 'tarde']);
    expect(ranked.map((r) => r.position)).toEqual([1, 2]);
    expect(ranked[0]?.tiebreakApplied).toBe('COMPLETION_TIME');
  });

  it('se apenas UMA das empatadas venceu por protecao, ela leva o desempate', () => {
    // Mesmo tendo terminado MUITO depois, a vencedora por protecao passa a
    // frente: o criterio de tempo so e elegivel para vencedoras por protecao,
    // e ha exatamente uma.
    const ranked = rankRuns([
      run({
        runId: 'timeout-rapida',
        score: 1010,
        status: 'TIMEOUT',
        encryptedBusinessAssets: 3,
        endedAtGameMs: 5_000,
      }),
      run({
        runId: 'protecao-lenta',
        score: 1010,
        status: 'WON_PROTECTION',
        encryptedBusinessAssets: 3,
        endedAtGameMs: 900_000,
      }),
    ]);
    expect(ranked.map((r) => r.runId)).toEqual(['protecao-lenta', 'timeout-rapida']);
    expect(ranked.map((r) => r.position)).toEqual([1, 2]);
    expect(ranked[0]?.tiebreakApplied).toBe('COMPLETION_TIME');
  });

  it('NENHUMA das empatadas venceu por protecao: o tempo nao desempata', () => {
    const ranked = rankRuns([
      run({
        runId: 'timeout-lenta',
        score: 15,
        status: 'TIMEOUT',
        encryptedBusinessAssets: 9,
        endedAtGameMs: 900_000,
      }),
      run({
        runId: 'erp-rapida',
        score: 15,
        status: 'LOST_ERP',
        encryptedBusinessAssets: 9,
        endedAtGameMs: 100_000,
      }),
    ]);
    // Empate persistente: posicao compartilhada, nenhum desempate aplicado.
    expect(ranked.map((r) => r.position)).toEqual([1, 1]);
    expect(ranked.every((r) => r.tiebreakApplied === null)).toBe(true);
    expect(ranked.every((r) => r.sharedPosition)).toBe(true);
  });

  it('MAIS DE UMA nao-vencedora empatada: o tempo nao decide entre elas', () => {
    // Tres empatadas, das quais UMA venceu por protecao. Essa assume a
    // primeira posicao; as duas restantes compartilham a segunda, porque o
    // tempo nao e criterio elegivel para elas.
    const ranked = rankRuns([
      run({
        runId: 'timeout-a',
        score: 510,
        status: 'TIMEOUT',
        encryptedBusinessAssets: 4,
        endedAtGameMs: 300_000,
      }),
      run({
        runId: 'protecao',
        score: 510,
        status: 'WON_PROTECTION',
        encryptedBusinessAssets: 4,
        endedAtGameMs: 800_000,
      }),
      run({
        runId: 'timeout-b',
        score: 510,
        status: 'LOST_ERP',
        encryptedBusinessAssets: 4,
        endedAtGameMs: 100_000,
      }),
    ]);
    expect(ranked[0]?.runId).toBe('protecao');
    expect(ranked[0]?.position).toBe(1);
    expect(ranked[0]?.sharedPosition).toBe(false);
    const rest = ranked.slice(1);
    expect(rest.map((r) => r.position)).toEqual([2, 2]);
    expect(rest.every((r) => r.sharedPosition)).toBe(true);
    expect(rest.every((r) => r.tiebreakApplied === null)).toBe(true);
  });

  it('duas vencedoras por protecao com o MESMO tempo compartilham a posicao', () => {
    const ranked = rankRuns([
      run({
        runId: 'x',
        score: 1010,
        status: 'WON_PROTECTION',
        encryptedBusinessAssets: 2,
        endedAtGameMs: 250_000,
      }),
      run({
        runId: 'y',
        score: 1010,
        status: 'WON_PROTECTION',
        encryptedBusinessAssets: 2,
        endedAtGameMs: 250_000,
      }),
    ]);
    expect(ranked.map((r) => r.position)).toEqual([1, 1]);
    expect(ranked.every((r) => r.sharedPosition)).toBe(true);
  });

  it('vencedora por protecao sem tempo registrado nao e elegivel ao desempate', () => {
    // `endedAtGameMs` nulo (dado inconsistente) nao pode virar "tempo zero" e
    // conceder vitoria indevida — a decisao conservadora e nao desempatar.
    const ranked = rankRuns([
      run({
        runId: 'sem-tempo',
        score: 1010,
        status: 'WON_PROTECTION',
        encryptedBusinessAssets: 2,
        endedAtGameMs: null,
      }),
      run({
        runId: 'com-tempo',
        score: 1010,
        status: 'WON_PROTECTION',
        encryptedBusinessAssets: 2,
        endedAtGameMs: 300_000,
      }),
    ]);
    expect(ranked.map((r) => r.runId)).toEqual(['com-tempo', 'sem-tempo']);
    expect(ranked[0]?.tiebreakApplied).toBe('COMPLETION_TIME');
  });
});

describe('rankRuns — critério 4: posicao compartilhada e posicoes subsequentes', () => {
  it('empate persistente compartilha a posicao e a proxima posicao pula', () => {
    // Duas empatadas em 1o lugar => a terceira equipe fica em 3o (nao em 2o).
    const ranked = rankRuns([
      run({ runId: 'topo-a', score: 1010, encryptedBusinessAssets: 3 }),
      run({ runId: 'topo-b', score: 1010, encryptedBusinessAssets: 3 }),
      run({ runId: 'ultima', score: 500, encryptedBusinessAssets: 8 }),
    ]);
    expect(ranked.map((r) => r.position)).toEqual([1, 1, 3]);
    expect(ranked[2]?.sharedPosition).toBe(false);
  });

  it('a ordem de empatados e estavel por nome de equipe (saida deterministica)', () => {
    const ranked = rankRuns([
      run({ runId: 'z', teamName: 'Zulu', score: 100, encryptedBusinessAssets: 1 }),
      run({ runId: 'a', teamName: 'Alfa', score: 100, encryptedBusinessAssets: 1 }),
    ]);
    expect(ranked.map((r) => r.teamName)).toEqual(['Alfa', 'Zulu']);
    expect(ranked.map((r) => r.position)).toEqual([1, 1]);
  });

  it('runs CANCELLED ficam fora do ranking competitivo (FR-009)', () => {
    const ranked = rankRuns([
      run({ runId: 'valida', score: 10 }),
      run({ runId: 'cancelada', score: 5000, status: 'CANCELLED' }),
    ]);
    expect(ranked.map((r) => r.runId)).toEqual(['valida']);
  });

  it('runs ainda ACTIVE ficam fora do ranking (a classificacao e final)', () => {
    const ranked = rankRuns([
      run({ runId: 'terminada', score: 10 }),
      run({ runId: 'jogando', score: 900, status: 'ACTIVE' }),
    ]);
    expect(ranked.map((r) => r.runId)).toEqual(['terminada']);
  });

  it('lista vazia devolve ranking vazio', () => {
    expect(rankRuns([])).toEqual([]);
  });
});
