/**
 * Modo telao: destaque da equipe que termina o desafio antes do tempo.
 * Funcoes puras do front, testadas sem navegador.
 */
import { describe, expect, it } from 'vitest';
import {
  computeFinishMarks,
  formatFinishTime,
  placeLabel,
} from '../../../apps/web/src/features/admin/presentation-highlight.js';

const run = (runId: string, status: string, endedAtGameMs: number | null) => ({
  runId,
  status,
  endedAtGameMs,
});

describe('computeFinishMarks', () => {
  it('rodada em andamento, tempo esgotado ou cancelada nao recebe marcacao', () => {
    const marks = computeFinishMarks([
      run('a', 'ACTIVE', null),
      run('b', 'TIMEOUT', 1_200_000),
      run('c', 'CANCELLED', 300_000),
    ]);
    expect(marks.size).toBe(0);
  });

  it('vitoria por protecao vira COMPLETED com o tempo de conclusao', () => {
    const marks = computeFinishMarks([run('a', 'WON_PROTECTION', 523_000), run('b', 'ACTIVE', null)]);
    expect(marks.get('a')).toEqual({ kind: 'COMPLETED', place: 1, atGameMs: 523_000 });
    expect(marks.has('b')).toBe(false);
  });

  it('a ordem de chegada segue o tempo de jogo, nao a ordem da lista', () => {
    const marks = computeFinishMarks([
      run('lenta', 'WON_PROTECTION', 900_000),
      run('rapida', 'WON_PROTECTION', 400_000),
      run('media', 'WON_PROTECTION', 600_000),
    ]);
    expect(marks.get('rapida')?.place).toBe(1);
    expect(marks.get('media')?.place).toBe(2);
    expect(marks.get('lenta')?.place).toBe(3);
  });

  it('empate no mesmo instante divide a posicao e a seguinte pula', () => {
    const marks = computeFinishMarks([
      run('x', 'WON_PROTECTION', 500_000),
      run('y', 'WON_PROTECTION', 500_000),
      run('z', 'WON_PROTECTION', 700_000),
    ]);
    expect(marks.get('x')?.place).toBe(1);
    expect(marks.get('y')?.place).toBe(1);
    expect(marks.get('z')?.place).toBe(3);
  });

  it('derrota por ERP e marcada como ELIMINATED, sem posicao, e nao entra na ordem de chegada', () => {
    const marks = computeFinishMarks([
      run('perdeu', 'LOST_ERP', 100_000),
      run('ganhou', 'WON_PROTECTION', 800_000),
    ]);
    expect(marks.get('perdeu')).toEqual({ kind: 'ELIMINATED', place: null, atGameMs: 100_000 });
    expect(marks.get('ganhou')?.place).toBe(1);
  });

  it('vencedora sem tempo informado ainda e destacada (e fica por ultimo)', () => {
    const marks = computeFinishMarks([
      run('sem-tempo', 'WON_PROTECTION', null),
      run('com-tempo', 'WON_PROTECTION', 300_000),
    ]);
    expect(marks.get('com-tempo')?.place).toBe(1);
    expect(marks.get('sem-tempo')).toMatchObject({ kind: 'COMPLETED', atGameMs: null });
  });
});

describe('formatFinishTime / placeLabel', () => {
  it('formata mm:ss do tempo de jogo', () => {
    expect(formatFinishTime(0)).toBe('00:00');
    expect(formatFinishTime(523_999)).toBe('08:43'); // trunca os ms, nao arredonda
    expect(formatFinishTime(1_200_000)).toBe('20:00');
  });

  it('sem tempo valido mostra --:--', () => {
    expect(formatFinishTime(null)).toBe('--:--');
    expect(formatFinishTime(-5)).toBe('--:--');
    expect(formatFinishTime(Number.NaN)).toBe('--:--');
  });

  it('rotulo da posicao', () => {
    expect(placeLabel(1)).toBe('1º a concluir');
    expect(placeLabel(2)).toBe('2º a concluir');
  });
});
