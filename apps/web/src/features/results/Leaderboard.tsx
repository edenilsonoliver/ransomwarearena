/**
 * Placar em tempo real (T066) — FR-055.
 *
 * Mostra nome da equipe, pontuacao e estado geral. NUNCA expoe gabarito, logs ou
 * detalhes de outra equipe; resultados definitivos e debriefing so aparecem
 * apos o encerramento global (User Story 4, fora desta iteracao).
 */
import type { LeaderboardRow, RunStatus } from '@acme/contracts';

export interface LeaderboardProps {
  rows: LeaderboardRow[];
  allRunsFinished: boolean;
  /** Run da propria equipe, apenas para destaque visual. */
  myRunId?: string;
}

function statusLabel(status: RunStatus): string {
  switch (status) {
    case 'ACTIVE':
      return 'Em andamento';
    case 'WON_PROTECTION':
      return 'Vitoria por protecao';
    case 'LOST_ERP':
      return 'Derrota (ERP)';
    case 'TIMEOUT':
      return 'Tempo encerrado';
    case 'CANCELLED':
      return 'Cancelada';
    default:
      return status;
  }
}

export function Leaderboard({ rows, allRunsFinished, myRunId }: LeaderboardProps): JSX.Element {
  return (
    <section className="acme-panel" aria-label="Placar da sessao">
      <h2 style={{ fontSize: 16, marginTop: 0 }}>Placar</h2>

      <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            <th scope="col" style={{ textAlign: 'left' }}>
              #
            </th>
            <th scope="col" style={{ textAlign: 'left' }}>
              Equipe
            </th>
            <th scope="col" style={{ textAlign: 'right' }}>
              Pontos
            </th>
            <th scope="col" style={{ textAlign: 'left' }}>
              Estado
            </th>
            <th scope="col" style={{ textAlign: 'right' }}>
              Perdidos
            </th>
          </tr>
        </thead>
        <tbody data-testid="leaderboard-rows">
          {rows.map((row, index) => (
            <tr
              key={row.runId}
              data-testid={`leaderboard-row-${index}`}
              style={
                row.runId === myRunId ? { outline: '2px solid var(--acme-interactive)' } : undefined
              }
            >
              <td>{index + 1}</td>
              <td>
                {row.teamName}
                {row.runId === myRunId && (
                  <span style={{ fontSize: 11, color: 'var(--acme-interactive)' }}> (sua equipe)</span>
                )}
              </td>
              <td style={{ textAlign: 'right' }}>{row.score}</td>
              <td>{statusLabel(row.status)}</td>
              <td style={{ textAlign: 'right' }}>{row.lostAssetsCount}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <p style={{ fontSize: 12, color: 'var(--acme-furniture)' }}>
        {allRunsFinished
          ? 'Todas as equipes terminaram. Os resultados definitivos serao publicados pelo facilitador.'
          : 'Sessao em andamento. O gabarito nao e divulgado antes do encerramento global.'}
      </p>
    </section>
  );
}
