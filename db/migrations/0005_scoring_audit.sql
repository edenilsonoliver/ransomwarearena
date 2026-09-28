-- 0005_scoring_audit.sql — contabilidade de pontos, idempotencia, eventos, auditoria.

-- Fonte contabil imutavel do placar (research.md secao 3).
CREATE TABLE score_events (
  id                 TEXT PRIMARY KEY,
  run_id             TEXT NOT NULL REFERENCES match_teams(id),
  -- autor da acao, apenas para auditoria: a pontuacao pertence a EQUIPE (FR-053)
  actor_id           TEXT REFERENCES users(id),
  asset_id           TEXT REFERENCES assets(id),
  kind               TEXT NOT NULL CHECK (kind IN (
                       'FIREWALL_CONTAINMENT','NIC_CONTAINMENT',
                       'DIAGNOSIS_CORRECT','PROTECTION_WIN')),
  points             INTEGER NOT NULL CHECK (points >= 0),
  -- ex.: 'run:<runId>:asset:<assetId>:containment', 'run:<runId>:protection-win'
  dedup_key          TEXT NOT NULL UNIQUE,
  created_at_game_ms INTEGER NOT NULL
);

CREATE INDEX idx_score_events_run ON score_events(run_id);

-- Idempotencia de comandos (FR-065).
CREATE TABLE command_receipts (
  run_id       TEXT NOT NULL REFERENCES match_teams(id),
  actor_id     TEXT NOT NULL REFERENCES users(id),
  command_id   TEXT NOT NULL,
  -- reuso do mesmo command_id com corpo diferente = conflito 409
  payload_hash TEXT NOT NULL,
  result_json  TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (run_id, command_id)
);

-- Registro sequencial publico, usado para replay/reconexao.
CREATE TABLE domain_events (
  id                  TEXT PRIMARY KEY,
  run_id              TEXT NOT NULL REFERENCES match_teams(id),
  sequence            INTEGER NOT NULL,
  type                TEXT NOT NULL,
  -- apenas dados publicos; nunca gabarito (FR-070)
  public_payload_json TEXT NOT NULL,
  game_time_ms        INTEGER NOT NULL,
  created_at          TEXT NOT NULL,
  UNIQUE (run_id, sequence)
);

CREATE INDEX idx_domain_events_run_seq ON domain_events(run_id, sequence);

-- Trilha administrativa real (distinta dos logs ficticios do SIEM).
-- Nunca contem senhas ou tokens.
CREATE TABLE audit_events (
  id            TEXT PRIMARY KEY,
  actor_id      TEXT REFERENCES users(id),
  action        TEXT NOT NULL,
  target_type   TEXT,
  target_id     TEXT,
  result        TEXT NOT NULL,
  detail_json   TEXT NOT NULL DEFAULT '{}',
  timestamp_utc TEXT NOT NULL
);

CREATE INDEX idx_audit_events_time ON audit_events(timestamp_utc);
