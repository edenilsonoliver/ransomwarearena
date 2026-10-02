/**
 * Sprite pixel-art de um servidor em rack (usado para o ERP).
 * Puramente decorativo — ver nota de guardrail em `PcSprite.tsx`.
 */
import type { PcVisualState } from './PcSprite.js';

export interface ServerSpriteProps {
  state: PcVisualState;
  animated?: boolean;
  size?: number;
}

const PALETTE: Record<PcVisualState, { frame: string; led: string }> = {
  normal: { frame: '#4a5578', led: '#39ff6a' },
  alert: { frame: '#6b5a2a', led: '#ffd166' },
  encrypted: { frame: '#6b2a33', led: '#ff4d5e' },
  isolated: { frame: '#3a4160', led: '#59dce8' },
};

export function ServerSprite({ state, animated = false, size = 48 }: ServerSpriteProps): JSX.Element {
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
      {/* rack */}
      <rect x="3" y="1" width="10" height="14" fill="#1b1f30" />
      <rect x="3" y="1" width="10" height="14" fill="none" stroke={colors.frame} strokeWidth="1" />
      {/* unidades do rack, cada uma com um LED */}
      {[3, 6, 9, 12].map((y) => (
        <g key={y}>
          <rect x="4" y={y} width="8" height="2" fill="#2a2e3f" />
          <rect x="11" y={y + 0.5} width="1" height="1" fill={colors.led}>
            {animated && (
              <animate
                attributeName="opacity"
                values="1;0.3;1"
                dur="0.8s"
                begin={`${y * 0.1}s`}
                repeatCount="indefinite"
              />
            )}
          </rect>
        </g>
      ))}
    </svg>
  );
}
