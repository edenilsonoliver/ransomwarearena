/**
 * T076 — Formulario de diagnostico do incidente (FR-048, FR-049, FR-050).
 *
 * Campos: paciente zero (entre os 10 PCs de negocio), vetor de entrada (3
 * opcoes), usuario ficticio associado, evidencias vinculadas (>= 2, de fontes
 * diferentes) e justificativa de ate 1.000 caracteres.
 *
 * GUARDRAIL (FR-050): o feedback de erro exibido e a mensagem que o SERVIDOR
 * devolveu. O componente nao deriva dica alguma sobre qual campo estaria errado
 * — nao existe validacao local de "resposta correta", porque a resposta nao
 * existe no cliente.
 */
import { useMemo, useState } from 'react';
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
  /** Tempo de jogo corrente, para calcular o cooldown restante. */
  gameTimeMs: number;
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
  gameTimeMs,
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

  const distinctSources = new Set(evidence.map((e) => e.source));
  const cooldownRemainingMs =
    cooldownUntilGameMs === null ? 0 : Math.max(0, cooldownUntilGameMs - gameTimeMs);
  const inCooldown = cooldownRemainingMs > 0;
  const limitReached = attemptsRemaining <= 0;

  const canSubmit =
    !busy &&
    !inCooldown &&
    !limitReached &&
    patientZeroAssetId !== '' &&
    vector !== '' &&
    evidence.length >= 2 &&
    distinctSources.size >= 2 &&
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
          Marque eventos no console do SIEM para vincula-los aqui.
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
      {evidence.length > 0 && distinctSources.size < 2 && (
        <p style={{ fontSize: 12 }} role="status" data-testid="diagnosis-evidence-hint">
          Sao necessarias evidencias de pelo menos duas fontes diferentes.
        </p>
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

      {inCooldown && (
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
