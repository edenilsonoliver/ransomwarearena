/**
 * Persistencia dos eventos gerados do SIEM (apoio de T070).
 *
 * DECISAO DE DESIGN (travada): a geracao acontece no INICIO da sessao, dentro da
 * mesma transacao que cria a rodada, e `available_at_game_ms` controla a
 * entrega. Assim toda pista essencial existe desde o instante zero (FR-043) e
 * nunca depende de acoes de contencao.
 *
 * `chainLink` (metadado interno de validacao) NAO e persistido: a tabela
 * `simulated_logs` nao tem essa coluna, logo nao ha como vazar classificacao de
 * pista por consulta.
 */
import type { DatabaseHandle } from '../db/connection.js';
import type { GeneratedLog } from './siem-log-generator.js';

export function persistSiemLogs(handle: DatabaseHandle, logs: readonly GeneratedLog[]): void {
  const insert = handle.db.prepare(
    `INSERT OR IGNORE INTO simulated_logs
       (id, run_id, asset_id, timestamp_utc, available_at_game_ms, source, event_type,
        structured_json, search_text)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  for (const log of logs) {
    // O resumo legivel viaja junto dos campos estruturados; a rota o extrai.
    const structured = { ...log.structured, summary: log.summary };
    insert.run(
      log.logId,
      log.runId,
      log.assetId,
      log.timestampUtc,
      log.availableAtGameMs,
      log.source,
      log.eventType,
      JSON.stringify(structured),
      log.searchText,
    );
  }
}
