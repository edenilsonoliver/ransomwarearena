/**
 * Criacao de arquivo virtual (T063) — FR-037, FR-038, FR-040.
 *
 * O caminho `C:\` e somente leitura. O feedback e sempre "Arquivo criado",
 * SEM nunca indicar se aquele nome e a solucao do exercicio — apenas o
 * resultado global de vitoria por protecao e comunicado.
 */
import { useState } from 'react';

export interface CreateFileFormProps {
  disabled?: boolean;
  onCreate(name: string): Promise<{ ok: boolean; message: string }>;
}

export function CreateFileForm({ disabled, onCreate }: CreateFileFormProps): JSX.Element {
  const [name, setName] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (name.length === 0 || busy) return;
    setBusy(true);
    try {
      const result = await onCreate(name);
      setFeedback(result.message);
      if (result.ok) setName('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="acme-panel" aria-label="Criar arquivo virtual">
      <h3 style={{ fontSize: 14, marginTop: 0 }}>Criar arquivo</h3>

      <label htmlFor="file-path" style={{ fontSize: 12 }}>
        Caminho
      </label>
      {/* Caminho fixo: o MVP so tem o diretorio raiz ficticio. */}
      <input id="file-path" value="C:\\" readOnly aria-readonly="true" style={{ width: '100%' }} />

      <label htmlFor="file-name" style={{ fontSize: 12, display: 'block', marginTop: 8 }}>
        Nome do arquivo
      </label>
      <input
        id="file-name"
        value={name}
        maxLength={64}
        onChange={(e) => setName(e.target.value)}
        disabled={disabled || busy}
        data-testid="file-name-input"
        style={{ width: '100%' }}
      />

      <button
        type="submit"
        disabled={disabled || busy || name.length === 0}
        data-testid="create-file-submit"
        style={{ marginTop: 8 }}
      >
        Criar arquivo
      </button>

      {/* Feedback neutro: nunca revela se o nome era o marcador de protecao. */}
      {feedback && (
        <p aria-live="polite" data-testid="create-file-feedback" style={{ fontSize: 13 }}>
          {feedback}
        </p>
      )}
    </form>
  );
}
