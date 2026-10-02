/**
 * Sprite pixel-art de um PC de escritorio (torre + monitor + mesa).
 *
 * Puramente decorativo: o estado do ativo sempre tem rotulo textual equivalente
 * em quem usa este sprite (ver `OfficeMap.tsx`/`stateLabel`). O sprite nunca e a
 * UNICA fonte de informacao de estado (FR-060).
 */
export type PcVisualState = 'normal' | 'alert' | 'encrypted' | 'isolated';

export interface PcSpriteProps {
  state: PcVisualState;
  /** Pulsar no estado de alerta; desligado em reducao de movimento. */
  animated?: boolean;
  size?: number;
}

const PALETTE: Record<PcVisualState, { case: string; screen: string; glow: string }> = {
  normal: { case: '#4a5578', screen: '#39ff6a', glow: 'rgba(57,255,106,0.55)' },
  alert: { case: '#6b5a2a', screen: '#ffd166', glow: 'rgba(255,209,102,0.7)' },
  encrypted: { case: '#6b2a33', screen: '#ff4d5e', glow: 'rgba(255,77,94,0.7)' },
  isolated: { case: '#3a4160', screen: '#59dce8', glow: 'rgba(89,220,232,0.5)' },
};

/** PC de 16x16 "pixels" desenhado como grade de `<rect>` em um SVG com viewBox fixo. */
export function PcSprite({ state, animated = false, size = 48 }: PcSpriteProps): JSX.Element {
  const colors = PALETTE[state];
  return (
    <svg
      className="acme-pixel-sprite"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      role="presentation"
      aria-hidden="true"
    >
      {/* mesa */}
      <rect x="1" y="14" width="14" height="1" fill="#2a2e3f" />
      {/* torre */}
      <rect x="1" y="9" width="3" height="5" fill={colors.case} />
      <rect x="1" y="10" width="3" height="1" fill="#05060a" opacity="0.4" />
      {/* monitor: moldura */}
      <rect x="5" y="3" width="10" height="7" fill="#2a2e3f" />
      {/* monitor: tela */}
      <rect
        x="6"
        y="4"
        width="8"
        height="5"
        fill={colors.screen}
        opacity={animated ? undefined : 0.9}
      >
        {animated && (
          <animate attributeName="opacity" values="0.5;1;0.5" dur="1s" repeatCount="indefinite" />
        )}
      </rect>
      {/* pe do monitor */}
      <rect x="9" y="10" width="2" height="2" fill="#2a2e3f" />
      <rect x="7" y="12" width="6" height="1" fill="#2a2e3f" />
      {/* teclado */}
      <rect x="6" y="13" width="7" height="1" fill="#1b1f30" />
    </svg>
  );
}
