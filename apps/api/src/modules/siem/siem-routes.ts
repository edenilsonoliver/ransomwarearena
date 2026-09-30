/**
 * T072 — `GET /runs/:runId/logs` (FR-042, FR-043, FR-044).
 *
 * Filtros: intervalo de tempo, host, usuario, IP, fonte, categoria (tipo de
 * evento) e texto livre. Ordenacao temporal e paginacao fixa de 50 linhas.
 *
 * GUARDRAIL (regra nao-negociavel 4): a busca textual e uma consulta
 * PARAMETRIZADA. O termo do usuario vai como parametro de um `LIKE` com
 * `ESCAPE`, e `%`/`_`/`\` sao escapados para valer como literais — nunca SQL
 * livre, nunca regex arbitraria, sempre com limite de tamanho (o schema corta em
 * 200 caracteres).
 *
 * GUARDRAIL (regra nao-negociavel 5): o DTO de saida tem allowlist de campo. A
 * coluna interna de classificacao de pista nao existe no banco e o gabarito
 * (`run_scenarios.truth_json`) nunca e lido aqui — somente o handler de
 * diagnostico o consulta.
 */
import type { FastifyInstance } from 'fastify';
import { logsQuerySchema, type LogSource } from '@acme/contracts';
import type { DatabaseHandle } from '../../db/connection.js';
import { AuthGuard, assertNoForbiddenFields } from '../identity/auth-middleware.js';
import type { SessionService } from '../identity/session-service.js';
import { ClockService } from '../matches/clock-service.js';

/** Paginacao fixa exigida pelo contrato (rest-api.md). */
export const LOGS_PAGE_SIZE = 50;

export interface LogFilters {
  fromGameMs?: number;
  toGameMs?: number;
  assetId?: string;
  user?: string;
  ip?: string;
  source?: LogSource;
  eventType?: string;
  text?: string;
}

/** Linha de log entregue ao jogador — allowlist explicita de campos. */
export interface PublicLogRow {
  logId: string;
  assetId: string;
  hostname: string;
  timestampUtc: string;
  source: LogSource;
  eventType: string;
  summary: string;
  structured: Record<string, string>;
}

export interface LogsPage {
  rows: PublicLogRow[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

interface LogRow {
  id: string;
  asset_id: string;
  timestamp_utc: string;
  source: LogSource;
  event_type: string;
  structured_json: string;
  hostname: string;
}

/**
 * Escapa os curingas do `LIKE` para que o termo seja tratado como literal.
 * Sem isso, um `%` do usuario viraria "qualquer coisa" — busca arbitraria.
 */
function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export class SiemQueryService {
  private readonly clock: ClockService;

  constructor(private readonly handle: DatabaseHandle) {
    this.clock = new ClockService(handle);
  }

  /**
   * Consulta paginada dos logs de UMA rodada.
   *
   * `nowGameMs` limita a entrega ao tempo de jogo corrente: o endpoint nunca
   * devolve eventos com `available_at_game_ms` no futuro (data-model.md). Quando
   * omitido, e derivado do relogio autoritativo da sessao.
   */
  query(runId: string, filters: LogFilters, page = 0, nowGameMs?: number): LogsPage {
    const effectiveNow = nowGameMs ?? this.currentGameMs(runId);

    const where: string[] = ['l.run_id = ?', 'l.available_at_game_ms <= ?'];
    const params: (string | number)[] = [runId, effectiveNow];

    if (filters.fromGameMs !== undefined) {
      where.push('l.available_at_game_ms >= ?');
      params.push(filters.fromGameMs);
    }
    if (filters.toGameMs !== undefined) {
      where.push('l.available_at_game_ms <= ?');
      params.push(filters.toGameMs);
    }
    if (filters.assetId) {
      where.push('l.asset_id = ?');
      params.push(filters.assetId);
    }
    if (filters.source) {
      where.push('l.source = ?');
      params.push(filters.source);
    }
    if (filters.eventType) {
      where.push('l.event_type = ?');
      params.push(filters.eventType);
    }
    // Usuario e IP moram no texto de busca indexado; ambos parametrizados.
    if (filters.user) {
      where.push("l.search_text LIKE ? ESCAPE '\\'");
      params.push(`%${escapeLike(filters.user.toLowerCase())}%`);
    }
    if (filters.ip) {
      where.push("l.search_text LIKE ? ESCAPE '\\'");
      params.push(`%${escapeLike(filters.ip.toLowerCase())}%`);
    }
    if (filters.text) {
      where.push("l.search_text LIKE ? ESCAPE '\\'");
      params.push(`%${escapeLike(filters.text.toLowerCase())}%`);
    }

    const clause = where.join(' AND ');

    const totalRow = this.handle.db
      .prepare(`SELECT COUNT(*) AS total FROM simulated_logs l WHERE ${clause}`)
      .get(...params) as { total: number };

    const safePage = Math.max(0, Math.floor(page));
    const rows = this.handle.db
      .prepare(
        `SELECT l.id, l.asset_id, l.timestamp_utc, l.source, l.event_type, l.structured_json,
                a.hostname
           FROM simulated_logs l
           JOIN assets a ON a.id = l.asset_id
          WHERE ${clause}
          ORDER BY l.timestamp_utc ASC, l.id ASC
          LIMIT ? OFFSET ?`,
      )
      .all(...params, LOGS_PAGE_SIZE, safePage * LOGS_PAGE_SIZE) as LogRow[];

    const mapped = rows.map((r) => this.toPublicRow(r));
    // Tripwire de vazamento antes de devolver qualquer coisa ao cliente.
    assertNoForbiddenFields(mapped, 'logs');

    return {
      rows: mapped,
      total: totalRow.total,
      page: safePage,
      pageSize: LOGS_PAGE_SIZE,
      hasMore: (safePage + 1) * LOGS_PAGE_SIZE < totalRow.total,
    };
  }

  /** Fontes e categorias presentes na rodada, para montar os filtros da UI. */
  facets(runId: string): { sources: string[]; eventTypes: string[] } {
    const sources = (
      this.handle.db
        .prepare('SELECT DISTINCT source FROM simulated_logs WHERE run_id = ? ORDER BY source')
        .all(runId) as { source: string }[]
    ).map((r) => r.source);
    const eventTypes = (
      this.handle.db
        .prepare(
          'SELECT DISTINCT event_type FROM simulated_logs WHERE run_id = ? ORDER BY event_type',
        )
        .all(runId) as { event_type: string }[]
    ).map((r) => r.event_type);
    return { sources, eventTypes };
  }

  /**
   * Verifica se um conjunto de ids de log pertence a rodada e devolve as fontes
   * distintas — base da checagem de pertencimento de evidencias (FR-049).
   */
  evidenceSources(runId: string, logIds: readonly string[]): string[] {
    if (logIds.length === 0) return [];
    const placeholders = logIds.map(() => '?').join(',');
    const rows = this.handle.db
      .prepare(
        `SELECT DISTINCT source FROM simulated_logs
          WHERE run_id = ? AND id IN (${placeholders})`,
      )
      .all(runId, ...logIds) as { source: string }[];
    return rows.map((r) => r.source);
  }

  /** Quantos dos ids informados realmente pertencem a rodada. */
  countOwned(runId: string, logIds: readonly string[]): number {
    if (logIds.length === 0) return 0;
    const placeholders = logIds.map(() => '?').join(',');
    const row = this.handle.db
      .prepare(
        `SELECT COUNT(*) AS n FROM simulated_logs
          WHERE run_id = ? AND id IN (${placeholders})`,
      )
      .get(runId, ...logIds) as { n: number };
    return row.n;
  }

  private currentGameMs(runId: string): number {
    const row = this.handle.db
      .prepare('SELECT match_id AS matchId FROM match_teams WHERE id = ?')
      .get(runId) as { matchId: string } | undefined;
    if (!row) return 0;
    return this.clock.gameTimeMs(row.matchId);
  }

  private toPublicRow(row: LogRow): PublicLogRow {
    const structured = JSON.parse(row.structured_json) as Record<string, string>;
    // `summary` e guardado junto dos campos estruturados na geracao.
    const { summary, ...rest } = structured;
    return {
      logId: row.id,
      assetId: row.asset_id,
      hostname: row.hostname,
      timestampUtc: row.timestamp_utc,
      source: row.source,
      eventType: row.event_type,
      summary: summary ?? '',
      structured: rest,
    };
  }
}

export interface SiemRoutesDeps {
  handle: DatabaseHandle;
  sessions: SessionService;
}

export function registerSiemRoutes(app: FastifyInstance, deps: SiemRoutesDeps): void {
  const guard = new AuthGuard(deps.handle, deps.sessions);
  const siem = new SiemQueryService(deps.handle);

  app.get(
    '/api/runs/:runId/logs',
    {
      schema: { querystring: logsQuerySchema },
      // Autorizacao ANTES da validacao de schema (padrao das rotas existentes).
      preValidation: async (request) => {
        const user = guard.requireUser(request);
        const { runId } = request.params as { runId: string };
        guard.authorizeRun(user, runId);
      },
    },
    async (request) => {
      const user = guard.requireUser(request);
      const { runId } = request.params as { runId: string };
      guard.authorizeRun(user, runId);

      const q = request.query as LogFilters & { page?: number };
      const { page, ...filters } = q;
      // A rota fala em paginas de base 1 (contrato publico); o servico usa base 0.
      const requestedPage = page === undefined ? 1 : page;
      const result = siem.query(runId, filters, requestedPage - 1);
      return {
        ...result,
        // Devolve a pagina como o chamador a pediu, nao o indice interno.
        page: result.page + 1,
        facets: siem.facets(runId),
      };
    },
  );
}
