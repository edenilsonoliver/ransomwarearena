/**
 * Importacao opcional de contas em lote por CSV (nome, login, senha, papel,
 * equipe). O cadastro manual continua disponivel; este painel so complementa.
 * Tudo ou nada: com qualquer erro, nada e importado e os erros sao listados.
 */
import { useState } from 'react';
import {
  ApiError,
  apiClient,
  type CsvImportLineError,
  type CsvImportResult,
} from '../../services/api-client.js';

const TEMPLATE =
  'nome;login;senha;papel;equipe\n' +
  'Ana Souza;ana.souza;TroqueEstaSenha1;jogador;Equipe Vermelha\n' +
  'Bruno Lima;bruno.lima;TroqueEstaSenha2;jogador;Equipe Azul\n' +
  'Carla Dias;carla.dias;TroqueEstaSenha3;facilitador;\n';

const ROLE_LABEL: Record<string, string> = {
  PLAYER: 'Jogador',
  FACILITATOR: 'Facilitador',
  ADMIN: 'Administrador',
};

/** UTF-8 quando valido; senao Windows-1252 (CSV "ANSI" salvo pelo Excel pt-BR). */
async function readCsvFile(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function downloadTemplate(): void {
  // BOM para o Excel abrir o modelo em UTF-8 com acentos corretos.
  const blob = new Blob(['﻿' + TEMPLATE], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'modelo-importacao-usuarios.csv';
  a.click();
  URL.revokeObjectURL(url);
}

export function CsvImportPanel({ onImported }: { onImported(): void }): JSX.Element {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CsvImportResult | null>(null);
  const [errors, setErrors] = useState<CsvImportLineError[]>([]);
  const [failure, setFailure] = useState<string | null>(null);

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (!file || busy) return;
    setBusy(true);
    setResult(null);
    setErrors([]);
    setFailure(null);
    try {
      const csv = await readCsvFile(file);
      const res = await apiClient.importUsersCsv(csv);
      setResult(res);
      setFile(null);
      (event.target as HTMLFormElement).reset();
      onImported();
    } catch (e) {
      const lineErrors =
        e instanceof ApiError
          ? ((e.body as { errors?: CsvImportLineError[] } | undefined)?.errors ?? [])
          : [];
      setErrors(lineErrors);
      setFailure(e instanceof Error ? e.message : 'Falha na importacao.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="acme-panel" data-testid="csv-import-panel">
      <details>
        <summary style={{ cursor: 'pointer', fontSize: 18, fontWeight: 700 }}>
          Importar usuarios em lote (CSV) — opcional
        </summary>

        <div style={{ fontSize: 13, marginTop: 12, display: 'grid', gap: 8 }}>
          <p style={{ margin: 0 }}>
            Colunas: <code>nome; login; senha; papel; equipe</code>. Separador <code>;</code> ou{' '}
            <code>,</code>. Papel: jogador, facilitador ou administrador (vazio = jogador).
            Equipe e opcional; se nao existir, sera criada. Senha com no minimo 10 caracteres.
          </p>
          <p style={{ margin: 0, color: 'var(--acme-alert)' }}>
            Se qualquer linha tiver erro, nenhuma conta e importada. Corrija o arquivo e envie
            de novo.
          </p>
          <div>
            <button type="button" onClick={downloadTemplate} data-testid="csv-template">
              Baixar modelo CSV
            </button>
          </div>

          <form onSubmit={(e) => void submit(e)} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <label htmlFor="csv-file" className="acme-visually-hidden">
              Arquivo CSV
            </label>
            <input
              id="csv-file"
              type="file"
              accept=".csv,text/csv"
              data-testid="csv-file-input"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              disabled={busy}
            />
            <button type="submit" disabled={!file || busy} data-testid="csv-import-submit">
              {busy ? 'Importando…' : 'Importar'}
            </button>
          </form>

          {failure && (
            <div role="alert" data-testid="csv-import-errors" style={{ color: 'var(--acme-danger)' }}>
              <strong>{failure}</strong>
              {errors.length > 0 && (
                <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                  {errors.map((err) => (
                    <li key={`${err.line}-${err.message}`}>
                      Linha {err.line}: {err.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {result && (
            <div aria-live="polite" data-testid="csv-import-result">
              <strong style={{ color: 'var(--acme-success)' }}>
                {result.users.length} conta(s) importada(s)
                {result.createdTeams.length > 0 &&
                  ` · equipe(s) criada(s): ${result.createdTeams.join(', ')}`}
              </strong>
              <table style={{ width: '100%', marginTop: 8, borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left' }}>
                    <th>Nome</th>
                    <th>Login</th>
                    <th>Papel</th>
                    <th>Equipe</th>
                  </tr>
                </thead>
                <tbody>
                  {result.users.map((u) => (
                    <tr key={u.login}>
                      <td>{u.displayName}</td>
                      <td>{u.login}</td>
                      <td>{ROLE_LABEL[u.role] ?? u.role}</td>
                      <td>{u.team ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
