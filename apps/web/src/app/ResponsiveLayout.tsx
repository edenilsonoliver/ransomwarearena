/**
 * T104 — Layout responsivo (FR-062, secao 13.3 do documento fonte).
 *
 * Desktop (referencia 1366x768): mapa com painel lateral, os dois visiveis.
 * Celular/tablet estreito (referencia 390x844): alternancia entre mapa e painel
 * em tela cheia, com o HUD e os alertas sempre presentes acima da alternancia —
 * um alerta nunca pode ficar escondido atras da aba inativa.
 *
 * O mapa ganha zoom/arraste no modo estreito, mas o zoom NAO reduz fontes nem
 * alvos de toque: a escala e aplicada com `transform` a um contêiner que mantem
 * os tamanhos minimos (44x44) em qualquer nivel, e o zoom minimo e 1.
 *
 * Nenhuma decisao de jogo depende deste componente: ele apenas organiza a
 * apresentacao (FR-063).
 */
import { useCallback, useEffect, useRef, useState } from 'react';

/** Largura a partir da qual cabe mapa + painel lado a lado (1366px desktop). */
export const WIDE_LAYOUT_MIN_WIDTH = 900;

const MEDIA_QUERY = `(min-width: ${WIDE_LAYOUT_MIN_WIDTH}px)`;

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.25;

export type LayoutPane = 'map' | 'panel';

/** `true` quando ha largura para o layout de duas colunas. */
export function useWideLayout(): boolean {
  const [wide, setWide] = useState<boolean>(() => {
    try {
      // Sem `matchMedia` (SSR/teste sem DOM) assume-se desktop: e o layout que
      // mostra tudo, portanto nunca esconde um alerta.
      return globalThis.matchMedia?.(MEDIA_QUERY).matches ?? true;
    } catch {
      return true;
    }
  });

  useEffect(() => {
    let media: MediaQueryList | undefined;
    try {
      media = globalThis.matchMedia?.(MEDIA_QUERY);
    } catch {
      media = undefined;
    }
    if (!media?.addEventListener) return;
    const listener = (event: MediaQueryListEvent): void => setWide(event.matches);
    media.addEventListener('change', listener);
    setWide(media.matches);
    return () => media?.removeEventListener('change', listener);
  }, []);

  return wide;
}

export interface ResponsiveLayoutProps {
  /** HUD e avisos: sempre visiveis, em qualquer largura. */
  header?: React.ReactNode;
  /** Mapa do escritorio. */
  map: React.ReactNode;
  /** Painel lateral (desktop de host, firewall, placar). */
  panel: React.ReactNode;
  /** Rotulo da aba do painel, para dar contexto no modo estreito. */
  panelLabel?: string;
  /**
   * Pane a mostrar no modo estreito. Quando informado, o componente e controlado
   * pelo pai (por exemplo, selecionar um ativo no mapa abre o painel).
   */
  pane?: LayoutPane;
  onPaneChange?(pane: LayoutPane): void;
}

export function ResponsiveLayout({
  header,
  map,
  panel,
  panelLabel = 'Painel',
  pane,
  onPaneChange,
}: ResponsiveLayoutProps): JSX.Element {
  const wide = useWideLayout();
  const [internalPane, setInternalPane] = useState<LayoutPane>('map');
  const activePane = pane ?? internalPane;

  const selectPane = useCallback(
    (next: LayoutPane) => {
      setInternalPane(next);
      onPaneChange?.(next);
    },
    [onPaneChange],
  );

  if (wide) {
    return (
      <div data-testid="responsive-layout" data-layout="wide">
        {header}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)',
            gap: 'var(--acme-gap)',
            alignItems: 'start',
          }}
        >
          <div style={{ minWidth: 0 }}>{map}</div>
          <div style={{ display: 'grid', gap: 'var(--acme-gap)', alignContent: 'start', minWidth: 0 }}>
            {panel}
          </div>
        </div>
      </div>
    );
  }

  // --- Modo estreito: alternancia em tela cheia, HUD sempre acima. ---
  return (
    <div data-testid="responsive-layout" data-layout="narrow">
      {header}

      {/* `role="tablist"` com setas do teclado: a alternancia e operavel sem
          mouse e sem toque (FR-059). */}
      <div
        role="tablist"
        aria-label="Alternar entre mapa e painel"
        style={{ display: 'flex', gap: 8, margin: 'var(--acme-gap) 0' }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
            event.preventDefault();
            selectPane(activePane === 'map' ? 'panel' : 'map');
          }
        }}
      >
        <button
          type="button"
          role="tab"
          id="acme-tab-map"
          aria-selected={activePane === 'map'}
          aria-controls="acme-pane-map"
          tabIndex={activePane === 'map' ? 0 : -1}
          data-testid="pane-tab-map"
          onClick={() => selectPane('map')}
          style={{ flex: 1 }}
        >
          Mapa
        </button>
        <button
          type="button"
          role="tab"
          id="acme-tab-panel"
          aria-selected={activePane === 'panel'}
          aria-controls="acme-pane-panel"
          tabIndex={activePane === 'panel' ? 0 : -1}
          data-testid="pane-tab-panel"
          onClick={() => selectPane('panel')}
          style={{ flex: 1 }}
        >
          {panelLabel}
        </button>
      </div>

      {/* Os dois paineis permanecem montados: trocar de aba nao perde o estado
          de um formulario a meio preenchimento. O inativo fica `hidden`, portanto
          fora da ordem de foco. */}
      <div
        role="tabpanel"
        id="acme-pane-map"
        aria-labelledby="acme-tab-map"
        hidden={activePane !== 'map'}
        data-testid="pane-map"
      >
        <ZoomableMap>{map}</ZoomableMap>
      </div>
      <div
        role="tabpanel"
        id="acme-pane-panel"
        aria-labelledby="acme-tab-panel"
        hidden={activePane !== 'panel'}
        data-testid="pane-panel"
        style={{ display: activePane === 'panel' ? 'grid' : undefined, gap: 'var(--acme-gap)' }}
      >
        {panel}
      </div>
    </div>
  );
}

/**
 * Mapa com zoom e arraste no modo estreito.
 *
 * O zoom minimo e 1: nunca e possivel reduzir abaixo do tamanho legivel, o que
 * preservaria a regra de alvos de 44x44 (FR-062). O arraste usa eventos de
 * ponteiro (mouse e toque) e tem equivalente por teclado nos botoes.
 */
export function ZoomableMap({ children }: { children: React.ReactNode }): JSX.Element {
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const viewportRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  const clampZoom = (value: number): number =>
    Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));

  return (
    <div>
      <div
        style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, fontSize: 12 }}
      >
        <button
          type="button"
          data-testid="map-zoom-out"
          aria-label="Reduzir o zoom do mapa"
          disabled={zoom <= MIN_ZOOM}
          onClick={() => setZoom((z) => clampZoom(z - ZOOM_STEP))}
        >
          −
        </button>
        <span data-testid="map-zoom-level" aria-live="off">
          Zoom {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          data-testid="map-zoom-in"
          aria-label="Aumentar o zoom do mapa"
          disabled={zoom >= MAX_ZOOM}
          onClick={() => setZoom((z) => clampZoom(z + ZOOM_STEP))}
        >
          +
        </button>
      </div>

      <div
        ref={viewportRef}
        data-testid="map-viewport"
        // O arraste so faz sentido com o conteudo maior que a area visivel.
        style={{ overflow: 'auto', touchAction: zoom > MIN_ZOOM ? 'none' : 'auto' }}
        onPointerDown={(event) => {
          const viewport = viewportRef.current;
          if (!viewport || zoom <= MIN_ZOOM) return;
          dragRef.current = {
            x: event.clientX,
            y: event.clientY,
            left: viewport.scrollLeft,
            top: viewport.scrollTop,
          };
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          const viewport = viewportRef.current;
          if (!drag || !viewport) return;
          viewport.scrollLeft = drag.left - (event.clientX - drag.x);
          viewport.scrollTop = drag.top - (event.clientY - drag.y);
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onPointerCancel={() => {
          dragRef.current = null;
        }}
      >
        <div
          data-testid="map-zoom-surface"
          style={{
            // A escala amplia; ela nunca e menor que 1, portanto nenhuma fonte ou
            // alvo de toque encolhe abaixo do minimo legivel.
            transform: zoom === MIN_ZOOM ? undefined : `scale(${zoom})`,
            transformOrigin: 'top left',
            width: zoom === MIN_ZOOM ? 'auto' : `${100 / zoom}%`,
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
