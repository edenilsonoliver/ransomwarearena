/**
 * Importacao de contas em lote por CSV (opcional; o cadastro manual continua
 * valendo). Colunas: nome, login, senha, papel, equipe.
 *
 * Regras:
 * - Tudo ou nada: qualquer linha invalida impede a importacao inteira, e a
 *   resposta lista os erros por numero de linha do arquivo.
 * - Aplica as mesmas regras do cadastro manual (login unico normalizado, senha
 *   >= 10 caracteres, papel valido).
 * - A senha nunca aparece em mensagem de erro, resposta ou auditoria.
 * - Equipe inexistente e criada; equipe existente (nome sem diferenciar caixa)
 *   recebe o membro. Equipe desativada e recusada.
 */
import { randomUUID } from 'node:crypto';
import type { UserRole } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { AuditLog } from '../audit/audit-log.js';
import { TeamsService } from '../teams/teams-service.js';
import { hashPassword, normalizeLogin } from './password.js';

export const MAX_IMPORT_ROWS = 200;

export interface CsvRow {
  /** Numero da linha no arquivo (1 = primeira linha). */
  line: number;
  displayName: string;
  login: string;
  password: string;
  role: UserRole;
  team: string | null;
}

export interface CsvRowError {
  line: number;
  message: string;
}

export type ParseResult = { ok: true; rows: CsvRow[] } | { ok: false; errors: CsvRowError[] };

type Column = 'name' | 'login' | 'password' | 'role' | 'team';
const POSITIONAL: readonly Column[] = ['name', 'login', 'password', 'role', 'team'];

const HEADER_ALIASES: Record<string, Column> = {
  nome: 'name',
  name: 'name',
  displayname: 'name',
  login: 'login',
  usuario: 'login',
  user: 'login',
  senha: 'password',
  password: 'password',
  papel: 'role',
  perfil: 'role',
  role: 'role',
  equipe: 'team',
  time: 'team',
  team: 'team',
};

const ROLE_ALIASES: Record<string, UserRole> = {
  jogador: 'PLAYER',
  player: 'PLAYER',
  facilitador: 'FACILITATOR',
  facilitator: 'FACILITATOR',
  administrador: 'ADMIN',
  admin: 'ADMIN',
};

const TEAM_PALETTE = [
  '#59DCE8',
  '#FF4D5E',
  '#39FF6A',
  '#FFD166',
  '#B07CFF',
  '#FF8C42',
  '#FF5FCB',
  '#4D8BFF',
  '#C6FF4D',
  '#FFFFFF',
];

function normalizeKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[\s_-]/g, '');
}

/** Separador mais frequente fora de aspas na primeira linha (`;`, `,` ou tab). */
function detectDelimiter(firstLine: string): string {
  const counts: Record<string, number> = { ';': 0, ',': 0, '\t': 0 };
  let quoted = false;
  for (const ch of firstLine) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch in counts) counts[ch] = (counts[ch] ?? 0) + 1;
  }
  const [best, count] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]!;
  return count > 0 ? best : ',';
}

/** Parser CSV (RFC 4180): aspas, aspas escapadas, quebras CRLF/LF. */
export function splitCsv(text: string): { line: number; cells: string[] }[] {
  const source = text.replace(/^﻿/, '');
  const delimiter = detectDelimiter(source.split(/\r?\n/, 1)[0] ?? '');
  const records: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let recordLine = 1;

  const pushRecord = (): void => {
    cells.push(cell);
    records.push({ line: recordLine, cells });
    cells = [];
    cell = '';
  };

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]!;
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        if (ch === '\n') line += 1;
        cell += ch;
      }
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      cells.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i += 1;
      pushRecord();
      line += 1;
      recordLine = line;
    } else cell += ch;
  }
  if (cell.length > 0 || cells.length > 0) pushRecord();

  return records.filter((r) => r.cells.some((c) => c.trim().length > 0));
}

/** Converte o texto do CSV em linhas validadas quanto a FORMA (sem banco). */
export function parseUserCsv(text: string): ParseResult {
  const records = splitCsv(text);
  if (records.length === 0) {
    return { ok: false, errors: [{ line: 1, message: 'Arquivo vazio.' }] };
  }

  // Cabecalho: se a primeira linha nomeia login e senha, ela define as colunas.
  const headerKeys = records[0]!.cells.map((c) => HEADER_ALIASES[normalizeKey(c)]);
  const hasHeader = headerKeys.includes('login') && headerKeys.includes('password');
  const columns: (Column | undefined)[] = hasHeader ? headerKeys : [...POSITIONAL];
  const dataRecords = hasHeader ? records.slice(1) : records;

  if (dataRecords.length === 0) {
    return { ok: false, errors: [{ line: 1, message: 'Nenhuma conta para importar.' }] };
  }
  if (dataRecords.length > MAX_IMPORT_ROWS) {
    return {
      ok: false,
      errors: [{ line: 1, message: `Limite de ${MAX_IMPORT_ROWS} contas por arquivo.` }],
    };
  }

  const errors: CsvRowError[] = [];
  const rows: CsvRow[] = [];
  const seenLogins = new Map<string, number>();

  for (const record of dataRecords) {
    const get = (col: Column): string => {
      const idx = columns.indexOf(col);
      return idx >= 0 ? (record.cells[idx] ?? '').trim() : '';
    };
    const problems: string[] = [];

    const displayName = get('name');
    if (displayName.length === 0) problems.push('nome vazio');
    else if (displayName.length > 120) problems.push('nome com mais de 120 caracteres');

    const login = normalizeLogin(get('login'));
    if (login.length < 3) problems.push('login com menos de 3 caracteres');
    else if (login.length > 120) problems.push('login com mais de 120 caracteres');
    else if (seenLogins.has(login)) {
      problems.push(`login "${login}" repetido (linha ${seenLogins.get(login)})`);
    } else seenLogins.set(login, record.line);

    // A senha nao e trimada nem ecoada: so o tamanho e verificado.
    const idx = columns.indexOf('password');
    const password = idx >= 0 ? (record.cells[idx] ?? '') : '';
    if (password.length < 10) problems.push('senha com menos de 10 caracteres');
    else if (password.length > 200) problems.push('senha com mais de 200 caracteres');

    const rawRole = get('role');
    const role: UserRole | undefined =
      rawRole.length === 0 ? 'PLAYER' : ROLE_ALIASES[normalizeKey(rawRole)];
    if (!role) {
      problems.push(`papel "${rawRole}" invalido (use JOGADOR, FACILITADOR ou ADMINISTRADOR)`);
    }

    const team = get('team');
    if (team.length > 120) problems.push('equipe com mais de 120 caracteres');

    if (problems.length > 0) {
      errors.push({ line: record.line, message: problems.join('; ') });
      continue;
    }
    rows.push({
      line: record.line,
      displayName,
      login,
      password,
      role: role!,
      team: team.length > 0 ? team : null,
    });
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, rows };
}

export interface ImportSummary {
  users: { line: number; login: string; displayName: string; role: UserRole; team: string | null }[];
  createdTeams: string[];
}

export class UserCsvImporter {
  private readonly teams: TeamsService;
  private readonly audit: AuditLog;

  constructor(private readonly handle: DatabaseHandle) {
    this.teams = new TeamsService(handle);
    this.audit = new AuditLog(handle);
  }

  async import(
    text: string,
    actorId: string,
  ): Promise<{ ok: true; summary: ImportSummary } | { ok: false; errors: CsvRowError[] }> {
    const parsed = parseUserCsv(text);
    if (!parsed.ok) return parsed;

    // Validacao contra o banco: logins existentes e equipes desativadas.
    const errors: CsvRowError[] = [];
    const existingTeams = this.teams.list();
    const findTeam = (name: string) =>
      existingTeams.find((t) => t.name.toLowerCase() === name.toLowerCase());
    for (const row of parsed.rows) {
      const taken = this.handle.db
        .prepare('SELECT 1 AS ok FROM users WHERE login_normalized = ?')
        .get(row.login);
      if (taken) errors.push({ line: row.line, message: `login "${row.login}" ja existe` });
      const team = row.team ? findTeam(row.team) : undefined;
      if (team && !team.active) {
        errors.push({ line: row.line, message: `equipe "${team.name}" esta desativada` });
      }
    }
    if (errors.length > 0) return { ok: false, errors };

    // Hash fora da transacao (assincrono); a escrita e toda sincrona e atomica.
    const hashes = await Promise.all(parsed.rows.map((r) => hashPassword(r.password)));

    const summary: ImportSummary = { users: [], createdTeams: [] };
    this.handle.transaction(() => {
      const usedColors = new Set(existingTeams.map((t) => t.color.toUpperCase()));
      const teamIds = new Map<string, string>();
      for (const t of existingTeams) teamIds.set(t.name.toLowerCase(), t.teamId);

      const now = new Date().toISOString();
      parsed.rows.forEach((row, i) => {
        const userId = randomUUID();
        this.handle.db
          .prepare(
            `INSERT INTO users (id, display_name, login_normalized, password_hash, role, active,
                                must_change_password, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)`,
          )
          .run(userId, row.displayName, row.login, hashes[i]!, row.role, now, now);
        this.audit.record({
          actorId,
          action: 'USER_CREATED',
          targetType: 'user',
          targetId: userId,
          detail: { login: row.login, role: row.role, source: 'CSV_IMPORT' },
        });

        let teamName: string | null = null;
        if (row.team) {
          let teamId = teamIds.get(row.team.toLowerCase());
          if (!teamId) {
            const color =
              TEAM_PALETTE.find((c) => !usedColors.has(c.toUpperCase())) ?? TEAM_PALETTE[0]!;
            usedColors.add(color.toUpperCase());
            teamId = this.teams.create({ name: row.team, color }).teamId;
            teamIds.set(row.team.toLowerCase(), teamId);
            summary.createdTeams.push(row.team);
            this.audit.record({
              actorId,
              action: 'TEAM_CREATED',
              targetType: 'team',
              targetId: teamId,
              detail: { name: row.team, source: 'CSV_IMPORT' },
            });
          }
          this.teams.addMember(teamId, userId);
          this.audit.record({
            actorId,
            action: 'TEAM_MEMBER_ADDED',
            targetType: 'team',
            targetId: teamId,
            detail: { userId, source: 'CSV_IMPORT' },
          });
          teamName = this.teams.get(teamId)?.name ?? row.team;
        }

        summary.users.push({
          line: row.line,
          login: row.login,
          displayName: row.displayName,
          role: row.role,
          team: teamName,
        });
      });
    });

    return { ok: true, summary };
  }
}
