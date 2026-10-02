/**
 * Console do firewall simulado (T061) — FR-034, FR-035, FR-036.
 *
 * Acessivel a todos os membros da equipe simultaneamente. O formulario sugere o
 * nome da regra automaticamente; acao (`BLOCK`), direcao (entrada e saida) e
 * escopo (todo o trafego do host) sao fixos. Vale 10 pontos, uma vez por host.
 */
import { useState } from 'react';
import type { PublicAsset, PublicFirewallRule } from '@acme/contracts';
import { FirewallSprite } from '../../design/sprites/FirewallSprite.js';

export interface FirewallConsoleProps {
  assets: PublicAsset[];
  rules: PublicFirewallRule[];
  busy?: boolean;
  onCreateRule(assetId: string, targetIp: string): void;
}

/** Nome sugerido automaticamente, conforme o console do jogo. */
export function suggestRuleName(hostname: string): string {
  return `BLOQUEIO-${hostname.toUpperCase()}`;
}

export function FirewallConsole({
  assets,
  rules,
  busy,
  onCreateRule,
}: FirewallConsoleProps): JSX.Element {
  // Terminais de TI nunca sao alvo elegivel (FR-035).
  const targetable = assets.filter(
    (a) => a.role === 'BUSINESS_PC' || a.role === 'ERP',
  );
  const [selected, setSelected] = useState(targetable[0]?.assetId ?? '');
  const asset = targetable.find((a) => a.assetId === selected);
  const hostnameById = new Map(assets.map((a) => [a.assetId, a.hostname]));

  return (
    <section className="acme-crt-frame acme-crt-frame--amber" aria-label="Console do firewall">
      <h3 style={{ fontSize: 14, marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
        <FirewallSprite size={28} />
        Console do firewall — Nova regra
      </h3>

      <label htmlFor="fw-target" style={{ fontSize: 12 }}>
        Alvo (host)
      </label>
      <select
        id="fw-target"
        value={selected}
        onChange={(e) => setSelected(e.target.value)}
        data-testid="firewall-target"
        style={{ width: '100%' }}
      >
        {targetable.map((a) => (
          <option key={a.assetId} value={a.assetId}>
            {a.hostname} ({a.ip})
          </option>
        ))}
      </select>

      <dl style={{ fontSize: 13 }}>
        <dt style={{ color: 'var(--acme-crt-amber)', opacity: 0.65 }}>Nome sugerido</dt>
        <dd style={{ margin: '0 0 6px' }} data-testid="firewall-rule-name">
          {asset ? suggestRuleName(asset.hostname) : '—'}
        </dd>
        <dt style={{ color: 'var(--acme-crt-amber)', opacity: 0.65 }}>Acao</dt>
        <dd style={{ margin: '0 0 6px' }}>Bloquear</dd>
        <dt style={{ color: 'var(--acme-crt-amber)', opacity: 0.65 }}>Direcao</dt>
        <dd style={{ margin: '0 0 6px' }}>Entrada e saida</dd>
        <dt style={{ color: 'var(--acme-crt-amber)', opacity: 0.65 }}>Escopo</dt>
        <dd style={{ margin: 0 }}>Todo o trafego do host</dd>
      </dl>

      <button
        type="button"
        disabled={!asset || busy}
        onClick={() => asset && onCreateRule(asset.assetId, asset.ip)}
        data-testid="firewall-create-rule"
      >
        Criar e ativar regra
      </button>

      {/*
       * T101: a confirmacao de isolamento e anunciada por leitor de tela. O texto
       * cita a quantidade de regras, nunca o gabarito, e nao anuncia contagem
       * regressiva alguma (secao 13.3).
       */}
      <p aria-live="polite" className="acme-visually-hidden" data-testid="firewall-live-summary">
        {rules.length === 0
          ? 'Nenhuma regra de bloqueio ativa.'
          : `${rules.length} regra(s) de bloqueio ativa(s).`}
      </p>

      <h3 style={{ fontSize: 14 }}>Regras ativas</h3>
      {rules.length === 0 ? (
        <p style={{ fontSize: 13, color: 'var(--acme-crt-amber)', opacity: 0.65 }}>Nenhuma regra ativa.</p>
      ) : (
        <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
          <caption className="acme-visually-hidden">Regras de bloqueio ativas</caption>
          <thead>
            <tr>
              <th scope="col" style={{ textAlign: 'left' }}>
                Host
              </th>
              <th scope="col" style={{ textAlign: 'left' }}>
                Alvo
              </th>
              <th scope="col" style={{ textAlign: 'left' }}>
                Acao
              </th>
            </tr>
          </thead>
          <tbody data-testid="firewall-rules">
            {rules.map((rule) => (
              <tr key={rule.ruleId}>
                <td>{hostnameById.get(rule.assetId) ?? rule.assetId}</td>
                <td>{rule.targetIp}</td>
                <td>Bloquear (entrada e saida)</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
