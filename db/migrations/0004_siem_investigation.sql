-- 0004_siem_investigation.sql — logs sinteticos do SIEM e diagnostico.
-- As tabelas existem desde a fundacao; o gerador de eventos e o handler de
-- diagnostico pertencem a User Story 2 (fora do escopo desta iteracao).

CREATE TABLE simulated_logs (
  id                    TEXT PRIMARY KEY,
  run_id                TEXT NOT NULL REFERENCES match_teams(id),
  asset_id              TEXT NOT NULL REFERENCES assets(id),
  timestamp_utc         TEXT NOT NULL,
  -- o endpoint nunca entrega logs com available_at_game_ms > tempo atual
  available_at_game_ms  INTEGER NOT NULL,
  source                TEXT NOT NULL
                        CHECK (source IN ('MAIL','ENDPOINT','USB','BROWSER','NETWORK','FIREWALL')),
  event_type            TEXT NOT NULL,
  structured_json       TEXT NOT NULL DEFAULT '{}',
  -- campo indexado para busca textual parametrizada (nunca SQL livre)
  search_text           TEXT NOT NULL DEFAULT ''
);

CREATE INDEX idx_simulated_logs_time ON simulated_logs(run_id, timestamp_utc);
CREATE INDEX idx_simulated_logs_asset ON simulated_logs(run_id, asset_id);
CREATE INDEX idx_simulated_logs_source ON simulated_logs(run_id, source);
CREATE INDEX idx_simulated_logs_available ON simulated_logs(run_id, available_at_game_ms);

CREATE TABLE investigation_drafts (
  run_id              TEXT PRIMARY KEY REFERENCES match_teams(id),
  draft_json          TEXT NOT NULL DEFAULT '{}',
  revision            INTEGER NOT NULL DEFAULT 0,
  updated_by          TEXT REFERENCES users(id),
  updated_at_game_ms  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE investigation_attempts (
  id                    TEXT PRIMARY KEY,
  run_id                TEXT NOT NULL REFERENCES match_teams(id),
  actor_id              TEXT NOT NULL REFERENCES users(id),
  submitted_json        TEXT NOT NULL,
  is_correct            INTEGER NOT NULL CHECK (is_correct IN (0, 1)),
  -- base do cooldown de 60s e do limite de 3 tentativas (FR-050)
  submitted_at_game_ms  INTEGER NOT NULL
);

CREATE INDEX idx_investigation_attempts_run ON investigation_attempts(run_id, submitted_at_game_ms);
