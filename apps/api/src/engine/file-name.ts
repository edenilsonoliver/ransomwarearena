/**
 * Validacao e normalizacao de nome de arquivo virtual (FR-038, FR-039).
 *
 * Regras do documento fonte (secao 7.3):
 * - o marcador valido e o nome exato, case-insensitive, SEM extensao;
 * - `rafua.txt`, `rafua.` e `rafua ` NAO satisfazem a protecao;
 * - nomes com espacos nas extremidades ou ponto final sao REJEITADOS;
 * - extensoes validas criam arquivos comuns, sem protecao;
 * - proibidos separadores de caminho, `..`, caracteres de controle e nomes
 *   reservados; maximo de 64 caracteres.
 */

export const MAX_FILE_NAME_LENGTH = 64;
export const MAX_FILES_PER_ASSET = 50;

/** Nomes reservados do Windows (o volume ficticio e `C:\`). */
const RESERVED_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
]);

export type FileNameRejection =
  | 'EMPTY'
  | 'TOO_LONG'
  | 'LEADING_OR_TRAILING_SPACE'
  | 'TRAILING_DOT'
  | 'PATH_SEPARATOR'
  | 'DIRECTORY_TRAVERSAL'
  | 'CONTROL_CHARACTER'
  | 'INVALID_CHARACTER'
  | 'RESERVED_NAME';

export type FileNameValidation =
  | { ok: true; normalized: string; displayName: string; hasExtension: boolean }
  | { ok: false; reason: FileNameRejection };

export function validateFileName(raw: string): FileNameValidation {
  if (typeof raw !== 'string' || raw.length === 0) return { ok: false, reason: 'EMPTY' };

  // Espacos nas extremidades sao REJEITADOS (nao aparados silenciosamente):
  // `rafua ` nao deve virar `rafua` e conceder protecao indevida.
  if (raw !== raw.trim()) return { ok: false, reason: 'LEADING_OR_TRAILING_SPACE' };
  if (raw.length > MAX_FILE_NAME_LENGTH) return { ok: false, reason: 'TOO_LONG' };
  if (raw.endsWith('.')) return { ok: false, reason: 'TRAILING_DOT' };
  if (raw.includes('/') || raw.includes('\\')) return { ok: false, reason: 'PATH_SEPARATOR' };
  if (raw.includes('..')) return { ok: false, reason: 'DIRECTORY_TRAVERSAL' };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(raw)) return { ok: false, reason: 'CONTROL_CHARACTER' };
  if (/[<>:"|?*]/.test(raw)) return { ok: false, reason: 'INVALID_CHARACTER' };

  const normalized = raw.toLowerCase();
  const stem = normalized.split('.')[0] ?? normalized;
  if (RESERVED_NAMES.has(stem)) return { ok: false, reason: 'RESERVED_NAME' };

  return {
    ok: true,
    normalized,
    displayName: raw,
    hasExtension: normalized.includes('.'),
  };
}

/**
 * True apenas quando o nome satisfaz o marcador de protecao da rodada:
 * comparacao case-insensitive do nome EXATO, sem extensao.
 */
export function isProtectionMarker(normalizedName: string, marker: string): boolean {
  return normalizedName === marker.trim().toLowerCase();
}
