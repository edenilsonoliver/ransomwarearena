/**
 * Gestao de sessao pelo facilitador (T086) — FR-008 a FR-013.
 *
 * Criacao vinculando >= 2 equipes, monitor do lobby com prontidao, e os
 * controles de iniciar / pausar / retomar / cancelar. O botao de inicio fica
 * desabilitado enquanto o servidor reportar a sessao como nao elegivel — a
 * decisao e sempre do servidor; a UI apenas reflete `eligibility` (FR-063).
 * Iniciar com ausentes exige confirmacao explicita (FR-010).
 */
import { useCallback, useEffect, useState } from 'react';
import { apiClient, type AdminTeam, type MonitorView, type ScenarioTruth } from '../../services/api-client.js';
import { HackerSkullSprite } from '../../design/sprites/HackerSkullSprite.js';
import {
  computeFinishMarks,
  formatFinishTime,
  placeLabel,
  type FinishMark,
} from './presentation-highlight.js';

const VECTOR_LABEL: Record<string, string> = {
  PHISHING: 'Phishing (e-mail)',
  USB: 'Pendrive USB',
  PIRATED_SOFTWARE: 'Software pirata',
};

export function MatchManagementPanel(): JSX.Element {
  const [teams, setTeams] = useState<AdminTeam[]>([]);
  const [matches, setMatches] = useState<{ matchId: string; title: string; status: string }[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [monitor, setMonitor] = useState<MonitorView | null>(null);
  const [title, setTitle] = useState('');
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Gabarito revelado por run, apenas enquanto o admin opta por exibi-lo. */
  const [revealedTruth, setRevealedTruth] = useState<Record<string, ScenarioTruth>>({});
  /** Modo telao (US3): somente leitura, sem controles administrativos. */
  const [presentationMode, setPresentationMode] = useState(false);

  const refreshLists = useCallback(async () => {
    const [t, m] = await Promise.all([apiClient.listTeams(), apiClient.listMatches()]);
    setTeams(t.teams.filter((x) => x.active));
    setMatches(m.matches);
  }, []);

  useEffect(() => {
    void refreshLists().catch((e: unknown) =>
      setError(e instanceof Error ? e.message : 'Falha ao carregar sessoes.'),
    );
  }, [refreshLists]);

  const refreshMonitor = useCallback(async (matchId: string) => {
    setMonitor(await apiClient.monitor(matchId));
  }, []);

  // Enquanto uma sessao esta selecionada, o monitor e reconsultado
  // periodicamente: o lobby precisa refletir a prontidao chegando.
  useEffect(() => {
    if (!selected) return;
    setRevealedTruth({});
    void refreshMonitor(selected).catch(() => undefined);
    const timer = window.setInterval(() => {
      void refreshMonitor(selected).catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [selected, refreshMonitor]);

  const run = useCallback(
    async (action: () => Promise<unknown>) => {
      setBusy(true);
      setError(null);
      try {
        await action();
        await refreshLists();
        if (selected) await refreshMonitor(selected);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Falha na operacao.');
      } finally {
        setBusy(false);
      }
    },
    [refreshLists, refreshMonitor, selected],
  );

  // `Esc` sai do modo telao, como qualquer sobreposicao de tela cheia do jogo.
  useEffect(() => {
    if (!presentationMode) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setPresentationMode(false);
    };
    globalThis.document?.addEventListener('keydown', onKeyDown);
    return () => globalThis.document?.removeEventListener('keydown', onKeyDown);
  }, [presentationMode]);

  const eligible = monitor?.eligibility.eligible ?? false;

  const revealTruth = useCallback(async (runId: string) => {
    setError(null);
    try {
      const truth = await apiClient.scenarioTruth(runId);
      setRevealedTruth((prev) => ({ ...prev, [runId]: truth }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao consultar o gabarito.');
    }
  }, []);

  return (
    <section className="acme-panel" data-testid="match-management-panel">
      <h2 style={{ fontSize: 18, marginTop: 0 }}>Sessoes</h2>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            const created = await apiClient.createMatch({ title, teamIds });
            setTitle('');
            setTeamIds([]);
            setSelected(created.matchId);
          });
        }}
      >
        <label>
          Titulo da sessao
          <input
            data-testid="new-match-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
        </label>
        <fieldset style={{ marginTop: 8 }}>
          <legend style={{ fontSize: 13 }}>
            Equipes participantes (minimo 2, cada uma com ao menos um jogador)
          </legend>
          {teams.map((t) => (
            <label key={t.teamId} style={{ display: 'block', fontSize: 14 }}>
              <input
                type="checkbox"
                data-testid={`match-team-${t.teamId}`}
                checked={teamIds.includes(t.teamId)}
                onChange={(e) =>
                  setTeamIds((prev) =>
                    e.target.checked ? [...prev, t.teamId] : prev.filter((id) => id !== t.teamId),
                  )
                }
              />{' '}
              {t.name} ({t.members.length} integrante(s))
            </label>
          ))}
        </fieldset>
        <button
          type="submit"
          disabled={busy || teamIds.length === 0}
          data-testid="create-match-submit"
        >
          Criar sessao
        </button>
      </form>

      {error && (
        <p role="alert" style={{ color: 'var(--acme-danger)', fontSize: 13 }}>
          {error}
        </p>
      )}

      <h3 style={{ fontSize: 16 }}>Sessoes existentes</h3>
      <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: 4 }}>
        {matches.map((m) => (
          <li key={m.matchId}>
            <button
              type="button"
              data-testid={`select-match-${m.matchId}`}
              onClick={() => setSelected(m.matchId)}
              style={{ fontWeight: selected === m.matchId ? 700 : 400 }}
            >
              {m.title} — {m.status}
            </button>
          </li>
        ))}
      </ul>

      {monitor && presentationMode && (
        <PresentationView monitor={monitor} onClose={() => setPresentationMode(false)} />
      )}

      {monitor && !presentationMode && (
        <div className="acme-panel" data-testid="match-monitor" style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <h3 style={{ fontSize: 16, marginTop: 0 }}>
              {monitor.title} — estado {monitor.status}
            </h3>
            <button
              type="button"
              data-testid="open-presentation-mode"
              onClick={() => setPresentationMode(true)}
            >
              Modo telao
            </button>
          </div>

          <p data-testid="eligibility-status" style={{ fontSize: 14 }}>
            {eligible
              ? 'Condicao minima satisfeita: a sessao pode ser iniciada.'
              : `Inicio bloqueado: ${monitor.eligibility.reason ?? 'condicao minima nao satisfeita.'}`}
          </p>

          {monitor.lobby.map((team) => (
            <div key={team.teamId} style={{ fontSize: 14 }}>
              <strong>{team.teamName}</strong>
              <ul style={{ listStyle: 'none', paddingLeft: 12 }}>
                {team.members.length === 0 && <li>(sem integrantes habilitados)</li>}
                {team.members.map((m) => (
                  <li key={m.userId}>
                    {m.displayName} — {m.ready ? 'pronto' : 'aguardando'}
                  </li>
                ))}
              </ul>
            </div>
          ))}

          {monitor.runs.length > 0 && (
            <table style={{ width: '100%', fontSize: 14 }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left' }}>Equipe</th>
                  <th style={{ textAlign: 'left' }}>Estado</th>
                  <th style={{ textAlign: 'left' }}>Pontos</th>
                  <th style={{ textAlign: 'left' }}>Ativos (alerta/criptografados)</th>
                  <th style={{ textAlign: 'left' }}>Gabarito do SIEM</th>
                </tr>
              </thead>
              <tbody>
                {monitor.runs.map((r) => {
                  const truth = revealedTruth[r.runId];
                  return (
                    <tr key={r.runId}>
                      <td>{r.teamName}</td>
                      <td>{r.status}</td>
                      <td>{r.score}</td>
                      <td>
                        {r.assetsSummary.alert}/{r.assetsSummary.encrypted} de {r.assetsSummary.total}
                      </td>
                      <td>
                        {truth ? (
                          <span data-testid={`scenario-truth-${r.runId}`}>
                            Paciente zero: <strong>{truth.patientZeroHostname}</strong> · Vetor:{' '}
                            <strong>{VECTOR_LABEL[truth.vector] ?? truth.vector}</strong>
                          </span>
                        ) : (
                          <button
                            type="button"
                            data-testid={`reveal-scenario-truth-${r.runId}`}
                            onClick={() => {
                              // Consulta auditada (SCENARIO_TRUTH_VIEWED): confirmar
                              // evita revelar por clique acidental durante a sessao.
                              if (
                                !window.confirm(
                                  `Ver a resposta correta do desafio do SIEM para "${r.teamName}"? A consulta fica registrada na auditoria.`,
                                )
                              )
                                return;
                              void revealTruth(r.runId);
                            }}
                          >
                            Ver gabarito
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
            <button
              type="button"
              data-testid="start-match"
              disabled={busy || !eligible || monitor.status !== 'LOBBY'}
              onClick={() => void run(() => apiClient.startMatchForced(monitor.matchId, false))}
            >
              Iniciar sessao
            </button>
            <button
              type="button"
              data-testid="start-match-forced"
              disabled={busy || !eligible || monitor.status !== 'LOBBY'}
              onClick={() => {
                // FR-010: iniciar com ausentes exige confirmacao explicita.
                if (!window.confirm('Iniciar mesmo com participantes ausentes?')) return;
                void run(() => apiClient.startMatchForced(monitor.matchId, true));
              }}
            >
              Iniciar com ausentes
            </button>
            <button
              type="button"
              disabled={busy || monitor.status !== 'RUNNING'}
              onClick={() => void run(() => apiClient.pauseMatch(monitor.matchId))}
            >
              Pausar
            </button>
            <button
              type="button"
              disabled={busy || monitor.status !== 'PAUSED'}
              onClick={() => void run(() => apiClient.resumeMatch(monitor.matchId))}
            >
              Retomar
            </button>
            <button
              type="button"
              disabled={busy || monitor.status === 'CANCELLED' || monitor.status === 'FINISHED'}
              onClick={() => {
                const reason = window.prompt('Motivo do cancelamento (auditado):');
                if (!reason) return;
                void run(() => apiClient.cancelMatch(monitor.matchId, reason));
              }}
            >
              Cancelar sessao
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

const RUN_STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Em andamento',
  WON_PROTECTION: 'Vitoria por protecao',
  LOST_ERP: 'Derrota — ERP criptografado',
  TIMEOUT: 'Tempo encerrado',
  CANCELLED: 'Sessao cancelada',
};

/** Melhor grade retangular (linhas x colunas) para N celulas, a mais quadrada possivel. */
function bestGrid(count: number): { columns: number; rows: number } {
  if (count <= 1) return { columns: 1, rows: 1 };
  const columns = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  return { columns, rows };
}

/**
 * Modo telao (US3) — tela cheia, SOMENTE LEITURA, pensada para projecao
 * enquanto as equipes disputam em suas proprias maquinas. Nenhum controle
 * administrativo aqui (pausar/cancelar/gabarito): o unico proposito e exibir
 * placar e progresso, com fonte grande e legivel a distancia. Os dados vem do
 * mesmo `monitor` ja atualizado por polling a cada 3s pelo componente pai.
 *
 * Layout: a tela e dividida em uma grade que acomoda exatamente o numero de
 * equipes (2 equipes -> tela ao meio, 3 -> tres partes, 4 -> quatro partes,
 * etc.), cada uma com seu simbolo (caveira com capuz) na cor da equipe.
 *
 * Equipe que termina o desafio antes do tempo ganha destaque no proprio painel
 * (faixa "DESAFIO CONCLUIDO" com o tempo e a ordem de chegada); quem perde o
 * ERP ganha apenas uma faixa discreta. Ver `presentation-highlight.ts`.
 */
function PresentationView({
  monitor,
  onClose,
}: {
  monitor: MonitorView;
  onClose(): void;
}): JSX.Element {
  // Ordem estavel entre polls: por nome, nao por pontos (o grid nao "pula" de
  // lugar a cada atualizacao; quem quiser ranking le o numero de pontos).
  const teams = [...monitor.runs].sort((a, b) => a.teamName.localeCompare(b.teamName));
  const { columns, rows } = bestGrid(teams.length);
  const finishMarks = computeFinishMarks(monitor.runs);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Modo telao — placar das equipes"
      data-testid="presentation-view"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: 'var(--acme-bg)',
        padding: '2vh 2vw',
        display: 'grid',
        gridTemplateRows: 'auto 1fr',
        gap: '1.5vh',
      }}
    >
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <h2 style={{ fontSize: '3vh', margin: 0 }}>{monitor.title}</h2>
        <button type="button" data-testid="close-presentation-mode" onClick={onClose}>
          Sair do modo telao (Esc)
        </button>
      </header>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${columns}, 1fr)`,
          gridTemplateRows: `repeat(${rows}, 1fr)`,
          gap: '1.5vh',
          minHeight: 0,
        }}
      >
        {teams.map((r) => (
          <TeamPanel key={r.runId} run={r} finish={finishMarks.get(r.runId) ?? null} />
        ))}
        {teams.length === 0 && <p style={{ fontSize: '3vh' }}>Nenhuma equipe nesta sessao.</p>}
      </div>
    </div>
  );
}

function TeamPanel({
  run,
  finish,
}: {
  run: MonitorView['runs'][number];
  finish: FinishMark | null;
}): JSX.Element {
  const lost = run.status === 'LOST_ERP' || run.erpEncrypted;
  const completed = finish?.kind === 'COMPLETED';
  return (
    <div
      className={completed ? 'acme-crt-frame acme-presentation-finished' : 'acme-crt-frame'}
      data-testid={`presentation-team-${run.runId}`}
      data-finish={finish?.kind ?? 'NONE'}
      style={{
        display: 'grid',
        gridTemplateRows: finish ? 'auto auto 1fr auto' : 'auto 1fr auto',
        gap: '1vh',
        padding: '1.5vh 1.5vw',
        minHeight: 0,
        color: run.teamColor,
        borderColor: run.teamColor,
        boxShadow: `inset 0 0 0 4px #05060a, inset 0 0 24px rgba(0,0,0,0.6), 0 4px 0 0 #05060a, 0 0 18px ${run.teamColor}55`,
      }}
    >
      <header style={{ display: 'flex', alignItems: 'center', gap: '1vw', minWidth: 0 }}>
        <HackerSkullSprite color={run.teamColor} size={48} />
        <span
          style={{
            fontSize: '2.6vh',
            fontWeight: 700,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {run.teamName}
        </span>
      </header>

      {finish && <FinishBanner run={run} finish={finish} />}

      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '0.8vh' }}>
        <div style={{ fontSize: '6vh', fontWeight: 700, textShadow: `0 0 10px ${run.teamColor}` }}>
          {run.score} <span style={{ fontSize: '2.5vh' }}>pts</span>
        </div>
        <div style={{ fontSize: '1.8vh', opacity: 0.85 }}>{RUN_STATUS_LABEL[run.status] ?? run.status}</div>
      </div>

      <footer
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, 1fr)',
          gap: '0.8vh',
          fontSize: '1.6vh',
        }}
      >
        <StatBadge
          label="Bloqueados"
          value={`${run.assetsSummary.isolated}/${run.assetsSummary.total}`}
        />
        <StatBadge
          label="Joia da coroa (ERP)"
          value={lost ? 'Capturada' : 'Protegida'}
          alert={lost}
        />
        <StatBadge
          label="Diagnostico do SIEM"
          value={run.diagnosisSolved ? 'Correto' : 'Pendente'}
          alert={!run.diagnosisSolved}
          mild
        />
        <StatBadge label="Ativos no total" value={String(run.assetsSummary.total)} />
      </footer>
    </div>
  );
}

/**
 * Faixa de fim de rodada. Concluir o desafio e o destaque principal da tela
 * (texto grande, contraste alto, pulsa); perder o ERP e so um aviso discreto.
 * O significado esta sempre no texto, nunca so na cor.
 */
function FinishBanner({
  run,
  finish,
}: {
  run: MonitorView['runs'][number];
  finish: FinishMark;
}): JSX.Element {
  const time = formatFinishTime(finish.atGameMs);
  if (finish.kind === 'ELIMINATED') {
    return (
      <div
        role="status"
        className="acme-finish-banner acme-finish-banner--eliminated"
        data-testid={`presentation-finish-${run.runId}`}
      >
        ENCERROU · ERP CRIPTOGRAFADO · {time}
      </div>
    );
  }
  return (
    <div
      role="status"
      className="acme-finish-banner acme-finish-banner--completed"
      data-testid={`presentation-finish-${run.runId}`}
    >
      <div className="acme-finish-banner__title">DESAFIO CONCLUIDO</div>
      <div className="acme-finish-banner__detail">
        em {time}
        {finish.place !== null && ` · ${placeLabel(finish.place)}`}
      </div>
    </div>
  );
}

/** Rotulo + valor, com cor de alerta opcional quando a noticia e ruim. */
function StatBadge({
  label,
  value,
  alert,
  mild,
}: {
  label: string;
  value: string;
  /** Verdadeiro para um estado negativo (ERP perdido, diagnostico pendente). */
  alert?: boolean;
  /** Atenua o alerta (ex.: "pendente" e normal durante boa parte da rodada). */
  mild?: boolean;
}): JSX.Element {
  const color = alert ? (mild ? 'var(--acme-alert)' : 'var(--acme-danger)') : 'var(--acme-success)';
  return (
    <div>
      <div style={{ opacity: 0.7 }}>{label}</div>
      <strong style={{ color }}>{value}</strong>
    </div>
  );
}
