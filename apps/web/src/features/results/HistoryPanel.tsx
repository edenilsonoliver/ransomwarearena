/**
 * T096 — Historico de sessoes/equipes (FR-056).
 *
 * Uma linha por (equipe, sessao), com a melhor pontuacao daquela sessao, a
 * versao do cenario e os parametros de dificuldade usados.
 *
 * DECISAO DE PRODUTO (FR-056): a tabela NAO mostra nenhum total, media ou soma
 * entre sessoes. Rodadas de configuracoes diferentes nao sao diretamente
 * comparaveis, e exibir um acumulado convidaria exatamente a essa leitura
 * errada. Por isso cada linha carrega o seu proprio contexto e o agrupamento
 * por equipe e apenas visual.
 */
import { useEffect, useState } from 'react';
import { apiClient, type HistoryRowDto } from '../../services/api-client.js';

export interface HistoryPanelProps {
  /** Filtra por equipe; sem filtro, lista o historico completo. */
  teamId?: string;
  /** Filtra por sessao. */
  matchId?: string;
}

const STATUS_LABELS: Record<string, string> = {
  WON_PROTECTION: 'Vitoria por protecao',
  LOST_ERP: 'Derrota (ERP)',
  TIMEOUT: 'Tempo encerrado',
  CANCELLED: 'Cancelada',
  ACTIVE: 'Em andamento',
};

/** mm:ss a partir do tempo de jogo. */
function formatGameTime(ms: number | null): string {
  if (ms === null) return '—';
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** Resumo legivel da dificuldade: duracao e janela de contencao. */
function describeDifficulty(difficulty: Record<string, number>): string {
  const duration = difficulty.roundDurationMs;
  const window = difficulty.containmentWindowMs;
  const interval = difficulty.alertIntervalMs;
  const parts: string[] = [];
  if (typeof duration === 'number') parts.push(`rodada ${Math.round(duration / 60000)} min`);
  if (typeof interval === 'number') parts.push(`alerta a cada ${Math.round(interval / 1000)}s`);
  if (typeof window === 'number') parts.push(`janela ${Math.round(window / 1000)}s`);
  return parts.join(' · ');
}

export function HistoryPanel({ teamId, matchId }: HistoryPanelProps): JSX.Element {
  const [rows, setRows] = useState<HistoryRowDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    apiClient
      .history({
        ...(teamId ? { teamId } : {}),
        ...(matchId ? { matchId } : {}),
      })
      .then((res) => {
        setRows(res.rows);
        setError(null);
      })
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : 'Falha ao carregar o historico.'),
      )
      .finally(() => setLoading(false));
  }, [teamId, matchId]);

  return (
    <section className="acme-panel" aria-label="Historico de sessoes" data-testid="history-panel">
      <h2 style={{ fontSize: 16, marginTop: 0 }}>Historico de sessoes e equipes</h2>

      {loading && <p style={{ fontSize: 13 }}>Carregando...</p>}
      {error && (
        <p role="alert" style={{ color: 'var(--acme-danger)', fontSize: 13 }} data-testid="history-error">
          {error}
        </p>
      )}

      {!loading && !error && rows.length === 0 && (
        <p style={{ fontSize: 13 }} data-testid="history-empty">
          Nenhuma sessao registrada ainda.
        </p>
      )}

      {rows.length > 0 && (
        <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th scope="col" style={{ textAlign: 'left' }}>
                Sessao
              </th>
              <th scope="col" style={{ textAlign: 'left' }}>
                Equipe
              </th>
              <th scope="col" style={{ textAlign: 'right' }}>
                Melhor pontuacao
              </th>
              <th scope="col" style={{ textAlign: 'left' }}>
                Desfecho
              </th>
              <th scope="col" style={{ textAlign: 'right' }}>
                Conclusao
              </th>
              <th scope="col" style={{ textAlign: 'right' }}>
                Perdidos
              </th>
              <th scope="col" style={{ textAlign: 'left' }}>
                Cenario
              </th>
              <th scope="col" style={{ textAlign: 'left' }}>
                Dificuldade
              </th>
              <th scope="col" style={{ textAlign: 'left' }}>
                Resultados
              </th>
            </tr>
          </thead>
          <tbody data-testid="history-rows">
            {rows.map((row) => (
              <tr key={row.runId} data-testid={`history-row-${row.runId}`}>
                <td>{row.matchTitle}</td>
                <td>{row.teamName}</td>
                <td style={{ textAlign: 'right' }}>{row.bestScore}</td>
                <td>{STATUS_LABELS[row.status] ?? row.status}</td>
                <td style={{ textAlign: 'right' }}>{formatGameTime(row.endedAtGameMs)}</td>
                <td style={{ textAlign: 'right' }}>{row.lostAssetsCount}</td>
                <td>
                  cenario {row.scenarioVersion} / regras {row.rulesVersion}
                </td>
                <td style={{ fontSize: 12 }}>{describeDifficulty(row.difficulty)}</td>
                <td style={{ fontSize: 12 }}>
                  {row.resultsPublished ? 'Publicados' : 'Pendentes'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <p style={{ fontSize: 12, color: 'var(--acme-furniture)' }}>
        Cada linha corresponde a uma rodada em uma sessao especifica. Pontuacoes de sessoes
        diferentes nao sao somadas nem comparadas diretamente: a versao do cenario e os parametros
        de dificuldade acompanham cada resultado justamente para dar esse contexto.
      </p>
    </section>
  );
}
