/**
 * Administracao de equipes e composicao (T085) — FR-006, FR-003.
 *
 * A composicao e editada como conjunto: marcar/desmarcar integrantes e salvar
 * envia `memberIds` completo. Quem sai tem a associacao encerrada no servidor
 * (histor preservado), nunca apagada.
 */
import { useCallback, useEffect, useState } from 'react';
import { apiClient, type AdminTeam, type AdminUser } from '../../services/api-client.js';

export function TeamAdminPanel(): JSX.Element {
  const [teams, setTeams] = useState<AdminTeam[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [name, setName] = useState('');
  const [color, setColor] = useState('#59DCE8');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [draftMembers, setDraftMembers] = useState<string[]>([]);

  const refresh = useCallback(async () => {
    const [t, u] = await Promise.all([apiClient.listTeams(), apiClient.listUsers()]);
    setTeams(t.teams);
    setUsers(u.users.filter((x) => x.active));
  }, []);

  useEffect(() => {
    void refresh().catch((e: unknown) =>
      setError(e instanceof Error ? e.message : 'Falha ao listar equipes.'),
    );
  }, [refresh]);

  const run = useCallback(
    async (action: () => Promise<unknown>) => {
      setBusy(true);
      setError(null);
      try {
        await action();
        await refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Falha na operacao.');
      } finally {
        setBusy(false);
      }
    },
    [refresh],
  );

  return (
    <section className="acme-panel" data-testid="team-admin-panel">
      <h2 style={{ fontSize: 18, marginTop: 0 }}>Equipes</h2>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await apiClient.createTeam({ name, color });
            setName('');
          });
        }}
        style={{ display: 'flex', gap: 8, alignItems: 'end', flexWrap: 'wrap' }}
      >
        <label>
          Nome da equipe
          <input
            data-testid="new-team-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </label>
        <label>
          Cor
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
        </label>
        <button type="submit" disabled={busy} data-testid="create-team-submit">
          Criar equipe
        </button>
      </form>

      {error && (
        <p role="alert" style={{ color: 'var(--acme-danger)', fontSize: 13 }}>
          {error}
        </p>
      )}

      <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: 8, marginTop: 12 }}>
        {teams.map((t) => (
          <li
            key={t.teamId}
            className="acme-panel"
            data-testid={`team-row-${t.teamId}`}
            style={{ borderLeft: `4px solid ${t.color}` }}
          >
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <strong>{t.name}</strong>
              <span style={{ fontSize: 13 }}>{t.active ? 'ativa' : 'desativada'}</span>
              <span style={{ fontSize: 13 }}>
                {t.members.length} integrante(s):{' '}
                {t.members.map((m) => m.displayName).join(', ') || '(nenhum)'}
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setEditing(editing === t.teamId ? null : t.teamId);
                  setDraftMembers(t.members.map((m) => m.userId));
                }}
              >
                {editing === t.teamId ? 'Fechar' : 'Editar integrantes'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(() => apiClient.patchTeam(t.teamId, { active: !t.active }))}
              >
                {t.active ? 'Desativar' : 'Reativar'}
              </button>
            </div>

            {editing === t.teamId && (
              <div style={{ marginTop: 8 }}>
                <fieldset>
                  <legend style={{ fontSize: 13 }}>Integrantes</legend>
                  {users.map((u) => (
                    <label key={u.userId} style={{ display: 'block', fontSize: 14 }}>
                      <input
                        type="checkbox"
                        checked={draftMembers.includes(u.userId)}
                        onChange={(e) =>
                          setDraftMembers((prev) =>
                            e.target.checked
                              ? [...prev, u.userId]
                              : prev.filter((id) => id !== u.userId),
                          )
                        }
                      />{' '}
                      {u.displayName} ({u.login})
                    </label>
                  ))}
                </fieldset>
                <button
                  type="button"
                  disabled={busy}
                  data-testid={`save-members-${t.teamId}`}
                  onClick={() =>
                    void run(async () => {
                      await apiClient.patchTeam(t.teamId, { memberIds: draftMembers });
                      setEditing(null);
                    })
                  }
                >
                  Salvar composicao
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
