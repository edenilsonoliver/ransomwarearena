/**
 * Desktop de um ativo (T059) — FR-018, FR-027, FR-037, FR-041.
 *
 * Barra de identidade + atalhos "Placa de rede", "Arquivos" e "Criar arquivo".
 * Quando o ativo esta isolado (firewall ou NIC), exibe a faixa
 * "Console local — rede isolada", pois ele segue acessivel (FR-027).
 * Se estiver criptografado, a tela de resgate substitui tudo (FR-041).
 */
import { useState } from 'react';
import type { PublicAsset, PublicVirtualFile } from '@acme/contracts';
import { stateLabel } from '../map/OfficeMap.js';
import { CreateFileForm } from './CreateFileForm.js';
import { NetworkAdapterPanel } from './NetworkAdapterPanel.js';
import { RansomScreen } from './RansomScreen.js';

export interface DesktopWindowProps {
  asset: PublicAsset;
  files: PublicVirtualFile[];
  busy?: boolean;
  onClose(): void;
  onDisableNic(): void;
  onCreateFile(name: string): Promise<{ ok: boolean; message: string }>;
}

type Tab = 'files' | 'nic' | 'create';

export function DesktopWindow({
  asset,
  files,
  busy,
  onClose,
  onDisableNic,
  onCreateFile,
}: DesktopWindowProps): JSX.Element {
  const [tab, setTab] = useState<Tab>('files');

  // Ativo criptografado: nenhuma acao disponivel, apenas a tela de resgate.
  if (asset.condition === 'ENCRYPTED') {
    return <RansomScreen hostname={asset.hostname} onClose={onClose} />;
  }

  const isolated = asset.connectivity !== 'CONNECTED';
  const isItConsole = asset.role === 'SECURITY_CONSOLE' || asset.role === 'SIEM_CONSOLE';

  return (
    <section className="acme-panel" aria-label={`Desktop de ${asset.hostname}`}>
      {/* Barra de identidade */}
      <header
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'baseline',
          gap: 'var(--acme-gap)',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 16 }}>{asset.hostname}</h2>
          <span style={{ fontSize: 12, color: 'var(--acme-furniture)' }}>
            {asset.ip} · {asset.fictionalUser} · {stateLabel(asset)}
          </span>
        </div>
        <button type="button" onClick={onClose} data-testid="desktop-close">
          Fechar
        </button>
      </header>

      {/* Faixa de console local para ativo isolado (FR-027). */}
      {isolated && (
        <p
          data-testid="local-console-banner"
          style={{
            background: 'var(--acme-bg)',
            border: '2px solid var(--acme-success)',
            borderRadius: 'var(--acme-radius)',
            padding: 8,
            fontSize: 13,
          }}
        >
          Console local — rede isolada. Ainda e possivel criar arquivos neste host.
        </p>
      )}

      <nav aria-label="Atalhos do desktop" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" aria-pressed={tab === 'files'} onClick={() => setTab('files')}>
          Arquivos
        </button>
        {!isItConsole && (
          <>
            <button type="button" aria-pressed={tab === 'nic'} onClick={() => setTab('nic')}>
              Placa de rede
            </button>
            <button
              type="button"
              aria-pressed={tab === 'create'}
              onClick={() => setTab('create')}
              data-testid="open-create-file"
            >
              Criar arquivo
            </button>
          </>
        )}
      </nav>

      <div style={{ marginTop: 'var(--acme-gap)' }}>
        {tab === 'files' && (
          <div aria-label="Arquivos do host">
            <h3 style={{ fontSize: 14 }}>Arquivos em C:\</h3>
            <ul data-testid="file-list" style={{ fontSize: 13, paddingLeft: 18 }}>
              {files.map((file) => (
                // Nenhum indicador de "arquivo vencedor" aqui (FR-040).
                <li key={file.fileId}>{file.displayName}</li>
              ))}
            </ul>
          </div>
        )}
        {tab === 'nic' && !isItConsole && (
          <NetworkAdapterPanel asset={asset} {...(busy === undefined ? {} : { busy })} onDisable={onDisableNic} />
        )}
        {tab === 'create' && !isItConsole && (
          <CreateFileForm {...(busy === undefined ? {} : { disabled: busy })} onCreate={onCreateFile} />
        )}
      </div>
    </section>
  );
}
