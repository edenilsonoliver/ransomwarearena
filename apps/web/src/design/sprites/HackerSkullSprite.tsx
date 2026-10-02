/**
 * Simbolo de equipe (US3, modo telao): caveira com capuz estilo hacker, em
 * pixel art. Mesmo desenho para todas as equipes — a cor e que identifica
 * cada uma (definida pelo admin ao criar a equipe). Puramente decorativo.
 */
export interface HackerSkullSpriteProps {
  /** Cor da equipe (hex ou var CSS), aplicada ao capuz e ao brilho dos olhos. */
  color: string;
  size?: number;
}

export function HackerSkullSprite({ color, size = 64 }: HackerSkullSpriteProps): JSX.Element {
  return (
    <svg
      className="acme-pixel-sprite"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      role="presentation"
      aria-hidden="true"
    >
      {/* capuz */}
      <path
        d="M3 6 L3 4 Q3 1 8 1 Q13 1 13 4 L13 6 L14 7 L14 11 L2 11 L2 7 Z"
        fill={color}
      />
      {/* sombra interna do capuz */}
      <path d="M4 6 L4 4.5 Q4 2.5 8 2.5 Q12 2.5 12 4.5 L12 6 Z" fill="#05060a" opacity="0.45" />
      {/* rosto (caveira) visivel sob o capuz */}
      <rect x="4.5" y="6" width="7" height="5.5" fill="#e8ffe0" />
      {/* orbitas vazias (brilho na cor da equipe) */}
      <rect x="5.3" y="7.3" width="1.8" height="1.8" fill="#0a0f0a" />
      <rect x="8.9" y="7.3" width="1.8" height="1.8" fill="#0a0f0a" />
      <rect x="5.6" y="7.6" width="1.2" height="1.2" fill={color} />
      <rect x="9.2" y="7.6" width="1.2" height="1.2" fill={color} />
      {/* nariz */}
      <rect x="7.3" y="9" width="1.4" height="1.2" fill="#0a0f0a" />
      {/* dentes */}
      <rect x="5.3" y="10.3" width="5.4" height="1.2" fill="#c7d9bd" />
      <rect x="6.1" y="10.3" width="0.6" height="1.2" fill="#0a0f0a" />
      <rect x="7.4" y="10.3" width="0.6" height="1.2" fill="#0a0f0a" />
      <rect x="8.7" y="10.3" width="0.6" height="1.2" fill="#0a0f0a" />
      {/* aba do capuz sobre a testa */}
      <rect x="3.5" y="5" width="9" height="1.4" fill={color} />
    </svg>
  );
}
