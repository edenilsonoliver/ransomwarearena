-- Expiracao de contencoes (firewall / placa de rede).
--
-- O agente malicioso desfaz o bloqueio de um host apos um tempo sorteado, entao
-- a fila autoritativa ganha um novo tipo de evento: CONTAINMENT_EXPIRE.
-- O SQLite nao altera um CHECK existente; a tabela e recriada com o conjunto
-- ampliado, preservando as linhas (nenhuma outra tabela referencia esta).

CREATE TABLE scheduled_events_v2 (
  id           TEXT PRIMARY KEY,
  run_id       TEXT NOT NULL REFERENCES match_teams(id),
  due_game_ms  INTEGER NOT NULL,
  kind         TEXT NOT NULL
               CHECK (kind IN ('ALERT_START','ENCRYPT_DEADLINE','ERP_FINAL_ALERT','CONTAINMENT_EXPIRE','ROUND_TIMEOUT')),
  asset_id     TEXT REFERENCES assets(id),
  status       TEXT NOT NULL DEFAULT 'PENDING'
               CHECK (status IN ('PENDING','PROCESSED','SUPPRESSED')),
  payload_json TEXT NOT NULL DEFAULT '{}'
);

INSERT INTO scheduled_events_v2 (id, run_id, due_game_ms, kind, asset_id, status, payload_json)
  SELECT id, run_id, due_game_ms, kind, asset_id, status, payload_json FROM scheduled_events;

DROP TABLE scheduled_events;
ALTER TABLE scheduled_events_v2 RENAME TO scheduled_events;

CREATE INDEX idx_scheduled_events_due ON scheduled_events(status, due_game_ms);
CREATE INDEX idx_scheduled_events_run ON scheduled_events(run_id, status);
