/**
 * Administracao de contas (T085) — FR-001 a FR-005.
 *
 * Nao existe exclusao: a UI oferece desativar/reativar e anonimizar, refletindo
 * a regra de preservacao de historico do servidor (FR-003). A senha temporaria
 * emitida e exibida uma unica vez, para ditado/entrega ao usuario.
 */
import { useCallback, useEffect, useState } from 'react';
import { apiClient, type AdminUser } from '../../services/api-client.js';

const ROLES = ['PLAYER', 'FACILITATOR', 'ADMIN'] as const;
type Role = (typeof ROLES)[number];

const ROLE_LABEL: Record<Role, string> = {
  PLAYER: 'Jogador',
  FACILITATOR: 'Facilitador',
  ADMIN: 'Administrador',
};

export function UserAdminPanel(): JSX.Element {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [displayName, setDisplayName] = useState('');
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('PLAYER');
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ login: string; password: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const res = await apiClient.listUsers();
    setUsers(res.users);
  }, []);

  useEffect(() => {
    void refresh().catch((e: unknown) =>
      setError(e instanceof Error ? e.message : 'Falha ao listar contas.'),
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
    <section className="acme-panel" data-testid="user-admin-panel">
      <h2 style={{ fontSize: 18, marginTop: 0 }}>Contas de usuario</h2>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await apiClient.createUser({ displayName, login, password, role });
            setDisplayName('');
            setLogin('');
            setPassword('');
          });
        }}
        style={{ display: 'grid', gap: 6, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', alignItems: 'end' }}
      >
        <label>
          Nome de exibicao
          <input
            data-testid="new-user-name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            required
            style={{ width: '100%' }}
          />
        </label>
        <label>
          Login
          <input
            data-testid="new-user-login"
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            required
            minLength={3}
            style={{ width: '100%' }}
          />
        </label>
        <label>
          Senha inicial
          <input
            data-testid="new-user-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={10}
            style={{ width: '100%' }}
          />
        </label>
        <label>
          Papel
          <select
            data-testid="new-user-role"
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
            style={{ width: '100%' }}
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={busy} data-testid="create-user-submit">
          Cadastrar conta
        </button>
      </form>

      {error && (
        <p role="alert" style={{ color: 'var(--acme-danger)', fontSize: 13 }}>
          {error}
        </p>
      )}

      {issued && (
        <p className="acme-panel" role="status" data-testid="issued-password">
          Senha temporaria de <strong>{issued.login}</strong>: <code>{issued.password}</code> — anote
          agora, ela nao sera exibida novamente. Troca obrigatoria no proximo acesso.
        </p>
      )}

      <table style={{ width: '100%', marginTop: 12, fontSize: 14, borderCollapse: 'collapse' }}>
        <caption style={{ textAlign: 'left', paddingBottom: 4 }}>
          {users.length} conta(s) cadastrada(s)
        </caption>
        <thead>
          <tr>
            <th style={{ textAlign: 'left' }}>Nome</th>
            <th style={{ textAlign: 'left' }}>Login</th>
            <th style={{ textAlign: 'left' }}>Papel</th>
            <th style={{ textAlign: 'left' }}>Estado</th>
            <th style={{ textAlign: 'left' }}>Acoes</th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.userId} data-testid={`user-row-${u.login}`}>
              <td>{u.displayName}</td>
              <td>{u.login}</td>
              <td>
                <select
                  value={u.role}
                  aria-label={`Papel de ${u.displayName}`}
                  onChange={(e) =>
                    void run(() => apiClient.patchUser(u.userId, { role: e.target.value as Role }))
                  }
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </option>
                  ))}
                </select>
              </td>
              <td>{u.active ? 'Ativa' : 'Desativada'}</td>
              <td style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run(() => apiClient.patchUser(u.userId, { active: !u.active }))}
                >
                  {u.active ? 'Desativar' : 'Reativar'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const r = await apiClient.resetPassword(u.userId);
                      setIssued({ login: u.login, password: r.temporaryPassword });
                    })
                  }
                >
                  Senha temporaria
                </button>
                <button
                  type="button"
                  disabled={busy}
                  title="Substitui nome e login por pseudonimo; o historico e preservado."
                  onClick={() => {
                    // Irreversivel: exige confirmacao explicita.
                    if (!window.confirm(`Anonimizar ${u.displayName}? Nao e reversivel.`)) return;
                    void run(() => apiClient.patchUser(u.userId, { anonymize: true }));
                  }}
                >
                  Anonimizar
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
