/**
 * Lobby do jogador (T087) — FR-010, FR-011, FR-012.
 *
 * Mostra a sessao aguardando inicio, os integrantes conhecidos, o estado de
 * conexao e o botao "Li as regras e estou pronto". O cronometro NAO corre aqui:
 * o tempo so comeca quando o facilitador inicia oficialmente (FR-011).
 *
 * Quando a sessao ja esta em andamento (entrada atrasada, FR-012), o aviso deixa
 * explicito que o tempo da equipe ja corre.
 */
import { useCallback, useEffect, useState } from 'react';
import { apiClient } from '../../services/api-client.js';
import type { ConnectionState } from '../../services/realtime-client.js';
import { RulesModal } from './RulesModal.js';

/**
 * Marca, por usuario/dispositivo, que o modal obrigatorio ja foi lido NESTA
 * sessao de jogo. A chave e por `matchId`, porque FR-057 pede o modal na primeira
 * entrada no lobby DE CADA sessao — nao apenas uma vez na vida do navegador.
 */
function rulesSeenKey(matchId: string): string {
  return `acme.rulesSeen.${matchId}`;
}

function hasSeenRules(matchId: string): boolean {
  try {
    return globalThis.localStorage?.getItem(rulesSeenKey(matchId)) === 'true';
  } catch {
    // Sem armazenamento, o modal reabre — a decisao conservadora e mostrar as
    // regras a mais, nunca a menos.
    return false;
  }
}

function markRulesSeen(matchId: string): void {
  try {
    globalThis.localStorage?.setItem(rulesSeenKey(matchId), 'true');
  } catch {
    // Ignorado de proposito: ver comentario acima.
  }
}

export interface LobbyScreenProps {
  matchId: string | null;
  /** Nome de exibicao do usuario autenticado. */
  displayName: string;
  connection?: ConnectionState;
  /** Chamado quando o servidor reporta a sessao iniciada e com run atribuida. */
  onMatchStarted?(): void;
  onLogout?(): void;
}

interface LobbyInfo {
  title: string;
  status: string;
  myRunId: string | null;
}

export function LobbyScreen({
  matchId,
  displayName,
  connection = 'closed',
  onMatchStarted,
  onLogout,
}: LobbyScreenProps): JSX.Element {
  const [info, setInfo] = useState<LobbyInfo | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /**
   * Modal obrigatorio de regras (T099, FR-057). Abre automaticamente na primeira
   * entrada no lobby desta sessao e so e dispensado apos a leitura confirmada.
   */
  const [rulesOpen, setRulesOpen] = useState(false);

  useEffect(() => {
    if (!matchId) return;
    setRulesOpen(!hasSeenRules(matchId));
  }, [matchId]);

  /** Confirma prontidao no servidor. O cronometro continua com o facilitador. */
  const confirmReady = useCallback(() => {
    if (!matchId) return;
    setBusy(true);
    setError(null);
    apiClient
      .ready(matchId)
      .then(() => {
        setReady(true);
        markRulesSeen(matchId);
        setRulesOpen(false);
      })
      .catch((e: unknown) =>
        setError(e instanceof Error ? e.message : 'Falha ao confirmar prontidao.'),
      )
      .finally(() => setBusy(false));
  }, [matchId]);

  const poll = useCallback(async () => {
    if (!matchId) return;
    const m = await apiClient.match(matchId);
    setInfo({ title: m.title, status: m.status, myRunId: m.myRunId });
    // A transicao para o jogo e decidida pelo servidor: so quando existe uma
    // run atribuida a este usuario.
    if (m.myRunId && (m.status === 'RUNNING' || m.status === 'PAUSED')) onMatchStarted?.();
  }, [matchId, onMatchStarted]);

  useEffect(() => {
    void poll().catch(() => undefined);
    const timer = window.setInterval(() => void poll().catch(() => undefined), 3000);
    return () => window.clearInterval(timer);
  }, [poll]);

  if (!matchId) {
    return (
      <main style={{ padding: 'var(--acme-gap)' }} data-testid="lobby-empty">
        <h1 style={{ fontSize: 20 }}>ACME Ransomware Arena</h1>
        <p className="acme-panel">
          Ola, {displayName}. Voce ainda nao esta vinculado a nenhuma sessao. Aguarde o facilitador
          criar a sessao e incluir a sua equipe.
        </p>
        {onLogout && (
          <button type="button" onClick={onLogout}>
            Sair
          </button>
        )}
      </main>
    );
  }

  const alreadyRunning = info?.status === 'RUNNING' || info?.status === 'PAUSED';

  return (
    <main style={{ padding: 'var(--acme-gap)', display: 'grid', gap: 'var(--acme-gap)' }} data-testid="lobby-screen">
      <h1 style={{ fontSize: 20, margin: 0 }}>{info?.title ?? 'ACME Ransomware Arena'}</h1>

      <section className="acme-panel">
        <p style={{ margin: 0 }}>
          Estado da sessao: <strong data-testid="lobby-status">{info?.status ?? '...'}</strong> —
          conexao: {connection}
        </p>
        {alreadyRunning ? (
          <p role="status" data-testid="late-join-warning">
            Atencao: a sessao ja esta em andamento e o tempo da sua equipe ja esta correndo. Leia as
            regras e confirme para entrar.
          </p>
        ) : (
          <p role="status">
            O cronometro esta parado. Ele comeca somente quando o facilitador iniciar a partida
            oficialmente.
          </p>
        )}
      </section>

      <section className="acme-panel">
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Regras da rodada</h2>
        <ul style={{ fontSize: 14 }}>
          <li>A sua equipe responde a um incidente de ransomware em uma rede simulada.</li>
          <li>Contenha hosts em alerta antes do prazo e proteja o servidor ERP.</li>
          <li>Todas as acoes sao validadas pelo servidor; nada e confirmado localmente.</li>
          <li>Voce ve apenas a sua propria equipe e a sua propria rodada.</li>
        </ul>

        <p style={{ fontSize: 14 }}>Participante: {displayName}</p>

        <button type="button" data-testid="ready-button" disabled={busy || ready} onClick={confirmReady}>
          {ready ? 'Prontidao confirmada' : 'Li as regras e estou pronto'}
        </button>

        {/* Reabrir as regras completas a qualquer momento (FR-058). */}
        <button
          type="button"
          data-testid="lobby-reopen-rules"
          aria-haspopup="dialog"
          onClick={() => setRulesOpen(true)}
          style={{ marginLeft: 8 }}
        >
          Ajuda
        </button>

        {error && (
          <p role="alert" style={{ color: 'var(--acme-danger)', fontSize: 13 }}>
            {error}
          </p>
        )}
      </section>

      {onLogout && (
        <button type="button" onClick={onLogout}>
          Sair
        </button>
      )}

      {rulesOpen && (
        <RulesModal
          // Depois de confirmada a leitura, reabrir e apenas ajuda: fecha livre.
          mode={ready ? 'help' : 'mandatory'}
          matchAlreadyRunning={alreadyRunning}
          alreadyConfirmed={ready}
          busy={busy}
          error={error}
          onConfirm={confirmReady}
          onClose={() => setRulesOpen(false)}
        />
      )}
    </main>
  );
}
