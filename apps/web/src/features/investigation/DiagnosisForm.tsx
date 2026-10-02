/**
 * T076 — Formulario de diagnostico do incidente (FR-048, FR-049, FR-050).
 *
 * Campos: paciente zero (entre os 10 PCs de negocio), vetor de entrada (3
 * opcoes), usuario ficticio associado, evidencias vinculadas (OPCIONAIS — o
 * jogador pode enviar sem nenhuma) e justificativa de ate 1.000 caracteres.
 *
 * GUARDRAIL (FR-050): o feedback de erro exibido e a mensagem que o SERVIDOR
 * devolveu. O componente nao deriva dica alguma sobre qual campo estaria errado
 * — nao existe validacao local de "resposta correta", porque a resposta nao
 * existe no cliente.
 */
import { useEffect, useMemo, useState } from 'react';
import { ATTACK_VECTORS, type AttackVector, type PublicAsset } from '@acme/contracts';

/** Rotulos em portugues das opcoes publicas de vetor (FR-048). */
const VECTOR_LABELS: Readonly<Record<AttackVector, string>> = Object.freeze({
  PHISHING: 'Phishing (mensagem com anexo ou link)',
  USB: 'Pendrive contaminado (dispositivo removivel)',
  PIRATED_SOFTWARE: 'Software pirata (instalador nao confiavel)',
});

export const MAX_JUSTIFICATION = 1_000;

/** Evidencia marcada no console do SIEM. */
export interface EvidenceRef {
  logId: string;
  source: string;
  hostname: string;
  eventType: string;
}

/**
 * Tempo de jogo "vivo" a partir do ultimo valor sincronizado com o servidor.
 *
 * O valor sincronizado so muda quando o snapshot e relido; usa-lo cru para o
 * cooldown o deixaria parado — o "Aguarde Ns" nunca desceria e o botao de envio
 * nao voltaria depois de uma tentativa errada. Entre sincronizacoes o relogio
 * anda localmente (apenas para exibicao; o servidor segue sendo a autoridade e
 * recusa um envio fora do cooldown).
 */
function useLiveGameTime(syncedGameTimeMs: number, running: boolean): number {
  const [liveMs, setLiveMs] = useState(syncedGameTimeMs);

  useEffect(() => {
    setLiveMs(syncedGameTimeMs);
    if (!running) return;
    const anchor = Date.now();
    const timer = setInterval(
      () => setLiveMs(syncedGameTimeMs + (Date.now() - anchor)),
      500,
    );
    return () => clearInterval(timer);
  }, [syncedGameTimeMs, running]);

  return liveMs;
}

export interface DiagnosisFeedback {
  result: string;
  message: string;
}

export interface DiagnosisFormProps {
  assets: PublicAsset[];
  evidence: EvidenceRef[];
  attemptsUsed: number;
  attemptsRemaining: number;
  maxAttempts: number;
  /** Instante de jogo em que o cooldown expira; null se nao houver. */
  cooldownUntilGameMs: number | null;
  /** Ultimo tempo de jogo sincronizado com o servidor; o formulario o faz andar. */
  gameTimeMs: number;
  /** False com a partida pausada ou encerrada: o relogio (e o cooldown) param. */
  clockRunning?: boolean;
  solved: boolean;
  busy?: boolean;
  feedback: DiagnosisFeedback | null;
  onRemoveEvidence(logId: string): void;
  onSubmit(input: {
    patientZeroAssetId: string;
    vector: AttackVector;
    fictionalUser: string;
    evidenceIds: string[];
    justification: string;
  }): void;
}

export function DiagnosisForm({
  assets,
  evidence,
  attemptsUsed,
  attemptsRemaining,
  maxAttempts,
  cooldownUntilGameMs,
  gameTimeMs: syncedGameTimeMs,
  clockRunning = true,
  solved,
  busy,
  feedback,
  onRemoveEvidence,
  onSubmit,
}: DiagnosisFormProps): JSX.Element {
  // Somente PCs de negocio sao paciente zero elegivel (FR-048).
  const candidates = useMemo(
    () => assets.filter((a) => a.role === 'BUSINESS_PC'),
    [assets],
  );

  const [patientZeroAssetId, setPatientZeroAssetId] = useState('');
  const [vector, setVector] = useState<AttackVector | ''>('');
  const [fictionalUser, setFictionalUser] = useState('');
  const [justification, setJustification] = useState('');

  const gameTimeMs = useLiveGameTime(syncedGameTimeMs, clockRunning);
  const cooldownRemainingMs =
    cooldownUntilGameMs === null ? 0 : Math.max(0, cooldownUntilGameMs - gameTimeMs);
  const inCooldown = cooldownRemainingMs > 0;
  const limitReached = attemptsRemaining <= 0;

  // Evidencias vinculadas sao OPCIONAIS: nao bloqueiam o envio do diagnostico.
  const canSubmit =
    !busy &&
    !inCooldown &&
    !limitReached &&
    patientZeroAssetId !== '' &&
    vector !== '' &&
    justification.length <= MAX_JUSTIFICATION;

  /** Sugere o usuario ficticio do host escolhido, sem impedir edicao. */
  const handlePatientZeroChange = (assetId: string): void => {
    setPatientZeroAssetId(assetId);
    const asset = candidates.find((a) => a.assetId === assetId);
    if (asset && fictionalUser === '') setFictionalUser(asset.fictionalUser);
  };

  return (
    <section
      className="acme-panel"
      aria-label="Formulario de diagnostico do incidente"
      data-testid="diagnosis-form"
    >
      <h3 style={{ fontSize: 14, marginTop: 0 }}>Diagnostico do incidente</h3>

      <p style={{ fontSize: 12, margin: '0 0 8px' }}>
        Tentativas: <span data-testid="diagnosis-attempts-used">{attemptsUsed}</span> de{' '}
        {maxAttempts}
      </p>

      <label htmlFor="diag-pz" style={{ fontSize: 12 }}>
        Paciente zero
      </label>
      <select
        id="diag-pz"
        data-testid="diagnosis-patient-zero"
        value={patientZeroAssetId}
        onChange={(e) => handlePatientZeroChange(e.target.value)}
        style={{ width: '100%' }}
      >
        <option value="">Selecione um computador</option>
        {candidates.map((a) => (
          <option key={a.assetId} value={a.assetId}>
            {a.hostname}
          </option>
        ))}
      </select>

      <label htmlFor="diag-vector" style={{ fontSize: 12 }}>
        Vetor de entrada
      </label>
      <select
        id="diag-vector"
        data-testid="diagnosis-vector"
        value={vector}
        onChange={(e) => setVector(e.target.value as AttackVector | '')}
        style={{ width: '100%' }}
      >
        <option value="">Selecione um vetor</option>
        {ATTACK_VECTORS.map((v) => (
          <option key={v} value={v}>
            {VECTOR_LABELS[v]}
          </option>
        ))}
      </select>

      <label htmlFor="diag-user" style={{ fontSize: 12 }}>
        Usuario ficticio associado
      </label>
      <input
        id="diag-user"
        data-testid="diagnosis-fictional-user"
        value={fictionalUser}
        onChange={(e) => setFictionalUser(e.target.value)}
        maxLength={120}
        style={{ width: '100%' }}
      />

      <h4 style={{ fontSize: 13, marginBottom: 4 }}>
        Evidencias vinculadas (<span data-testid="diagnosis-evidence-count">{evidence.length}</span>)
      </h4>
      {evidence.length === 0 ? (
        <p style={{ fontSize: 12, color: 'var(--acme-furniture)' }}>
          Opcional: marque eventos no console do SIEM para vincula-los aqui.
        </p>
      ) : (
        <ul style={{ fontSize: 12, paddingLeft: 16, margin: '0 0 6px' }} data-testid="diagnosis-evidence-list">
          {evidence.map((e) => (
            <li key={e.logId}>
              {e.source} — {e.hostname} — {e.eventType}{' '}
              <button
                type="button"
                onClick={() => onRemoveEvidence(e.logId)}
                data-testid="diagnosis-remove-evidence"
                aria-label={`Remover evidencia ${e.eventType}`}
              >
                remover
              </button>
            </li>
          ))}
        </ul>
      )}
      <label htmlFor="diag-justification" style={{ fontSize: 12 }}>
        Justificativa ({justification.length}/{MAX_JUSTIFICATION})
      </label>
      <textarea
        id="diag-justification"
        data-testid="diagnosis-justification"
        value={justification}
        onChange={(e) => setJustification(e.target.value.slice(0, MAX_JUSTIFICATION))}
        maxLength={MAX_JUSTIFICATION}
        rows={4}
        style={{ width: '100%' }}
      />

      {/* Sem tentativas restantes o cooldown e irrelevante: so o limite aparece. */}
      {inCooldown && !limitReached && (
        <p style={{ fontSize: 12 }} role="status" data-testid="diagnosis-cooldown">
          Aguarde {Math.ceil(cooldownRemainingMs / 1000)}s para uma nova tentativa.
        </p>
      )}
      {limitReached && !solved && (
        <p style={{ fontSize: 12 }} role="status" data-testid="diagnosis-limit">
          O numero maximo de tentativas desta rodada foi atingido.
        </p>
      )}

      <button
        type="button"
        disabled={!canSubmit}
        data-testid="diagnosis-submit"
        onClick={() =>
          vector !== '' &&
          onSubmit({
            patientZeroAssetId,
            vector,
            fictionalUser,
            evidenceIds: evidence.map((e) => e.logId),
            justification,
          })
        }
      >
        Enviar diagnostico
      </button>

      {/* Feedback do SERVIDOR, exibido literalmente (FR-050). */}
      {feedback && (
        <p
          style={{ fontSize: 13, marginTop: 8 }}
          // T101: o resultado do diagnostico e um alerta importante — anunciado
          // imediatamente, e nao ao fim da leitura corrente (FR-059).
          role="alert"
          aria-live="assertive"
          data-testid="diagnosis-feedback"
          data-result={feedback.result}
        >
          {feedback.result === 'DIAGNOSIS_CORRECT' ? 'Diagnostico confirmado' : feedback.message}
        </p>
      )}
    </section>
  );
}
