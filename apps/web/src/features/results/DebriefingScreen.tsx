/**
 * T095 — Tela de resultados finais e debriefing (FR-054, FR-055).
 *
 * Duas partes:
 *  1. classificacao final da sessao, com a posicao (compartilhada em empate) e
 *     o critério de desempate que decidiu cada linha;
 *  2. linha do tempo da PROPRIA equipe: vetor sorteado, paciente zero, as
 *     evidencias citadas, arquivos de protecao criados, contencoes, maquinas
 *     perdidas, desfecho do ERP e a composicao da pontuacao.
 *
 * O componente e PASSIVO: nao decide se o gabarito pode aparecer. Ele desenha o
 * que a rota devolveu — e a rota so devolve o debriefing apos o encerramento
 * global. Quando `results` e null, a tela mostra o aviso de bloqueio e NENHUM
 * campo de gabarito existe sequer no estado do cliente.
 */
import type { DebriefingDto, RankingRowDto, ResultsDto } from '../../services/api-client.js';

export interface DebriefingScreenProps {
  /** Resultado publicado, ou null enquanto o portao do servidor esta fechado. */
  results: ResultsDto | null;
  /** Mensagem do servidor quando o acesso foi recusado. */
  lockedReason?: string | null;
  /** Run da propria equipe, apenas para destaque visual na classificacao. */
  myRunId?: string;
  onClose?: () => void;
}

const VECTOR_LABELS: Record<string, string> = {
  PHISHING: 'Phishing (anexo de e-mail)',
  USB: 'Pendrive contaminado',
  PIRATED_SOFTWARE: 'Software pirata',
};

const OUTCOME_LABELS: Record<string, string> = {
  WON_PROTECTION: 'Vitoria por protecao',
  LOST_ERP: 'Derrota — servidor ERP criptografado',
  TIMEOUT: 'Tempo encerrado',
  CANCELLED: 'Sessao cancelada',
  ACTIVE: 'Em andamento',
};

const ERP_LABELS: Record<string, string> = {
  SURVIVED: 'O servidor ERP sobreviveu a rodada',
  ENCRYPTED: 'O servidor ERP foi criptografado',
  FINAL_ALERT_UNRESOLVED: 'O servidor ERP terminou em alerta final nao resolvido',
};

const SCORE_LABELS: Record<string, string> = {
  FIREWALL_CONTAINMENT: 'Isolamentos via firewall',
  NIC_CONTAINMENT: 'Isolamentos via placa de rede',
  DIAGNOSIS_CORRECT: 'Diagnostico correto',
  PROTECTION_WIN: 'Vitoria por protecao',
};

const TIEBREAK_LABELS: Record<string, string> = {
  ENCRYPTED_ASSETS: 'menos ativos criptografados',
  COMPLETION_TIME: 'menor tempo de conclusao',
};

/** mm:ss a partir do tempo de jogo. */
function formatGameTime(ms: number | null): string {
  if (ms === null) return '—';
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = String(Math.floor(total / 60)).padStart(2, '0');
  const seconds = String(total % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

export function DebriefingScreen({
  results,
  lockedReason,
  myRunId,
  onClose,
}: DebriefingScreenProps): JSX.Element {
  return (
    <section className="acme-panel" aria-label="Resultados e debriefing" data-testid="debriefing-screen">
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Resultados e debriefing</h2>
        {onClose && (
          <button type="button" onClick={onClose} data-testid="debriefing-close">
            Fechar
          </button>
        )}
      </header>

      {!results ? (
        <p role="status" data-testid="debriefing-locked" style={{ fontSize: 13 }}>
          {lockedReason ??
            'Os resultados definitivos e o debriefing ficam disponiveis somente depois que todas as equipes da sessao terminarem ou o tempo comum expirar.'}
        </p>
      ) : (
        <>
          <RankingTable rows={results.ranking} myRunId={myRunId} />
          {results.debriefing ? (
            <Timeline debriefing={results.debriefing} />
          ) : (
            <p style={{ fontSize: 13, color: 'var(--acme-furniture)' }} data-testid="debriefing-no-team">
              Voce nao integra nenhuma equipe desta sessao: apenas a classificacao final e exibida.
            </p>
          )}
        </>
      )}
    </section>
  );
}

function RankingTable({
  rows,
  myRunId,
}: {
  rows: RankingRowDto[];
  myRunId?: string;
}): JSX.Element {
  return (
    <div data-testid="debriefing-ranking">
      <h3 style={{ fontSize: 14 }}>Classificacao final</h3>
      <table style={{ width: '100%', fontSize: 13, borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            <th scope="col" style={{ textAlign: 'left' }}>
              Posicao
            </th>
            <th scope="col" style={{ textAlign: 'left' }}>
              Equipe
            </th>
            <th scope="col" style={{ textAlign: 'right' }}>
              Pontos
            </th>
            <th scope="col" style={{ textAlign: 'left' }}>
              Desfecho
            </th>
            <th scope="col" style={{ textAlign: 'right' }}>
              Criptografados
            </th>
            <th scope="col" style={{ textAlign: 'right' }}>
              Conclusao
            </th>
            <th scope="col" style={{ textAlign: 'left' }}>
              Desempate
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.runId}
              data-testid={`ranking-row-${row.position}`}
              style={
                row.runId === myRunId ? { outline: '2px solid var(--acme-interactive)' } : undefined
              }
            >
              <td>
                {row.position}
                {row.sharedPosition && (
                  <span style={{ fontSize: 11, color: 'var(--acme-furniture)' }}> (empate)</span>
                )}
              </td>
              <td>
                {row.teamName}
                {row.runId === myRunId && (
                  <span style={{ fontSize: 11, color: 'var(--acme-interactive)' }}>
                    {' '}
                    (sua equipe)
                  </span>
                )}
              </td>
              <td style={{ textAlign: 'right' }}>{row.score}</td>
              <td>{OUTCOME_LABELS[row.status] ?? row.status}</td>
              <td style={{ textAlign: 'right' }}>{row.encryptedBusinessAssets}</td>
              <td style={{ textAlign: 'right' }}>{formatGameTime(row.endedAtGameMs)}</td>
              <td style={{ fontSize: 12 }}>
                {row.tiebreakApplied ? (TIEBREAK_LABELS[row.tiebreakApplied] ?? '') : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p style={{ fontSize: 12, color: 'var(--acme-furniture)' }}>
        Empates em pontuacao sao resolvidos por menos ativos de negocio criptografados e, entre as
        equipes que venceram por protecao, por menor tempo de conclusao. Persistindo o empate, a
        posicao e compartilhada.
      </p>
    </div>
  );
}

/** Linha do tempo da propria equipe — inclui o gabarito, ja liberado. */
function Timeline({ debriefing }: { debriefing: DebriefingDto }): JSX.Element {
  const d = debriefing;
  return (
    <div data-testid="debriefing-timeline">
      <h3 style={{ fontSize: 14 }}>Linha do tempo — {d.teamName}</h3>

      <dl style={{ fontSize: 13, display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '4px 12px' }}>
        <dt>Desfecho</dt>
        <dd data-testid="debriefing-outcome">
          {OUTCOME_LABELS[d.outcome] ?? d.outcome} (em {formatGameTime(d.endedAtGameMs)})
        </dd>

        <dt>Vetor de entrada</dt>
        <dd data-testid="debriefing-vector">{VECTOR_LABELS[d.vector] ?? d.vector}</dd>

        <dt>Paciente zero</dt>
        <dd data-testid="debriefing-patient-zero">
          {d.patientZero.hostname} — usuario {d.patientZero.fictionalUser}
        </dd>

        <dt>Marcador de protecao</dt>
        <dd data-testid="debriefing-marker">
          <code>{d.protectionMarker}</code>
        </dd>

        <dt>Servidor ERP</dt>
        <dd data-testid="debriefing-erp">{ERP_LABELS[d.erpOutcome] ?? d.erpOutcome}</dd>

        <dt>Diagnostico</dt>
        <dd data-testid="debriefing-diagnosis">
          {d.diagnosis.solved ? 'Confirmado' : 'Nao confirmado'} — {d.diagnosis.attemptsUsed}{' '}
          tentativa(s)
        </dd>
      </dl>

      <h4 style={{ fontSize: 13 }}>Evidencias citadas no diagnostico</h4>
      {d.evidence.length === 0 ? (
        <p style={{ fontSize: 12 }}>Nenhuma evidencia foi submetida nesta rodada.</p>
      ) : (
        <ul style={{ fontSize: 12 }} data-testid="debriefing-evidence">
          {d.evidence.map((e) => (
            <li key={e.logId}>
              [{e.source}/{e.eventType}] {e.hostname}: {e.summary}
            </li>
          ))}
        </ul>
      )}
      {d.diagnosis.justification && (
        <p style={{ fontSize: 12, fontStyle: 'italic' }} data-testid="debriefing-justification">
          Justificativa da equipe: {d.diagnosis.justification}
        </p>
      )}

      <h4 style={{ fontSize: 13 }}>Arquivos de protecao criados</h4>
      {d.protectionFilesCreated.length === 0 ? (
        <p style={{ fontSize: 12 }}>Nenhum marcador valido foi criado pela equipe.</p>
      ) : (
        <ul style={{ fontSize: 12 }} data-testid="debriefing-protection-files">
          {d.protectionFilesCreated.map((f) => (
            <li key={f.assetId}>
              {f.hostname}: <code>{f.displayName}</code> em {formatGameTime(f.createdAtGameMs)}
            </li>
          ))}
        </ul>
      )}

      <h4 style={{ fontSize: 13 }}>Contencoes realizadas</h4>
      {d.containments.length === 0 ? (
        <p style={{ fontSize: 12 }}>Nenhuma contencao pontuada.</p>
      ) : (
        <ul style={{ fontSize: 12 }} data-testid="debriefing-containments">
          {d.containments.map((c) => (
            <li key={`${c.assetId}-${c.method}`}>
              {c.hostname} — {c.method === 'FIREWALL' ? 'firewall' : 'placa de rede'} (+{c.points})
            </li>
          ))}
        </ul>
      )}

      <h4 style={{ fontSize: 13 }}>Maquinas perdidas</h4>
      {d.lostAssets.length === 0 ? (
        <p style={{ fontSize: 12 }} data-testid="debriefing-no-losses">
          Nenhuma maquina de negocio foi criptografada.
        </p>
      ) : (
        <ul style={{ fontSize: 12 }} data-testid="debriefing-lost-assets">
          {d.lostAssets.map((a) => (
            <li key={a.assetId}>
              {a.hostname} ({a.role}) — usuario {a.fictionalUser}
            </li>
          ))}
        </ul>
      )}

      <h4 style={{ fontSize: 13 }}>Composicao da pontuacao</h4>
      <table
        style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}
        data-testid="debriefing-score-breakdown"
      >
        <thead>
          <tr>
            <th scope="col" style={{ textAlign: 'left' }}>
              Motivo
            </th>
            <th scope="col" style={{ textAlign: 'right' }}>
              Ocorrencias
            </th>
            <th scope="col" style={{ textAlign: 'right' }}>
              Pontos
            </th>
          </tr>
        </thead>
        <tbody>
          {d.scoreBreakdown.map((row) => (
            <tr key={row.kind}>
              <td>{SCORE_LABELS[row.kind] ?? row.kind}</td>
              <td style={{ textAlign: 'right' }}>{row.count}</td>
              <td style={{ textAlign: 'right' }}>{row.points}</td>
            </tr>
          ))}
          <tr>
            <td>
              <strong>Total</strong>
            </td>
            <td />
            <td style={{ textAlign: 'right' }} data-testid="debriefing-total-score">
              <strong>{d.finalScore}</strong>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
