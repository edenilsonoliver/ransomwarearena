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
import { apiClient, type AdminTeam, type MonitorView } from '../../services/api-client.js';

export function MatchManagementPanel(): JSX.Element {
  const [teams, setTeams] = useState<AdminTeam[]>([]);
  const [matches, setMatches] = useState<{ matchId: string; title: string; status: string }[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [monitor, setMonitor] = useState<MonitorView | null>(null);
  const [title, setTitle] = useState('');
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  const eligible = monitor?.eligibility.eligible ?? false;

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

      {monitor && (
        <div className="acme-panel" data-testid="match-monitor" style={{ marginTop: 12 }}>
          <h3 style={{ fontSize: 16, marginTop: 0 }}>
            {monitor.title} — estado {monitor.status}
          </h3>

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
                </tr>
              </thead>
              <tbody>
                {monitor.runs.map((r) => (
                  <tr key={r.runId}>
                    <td>{r.teamName}</td>
                    <td>{r.status}</td>
                    <td>{r.score}</td>
                    <td>
                      {r.assetsSummary.alert}/{r.assetsSummary.encrypted} de {r.assetsSummary.total}
                    </td>
                  </tr>
                ))}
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
