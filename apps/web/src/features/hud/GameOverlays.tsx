/**
 * Telas de destaque da rodada: marco de protecao (todos os ativos sobreviventes
 * com o marcador) e resultado de cada tentativa de diagnostico do SIEM.
 *
 * Disparadas pelos eventos confirmados pelo servidor (`ASSETS_PROTECTED`,
 * `DIAGNOSIS_RESULT`), nunca por decisao local. Nenhuma das duas encerra a
 * rodada nem revela qual campo do diagnostico estava errado (FR-050).
 *
 * Tambem aqui: o aviso de que o agente malicioso desfez uma contencao
 * (`ASSET_PROTECTION_REMOVED`), exibido sem bloquear a tela.
 */
import { useEffect, useRef } from 'react';
import type { ContainmentMethod } from '@acme/contracts';

export interface DiagnosisFlash {
  correct: boolean;
  attemptsRemaining: number;
}

interface OverlayShellProps {
  tone: 'success' | 'danger';
  title: string;
  testId: string;
  onClose(): void;
  children: React.ReactNode;
}

function OverlayShell({ tone, title, testId, onClose, children }: OverlayShellProps): JSX.Element {
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    buttonRef.current?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    globalThis.addEventListener('keydown', onKey);
    return () => globalThis.removeEventListener('keydown', onKey);
  }, [onClose]);

  const color = tone === 'success' ? 'var(--acme-success)' : 'var(--acme-danger)';

  return (
    <div className="acme-overlay-backdrop" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${testId}-title`}
        data-testid={testId}
        className={`acme-overlay-card acme-overlay-card--${tone}`}
        style={{ borderColor: color, color }}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={`${testId}-title`} className="acme-overlay-title">
          {title}
        </h2>
        <div style={{ color: 'var(--acme-text, #e8ffe0)', fontSize: 'clamp(16px, 2.4vw, 24px)' }}>
          {children}
        </div>
        <button ref={buttonRef} type="button" onClick={onClose} style={{ marginTop: 24 }}>
          Continuar
        </button>
      </div>
    </div>
  );
}

export function ProtectionMilestoneModal({ onClose }: { onClose(): void }): JSX.Element {
  return (
    <OverlayShell
      tone="success"
      title="Parabéns!"
      testId="protection-milestone-modal"
      onClose={onClose}
    >
      <p style={{ margin: 0 }}>Vocês conseguiram proteger esses ativos</p>
      <p style={{ fontSize: '0.75em', opacity: 0.8 }}>
        Para encerrar com vitória, falta apenas o diagnóstico correto no SIEM.
      </p>
    </OverlayShell>
  );
}

/** Aviso de que o agente malicioso desfez a contencao de um host. */
export interface ProtectionRemovedNotice {
  /** `eventId` do evento de dominio — chave estavel e deduplicada. */
  id: string;
  assetId: string;
  method: ContainmentMethod;
}

const PROTECTION_REMOVED_TEXT: Readonly<Record<ContainmentMethod, string>> = Object.freeze({
  FIREWALL:
    'Agente malicioso removeu sua proteção por Firewall, o host está novamente suscetível a ataques.',
  NIC: 'Agente malicioso alterou a configuração da placa de rede, o host está novamente suscetível a ataques.',
});

/**
 * Quanto tempo um aviso fica na tela. Coincide com o intervalo ate o novo ataque
 * ao host: quando o aviso some, o alerta daquele host ja esta no HUD.
 */
const PROTECTION_NOTICE_AUTO_DISMISS_MS = 20_000;

function ProtectionRemovedToast({
  notice,
  hostLabel,
  onDismiss,
}: {
  notice: ProtectionRemovedNotice;
  hostLabel: string;
  onDismiss(id: string): void;
}): JSX.Element {
  // O callback muda a cada render do pai; o timer so deve reiniciar com o aviso.
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  useEffect(() => {
    const timer = setTimeout(() => dismissRef.current(notice.id), PROTECTION_NOTICE_AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [notice.id]);

  return (
    <div
      role="alert"
      className="acme-toast"
      data-testid="protection-removed-toast"
      data-method={notice.method}
    >
      <div className="acme-toast-header">
        <strong className="acme-toast-title">
          PROTEÇÃO REMOVIDA <span className="acme-toast-host">· {hostLabel}</span>
        </strong>
        <button type="button" className="acme-toast-dismiss" onClick={() => onDismiss(notice.id)}>
          Entendi
        </button>
      </div>
      <p className="acme-toast-text">{PROTECTION_REMOVED_TEXT[notice.method]}</p>
    </div>
  );
}

/**
 * Pilha de avisos NAO bloqueantes: o novo ataque ao host chega em segundos, entao
 * o aviso nao toma o foco nem impede o jogador de agir. Cada card pode ser
 * dispensado e some sozinho depois de `PROTECTION_NOTICE_AUTO_DISMISS_MS`.
 */
export function ProtectionRemovedToasts({
  notices,
  hostLabel,
  onDismiss,
}: {
  notices: readonly ProtectionRemovedNotice[];
  hostLabel(assetId: string): string;
  onDismiss(id: string): void;
}): JSX.Element | null {
  if (notices.length === 0) return null;
  return (
    <div className="acme-toast-stack" data-testid="protection-removed-stack">
      {notices.map((notice) => (
        <ProtectionRemovedToast
          key={notice.id}
          notice={notice}
          hostLabel={hostLabel(notice.assetId)}
          onDismiss={onDismiss}
        />
      ))}
    </div>
  );
}

export interface RunEndInfo {
  status: string;
  finalScore: number;
  lostAssetsCount: number;
}

const END_TITLES: Record<string, { title: string; tone: 'success' | 'danger'; text: string }> = {
  WON_PROTECTION: {
    title: 'VITÓRIA!',
    tone: 'success',
    text: 'Ativos protegidos e origem do ataque descoberta. Fim de jogo para a sua equipe!',
  },
  LOST_ERP: {
    title: 'DERROTA',
    tone: 'danger',
    text: 'O servidor ERP foi criptografado. Fim de jogo para a sua equipe.',
  },
  TIMEOUT: {
    title: 'TEMPO ESGOTADO',
    tone: 'danger',
    text: 'O tempo da rodada acabou. Fim de jogo para a sua equipe.',
  },
  CANCELLED: {
    title: 'SESSÃO CANCELADA',
    tone: 'danger',
    text: 'O facilitador cancelou a sessão.',
  },
};

/** Fim da rodada da equipe — substitui qualquer outra tela de destaque. */
export function RunEndOverlay({ info, onClose }: { info: RunEndInfo; onClose(): void }): JSX.Element {
  const meta = END_TITLES[info.status] ?? {
    title: 'FIM DE JOGO',
    tone: 'danger' as const,
    text: 'A rodada da sua equipe terminou.',
  };
  return (
    <OverlayShell tone={meta.tone} title={meta.title} testId="run-end-overlay" onClose={onClose}>
      <p style={{ margin: 0 }}>{meta.text}</p>
      <p style={{ fontSize: '1.6em', fontWeight: 700, margin: '16px 0 0' }}>
        {info.finalScore} pontos
      </p>
      <p style={{ fontSize: '0.75em', opacity: 0.8 }}>
        Ativos perdidos: {info.lostAssetsCount}. Os resultados e o ranking aparecem quando todas
        as equipes terminarem.
      </p>
    </OverlayShell>
  );
}

export function DiagnosisResultOverlay({
  flash,
  onClose,
}: {
  flash: DiagnosisFlash;
  onClose(): void;
}): JSX.Element {
  if (flash.correct) {
    return (
      <OverlayShell
        tone="success"
        title="ACERTARAM!"
        testId="diagnosis-result-overlay"
        onClose={onClose}
      >
        <p style={{ margin: 0 }}>Diagnóstico do SIEM confirmado: +500 pontos.</p>
      </OverlayShell>
    );
  }
  return (
    <OverlayShell
      tone="danger"
      title="ERRARAM!"
      testId="diagnosis-result-overlay"
      onClose={onClose}
    >
      <p style={{ margin: 0 }}>O diagnóstico não foi confirmado. Revejam a análise.</p>
      <p style={{ fontSize: '0.75em', opacity: 0.8 }}>
        {flash.attemptsRemaining > 0
          ? `Tentativas restantes: ${flash.attemptsRemaining}`
          : 'Não restam tentativas nesta rodada.'}
      </p>
    </OverlayShell>
  );
}
