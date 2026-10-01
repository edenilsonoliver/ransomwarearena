/**
 * T102 — Reducao de movimento (FR-060).
 *
 * Verifica que a escolha explicita do jogador prevalece sobre a preferencia do
 * sistema NOS DOIS SENTIDOS, e que a classe de sinalizacao do alerta troca a
 * pulsacao por contorno fixo sem alterar o significado (o rotulo textual do
 * estado e independente desta funcao) nem o prazo de reacao (que e do servidor).
 */
import { describe, expect, it } from 'vitest';
import {
  alertSignalClass,
  resolveMotionPreference,
} from '../../../apps/web/src/design/motion-preferences.js';

describe('resolveMotionPreference — precedencia da escolha do jogador', () => {
  it('sem escolha explicita, segue o sistema', () => {
    expect(resolveMotionPreference(null, true).reducedMotion).toBe(true);
    expect(resolveMotionPreference(null, false).reducedMotion).toBe(false);
  });

  it('a escolha explicita "reduzir" vence um sistema que nao pede reducao', () => {
    const preference = resolveMotionPreference(true, false);
    expect(preference.reducedMotion).toBe(true);
    expect(preference.systemPrefersReduced).toBe(false);
    expect(preference.override).toBe(true);
  });

  it('a escolha explicita "nao reduzir" vence um sistema que pede reducao', () => {
    // Caso importante: uma media query isolada nao permitiria isso.
    const preference = resolveMotionPreference(false, true);
    expect(preference.reducedMotion).toBe(false);
    expect(preference.systemPrefersReduced).toBe(true);
  });
});

describe('alertSignalClass — contorno fixo substitui a pulsacao', () => {
  it('em modo normal usa apenas a classe pulsante', () => {
    expect(alertSignalClass(false)).toBe('acme-state-alert');
  });

  it('em modo reduzido acrescenta a classe de contorno fixo', () => {
    const className = alertSignalClass(true);
    expect(className).toContain('acme-state-alert');
    expect(className).toContain('acme-state-alert-static');
  });

  it('nos dois modos a classe base do estado de alerta e mantida', () => {
    // O MESMO significado informativo em ambos os modos: um ativo em alerta
    // continua identificado como tal, e o rotulo textual nao depende disto.
    for (const reduced of [true, false]) {
      expect(alertSignalClass(reduced).split(' ')).toContain('acme-state-alert');
    }
  });
});
