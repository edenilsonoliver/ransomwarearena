/**
 * Placa de rede (T062) — FR-024.
 *
 * O botao "Desativar placa" fica habilitado SOMENTE quando o ativo esta em
 * ALERT. Vale 5 pontos, uma unica vez por ativo, e e alternativa nao cumulativa
 * ao bloqueio por firewall (10 pontos).
 */
import type { PublicAsset } from '@acme/contracts';

export interface NetworkAdapterPanelProps {
  asset: PublicAsset;
  busy?: boolean;
  onDisable(): void;
}

export function NetworkAdapterPanel({
  asset,
  busy,
  onDisable,
}: NetworkAdapterPanelProps): JSX.Element {
  const alreadyDisabled = asset.connectivity === 'NIC_DISABLED';
  const isolatedByFirewall = asset.connectivity === 'ISOLATED_FW';
  const canDisable = asset.condition === 'ALERT' && !alreadyDisabled && !busy;

  return (
    <section className="acme-panel" aria-label="Placa de rede">
      <h3 style={{ fontSize: 14, marginTop: 0 }}>Placa de rede</h3>
      <dl style={{ fontSize: 13, margin: 0 }}>
        <dt style={{ color: 'var(--acme-furniture)' }}>Adaptador</dt>
        <dd style={{ margin: '0 0 6px' }}>ACME Virtual Ethernet #1</dd>
        <dt style={{ color: 'var(--acme-furniture)' }}>Situacao</dt>
        {/* T101: mudanca de conectividade e anunciada por leitor de tela. */}
        <dd style={{ margin: 0 }} data-testid="nic-status" aria-live="polite">
          {alreadyDisabled
            ? 'Desativada'
            : isolatedByFirewall
              ? 'Ativa (trafego bloqueado no firewall)'
              : 'Ativa'}
        </dd>
      </dl>

      <button
        type="button"
        onClick={onDisable}
        disabled={!canDisable}
        data-testid="disable-nic"
        style={{ marginTop: 8 }}
      >
        Desativar placa
      </button>

      {asset.condition !== 'ALERT' && !alreadyDisabled && (
        <p style={{ fontSize: 12, color: 'var(--acme-furniture)' }}>
          Disponivel apenas durante um alerta de criptografia neste host.
        </p>
      )}
    </section>
  );
}
