/**
 * Fundo de escritorio pixel-art (divisorias, plantas, piso) usado como camada
 * decorativa atras do grid de ativos em `OfficeMap`/`ResponsiveLayout`.
 *
 * E um padrao SVG repetido via <pattern>, baixo custo de render, e fica atras
 * do conteudo real (pointer-events: none) para nao interferir em foco/clique.
 */
export function OfficeBackdrop(): JSX.Element {
  return (
    <svg
      className="acme-pixel-sprite"
      aria-hidden="true"
      role="presentation"
      preserveAspectRatio="xMidYMid slice"
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        opacity: 0.35,
        zIndex: 0,
      }}
    >
      <defs>
        <pattern id="acme-office-tile" width="48" height="48" patternUnits="userSpaceOnUse">
          {/* piso quadriculado */}
          <rect width="48" height="48" fill="#11162a" />
          <rect width="24" height="24" fill="#141a30" />
          <rect x="24" y="24" width="24" height="24" fill="#141a30" />
          {/* divisoria de mesa (canto) */}
          <rect x="2" y="2" width="10" height="2" fill="#2a2e3f" />
          <rect x="2" y="2" width="2" height="10" fill="#2a2e3f" />
          {/* planta estilizada */}
          <rect x="38" y="30" width="2" height="4" fill="#5a3a1e" />
          <rect x="35" y="24" width="8" height="6" fill="#2f7a3f" />
          <rect x="37" y="22" width="4" height="3" fill="#39944a" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#acme-office-tile)" />
    </svg>
  );
}
