/**
 * T103 — Guardrails do sistema de som (FR-061, secao 13.4).
 *
 * Verifica, sem navegador:
 *   - nenhum som antes de um gesto explicito do usuario (nenhum `AudioContext`
 *     e criado fora de `enable()`);
 *   - deduplicacao por ID de evento de dominio (reconexao nao repete som);
 *   - `FILE_CREATED` nunca tem efeito sonoro (entregaria o marcador);
 *   - todos os sete efeitos da secao 13.4 tem rotulo textual equivalente.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_VOLUME,
  SOUND_EFFECT_LABELS,
  SoundSystem,
  effectForEvent,
  type SoundEffect,
} from '../../../apps/web/src/design/sound-system.js';

/** Espiao mínimo de WebAudio: conta quantos osciladores foram realmente criados. */
interface FakeAudio {
  contextsCreated: number;
  oscillatorsStarted: number;
  install(): void;
  uninstall(): void;
}

function fakeAudio(): FakeAudio {
  const state = { contextsCreated: 0, oscillatorsStarted: 0 };
  const scope = globalThis as Record<string, unknown>;
  const previous = scope.AudioContext;

  class FakeGain {
    gain = { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() };
    connect = vi.fn();
  }

  class FakeAudioContext {
    currentTime = 0;
    state = 'running';
    destination = {};
    constructor() {
      state.contextsCreated += 1;
    }
    createGain(): FakeGain {
      return new FakeGain();
    }
    createOscillator(): Record<string, unknown> {
      return {
        type: 'square',
        frequency: { setValueAtTime: vi.fn() },
        connect: vi.fn(),
        start: () => {
          state.oscillatorsStarted += 1;
        },
        stop: vi.fn(),
      };
    }
    resume = vi.fn(async () => undefined);
    suspend = vi.fn(async () => undefined);
    close = vi.fn(async () => undefined);
  }

  return {
    get contextsCreated() {
      return state.contextsCreated;
    },
    get oscillatorsStarted() {
      return state.oscillatorsStarted;
    },
    install() {
      scope.AudioContext = FakeAudioContext;
    },
    uninstall() {
      if (previous === undefined) delete scope.AudioContext;
      else scope.AudioContext = previous;
    },
  };
}

describe('SoundSystem — nenhum autoplay antes de gesto do usuario (FR-061)', () => {
  let audio: FakeAudio;

  beforeEach(() => {
    audio = fakeAudio();
    audio.install();
  });

  it('nao cria AudioContext nem toca nada antes de enable()', () => {
    const sounds = new SoundSystem();
    // Estado inicial: desligado e sem contexto.
    expect(sounds.state.enabled).toBe(false);
    expect(sounds.state.unlocked).toBe(false);

    const played = sounds.play('ALERT_STARTED', 'evt-1');
    expect(played).toBe(false);
    expect(audio.contextsCreated).toBe(0);
    expect(audio.oscillatorsStarted).toBe(0);

    audio.uninstall();
  });

  it('toca somente depois de enable(), que representa o gesto do usuario', () => {
    const sounds = new SoundSystem();
    sounds.enable();
    expect(sounds.state.unlocked).toBe(true);
    expect(audio.contextsCreated).toBe(1);

    expect(sounds.play('ALERT_STARTED', 'evt-a')).toBe(true);
    // O efeito de inicio de alerta sao dois bipes curtos: dois osciladores.
    expect(audio.oscillatorsStarted).toBe(2);

    audio.uninstall();
  });

  it('disable() silencia sem perder o volume ajustado', () => {
    const sounds = new SoundSystem();
    sounds.enable();
    sounds.setVolume(0.25);
    sounds.disable();

    expect(sounds.state.enabled).toBe(false);
    expect(sounds.state.volume).toBeCloseTo(0.25);
    expect(sounds.play('VICTORY', 'evt-v')).toBe(false);

    audio.uninstall();
  });

  it('o volume e limitado ao intervalo [0, 1]', () => {
    const sounds = new SoundSystem();
    expect(sounds.setVolume(5).volume).toBe(1);
    expect(sounds.setVolume(-3).volume).toBe(0);
    expect(sounds.setVolume(Number.NaN).volume).toBe(DEFAULT_VOLUME);
    audio.uninstall();
  });
});

describe('SoundSystem — deduplicacao por ID de evento (FR-061/FR-067)', () => {
  let audio: FakeAudio;

  beforeEach(() => {
    audio = fakeAudio();
    audio.install();
  });

  it('o mesmo eventId nunca toca duas vezes, como numa reconexao', () => {
    const sounds = new SoundSystem();
    sounds.enable();

    expect(sounds.play('ISOLATION_CONFIRMED', 'evt-42')).toBe(true);
    const afterFirst = audio.oscillatorsStarted;

    // Reentrega do MESMO evento apos reconectar.
    expect(sounds.play('ISOLATION_CONFIRMED', 'evt-42')).toBe(false);
    expect(audio.oscillatorsStarted).toBe(afterFirst);

    audio.uninstall();
  });

  it('IDs diferentes tocam normalmente', () => {
    const sounds = new SoundSystem();
    sounds.enable();
    expect(sounds.play('INVALID_ACTION', 'evt-1')).toBe(true);
    expect(sounds.play('INVALID_ACTION', 'evt-2')).toBe(true);
    audio.uninstall();
  });

  it('markEventAsPlayed suprime o som do backlog do snapshot inicial', () => {
    const sounds = new SoundSystem();
    sounds.enable();
    sounds.markEventAsPlayed('evt-antigo');
    expect(sounds.hasPlayedEvent('evt-antigo')).toBe(true);
    expect(sounds.play('ENCRYPTED', 'evt-antigo')).toBe(false);
    audio.uninstall();
  });
});

describe('effectForEvent — mapeamento de eventos de dominio', () => {
  it('cobre os sete eventos da secao 13.4', () => {
    expect(effectForEvent('ASSET_ALERT_STARTED')).toBe('ALERT_STARTED');
    expect(effectForEvent('ASSET_ISOLATED')).toBe('ISOLATION_CONFIRMED');
    expect(effectForEvent('ASSET_ENCRYPTED')).toBe('ENCRYPTED');
    expect(effectForEvent('DIAGNOSIS_RESULT', { accepted: true, correct: true })).toBe(
      'DIAGNOSIS_CORRECT',
    );
    expect(effectForEvent('ASSETS_PROTECTED')).toBe('VICTORY');
    expect(effectForEvent('RUN_ENDED', { status: 'WON_PROTECTION' })).toBe('VICTORY');
    expect(effectForEvent('RUN_ENDED', { status: 'LOST_ERP' })).toBe('DEFEAT');
    expect(effectForEvent('RUN_ENDED', { status: 'TIMEOUT' })).toBe('DEFEAT');
  });

  it('NUNCA associa som a criacao de arquivo — entregaria o marcador', () => {
    expect(effectForEvent('FILE_CREATED')).toBeNull();
    expect(effectForEvent('FILE_CREATED', { status: 'whatever' })).toBeNull();
  });

  it('um diagnostico incorreto nao usa o efeito de sucesso', () => {
    expect(effectForEvent('DIAGNOSIS_RESULT', { accepted: true, correct: false })).toBe(
      'INVALID_ACTION',
    );
  });

  it('submissao recusada (cooldown/limite) nao toca som de acerto nem de erro', () => {
    expect(effectForEvent('DIAGNOSIS_RESULT', { accepted: false, correct: false })).toBeNull();
  });

  it('eventos de estado sem significado sonoro nao tocam nada', () => {
    for (const type of ['CLOCK_SYNC', 'SCORE_CHANGED', 'PRESENCE_CHANGED', 'LOGS_AVAILABLE']) {
      expect(effectForEvent(type)).toBeNull();
    }
  });
});

describe('Feedback textual equivalente (FR-061)', () => {
  it('todo efeito tem rotulo textual', () => {
    const effects: SoundEffect[] = [
      'ALERT_STARTED',
      'ISOLATION_CONFIRMED',
      'INVALID_ACTION',
      'ENCRYPTED',
      'DIAGNOSIS_CORRECT',
      'VICTORY',
      'DEFEAT',
    ];
    for (const effect of effects) {
      expect(SOUND_EFFECT_LABELS[effect].length).toBeGreaterThan(0);
    }
    expect(Object.keys(SOUND_EFFECT_LABELS)).toHaveLength(effects.length);
  });

  it('nenhum rotulo revela o marcador de protecao', () => {
    const joined = Object.values(SOUND_EFFECT_LABELS).join(' ').toLowerCase();
    expect(joined).not.toContain('rafua');
  });
});

describe('Ambiente sem WebAudio', () => {
  it('enable() nao lanca e play() apenas nao emite som', () => {
    const scope = globalThis as Record<string, unknown>;
    const previous = scope.AudioContext;
    delete scope.AudioContext;

    const sounds = new SoundSystem();
    expect(() => sounds.enable()).not.toThrow();
    expect(sounds.state.unlocked).toBe(false);
    expect(sounds.play('VICTORY', 'evt-x')).toBe(false);

    if (previous !== undefined) scope.AudioContext = previous;
  });
});
