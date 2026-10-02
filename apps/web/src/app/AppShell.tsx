/**
 * Shell da aplicacao (T035): login, lobby e a tela de jogo.
 *
 * O cliente NUNCA decide resultado, tempo ou pontuacao (FR-063): todo estado vem
 * do snapshot e dos eventos confirmados pelo servidor. Nenhuma mutacao e
 * confirmada de forma otimista.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AnyDomainEvent,
  AuthenticatedIdentity,
  LeaderboardRow,
  PublicVirtualFile,
  RunSnapshot,
} from '@acme/contracts';
import {
  ApiError,
  apiClient,
  newCommandId,
  type InvestigationDto,
  type ResultsDto,
  type SiemLogQuery,
  type SiemLogsPage,
} from '../services/api-client.js';
import { RealtimeClient, type ConnectionState } from '../services/realtime-client.js';
import { OfficeMap } from '../features/map/OfficeMap.js';
import { DesktopWindow } from '../features/workstation/DesktopWindow.js';
import { FirewallConsole } from '../features/firewall/FirewallConsole.js';
import { GameHud } from '../features/hud/GameHud.js';
import { Leaderboard } from '../features/results/Leaderboard.js';
import { DebriefingScreen } from '../features/results/DebriefingScreen.js';
import { HistoryPanel } from '../features/results/HistoryPanel.js';
import { UserAdminPanel } from '../features/admin/UserAdminPanel.js';
import { TeamAdminPanel } from '../features/admin/TeamAdminPanel.js';
import { MatchManagementPanel } from '../features/admin/MatchManagementPanel.js';
import { CsvImportPanel } from '../features/admin/CsvImportPanel.js';
import { LobbyScreen } from '../features/lobby/LobbyScreen.js';
import { SiemConsole, type SiemFilters } from '../features/siem/SiemConsole.js';
import {
  DiagnosisForm,
  type DiagnosisFeedback,
  type EvidenceRef,
} from '../features/investigation/DiagnosisForm.js';
import { HelpButton } from '../features/hud/HelpButton.js';
import {
  DiagnosisResultOverlay,
  ProtectionMilestoneModal,
  ProtectionRemovedToasts,
  RunEndOverlay,
  type DiagnosisFlash,
  type ProtectionRemovedNotice,
  type RunEndInfo,
} from '../features/hud/GameOverlays.js';
import { RulesModal } from '../features/lobby/RulesModal.js';
import { ResponsiveLayout } from './ResponsiveLayout.js';
import { initMotionPreferences } from '../design/motion-preferences.js';
import { effectForEvent, soundSystem } from '../design/sound-system.js';
import loginBackground from '../design/img/background.png';

/**
 * Telas do fluxo de entrada (T085-T087):
 *   login -> [change-password, se must_change_password] -> admin | lobby -> game
 * A escolha entre `admin` e `lobby` segue o papel devolvido por `/auth/me`;
 * quem tem run atribuida cai direto em `game`.
 */
type Screen = 'login' | 'change-password' | 'admin' | 'lobby' | 'game';

/** Decide a tela inicial a partir da identidade autenticada (nunca do cliente). */
function screenFor(me: AuthenticatedIdentity): Screen {
  if (me.mustChangePassword) return 'change-password';
  if (me.authorizedRunIds.length > 0) return 'game';
  return me.role === 'ADMIN' || me.role === 'FACILITATOR' ? 'admin' : 'lobby';
}

/** Avisos de protecao removida visiveis ao mesmo tempo (os mais recentes). */
const MAX_PROTECTION_NOTICES = 2;

export function AppShell(): JSX.Element {
  const [screen, setScreen] = useState<Screen>('login');
  // Incrementado apos importar contas por CSV: remonta os paineis para recarregar.
  const [adminDataVersion, setAdminDataVersion] = useState(0);
  const [identity, setIdentity] = useState<AuthenticatedIdentity | null>(null);
  const [snapshot, setSnapshot] = useState<RunSnapshot | null>(null);
  const [connection, setConnection] = useState<ConnectionState>('closed');
  const [syncedGameTimeMs, setSyncedGameTimeMs] = useState(0);
  const [paused, setPaused] = useState(false);
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [files, setFiles] = useState<PublicVirtualFile[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [allFinished, setAllFinished] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [protectionModalOpen, setProtectionModalOpen] = useState(false);
  const [diagnosisFlash, setDiagnosisFlash] = useState<DiagnosisFlash | null>(null);
  const [protectionNotices, setProtectionNotices] = useState<ProtectionRemovedNotice[]>([]);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [runEnd, setRunEnd] = useState<RunEndInfo | null>(null);
  const runEndShownRef = useRef<string | null>(null);
  const [lobbyMatchId, setLobbyMatchId] = useState<string | null>(null);
  // --- User Story 2: console do SIEM e diagnostico ---
  const [siemOpen, setSiemOpen] = useState(false);
  const [siemPage, setSiemPage] = useState<SiemLogsPage | null>(null);
  const [siemFilters, setSiemFilters] = useState<SiemFilters>({});
  const [siemPageNumber, setSiemPageNumber] = useState(1);
  const [evidence, setEvidence] = useState<EvidenceRef[]>([]);
  const [investigation, setInvestigation] = useState<InvestigationDto | null>(null);
  const [diagnosisFeedback, setDiagnosisFeedback] = useState<DiagnosisFeedback | null>(null);
  // --- User Story 4: resultados e debriefing ---
  const [debriefingOpen, setDebriefingOpen] = useState(false);
  const [results, setResults] = useState<ResultsDto | null>(null);
  const [resultsLocked, setResultsLocked] = useState<string | null>(null);
  // --- User Story 5: modal obrigatorio e preferencias ---
  /**
   * Entrada direta na tela de jogo (entrante tardio ou recarregamento): o modal
   * obrigatorio tambem aparece aqui, com aviso de tempo em andamento (FR-012).
   * Reabrir depois e pelo botao "Ajuda" do HUD, que nunca pausa o relogio.
   */
  const [gameRulesOpen, setGameRulesOpen] = useState(false);
  const rulesAckedRunRef = useRef<string | null>(null);
  const clientRef = useRef<RealtimeClient | null>(null);

  // T102: aplica a preferencia de movimento (sistema + escolha do jogador) na
  // carga e acompanha mudancas do sistema operacional.
  useEffect(() => initMotionPreferences(), []);

  // Sessao existente (ex.: apos recarregar a pagina).
  useEffect(() => {
    apiClient
      .me()
      .then((me) => {
        setIdentity(me);
        setScreen(screenFor(me));
      })
      .catch(() => setScreen('login'));
  }, []);

  const runId = identity?.authorizedRunIds[0] ?? null;

  // Jogador no lobby: descobre qual sessao aguarda inicio. `GET /matches` ja
  // devolve apenas as sessoes autorizadas ao usuario.
  useEffect(() => {
    if (screen !== 'lobby') return;
    apiClient
      .listMatches()
      .then((res) => {
        const pending =
          res.matches.find((m) => m.status === 'LOBBY' || m.status === 'DRAFT') ??
          res.matches.find((m) => m.status === 'RUNNING' || m.status === 'PAUSED') ??
          null;
        setLobbyMatchId(pending?.matchId ?? null);
      })
      .catch(() => setLobbyMatchId(null));
  }, [screen]);

  /** Recarrega o snapshot autorizado — unica fonte de verdade do estado. */
  const refreshSnapshot = useCallback(async () => {
    if (!runId) return;
    const fresh = await apiClient.snapshot(runId);
    setSnapshot(fresh);
    setSyncedGameTimeMs(fresh.gameTimeMs);
    setPaused(fresh.matchStatus === 'PAUSED');
  }, [runId]);

  const handleEvent = useCallback(
    (event: AnyDomainEvent) => {
      /*
       * T103: feedback sonoro dos eventos principais (FR-061). A deduplicacao e
       * pelo `eventId` do dominio, o mesmo identificador que o cliente de tempo
       * real usa para ignorar reentregas: reconectar nao repete som. O som e
       * sempre redundante ao texto/estado que aparece na tela.
       *
       * `FILE_CREATED` nao tem efeito por design: sonorizar cada arquivo criado
       * entregaria o marcador de protecao (secao 13.4).
       */
      const effect = effectForEvent(
        event.type,
        event.payload as { status?: string; accepted?: boolean; correct?: boolean } | undefined,
      );
      if (effect) soundSystem.play(effect, event.eventId);

      switch (event.type) {
        case 'ASSETS_PROTECTED': {
          setProtectionModalOpen(true);
          void refreshSnapshot();
          return;
        }
        case 'ASSET_PROTECTION_REMOVED': {
          // O agente malicioso desfez firewall/NIC de um host: avisa a equipe.
          const { assetId, method } = event.payload;
          // Um aviso por host: o mais recente substitui o anterior do mesmo host.
          setProtectionNotices((current) =>
            [
              { id: event.eventId, assetId, method },
              ...current.filter((n) => n.id !== event.eventId && n.assetId !== assetId),
            ].slice(0, MAX_PROTECTION_NOTICES),
          );
          void refreshSnapshot();
          return;
        }
        case 'DIAGNOSIS_RESULT': {
          const payload = event.payload;
          // Recusas (cooldown/limite) nao sao tentativas: a mensagem ja aparece
          // no formulario de quem enviou.
          if (payload.accepted) {
            setDiagnosisFlash({
              correct: payload.correct,
              attemptsRemaining: payload.attemptsRemaining,
            });
          }
          void refreshSnapshot();
          return;
        }
        case 'MATCH_PAUSED':
        case 'MATCH_RESUMED': {
          // O facilitador pausou/retomou: o HUD para/volta a contar na hora, sem
          // esperar a proxima releitura do snapshot.
          setPaused(event.type === 'MATCH_PAUSED');
          setSyncedGameTimeMs(event.gameTimeMs);
          void refreshSnapshot();
          return;
        }
        case 'CLOCK_SYNC': {
          const payload = event.payload as { gameTimeMs: number; matchPaused: boolean };
          setSyncedGameTimeMs(payload.gameTimeMs);
          setPaused(payload.matchPaused);
          return;
        }
        case 'RUN_ENDED': {
          const payload = event.payload;
          // O fim da rodada substitui o marco de protecao e o resultado do
          // diagnostico, que podem ter chegado no mesmo comando.
          setProtectionModalOpen(false);
          setDiagnosisFlash(null);
          setProtectionNotices([]);
          runEndShownRef.current = event.runId;
          setRunEnd({
            status: payload.status,
            finalScore: payload.finalScore,
            lostAssetsCount: payload.lostAssetsCount,
          });
          setNotice(
            payload.status === 'WON_PROTECTION'
              ? `Vitoria por protecao. Ativos perdidos: ${payload.lostAssetsCount}.`
              : payload.status === 'LOST_ERP'
                ? 'Derrota: o servidor ERP foi criptografado.'
                : 'Rodada encerrada por tempo.',
          );
          void refreshSnapshot();
          return;
        }
        default:
          // Todo outro evento de estado leva a uma releitura autorizada, em vez
          // de uma aplicacao local especulativa.
          void refreshSnapshot();
      }
    },
    [refreshSnapshot],
  );

  /**
   * FR-057/FR-012: ao abrir a tela de jogo sem ter lido as regras nesta sessao,
   * o modal obrigatorio aparece com aviso de tempo em andamento. A marca e por
   * run, e nao global, para nao suprimir o modal de uma sessao seguinte.
   */
  useEffect(() => {
    if (screen !== 'game' || !runId) return;
    if (rulesAckedRunRef.current === runId) return;
    let seen = false;
    try {
      seen = globalThis.localStorage?.getItem(`acme.rulesSeenRun.${runId}`) === 'true';
    } catch {
      seen = false;
    }
    if (seen) rulesAckedRunRef.current = runId;
    else setGameRulesOpen(true);
  }, [screen, runId]);

  const acknowledgeGameRules = useCallback(() => {
    if (runId) {
      rulesAckedRunRef.current = runId;
      try {
        globalThis.localStorage?.setItem(`acme.rulesSeenRun.${runId}`, 'true');
      } catch {
        // Sem armazenamento o modal reabre no proximo carregamento: conservador.
      }
    }
    setGameRulesOpen(false);
  }, [runId]);

  // Conexao de tempo real com reconexao e deduplicacao.
  useEffect(() => {
    if (screen !== 'game' || !runId) return;
    const client = new RealtimeClient(runId, {
      onSnapshot: (s) => {
        setSnapshot(s);
        setSyncedGameTimeMs(s.gameTimeMs);
        setPaused(s.matchStatus === 'PAUSED');
      },
      onEvent: handleEvent,
      onConnectionState: setConnection,
      // Sessao revogada (login em outro lugar, conta desativada): volta ao login.
      onSessionEnded: () => {
        setIdentity(null);
        setSnapshot(null);
        setProtectionNotices([]);
        setSessionNotice('Sua sessao foi encerrada (outro login ou conta desativada). Entre novamente.');
        setScreen('login');
      },
    });
    clientRef.current = client;
    void client.connect();
    return () => {
      client.close();
      clientRef.current = null;
    };
  }, [screen, runId, handleEvent]);

  // Quem recarrega/entra depois do fim tambem ve a tela de encerramento, uma vez.
  useEffect(() => {
    if (!snapshot || snapshot.status === 'ACTIVE') return;
    if (runEndShownRef.current === snapshot.runId) return;
    runEndShownRef.current = snapshot.runId;
    setProtectionModalOpen(false);
    setDiagnosisFlash(null);
    setProtectionNotices([]);
    setRunEnd({
      status: snapshot.status,
      finalScore: snapshot.score,
      lostAssetsCount: snapshot.lostAssetsCount,
    });
  }, [snapshot]);

  // Placar da sessao.
  useEffect(() => {
    if (!snapshot) return;
    apiClient
      .leaderboard(snapshot.matchId)
      .then((board) => {
        setLeaderboard(board.rows);
        setAllFinished(board.allRunsFinished);
      })
      .catch(() => undefined);
  }, [snapshot?.matchId, snapshot?.score, snapshot?.status]);

  /**
   * Resultados/debriefing. A liberacao e SEMPRE decisao do servidor: o cliente
   * apenas pede e trata o 403 `RESULTS_NOT_PUBLISHED` como "ainda bloqueado".
   * Nao existe checagem local de "todas terminaram" que pudesse antecipar nada.
   */
  const refreshResults = useCallback(async (matchId: string) => {
    try {
      setResults(await apiClient.results(matchId));
      setResultsLocked(null);
    } catch (err) {
      setResults(null);
      setResultsLocked(
        err instanceof ApiError && err.status === 403
          ? err.message
          : 'Resultados indisponiveis nesta sessao.',
      );
    }
  }, []);

  useEffect(() => {
    if (!debriefingOpen || !snapshot) return;
    void refreshResults(snapshot.matchId);
  }, [debriefingOpen, snapshot?.matchId, snapshot?.status, allFinished, refreshResults]);

  const selectedAsset = useMemo(
    () => snapshot?.assets.find((a) => a.assetId === selectedAssetId) ?? null,
    [snapshot, selectedAssetId],
  );

  // Arquivos do ativo aberto (nao disponivel se criptografado).
  useEffect(() => {
    if (!runId || !selectedAsset || selectedAsset.condition === 'ENCRYPTED') {
      setFiles([]);
      return;
    }
    apiClient
      .assetFiles(runId, selectedAsset.assetId)
      .then((r) => setFiles(r.files))
      .catch(() => setFiles([]));
  }, [runId, selectedAsset?.assetId, selectedAsset?.fileCount, selectedAsset?.condition]);

  /** Recarrega a pagina atual de logs do SIEM com os filtros vigentes. */
  const refreshLogs = useCallback(async () => {
    if (!runId) return;
    const query: SiemLogQuery = { ...siemFilters, page: siemPageNumber };
    const page = await apiClient.logs(runId, query);
    setSiemPage(page);
  }, [runId, siemFilters, siemPageNumber]);

  const refreshInvestigation = useCallback(async () => {
    if (!runId) return;
    setInvestigation(await apiClient.investigation(runId));
  }, [runId]);

  // Abre o SIEM: primeira carga de logs e do painel de investigacao.
  useEffect(() => {
    if (!siemOpen || !runId) return;
    void refreshLogs().catch(() => setSiemPage(null));
    void refreshInvestigation().catch(() => setInvestigation(null));
  }, [siemOpen, runId, refreshLogs, refreshInvestigation]);

  /** Envia um comando; o `commandId` e estavel para permitir retry idempotente. */
  const sendCommand = useCallback(
    async (
      envelope: Parameters<typeof apiClient.sendCommand>[1],
    ): Promise<{ ok: boolean; message: string; result?: string }> => {
      if (!runId) return { ok: false, message: 'Sem rodada ativa.' };
      // Nunca confirmar otimisticamente: aguarda o commit do servidor.
      setBusy(true);
      try {
        const receipt = await apiClient.sendCommand(runId, envelope);
        await refreshSnapshot();
        // A mensagem do servidor (quando ha) tem prioridade: e a que o diagnostico
        // exibe literalmente (FR-050).
        if (receipt.accepted) {
          return {
            ok: true,
            result: receipt.result,
            message:
              receipt.message ??
              (receipt.pointsAwarded > 0
                ? `Acao confirmada (+${receipt.pointsAwarded} pontos).`
                : 'Acao confirmada.'),
          };
        }
        return {
          ok: false,
          result: receipt.result,
          message: receipt.message ?? describeRejection(receipt.result),
        };
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : 'Falha na acao.' };
      } finally {
        setBusy(false);
      }
    },
    [runId, refreshSnapshot],
  );

  const reloadIdentity = useCallback(async () => {
    setSessionNotice(null);
    const me = await apiClient.me();
    setIdentity(me);
    setScreen(screenFor(me));
  }, []);

  const logout = useCallback(() => {
    apiClient
      .logout()
      .catch(() => undefined)
      .finally(() => {
        setIdentity(null);
        setSnapshot(null);
        setProtectionNotices([]);
        setScreen('login');
      });
  }, []);

  if (screen === 'login' || !identity) {
    return <LoginScreen onLoggedIn={reloadIdentity} notice={sessionNotice} />;
  }

  // Senha temporaria emitida pelo administrador: troca obrigatoria antes de
  // qualquer outra tela (FR-004).
  if (screen === 'change-password') {
    return <ChangePasswordScreen onChanged={reloadIdentity} />;
  }

  if (screen === 'admin') {
    return (
      <main style={{ padding: 'var(--acme-gap)', display: 'grid', gap: 'var(--acme-gap)' }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h1 style={{ fontSize: 20, margin: 0 }}>ACME Ransomware Arena — administracao</h1>
          <span style={{ fontSize: 14 }}>
            {identity.displayName} ({identity.role}){' '}
            <button type="button" onClick={logout}>
              Sair
            </button>
          </span>
        </header>

        {/* Cadastro de contas e equipes e exclusivo do papel Administrador. */}
        {identity.role === 'ADMIN' && (
          <>
            <CsvImportPanel onImported={() => setAdminDataVersion((v) => v + 1)} />
            <UserAdminPanel key={`users-${adminDataVersion}`} />
            <TeamAdminPanel key={`teams-${adminDataVersion}`} />
          </>
        )}
        <MatchManagementPanel key={`matches-${adminDataVersion}`} />
        {/* Historico por equipe/sessao (US4) — visao de facilitador/admin. */}
        <HistoryPanel />
      </main>
    );
  }

  if (screen === 'lobby' || !snapshot) {
    return (
      <LobbyScreen
        matchId={lobbyMatchId}
        displayName={identity.displayName}
        connection={connection}
        onMatchStarted={() => void reloadIdentity()}
        onLogout={logout}
      />
    );
  }

  return (
    <main style={{ padding: 'var(--acme-gap)', display: 'grid', gap: 'var(--acme-gap)' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 style={{ fontSize: 20, margin: 0 }}>ACME Ransomware Arena</h1>
        <span style={{ fontSize: 14 }}>
          {identity.displayName} ({identity.role}){' '}
          <button type="button" onClick={logout}>
            Sair
          </button>
        </span>
      </header>

      <GameHud
        snapshot={snapshot}
        connection={connection}
        syncedGameTimeMs={syncedGameTimeMs}
        paused={paused}
      />

      {notice && (
        <p className="acme-panel" role="status" data-testid="run-notice">
          {notice}
        </p>
      )}

      <div style={{ display: 'flex', gap: 8, marginBottom: 'var(--acme-gap)', flexWrap: 'wrap' }}>
        {/* Terminal de TI: acesso ao console de SIEM da equipe (US2). */}
        <button type="button" onClick={() => setSiemOpen((open) => !open)} data-testid="open-siem">
          {siemOpen ? 'Fechar console do SIEM' : 'Abrir console do SIEM'}
        </button>

        {/* Resultados e debriefing (US4). O botao existe sempre; o conteudo
            depende do portao do servidor. */}
        <button
          type="button"
          onClick={() => setDebriefingOpen((open) => !open)}
          data-testid="open-debriefing"
        >
          {debriefingOpen ? 'Fechar resultados' : 'Resultados e debriefing'}
        </button>

        {/* T100: reabrir as regras e alternar som — nada disso pausa o relogio. */}
        <HelpButton matchAlreadyRunning={snapshot.status === 'ACTIVE' && !paused} />
      </div>

      {debriefingOpen && (
        <DebriefingScreen
          results={results}
          lockedReason={resultsLocked}
          myRunId={snapshot.runId}
          onClose={() => setDebriefingOpen(false)}
        />
      )}

      {siemOpen && siemPage && (
        <div style={{ display: 'grid', gap: 'var(--acme-gap)', marginBottom: 'var(--acme-gap)' }}>
          <SiemConsole
            assets={snapshot.assets}
            rows={siemPage.rows}
            total={siemPage.total}
            page={siemPageNumber}
            pageSize={siemPage.pageSize}
            hasMore={siemPage.hasMore}
            eventTypes={siemPage.facets.eventTypes}
            filters={siemFilters}
            selectedEvidenceIds={evidence.map((e) => e.logId)}
            busy={busy}
            onFiltersChange={setSiemFilters}
            onApplyFilters={() => {
              setSiemPageNumber(1);
              void refreshLogs().catch(() => undefined);
            }}
            onClearFilters={() => {
              setSiemFilters({});
              setSiemPageNumber(1);
              void apiClient
                .logs(snapshot.runId, { page: 1 })
                .then(setSiemPage)
                .catch(() => undefined);
            }}
            onPageChange={(next) => {
              setSiemPageNumber(next);
              void apiClient
                .logs(snapshot.runId, { ...siemFilters, page: next })
                .then(setSiemPage)
                .catch(() => undefined);
            }}
            onToggleEvidence={(logId) => {
              const row = siemPage.rows.find((r) => r.logId === logId);
              setEvidence((current) =>
                current.some((e) => e.logId === logId)
                  ? current.filter((e) => e.logId !== logId)
                  : row
                    ? [
                        ...current,
                        {
                          logId,
                          source: row.source,
                          hostname: row.hostname,
                          eventType: row.eventType,
                        },
                      ]
                    : current,
              );
            }}
          />

          <DiagnosisForm
            assets={snapshot.assets}
            evidence={evidence}
            attemptsUsed={investigation?.attemptsUsed ?? 0}
            attemptsRemaining={investigation?.attemptsRemaining ?? 3}
            maxAttempts={investigation?.maxAttempts ?? 3}
            cooldownUntilGameMs={investigation?.cooldownUntilGameMs ?? null}
            gameTimeMs={syncedGameTimeMs}
            clockRunning={!paused && snapshot.status === 'ACTIVE'}
            solved={investigation?.solved ?? false}
            busy={busy}
            feedback={diagnosisFeedback}
            onRemoveEvidence={(logId) =>
              setEvidence((current) => current.filter((e) => e.logId !== logId))
            }
            onSubmit={(input) => {
              void sendCommand({
                commandId: newCommandId(),
                type: 'SUBMIT_DIAGNOSIS',
                payload: {
                  patientZeroAssetId: input.patientZeroAssetId,
                  vector: input.vector,
                  evidenceIds: input.evidenceIds,
                  justification: input.justification,
                  fictionalUser: input.fictionalUser,
                },
              }).then((r) => {
                // O feedback exibido e SEMPRE o do servidor (FR-050). Um diagnostico
                // incorreto e ACEITO pelo servidor (conta tentativa), entao `ok`
                // sozinho nao distingue acerto de erro: vale o `result` do recibo.
                setDiagnosisFeedback({
                  result: r.result ?? (r.ok ? 'DIAGNOSIS_CORRECT' : 'DIAGNOSIS_INCORRECT'),
                  message: r.message,
                });
                void refreshInvestigation().catch(() => undefined);
              });
            }}
          />
        </div>
      )}

      {/*
       * T104: no desktop (>= 900px) mapa e painel ficam lado a lado; no celular
       * alternam em tela cheia, com o HUD sempre acima — um alerta nunca fica
       * escondido atras da aba inativa.
       */}
      <ResponsiveLayout
        panelLabel={selectedAsset ? `Painel — ${selectedAsset.hostname}` : 'Painel'}
        // Selecionar um ativo no mapa traz o painel a frente no modo estreito.
        {...(selectedAssetId ? { pane: 'panel' as const } : {})}
        onPaneChange={(pane) => {
          if (pane === 'map') setSelectedAssetId(null);
        }}
        map={
          <OfficeMap
            assets={snapshot.assets}
            selectedAssetId={selectedAssetId}
            onSelect={setSelectedAssetId}
          />
        }
        panel={
          <>
          {selectedAsset && (
            <DesktopWindow
              asset={selectedAsset}
              files={files}
              busy={busy}
              onClose={() => setSelectedAssetId(null)}
              onDisableNic={() => {
                void sendCommand({
                  commandId: newCommandId(),
                  type: 'DISABLE_NIC',
                  assetId: selectedAsset.assetId,
                  expectedAssetRevision: selectedAsset.revision,
                  payload: {},
                });
              }}
              onCreateFile={(name) =>
                sendCommand({
                  commandId: newCommandId(),
                  type: 'CREATE_FILE',
                  assetId: selectedAsset.assetId,
                  payload: { name },
                }).then((r) => ({
                  ok: r.ok,
                  // Feedback neutro: nunca diz se o nome era a solucao (FR-040).
                  message: r.ok ? 'Arquivo criado.' : r.message,
                }))
              }
            />
          )}

          <FirewallConsole
            assets={snapshot.assets}
            rules={snapshot.firewallRules}
            busy={busy}
            onCreateRule={(assetId, targetIp) => {
              const asset = snapshot.assets.find((a) => a.assetId === assetId);
              void sendCommand({
                commandId: newCommandId(),
                type: 'FIREWALL_BLOCK',
                assetId,
                ...(asset ? { expectedAssetRevision: asset.revision } : {}),
                payload: { targetIp },
              });
            }}
          />

          <Leaderboard
            rows={leaderboard}
            allRunsFinished={allFinished}
            {...(snapshot.runId ? { myRunId: snapshot.runId } : {})}
          />
          </>
        }
      />

      {/* Modal obrigatorio na entrada direta da tela de jogo (FR-012/FR-057). */}
      {gameRulesOpen && (
        <RulesModal
          mode="mandatory"
          matchAlreadyRunning={snapshot.status === 'ACTIVE'}
          // A prontidao ja foi registrada no lobby ou dispensada pelo
          // facilitador; aqui a confirmacao apenas libera a leitura obrigatoria.
          onConfirm={acknowledgeGameRules}
          onClose={acknowledgeGameRules}
        />
      )}

      {protectionModalOpen && (
        <ProtectionMilestoneModal onClose={() => setProtectionModalOpen(false)} />
      )}
      {diagnosisFlash && (
        <DiagnosisResultOverlay flash={diagnosisFlash} onClose={() => setDiagnosisFlash(null)} />
      )}
      {runEnd && <RunEndOverlay info={runEnd} onClose={() => setRunEnd(null)} />}
      <ProtectionRemovedToasts
        notices={protectionNotices}
        hostLabel={(assetId) => {
          const host = snapshot.assets.find((a) => a.assetId === assetId);
          return host ? `${host.inventoryCode} (${host.hostname})` : 'host';
        }}
        onDismiss={(id) => setProtectionNotices((current) => current.filter((n) => n.id !== id))}
      />
    </main>
  );
}

/** Mensagens de rejeicao — genericas, nunca revelam gabarito. */
function describeRejection(result: string): string {
  switch (result) {
    case 'REJECTED_OUT_OF_WINDOW':
      return 'Acao fora da janela de alerta deste host.';
    case 'REJECTED_ENCRYPTED':
      return 'Este host ja esta criptografado.';
    case 'REJECTED_NOT_TARGETABLE':
      return 'Este host nao e um alvo valido para esta acao.';
    case 'REJECTED_WRONG_TEAM':
      return 'Host indisponivel para a sua equipe.';
    case 'REJECTED_RUN_ENDED':
      return 'A rodada da sua equipe foi encerrada.';
    case 'REJECTED_INVALID_NAME':
      return 'Nome de arquivo invalido.';
    case 'REJECTED_FILE_LIMIT':
      return 'Limite de arquivos deste host atingido.';
    case 'REJECTED_STALE_REVISION':
      return 'O estado deste host mudou. Tente novamente.';
    case 'REJECTED_TARGET_IP_MISMATCH':
      return 'O IP alvo nao corresponde ao host.';
    default:
      return 'Acao nao permitida agora.';
  }
}

function LoginScreen({
  onLoggedIn,
  notice = null,
}: {
  onLoggedIn(): Promise<void>;
  notice?: string | null;
}): JSX.Element {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'var(--acme-gap)',
        backgroundImage: `linear-gradient(rgba(10,12,20,0.55), rgba(10,12,20,0.75)), url(${loginBackground})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
    >
      <div style={{ width: '100%', maxWidth: 380 }}>
        <h1 style={{ fontSize: 20, textAlign: 'center' }}>ACME Ransomware Arena</h1>
        {notice && (
          <p role="status" data-testid="session-ended-notice" style={{ fontSize: 13, textAlign: 'center' }}>
            {notice}
          </p>
        )}
        <form
          className="acme-crt-frame acme-crt-frame--green"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            apiClient
              .login(login, password)
              .then(onLoggedIn)
              .catch(() => setError('Credenciais invalidas.'));
          }}
        >
          <label htmlFor="login">Login</label>
          <input
            id="login"
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            style={{ width: '100%' }}
          />
          <label htmlFor="password" style={{ display: 'block', marginTop: 8 }}>
            Senha
          </label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            style={{ width: '100%' }}
          />
          <button type="submit" style={{ marginTop: 12 }} data-testid="login-submit">
            Entrar
          </button>
          {error && (
            <p role="alert" style={{ color: 'var(--acme-danger)', fontSize: 13 }}>
              {error}
            </p>
          )}
        </form>
      </div>
    </main>
  );
}

/** Troca obrigatoria de senha (FR-004). */
function ChangePasswordScreen({ onChanged }: { onChanged(): Promise<void> }): JSX.Element {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  return (
    <main style={{ padding: 'var(--acme-gap)', maxWidth: 380 }} data-testid="change-password-screen">
      <h1 style={{ fontSize: 20 }}>Troca de senha obrigatoria</h1>
      <form
        className="acme-panel"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          apiClient
            .changePassword(currentPassword, newPassword)
            .then(onChanged)
            .catch((err: unknown) =>
              setError(err instanceof Error ? err.message : 'Falha ao trocar a senha.'),
            );
        }}
      >
        <label htmlFor="current-password">Senha atual</label>
        <input
          id="current-password"
          type="password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          style={{ width: '100%' }}
        />
        <label htmlFor="new-password" style={{ display: 'block', marginTop: 8 }}>
          Nova senha (minimo 10 caracteres)
        </label>
        <input
          id="new-password"
          type="password"
          minLength={10}
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          style={{ width: '100%' }}
        />
        <button type="submit" style={{ marginTop: 12 }} data-testid="change-password-submit">
          Trocar senha
        </button>
        {error && (
          <p role="alert" style={{ color: 'var(--acme-danger)', fontSize: 13 }}>
            {error}
          </p>
        )}
      </form>
    </main>
  );
}
