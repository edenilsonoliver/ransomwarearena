/**
 * Sprite pixel-art de um terminal/radar de SIEM, usado no cabecalho do console
 * de investigacao. Puramente decorativo.
 */
export interface SiemTerminalSpriteProps {
  size?: number;
  animated?: boolean;
}

export function SiemTerminalSprite({
  size = 40,
  animated = false,
}: SiemTerminalSpriteProps): JSX.Element {
  return (
    <svg
      className="acme-pixel-sprite"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      role="presentation"
      aria-hidden="true"
    >
      {/* moldura do terminal */}
      <rect x="1" y="2" width="14" height="10" fill="#1b1f30" stroke="#2a2e3f" strokeWidth="1" />
      {/* tela */}
      <rect x="2.5" y="3.5" width="11" height="7" fill="#041006" />
      {/* varredura de radar: linha que cruza a tela */}
      <rect x="2.5" y="6.8" width="11" height="0.6" fill="#39ff6a" opacity="0.8">
        {animated && (
          <animate attributeName="y" values="3.5;10.5;3.5" dur="2.4s" repeatCount="indefinite" />
        )}
      </rect>
      {/* "blips" de log */}
      <rect x="5" y="5" width="0.8" height="0.8" fill="#39ff6a" />
      <rect x="9" y="8" width="0.8" height="0.8" fill="#ffd166" />
      <rect x="11" y="5.5" width="0.8" height="0.8" fill="#39ff6a" />
      {/* pe */}
      <rect x="6" y="12" width="4" height="1.5" fill="#2a2e3f" />
      <rect x="4" y="13.5" width="8" height="1" fill="#2a2e3f" />
    </svg>
  );
}
