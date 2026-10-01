/**
 * Health check tecnico (T108).
 *
 * REGRA CENTRAL — O QUE ESTE ENDPOINT NAO PODE DIZER
 * Health check e, por natureza, um endpoint consultado sem autenticacao por
 * balanceador, Docker e monitoramento. Por isso ele nao pode responder NADA
 * sobre o estado do exercicio: nem quantas equipes ou sessoes existem, nem nome
 * de equipe, nem pontuacao, nem quantos jogadores estao conectados, nem se ha
 * rodada em andamento. Qualquer uma dessas informacoes seria um canal lateral:
 * um jogador poderia inferir o andamento de outras equipes (FR-069) ou o
 * progresso do cenario (FR-070) apenas observando o health check.
 *
 * O que ele diz: o processo esta vivo, o banco responde, as migrations estao
 * aplicadas, quanto tempo esta no ar, e qual versao roda. Sinais tecnicos
 * suficientes para orquestrar o container e nada alem.
 *
 * O contador de migrations aplicadas e tecnicamente seguro (fala do schema, nao
 * do jogo) e e o que permite distinguir "subiu mas sem schema" de "pronto" —
 * decisao consciente, nao e vazamento de estado de equipe.
 */
import type { DatabaseHandle } from '../../db/connection.js';

export type HealthStatus = 'ok' | 'degraded' | 'error';

export interface HealthReport {
  status: HealthStatus;
  /** Versao da aplicacao (de `ACME_VERSION`, senao a do package). */
  version: string;
  /** Segundos desde o start do processo, inteiro. */
  uptimeSeconds: number;
  /** Instante da checagem, em UTC. */
  timestampUtc: string;
  checks: {
    /** `SELECT 1` respondeu. */
    database: 'ok' | 'error';
    /** Migrations aplicadas (`>= EXPECTED_MIGRATIONS`). */
    schema: 'ok' | 'pending' | 'error';
    /** Modo de journal do SQLite: WAL esperado em arquivo (research.md secao 3). */
    journalMode: string;
  };
}

/**
 * Campos que NUNCA podem aparecer no corpo do health check. Lista usada pelo
 * teste de auditoria (T112) e documentada aqui para que a proibicao viva junto
 * do codigo que ela restringe.
 */
export const HEALTH_FORBIDDEN_FIELDS = Object.freeze([
  'teams',
  'teamCount',
  'teamNames',
  'matches',
  'matchCount',
  'activeMatches',
  'runs',
  'runCount',
  'activeRuns',
  'players',
  'playerCount',
  'connections',
  'connectedClients',
  'score',
  'scores',
  'leaderboard',
  'users',
  'userCount',
  'patientZero',
  'vector',
  'seed',
  'protectionMarker',
] as const);

/** Quantidade de migrations que o MVP espera ter aplicado. */
const EXPECTED_MIGRATIONS = 5;

/** Versao da aplicacao: variavel de ambiente tem precedencia sobre o default. */
function resolveVersion(): string {
  return process.env.ACME_VERSION ?? '0.1.0';
}

export class HealthCheckService {
  constructor(private readonly handle: DatabaseHandle) {}

  /**
   * Monta o relatorio. Nao lanca: health check que estoura 500 por excecao nao
   * tratada e indistinguivel de processo morto para o orquestrador — o estado
   * degradado precisa ser REPORTADO, nao propagado como erro.
   */
  report(): HealthReport {
    let database: 'ok' | 'error' = 'error';
    let schema: 'ok' | 'pending' | 'error' = 'error';
    let journalMode = 'unknown';

    try {
      const probe = this.handle.db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
      database = probe?.ok === 1 ? 'ok' : 'error';
    } catch {
      database = 'error';
    }

    if (database === 'ok') {
      try {
        const row = this.handle.db
          .prepare('SELECT COUNT(*) AS n FROM schema_migrations')
          .get() as { n: number };
        schema = Number(row.n) >= EXPECTED_MIGRATIONS ? 'ok' : 'pending';
      } catch {
        schema = 'error';
      }

      try {
        const row = this.handle.db.prepare('PRAGMA journal_mode').get() as
          | { journal_mode?: string }
          | undefined;
        journalMode = row?.journal_mode ?? 'unknown';
      } catch {
        journalMode = 'unknown';
      }
    }

    const status: HealthStatus =
      database !== 'ok' || schema === 'error' ? 'error' : schema === 'pending' ? 'degraded' : 'ok';

    return {
      status,
      version: resolveVersion(),
      uptimeSeconds: Math.floor(process.uptime()),
      timestampUtc: new Date().toISOString(),
      checks: { database, schema, journalMode },
    };
  }

  /** Codigo HTTP correspondente: 200 saudavel/degradado, 503 com erro. */
  statusCode(report: HealthReport): number {
    return report.status === 'error' ? 503 : 200;
  }
}

/**
 * Sonda de liveness minima, sem tocar o banco: responde se o processo esta de
 * pe. Separada do readiness acima porque reiniciar o container por lentidao
 * momentanea do SQLite perderia o relogio de jogo em memoria de uma sessao viva.
 */
export function livenessReport(): { status: 'ok'; uptimeSeconds: number } {
  return { status: 'ok', uptimeSeconds: Math.floor(process.uptime()) };
}
