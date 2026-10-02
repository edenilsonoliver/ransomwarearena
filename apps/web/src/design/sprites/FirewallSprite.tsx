/**
 * Sprite pixel-art de um firewall (muro de tijolos com escudo), usado no
 * cabecalho do console de firewall. Puramente decorativo.
 */
export interface FirewallSpriteProps {
  size?: number;
}

export function FirewallSprite({ size = 40 }: FirewallSpriteProps): JSX.Element {
  return (
    <svg
      className="acme-pixel-sprite"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      role="presentation"
      aria-hidden="true"
    >
      {/* muro de tijolos */}
      {[0, 1, 2, 3].map((row) => (
        <g key={row}>
          {[0, 1, 2, 3].map((col) => (
            <rect
              key={col}
              x={col * 4 + (row % 2 === 0 ? 0 : -2)}
              y={10 + row * 1.5}
              width="3.5"
              height="1.2"
              fill="#b5551c"
              stroke="#5a2a0e"
              strokeWidth="0.2"
            />
          ))}
        </g>
      ))}
      {/* escudo */}
      <path
        d="M8 1 L13 3 V7 C13 10 10.5 12.5 8 14 C5.5 12.5 3 10 3 7 V3 Z"
        fill="#ffb000"
        stroke="#2e1e00"
        strokeWidth="0.5"
      />
      <path d="M8 3 L11 4.3 V7 C11 9 9.6 10.8 8 11.8 Z" fill="#0a0f0a" opacity="0.25" />
    </svg>
  );
}
