-- 0003_runtime.sql — cenario privado, ativos, arquivos virtuais, firewall, agenda.

-- Cenario privado de uma rodada: ACESSO RESTRITO AO BACKEND.
-- Nunca serializado em DTO de jogador nem em evento de WebSocket (FR-070).
CREATE TABLE run_scenarios (
  run_id                TEXT PRIMARY KEY REFERENCES match_teams(id),
  seed                  TEXT NOT NULL,
  patient_zero_asset_id TEXT NOT NULL REFERENCES assets(id),
  vector                TEXT NOT NULL CHECK (vector IN ('PHISHING','USB','PIRATED_SOFTWARE')),
  -- ordem embaralhada dos 9 PCs vulneraveis (exclui paciente zero)
  target_order_json     TEXT NOT NULL,
  -- gabarito completo (marcador valido, cadeia causal, respostas corretas)
  truth_json            TEXT NOT NULL,
  template_version      TEXT NOT NULL DEFAULT 'v1'
);

CREATE TABLE assets (
  id                TEXT PRIMARY KEY,
  run_id            TEXT NOT NULL REFERENCES match_teams(id),
  inventory_code    TEXT NOT NULL,
  role              TEXT NOT NULL
                    CHECK (role IN ('BUSINESS_PC','ERP','SECURITY_CONSOLE','SIEM_CONSOLE')),
  hostname          TEXT NOT NULL,
  ip                TEXT NOT NULL,
  fictional_user    TEXT NOT NULL,
  condition         TEXT NOT NULL DEFAULT 'NORMAL'
                    CHECK (condition IN ('NORMAL','ALERT','ENCRYPTED')),
  connectivity      TEXT NOT NULL DEFAULT 'CONNECTED'
                    CHECK (connectivity IN ('CONNECTED','ISOLATED_FW','NIC_DISABLED')),
  alert_deadline_ms INTEGER,
  -- concorrencia otimista (expectedAssetRevision do envelope de comando)
  revision          INTEGER NOT NULL DEFAULT 0,
  UNIQUE (run_id, inventory_code),
  UNIQUE (run_id, ip)
);

CREATE INDEX idx_assets_run ON assets(run_id);

CREATE TABLE virtual_files (
  id                 TEXT PRIMARY KEY,
  run_id             TEXT NOT NULL REFERENCES match_teams(id),
  asset_id           TEXT NOT NULL REFERENCES assets(id),
  normalized_name    TEXT NOT NULL,
  display_name       TEXT NOT NULL,
  virtual_directory  TEXT NOT NULL DEFAULT 'C:\',
  created_by         TEXT REFERENCES users(id),
  created_at_game_ms INTEGER NOT NULL,
  origin             TEXT NOT NULL CHECK (origin IN ('SCENARIO_SEED','PLAYER_CREATED')),
  -- criacao idempotente do mesmo nome normalizado no mesmo ativo (FR-040)
  UNIQUE (asset_id, virtual_directory, normalized_name)
);

CREATE INDEX idx_virtual_files_run ON virtual_files(run_id);

CREATE TABLE firewall_rules (
  id                 TEXT PRIMARY KEY,
  run_id             TEXT NOT NULL REFERENCES match_teams(id),
  -- uma regra premiada por host (FR-036)
  asset_id           TEXT NOT NULL UNIQUE REFERENCES assets(id),
  target_ip          TEXT NOT NULL,
  action             TEXT NOT NULL DEFAULT 'BLOCK' CHECK (action = 'BLOCK'),
  direction          TEXT NOT NULL DEFAULT 'BOTH' CHECK (direction = 'BOTH'),
  enabled            INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  created_by         TEXT NOT NULL REFERENCES users(id),
  created_at_game_ms INTEGER NOT NULL
);

CREATE INDEX idx_firewall_rules_run ON firewall_rules(run_id);

-- Fila futura autoritativa do motor. NUNCA exposta ao cliente (FR-070).
CREATE TABLE scheduled_events (
  id           TEXT PRIMARY KEY,
  run_id       TEXT NOT NULL REFERENCES match_teams(id),
  due_game_ms  INTEGER NOT NULL,
  kind         TEXT NOT NULL
               CHECK (kind IN ('ALERT_START','ENCRYPT_DEADLINE','ERP_FINAL_ALERT','ROUND_TIMEOUT')),
  asset_id     TEXT REFERENCES assets(id),
  status       TEXT NOT NULL DEFAULT 'PENDING'
               CHECK (status IN ('PENDING','PROCESSED','SUPPRESSED')),
  payload_json TEXT NOT NULL DEFAULT '{}'
);

-- varredura eficiente do scheduler (research.md secao 9)
CREATE INDEX idx_scheduled_events_due ON scheduled_events(status, due_game_ms);
CREATE INDEX idx_scheduled_events_run ON scheduled_events(run_id, status);
