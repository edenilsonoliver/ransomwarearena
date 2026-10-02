/**
 * Desktop de um ativo (T059) — FR-018, FR-027, FR-037, FR-041.
 *
 * Barra de identidade + atalhos "Placa de rede", "Arquivos" e "Criar arquivo".
 * Quando o ativo esta isolado (firewall ou NIC), exibe a faixa
 * "Console local — rede isolada", pois ele segue acessivel (FR-027).
 * Se estiver criptografado, a tela de resgate substitui tudo (FR-041).
 */
import { useEffect, useRef, useState } from 'react';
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
  const [createdNotice, setCreatedNotice] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Trocar de host sempre reabre na lista de arquivos, sem formulario pendurado.
  useEffect(() => {
    setTab('files');
    setCreatedNotice(null);
  }, [asset.assetId]);

  // Arquivo criado com sucesso: fecha o formulario e mostra a lista atualizada.
  const handleCreateFile = async (name: string): Promise<{ ok: boolean; message: string }> => {
    const result = await onCreateFile(name);
    if (result.ok) {
      setCreatedNotice(result.message);
      setTab('files');
    }
    return result;
  };

  const openTab = (next: Tab): void => {
    setCreatedNotice(null);
    setTab(next);
  };
  /** Elemento do mapa que abriu o desktop: o foco volta para ele (FR-059). */
  const openerRef = useRef<Element | null>(null);

  // T101: ao abrir o desktop de um host o foco vai para o titulo da janela, e
  // volta ao ativo do mapa quando ela fecha.
  useEffect(() => {
    openerRef.current = globalThis.document?.activeElement ?? null;
    headingRef.current?.focus();
    return () => {
      const opener = openerRef.current;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
    // Trocar de host reposiciona o foco no novo titulo.
  }, [asset.assetId]);

  /*
   * `Esc` fecha a janela (FR-059). O listener e no documento, e nao na secao:
   * depois de submeter um formulario interno o foco pode ter saido do `<section>`
   * (re-render do React), e um handler local deixaria de receber a tecla —
   * defeito que o E2E de teclado encontrou.
   */
  useEffect(() => {
    const doc = globalThis.document;
    if (!doc) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    doc.addEventListener('keydown', onKeyDown);
    return () => doc.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  // Ativo criptografado: nenhuma acao disponivel, apenas a tela de resgate.
  if (asset.condition === 'ENCRYPTED') {
    return <RansomScreen hostname={asset.hostname} onClose={onClose} />;
  }

  const isolated = asset.connectivity !== 'CONNECTED';
  const isItConsole = asset.role === 'SECURITY_CONSOLE' || asset.role === 'SIEM_CONSOLE';

  return (
    <section
      className="acme-crt-frame acme-crt-frame--green"
      aria-label={`Desktop de ${asset.hostname}`}
      data-testid="desktop-window"
    >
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
          <h2
            ref={headingRef}
            tabIndex={-1}
            data-testid="desktop-title"
            style={{ margin: 0, fontSize: 16 }}
          >
            {asset.hostname}
          </h2>
          <span style={{ fontSize: 12, color: 'var(--acme-crt-green)', opacity: 0.65 }}>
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

      {/*
       * Atalhos do desktop. Cada aba e um botao focavel individualmente (Tab
       * chega em todas) e as setas alternam entre elas, seguindo o padrao de
       * `aria-pressed` ja usado no resto do jogo (FR-059).
       */}
      <nav
        aria-label="Atalhos do desktop"
        style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
          const order: Tab[] = isItConsole ? ['files'] : ['files', 'nic', 'create'];
          const current = order.indexOf(tab);
          const next =
            event.key === 'ArrowRight'
              ? order[(current + 1) % order.length]
              : order[(current - 1 + order.length) % order.length];
          if (next) {
            event.preventDefault();
            openTab(next);
          }
        }}
      >
        <button
          type="button"
          aria-pressed={tab === 'files'}
          data-testid="open-files"
          onClick={() => openTab('files')}
        >
          Arquivos
        </button>
        {!isItConsole && (
          <>
            <button
              type="button"
              aria-pressed={tab === 'nic'}
              data-testid="open-nic"
              onClick={() => openTab('nic')}
            >
              Placa de rede
            </button>
            <button
              type="button"
              aria-pressed={tab === 'create'}
              onClick={() => openTab('create')}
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
            {/* Confirmacao neutra: nunca indica se o nome era o marcador (FR-040). */}
            {createdNotice && (
              <p
                aria-live="polite"
                data-testid="create-file-feedback"
                style={{ fontSize: 13, color: 'var(--acme-success)' }}
              >
                {createdNotice}
              </p>
            )}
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
          <CreateFileForm {...(busy === undefined ? {} : { disabled: busy })} onCreate={handleCreateFile} />
        )}
      </div>
    </section>
  );
}
