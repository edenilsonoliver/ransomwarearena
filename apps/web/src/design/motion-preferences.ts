/**
 * T102 — Modo de reducao de movimento (FR-060).
 *
 * A preferencia efetiva e a combinacao de:
 *   1. `prefers-reduced-motion: reduce` do sistema operacional;
 *   2. a escolha explicita do jogador no modal de regras ("Reduzir animacoes").
 *
 * A escolha explicita tem precedencia sobre o sistema, nos dois sentidos: um
 * jogador pode reduzir animacoes num sistema que nao pede isso, e pode reativar
 * a pulsacao mesmo com o sistema pedindo reducao.
 *
 * O efeito visual e aplicado via `document.documentElement` com
 * `data-reduced-motion="true"`, que `tokens.css` usa para trocar a pulsacao de
 * alerta por contorno fixo. GUARDRAIL DE JOGO: a reducao e puramente visual —
 * ela NAO altera prazos, tempo de reacao nem pontuacao, que sao decididos
 * exclusivamente pelo servidor (FR-060, FR-063).
 */

/** Chave de persistencia por usuario/dispositivo. */
export const REDUCED_MOTION_STORAGE_KEY = 'acme.reducedMotion';

/** Atributo no elemento raiz, lido por `tokens.css`. */
const ROOT_ATTRIBUTE = 'data-reduced-motion';

const MEDIA_QUERY = '(prefers-reduced-motion: reduce)';

/** Escolha explicita do jogador; `null` = "seguir o sistema". */
export type MotionOverride = boolean | null;

export interface MotionPreference {
  /** Valor efetivo aplicado a interface. */
  readonly reducedMotion: boolean;
  /** `true` quando o sistema operacional pede reducao. */
  readonly systemPrefersReduced: boolean;
  /** Escolha explicita do jogador, se houver. */
  readonly override: MotionOverride;
}

/**
 * `localStorage`/`matchMedia` podem lancar (modo privado, iframe restrito) ou
 * simplesmente nao existir em ambiente de teste sem DOM. Toda leitura e
 * defensiva: na duvida, nao reduzir (o default do jogo tem pulsacao).
 */
function safeReadStorage(): MotionOverride {
  try {
    const raw = globalThis.localStorage?.getItem(REDUCED_MOTION_STORAGE_KEY);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return null;
  } catch {
    return null;
  }
}

function safeWriteStorage(value: MotionOverride): void {
  try {
    if (value === null) globalThis.localStorage?.removeItem(REDUCED_MOTION_STORAGE_KEY);
    else globalThis.localStorage?.setItem(REDUCED_MOTION_STORAGE_KEY, value ? 'true' : 'false');
  } catch {
    // Persistencia indisponivel: a preferencia vale apenas para esta sessao.
  }
}

/** `true` se o sistema operacional pede reducao de movimento. */
export function systemPrefersReducedMotion(): boolean {
  try {
    return globalThis.matchMedia?.(MEDIA_QUERY).matches === true;
  } catch {
    return false;
  }
}

/** Combina sistema e escolha explicita, com precedencia da escolha explicita. */
export function resolveMotionPreference(
  override: MotionOverride,
  systemPrefersReduced: boolean,
): MotionPreference {
  return {
    reducedMotion: override === null ? systemPrefersReduced : override,
    systemPrefersReduced,
    override,
  };
}

/** Preferencia efetiva atual, sem tocar no DOM. */
export function readMotionPreference(): MotionPreference {
  return resolveMotionPreference(safeReadStorage(), systemPrefersReducedMotion());
}

/**
 * Reflete a preferencia no elemento raiz. O atributo e sempre escrito de forma
 * explicita (`true`/`false`) para que o valor efetivo seja inspecionavel por
 * teste automatizado, inclusive quando a origem e o sistema operacional.
 */
export function applyMotionPreference(preference: MotionPreference): void {
  const root = globalThis.document?.documentElement;
  if (!root) return;
  root.setAttribute(ROOT_ATTRIBUTE, preference.reducedMotion ? 'true' : 'false');
}

/** Grava a escolha explicita do jogador, aplica no DOM e devolve o efetivo. */
export function setReducedMotion(override: MotionOverride): MotionPreference {
  safeWriteStorage(override);
  const preference = resolveMotionPreference(override, systemPrefersReducedMotion());
  applyMotionPreference(preference);
  return preference;
}

/**
 * Inicializa na carga da aplicacao e observa mudancas do sistema. Enquanto o
 * jogador nao tiver escolha explicita, mudar a preferencia do sistema reflete
 * imediatamente na interface.
 *
 * Devolve uma funcao de limpeza do listener.
 */
export function initMotionPreferences(
  onChange?: (preference: MotionPreference) => void,
): () => void {
  applyMotionPreference(readMotionPreference());

  let media: MediaQueryList | undefined;
  try {
    media = globalThis.matchMedia?.(MEDIA_QUERY);
  } catch {
    media = undefined;
  }
  if (!media?.addEventListener) return () => undefined;

  const listener = (): void => {
    const preference = readMotionPreference();
    applyMotionPreference(preference);
    onChange?.(preference);
  };
  media.addEventListener('change', listener);
  return () => media?.removeEventListener('change', listener);
}

/**
 * Classe de sinalizacao de um ativo em alerta. Em modo reduzido a pulsacao e
 * trocada por contorno fixo — MESMO significado, MESMO tempo de reacao (o prazo
 * continua sendo do servidor). O rotulo textual do estado nunca depende disto.
 */
export function alertSignalClass(reducedMotion: boolean): string {
  return reducedMotion ? 'acme-state-alert acme-state-alert-static' : 'acme-state-alert';
}
