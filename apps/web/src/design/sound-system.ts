/**
 * T103 — Sistema de som (FR-061, secao 13.4 do documento fonte).
 *
 * Efeitos cobertos: inicio de alerta (dois bipes curtos retro), isolamento
 * confirmado (confirmacao ascendente), acao invalida (tom curto de erro),
 * criptografia (tom descendente), diagnostico correto (acorde breve), vitoria
 * (vinheta) e derrota/timeout (vinhetas distintas de encerramento).
 *
 * GUARDRAILS (nao negociaveis):
 *
 * 1. NENHUM autoplay. O `AudioContext` so e criado dentro de `enable()`, que por
 *    contrato e chamado a partir de um gesto explicito do usuario ("Ativar sons"
 *    no modal de regras). Sem esse gesto `play()` e um no-op silencioso — a
 *    implementacao respeita isso por design, e nao por confiar no bloqueio do
 *    navegador.
 * 2. Deduplicacao por ID de evento de dominio: reconectar e reprocessar eventos
 *    ja aplicados NAO repete som (FR-067).
 * 3. Feedback sonoro nunca e o unico canal: cada som corresponde a um estado ou
 *    texto ja visivel na interface. O som e redundancia, nao informacao.
 * 4. NAO existe efeito de "protecao correta" por arquivo criado: um som disparado
 *    a cada `FILE_CREATED` entregaria o marcador de protecao (secao 13.4). O
 *    unico som ligado a protecao e o de vitoria da rodada, ja publico.
 *
 * Os efeitos sao sintetizados via WebAudio (osciladores) em vez de arquivos
 * binarios: o bundle nao carrega assets de audio neste MVP e o resultado e o
 * mesmo vocabulario retro descrito em 13.4.
 */

/** Efeitos disponiveis — exatamente os da tabela 13.4. */
export type SoundEffect =
  | 'ALERT_STARTED'
  | 'ISOLATION_CONFIRMED'
  | 'INVALID_ACTION'
  | 'ENCRYPTED'
  | 'DIAGNOSIS_CORRECT'
  | 'VICTORY'
  | 'DEFEAT';

/** Rotulo textual equivalente a cada efeito (redundancia obrigatoria). */
export const SOUND_EFFECT_LABELS: Readonly<Record<SoundEffect, string>> = Object.freeze({
  ALERT_STARTED: 'Alerta de criptografia iniciado',
  ISOLATION_CONFIRMED: 'Isolamento confirmado',
  INVALID_ACTION: 'Acao invalida',
  ENCRYPTED: 'Host criptografado',
  DIAGNOSIS_CORRECT: 'Diagnostico correto',
  VICTORY: 'Vitoria da rodada',
  DEFEAT: 'Rodada encerrada sem vitoria',
});

export const SOUND_ENABLED_STORAGE_KEY = 'acme.soundEnabled';
export const SOUND_VOLUME_STORAGE_KEY = 'acme.soundVolume';

export const DEFAULT_VOLUME = 0.6;

/** Tamanho maximo do cache de deduplicacao, para nao crescer sem limite. */
const MAX_DEDUP_ENTRIES = 2_000;

/** Nota simples de um efeito: frequencia (Hz), inicio e duracao em segundos. */
interface Tone {
  readonly frequency: number;
  readonly startAt: number;
  readonly duration: number;
  readonly type: OscillatorType;
}

/**
 * Receitas dos efeitos. Ondas quadradas/triangulares dao o timbre retro de
 * console dos anos 1980 pedido pela secao 13.
 */
const RECIPES: Readonly<Record<SoundEffect, readonly Tone[]>> = Object.freeze({
  // Dois bipes curtos retro.
  ALERT_STARTED: [
    { frequency: 880, startAt: 0, duration: 0.09, type: 'square' },
    { frequency: 880, startAt: 0.14, duration: 0.09, type: 'square' },
  ],
  // Confirmacao ascendente.
  ISOLATION_CONFIRMED: [
    { frequency: 523, startAt: 0, duration: 0.08, type: 'triangle' },
    { frequency: 784, startAt: 0.08, duration: 0.12, type: 'triangle' },
  ],
  // Tom curto de erro.
  INVALID_ACTION: [{ frequency: 180, startAt: 0, duration: 0.14, type: 'square' }],
  // Tom descendente.
  ENCRYPTED: [
    { frequency: 440, startAt: 0, duration: 0.12, type: 'sawtooth' },
    { frequency: 220, startAt: 0.12, duration: 0.22, type: 'sawtooth' },
  ],
  // Acorde breve de sucesso.
  DIAGNOSIS_CORRECT: [
    { frequency: 523, startAt: 0, duration: 0.18, type: 'triangle' },
    { frequency: 659, startAt: 0, duration: 0.18, type: 'triangle' },
    { frequency: 784, startAt: 0, duration: 0.24, type: 'triangle' },
  ],
  // Vinheta de vitoria.
  VICTORY: [
    { frequency: 523, startAt: 0, duration: 0.12, type: 'square' },
    { frequency: 659, startAt: 0.12, duration: 0.12, type: 'square' },
    { frequency: 784, startAt: 0.24, duration: 0.12, type: 'square' },
    { frequency: 1046, startAt: 0.36, duration: 0.26, type: 'square' },
  ],
  // Vinheta de encerramento sem vitoria — distinta da de vitoria.
  DEFEAT: [
    { frequency: 392, startAt: 0, duration: 0.18, type: 'sawtooth' },
    { frequency: 311, startAt: 0.18, duration: 0.18, type: 'sawtooth' },
    { frequency: 233, startAt: 0.36, duration: 0.34, type: 'sawtooth' },
  ],
});

/** Construtor de `AudioContext`, com o prefixo legado do WebKit. */
type AudioContextCtor = new () => AudioContext;

function audioContextCtor(): AudioContextCtor | null {
  const scope = globalThis as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_VOLUME;
  return Math.min(1, Math.max(0, value));
}

function readStoredEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(SOUND_ENABLED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function readStoredVolume(): number {
  try {
    const raw = globalThis.localStorage?.getItem(SOUND_VOLUME_STORAGE_KEY);
    return raw === null || raw === undefined ? DEFAULT_VOLUME : clampVolume(Number.parseFloat(raw));
  } catch {
    return DEFAULT_VOLUME;
  }
}

export interface SoundState {
  readonly enabled: boolean;
  readonly volume: number;
  /** `true` somente depois de um gesto do usuario ter criado o contexto. */
  readonly unlocked: boolean;
}

/**
 * Sistema de som do jogo.
 *
 * A preferencia (ligado/desligado e volume) persiste por usuario/dispositivo em
 * `localStorage`, mas o CONTEXTO de audio nunca e criado a partir dela: mesmo com
 * `enabled=true` persistido, e preciso um novo gesto do usuario na sessao atual
 * (`enable()`) antes de qualquer som — e o mesmo motivo pelo qual o modal de
 * regras e obrigatorio a cada entrada.
 */
export class SoundSystem {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private enabledPref = readStoredEnabled();
  private volumePref = readStoredVolume();
  /** IDs de evento de dominio ja sonorizados (dedup, FR-061/FR-067). */
  private readonly playedEventIds = new Set<string>();
  /** Ordem de insercao, para descartar os mais antigos ao atingir o limite. */
  private readonly dedupOrder: string[] = [];

  get state(): SoundState {
    return {
      enabled: this.enabledPref,
      volume: this.volumePref,
      unlocked: this.context !== null,
    };
  }

  /**
   * Ativa o audio. DEVE ser chamado de dentro de um handler de gesto do usuario
   * (clique/tecla) — e o unico ponto onde o `AudioContext` e criado.
   */
  enable(): SoundState {
    this.enabledPref = true;
    this.persist();
    this.ensureContext();
    return this.state;
  }

  /** Silencia. O contexto e suspenso, mas as preferencias permanecem. */
  disable(): SoundState {
    this.enabledPref = false;
    this.persist();
    void this.context?.suspend?.().catch(() => undefined);
    return this.state;
  }

  setEnabled(enabled: boolean): SoundState {
    return enabled ? this.enable() : this.disable();
  }

  setVolume(volume: number): SoundState {
    this.volumePref = clampVolume(volume);
    this.persist();
    if (this.master && this.context) {
      this.master.gain.setValueAtTime(this.volumePref, this.context.currentTime);
    }
    return this.state;
  }

  /**
   * Toca um efeito.
   *
   * @param eventId ID do evento de dominio que originou o som. Quando informado,
   *   o mesmo ID nunca toca duas vezes — e o que impede repeticao de sons na
   *   reconexao, que reentrega eventos ja aplicados (FR-067).
   * @returns `true` se o som foi realmente emitido.
   */
  play(effect: SoundEffect, eventId?: string): boolean {
    if (eventId !== undefined) {
      if (this.playedEventIds.has(eventId)) return false;
      this.rememberEventId(eventId);
    }
    // Sem gesto de ativacao (contexto ausente) ou com som desligado: no-op.
    if (!this.enabledPref) return false;
    const context = this.context;
    const master = this.master;
    if (!context || !master) return false;

    // O contexto pode ter sido suspenso pelo navegador ao trocar de aba; o
    // `resume` aqui e retomada de um contexto JA desbloqueado por gesto.
    if (context.state === 'suspended') void context.resume?.().catch(() => undefined);

    const now = context.currentTime;
    for (const tone of RECIPES[effect]) {
      try {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = tone.type;
        oscillator.frequency.setValueAtTime(tone.frequency, now + tone.startAt);
        // Envelope curto: evita estalo no inicio e no fim da nota.
        gain.gain.setValueAtTime(0, now + tone.startAt);
        gain.gain.linearRampToValueAtTime(0.9, now + tone.startAt + 0.01);
        gain.gain.linearRampToValueAtTime(0, now + tone.startAt + tone.duration);
        oscillator.connect(gain);
        gain.connect(master);
        oscillator.start(now + tone.startAt);
        oscillator.stop(now + tone.startAt + tone.duration + 0.02);
      } catch {
        // Um no de audio indisponivel nunca pode quebrar o jogo.
        return false;
      }
    }
    return true;
  }

  /** `true` se este ID de evento ja foi sonorizado. */
  hasPlayedEvent(eventId: string): boolean {
    return this.playedEventIds.has(eventId);
  }

  /**
   * Marca um ID como ja sonorizado SEM tocar. Usado ao aplicar o snapshot
   * inicial (ou o backlog de uma reconexao): o estado entra na tela sem disparar
   * a trilha sonora de eventos passados.
   */
  markEventAsPlayed(eventId: string): void {
    if (!this.playedEventIds.has(eventId)) this.rememberEventId(eventId);
  }

  /** Libera os recursos de audio (desmontagem da aplicacao). */
  close(): void {
    void this.context?.close?.().catch(() => undefined);
    this.context = null;
    this.master = null;
  }

  private rememberEventId(eventId: string): void {
    this.playedEventIds.add(eventId);
    this.dedupOrder.push(eventId);
    while (this.dedupOrder.length > MAX_DEDUP_ENTRIES) {
      const oldest = this.dedupOrder.shift();
      if (oldest !== undefined) this.playedEventIds.delete(oldest);
    }
  }

  private ensureContext(): void {
    if (this.context) {
      void this.context.resume?.().catch(() => undefined);
      return;
    }
    const Ctor = audioContextCtor();
    if (!Ctor) return; // Ambiente sem WebAudio: o jogo segue com feedback visual.
    try {
      const context = new Ctor();
      const master = context.createGain();
      master.gain.setValueAtTime(this.volumePref, context.currentTime);
      master.connect(context.destination);
      this.context = context;
      this.master = master;
      void context.resume?.().catch(() => undefined);
    } catch {
      this.context = null;
      this.master = null;
    }
  }

  private persist(): void {
    try {
      globalThis.localStorage?.setItem(
        SOUND_ENABLED_STORAGE_KEY,
        this.enabledPref ? 'true' : 'false',
      );
      globalThis.localStorage?.setItem(SOUND_VOLUME_STORAGE_KEY, String(this.volumePref));
    } catch {
      // Sem persistencia: a preferencia vale apenas para esta sessao.
    }
  }
}

/**
 * Mapeia um evento de dominio publico para o efeito correspondente.
 *
 * `FILE_CREATED` retorna `null` DE PROPOSITO: tocar qualquer som de "protecao
 * correta" por arquivo criado entregaria o marcador de protecao (secao 13.4 e
 * FR-040). O acerto da protecao so e sonorizado pelo marco `ASSETS_PROTECTED`
 * (todos os sobreviventes protegidos) e pelo `RUN_ENDED` de vitoria.
 */
export function effectForEvent(
  eventType: string,
  payload?: { status?: string; accepted?: boolean; correct?: boolean } | undefined,
): SoundEffect | null {
  switch (eventType) {
    case 'ASSET_ALERT_STARTED':
      return 'ALERT_STARTED';
    case 'ASSET_ISOLATED':
      return 'ISOLATION_CONFIRMED';
    case 'ASSET_ENCRYPTED':
      return 'ENCRYPTED';
    case 'ASSETS_PROTECTED':
      return 'VICTORY';
    case 'DIAGNOSIS_RESULT':
      if (payload?.accepted === false) return null;
      return payload?.correct === true ? 'DIAGNOSIS_CORRECT' : 'INVALID_ACTION';
    case 'RUN_ENDED':
      return payload?.status === 'WON_PROTECTION' ? 'VICTORY' : 'DEFEAT';
    default:
      return null;
  }
}

/** Instancia compartilhada pela aplicacao. */
export const soundSystem = new SoundSystem();
