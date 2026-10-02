/**
 * Trilha de auditoria administrativa (T105) — FR-069.
 *
 * ESCOPO E FRONTEIRA
 * Esta trilha e a trilha REAL de operacao: quem pausou, quem cancelou, quem
 * criou uma conta, quem resetou uma senha. Ela NAO tem relacao com os logs
 * ficticios do SIEM (`siem_logs`, gerados pelo cenario para serem investigados
 * pelos jogadores). Confundir as duas e o erro classico aqui: o SIEM e conteudo
 * de jogo e pode ser lido por jogadores; `audit_events` e evidencia operacional
 * e so o administrador alcanca.
 *
 * REUSO, NAO DUPLICACAO
 * A tabela `audit_events` ja existe desde a migration `0005_scoring_audit.sql` e
 * ja era escrita por `match-lifecycle.ts` (MATCH_PAUSED/RESUMED/CANCELLED,
 * LOBBY_READY) e por `recovery-service.ts` (MATCH_RECOVERED_PAUSED). Este modulo
 * NAO cria tabela nova nem reescreve esses registros: ele centraliza a escrita
 * num unico ponto com redacao de segredos, e passa a cobrir as acoes de
 * identidade que ainda nao tinham trilha (criacao de conta, reset de senha,
 * desativacao, anonimizacao, mudanca de papel).
 *
 * GARANTIA NAO-NEGOCIAVEL (spec.md, textual)
 * `audit_events` NUNCA contem senha ou token. A garantia nao depende de quem
 * chama se lembrar disso: `redactDetail()` remove qualquer chave sensivel em
 * qualquer profundidade do detalhe antes do INSERT, e ha teste provando.
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseHandle } from '../../db/connection.js';

/** Acoes administrativas registradas. Lista fechada: evita trilha com typo. */
export const AUDIT_ACTIONS = Object.freeze([
  // Ciclo de vida de sessao (ja emitidos por match-lifecycle/recovery).
  'MATCH_CREATED',
  'MATCH_PAUSED',
  'MATCH_RESUMED',
  'MATCH_CANCELLED',
  'MATCH_RECOVERED_PAUSED',
  'LOBBY_READY',
  // Identidade e contas (cobertura nova desta fase).
  'USER_CREATED',
  'USER_UPDATED',
  'USER_ROLE_CHANGED',
  'USER_DEACTIVATED',
  'USER_REACTIVATED',
  'USER_ANONYMIZED',
  'USER_DELETED',
  'PASSWORD_RESET',
  'PASSWORD_CHANGED',
  // Equipes.
  'TEAM_CREATED',
  'TEAM_UPDATED',
  'TEAM_DEACTIVATED',
  'TEAM_REACTIVATED',
  'TEAM_ANONYMIZED',
  'TEAM_DELETED',
  'TEAM_MEMBER_ADDED',
  'TEAM_MEMBER_REMOVED',
  // Consulta administrativa ao gabarito de uma rodada (nao registra o VALOR do
  // gabarito aqui: so o fato de que foi consultado, por quem e quando).
  'SCENARIO_TRUTH_VIEWED',
] as const);

export type AuditAction = (typeof AUDIT_ACTIONS)[number];
export type AuditResult = 'SUCCESS' | 'FAILURE';
export type AuditTargetType = 'match' | 'user' | 'team' | 'run';

export interface AuditEntry {
  /** Autor da acao; `null` apenas para acoes do proprio sistema (recuperacao). */
  actorId: string | null;
  action: AuditAction;
  targetType: AuditTargetType;
  targetId: string;
  result?: AuditResult;
  /** Contexto livre. Passa obrigatoriamente por `redactDetail()`. */
  detail?: Record<string, unknown>;
}

export interface AuditRecord {
  id: string;
  actorId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  result: string;
  detail: Record<string, unknown>;
  timestampUtc: string;
}

/**
 * Chaves cujo VALOR nunca entra na trilha, em qualquer profundidade.
 * A comparacao e por substring em minusculas para pegar variacoes
 * (`temporaryPassword`, `newPassword`, `sessionToken`, `csrfToken`, ...).
 */
const SENSITIVE_KEY_FRAGMENTS = Object.freeze([
  'password',
  'senha',
  'passwd',
  'token',
  'secret',
  'segredo',
  'hash',
  'cookie',
  'authorization',
  'credential',
  'apikey',
  'api_key',
  'seed',
  'marker',
  'gabarito',
  'patientzero',
  'patient_zero',
  'truth',
]);

/** Marcador deixado no lugar do valor removido, para a trilha ficar legivel. */
export const REDACTED = '[REDACTED]';

/** Profundidade maxima percorrida: detalhe de auditoria e raso por construcao. */
const MAX_DEPTH = 6;

function isSensitiveKey(key: string): boolean {
  const lowered = key.toLowerCase().replace(/[^a-z_]/g, '');
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) =>
    lowered.includes(fragment.replace(/[^a-z_]/g, '')),
  );
}

/**
 * Remove recursivamente valores sensiveis do detalhe de auditoria.
 *
 * Decisao conservadora: alem de senha/token (exigidos pela spec), tambem
 * redige `seed`, `marker` e `patientZero`. Nao e exigido textualmente, mas a
 * trilha e exportavel pelo administrador e deixar gabarito ali abriria um canal
 * de vazamento que o resto do sistema fecha com cuidado (FR-070).
 */
export function redactDetail(value: unknown, depth = 0): unknown {
  if (depth >= MAX_DEPTH) return REDACTED;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => redactDetail(item, depth + 1));

  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    out[key] = isSensitiveKey(key) ? REDACTED : redactDetail(inner, depth + 1);
  }
  return out;
}

export class AuditLog {
  constructor(private readonly handle: DatabaseHandle) {}

  /**
   * Grava uma entrada. Chamado DENTRO da transacao da operacao auditada quando
   * ha uma: a trilha e a operacao commitam juntas ou nenhuma das duas acontece
   * (nao existe pausa sem registro de quem pausou).
   */
  record(entry: AuditEntry): string {
    const id = randomUUID();
    this.handle.db
      .prepare(
        `INSERT INTO audit_events
           (id, actor_id, action, target_type, target_id, result, detail_json, timestamp_utc)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        entry.actorId,
        entry.action,
        entry.targetType,
        entry.targetId,
        entry.result ?? 'SUCCESS',
        JSON.stringify(redactDetail(entry.detail ?? {})),
        new Date().toISOString(),
      );
    return id;
  }

  /** Registro de tentativa recusada (ex.: reset negado por falta de permissao). */
  recordFailure(entry: Omit<AuditEntry, 'result'>): string {
    return this.record({ ...entry, result: 'FAILURE' });
  }

  /**
   * Leitura da trilha para a tela administrativa. Ordem decrescente de tempo;
   * `limit` tem teto para nao transformar a rota num dump de banco.
   */
  list(filter: {
    actorId?: string;
    action?: string;
    targetId?: string;
    limit?: number;
  } = {}): AuditRecord[] {
    const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.actorId) {
      where.push('actor_id = ?');
      params.push(filter.actorId);
    }
    if (filter.action) {
      where.push('action = ?');
      params.push(filter.action);
    }
    if (filter.targetId) {
      where.push('target_id = ?');
      params.push(filter.targetId);
    }
    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = this.handle.db
      .prepare(
        `SELECT id, actor_id AS actorId, action, target_type AS targetType,
                target_id AS targetId, result, detail_json AS detailJson,
                timestamp_utc AS timestampUtc
           FROM audit_events ${clause}
          ORDER BY timestamp_utc DESC, id DESC
          LIMIT ?`,
      )
      .all(...params, limit) as {
      id: string;
      actorId: string | null;
      action: string;
      targetType: string | null;
      targetId: string | null;
      result: string;
      detailJson: string;
      timestampUtc: string;
    }[];

    return rows.map((row) => ({
      id: row.id,
      actorId: row.actorId,
      action: row.action,
      targetType: row.targetType,
      targetId: row.targetId,
      result: row.result,
      // Defesa em profundidade: redige tambem na LEITURA. Entradas gravadas por
      // modulos antigos (antes deste modulo existir) nunca passaram por
      // `redactDetail` na escrita.
      detail: redactDetail(safeParse(row.detailJson)) as Record<string, unknown>,
      timestampUtc: row.timestampUtc,
    }));
  }

  /** Quantidade total de entradas (para paginacao da tela administrativa). */
  count(): number {
    const row = this.handle.db.prepare('SELECT COUNT(*) AS n FROM audit_events').get() as {
      n: number;
    };
    return Number(row.n);
  }
}

function safeParse(json: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(json) as unknown;
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
