/**
 * Mapa do escritorio (T058) — FR-016, FR-018.
 *
 * Os 13 ativos sao botoes clicaveis e focaveis por teclado, agrupados por setor.
 * A inspecao mostra hostname, IP simulado, usuario ficticio e situacao visivel.
 * O estado nunca e comunicado apenas por cor: ha sempre um rotulo textual.
 */
import type { PublicAsset } from '@acme/contracts';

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

function stateClass(asset: PublicAsset): string {
  if (asset.condition === 'ENCRYPTED') return 'acme-state-encrypted';
  if (asset.condition === 'ALERT') return 'acme-state-alert';
  if (asset.connectivity !== 'CONNECTED') return 'acme-state-isolated';
  return 'acme-state-normal';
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
  const bySector = new Map<string, PublicAsset[]>();
  for (const asset of assets) {
    const sector = sectorOf(asset);
    bySector.set(sector, [...(bySector.get(sector) ?? []), asset]);
  }

  return (
    <section aria-label="Mapa do escritorio ACME">
      <h2>Escritorio ACME</h2>
      {/* Alertas importantes sao anunciados por leitor de tela. */}
      <p aria-live="polite" className="acme-visually-hidden">
        {assets.filter((a) => a.condition === 'ALERT').length} ativo(s) em alerta.
      </p>

      {SECTOR_ORDER.filter((s) => bySector.has(s)).map((sector) => (
        <div key={sector} style={{ marginBottom: 'var(--acme-gap)' }}>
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
                className={`acme-panel ${stateClass(asset)}`}
                aria-pressed={selectedAssetId === asset.assetId}
                // O rotulo acessivel carrega toda a informacao de inspecao.
                aria-label={`${asset.hostname}, ${asset.ip}, usuario ${asset.fictionalUser}, situacao: ${stateLabel(asset)}`}
                data-testid={`asset-${asset.inventoryCode}`}
                data-condition={asset.condition}
                data-connectivity={asset.connectivity}
                onClick={() => onSelect(asset.assetId)}
                style={{ textAlign: 'left', display: 'block' }}
              >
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
              </button>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
