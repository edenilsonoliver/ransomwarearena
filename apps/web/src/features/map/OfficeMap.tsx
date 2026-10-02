/**
 * Mapa do escritorio (T058) — FR-016, FR-018.
 *
 * Os 13 ativos sao botoes clicaveis e focaveis por teclado, agrupados por setor.
 * A inspecao mostra hostname, IP simulado, usuario ficticio e situacao visivel.
 * O estado nunca e comunicado apenas por cor: ha sempre um rotulo textual.
 */
import { useEffect, useState } from 'react';
import type { PublicAsset } from '@acme/contracts';
import { initMotionPreferences, readMotionPreference } from '../../design/motion-preferences.js';
import { PcSprite, type PcVisualState } from '../../design/sprites/PcSprite.js';
import { ServerSprite } from '../../design/sprites/ServerSprite.js';
import { OfficeBackdrop } from '../../design/sprites/OfficeBackdrop.js';

export interface OfficeMapProps {
  assets: PublicAsset[];
  selectedAssetId: string | null;
  onSelect(assetId: string): void;
}

/** Rotulo textual do estado — redundancia obrigatoria a cor (FR-060). */
export function stateLabel(asset: PublicAsset): string {
  if (asset.condition === 'ENCRYPTED') return 'Criptografado';
  if (asset.condition === 'ALERT') return 'Alerta de criptografia';
  if (asset.connectivity === 'ISOLATED_FW') return 'Isolado por firewall';
  if (asset.connectivity === 'NIC_DISABLED') return 'Placa de rede desativada';
  return 'Normal';
}

/**
 * Classe de estado. Em modo de reducao de movimento a pulsacao do alerta e
 * trocada por contorno fixo (FR-060) — o significado e o prazo de reacao sao os
 * mesmos, porque o prazo e do servidor.
 */
function stateClass(asset: PublicAsset, reducedMotion: boolean): string {
  if (asset.condition === 'ENCRYPTED') return 'acme-state-encrypted';
  if (asset.condition === 'ALERT')
    return reducedMotion ? 'acme-state-alert acme-state-alert-static' : 'acme-state-alert';
  if (asset.connectivity !== 'CONNECTED') return 'acme-state-isolated';
  return 'acme-state-normal';
}

/** Estado visual do sprite — mesma precedencia logica de `stateClass` (FR-060). */
function spriteState(asset: PublicAsset): PcVisualState {
  if (asset.condition === 'ENCRYPTED') return 'encrypted';
  if (asset.condition === 'ALERT') return 'alert';
  if (asset.connectivity !== 'CONNECTED') return 'isolated';
  return 'normal';
}

/** Setor derivado do codigo de inventario, para agrupar as ilhas de mesas. */
function sectorOf(asset: PublicAsset): string {
  const prefix = asset.inventoryCode.split('-')[0] ?? '';
  const map: Record<string, string> = {
    FIN: 'Financeiro',
    CTB: 'Contabilidade',
    RH: 'Recursos Humanos',
    SEC: 'Secretaria',
    TI: 'TI',
    ERP: 'Servidores',
  };
  return map[prefix] ?? 'Outros';
}

const SECTOR_ORDER = [
  'Financeiro',
  'Contabilidade',
  'Recursos Humanos',
  'Secretaria',
  'Servidores',
  'TI',
];

export function OfficeMap({ assets, selectedAssetId, onSelect }: OfficeMapProps): JSX.Element {
  // T102: a sinalizacao de alerta acompanha a preferencia de movimento vigente.
  const [reducedMotion, setReducedMotion] = useState(() => readMotionPreference().reducedMotion);
  useEffect(
    () => initMotionPreferences((preference) => setReducedMotion(preference.reducedMotion)),
    [],
  );

  const bySector = new Map<string, PublicAsset[]>();
  for (const asset of assets) {
    const sector = sectorOf(asset);
    bySector.set(sector, [...(bySector.get(sector) ?? []), asset]);
  }

  /**
   * Ordem de navegacao por setas — a mesma ordem visual, para que Setas e Tab
   * concordem. Home/End vao ao primeiro/ultimo ativo do mapa (FR-059).
   */
  const navigationOrder = SECTOR_ORDER.filter((s) => bySector.has(s)).flatMap(
    (sector) => bySector.get(sector) ?? [],
  );

  const focusAssetAt = (index: number): void => {
    const target = navigationOrder[index];
    if (!target) return;
    const element = globalThis.document?.querySelector<HTMLButtonElement>(
      `[data-testid="asset-${target.inventoryCode}"]`,
    );
    element?.focus();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, assetId: string): void => {
    const current = navigationOrder.findIndex((a) => a.assetId === assetId);
    if (current < 0) return;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        event.preventDefault();
        focusAssetAt(Math.min(navigationOrder.length - 1, current + 1));
        return;
      case 'ArrowLeft':
      case 'ArrowUp':
        event.preventDefault();
        focusAssetAt(Math.max(0, current - 1));
        return;
      case 'Home':
        event.preventDefault();
        focusAssetAt(0);
        return;
      case 'End':
        event.preventDefault();
        focusAssetAt(navigationOrder.length - 1);
        return;
      default:
        return;
    }
  };

  const alerts = assets.filter((a) => a.condition === 'ALERT');

  return (
    <section aria-label="Mapa do escritorio ACME" style={{ position: 'relative' }}>
      <OfficeBackdrop />
      <h2>Escritorio ACME</h2>
      {/*
       * Anuncio de alertas importantes. O texto cita apenas a QUANTIDADE e os
       * hostnames em alerta, nunca a contagem regressiva: anunciar cada segundo
       * tornaria o leitor de tela inutilizavel (secao 13.3).
       */}
      <p aria-live="polite" data-testid="map-alert-announcement" className="acme-visually-hidden">
        {alerts.length === 0
          ? 'Nenhum ativo em alerta.'
          : `${alerts.length} ativo(s) em alerta: ${alerts.map((a) => a.hostname).join(', ')}.`}
      </p>
      <p style={{ fontSize: 12, color: 'var(--acme-furniture)' }}>
        Use Tab ou as setas para percorrer os ativos e Enter para abrir o computador selecionado.
      </p>

      {SECTOR_ORDER.filter((s) => bySector.has(s)).map((sector) => (
        <div key={sector} style={{ marginBottom: 'var(--acme-gap)', position: 'relative', zIndex: 1 }}>
          <h3 style={{ fontSize: 14, margin: '8px 0' }}>{sector}</h3>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))',
              gap: 'var(--acme-gap)',
            }}
          >
            {(bySector.get(sector) ?? []).map((asset) => (
              <button
                key={asset.assetId}
                type="button"
                className={`acme-panel ${stateClass(asset, reducedMotion)}`}
                aria-pressed={selectedAssetId === asset.assetId}
                // O rotulo acessivel carrega toda a informacao de inspecao.
                aria-label={`${asset.hostname}, ${asset.ip}, usuario ${asset.fictionalUser}, situacao: ${stateLabel(asset)}`}
                data-testid={`asset-${asset.inventoryCode}`}
                data-condition={asset.condition}
                data-connectivity={asset.connectivity}
                data-reduced-motion={asset.condition === 'ALERT' ? String(reducedMotion) : undefined}
                onClick={() => onSelect(asset.assetId)}
                onKeyDown={(event) => handleKeyDown(event, asset.assetId)}
                style={{ textAlign: 'left', display: 'flex', gap: 8, alignItems: 'flex-start' }}
              >
                {asset.role === 'ERP' ? (
                  <ServerSprite
                    state={spriteState(asset)}
                    animated={asset.condition === 'ALERT' && !reducedMotion}
                  />
                ) : (
                  <PcSprite
                    state={spriteState(asset)}
                    animated={asset.condition === 'ALERT' && !reducedMotion}
                  />
                )}
                <span>
                  <strong style={{ fontFamily: 'var(--acme-font-pixel)' }}>{asset.hostname}</strong>
                  <br />
                  <span style={{ fontSize: 12, color: 'var(--acme-furniture)' }}>
                    {asset.ip} · {asset.fictionalUser}
                  </span>
                  <br />
                  <span style={{ fontSize: 12 }}>{stateLabel(asset)}</span>
                  {asset.condition === 'ALERT' && asset.alertDeadlineMs !== null && (
                    <>
                      <br />
                      <span style={{ fontSize: 12, color: 'var(--acme-alert)' }}>
                        Conter imediatamente
                      </span>
                    </>
                  )}
                </span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
