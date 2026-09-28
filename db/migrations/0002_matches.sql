-- 0002_matches.sql — sessoes competitivas, facilitadores, rodadas e participantes.

CREATE TABLE matches (
  id                 TEXT PRIMARY KEY,
  title              TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'DRAFT'
                     CHECK (status IN ('DRAFT','LOBBY','RUNNING','PAUSED','FINISHED','CANCELLED')),
  rules_version      TEXT NOT NULL DEFAULT 'v1',
  scenario_version   TEXT NOT NULL DEFAULT 'v1',
  -- perfil de dificuldade/cadencia (data-model.md, "Cadencia de rodada")
  config_json        TEXT NOT NULL,
  -- tempo de jogo ativo acumulado; unica autoridade de relogio (FR-063)
  active_elapsed_ms  INTEGER NOT NULL DEFAULT 0,
  -- ancora monotonica: instante UTC em que o relogio comecou a correr
  clock_anchor_utc   TEXT,
  -- checkpoint de recuperacao pos-falha (FR-068)
  persisted_clock_utc TEXT,
  created_by         TEXT NOT NULL REFERENCES users(id),
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE match_facilitators (
  match_id TEXT NOT NULL REFERENCES matches(id),
  user_id  TEXT NOT NULL REFERENCES users(id),
  PRIMARY KEY (match_id, user_id)
);

-- MatchTeam / Run: a rodada isolada de uma equipe dentro de uma sessao.
CREATE TABLE match_teams (
  id                 TEXT PRIMARY KEY,
  match_id           TEXT NOT NULL REFERENCES matches(id),
  team_id            TEXT NOT NULL REFERENCES teams(id),
  team_name_snapshot TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'ACTIVE'
                     CHECK (status IN ('ACTIVE','WON_PROTECTION','LOST_ERP','TIMEOUT','CANCELLED')),
  -- projecao de score_events; nunca negativo (FR-052)
  score              INTEGER NOT NULL DEFAULT 0 CHECK (score >= 0),
  revision           INTEGER NOT NULL DEFAULT 0,
  ended_at_game_ms   INTEGER,
  end_reason         TEXT,
  -- sequencia publica de domain_events atribuida por run
  last_sequence      INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL,
  UNIQUE (match_id, team_id)
);

CREATE INDEX idx_match_teams_match ON match_teams(match_id);

CREATE TABLE match_participants (
  id                    TEXT PRIMARY KEY,
  match_id              TEXT NOT NULL REFERENCES matches(id),
  run_id                TEXT NOT NULL REFERENCES match_teams(id),
  user_id               TEXT NOT NULL REFERENCES users(id),
  display_name_snapshot TEXT NOT NULL,
  ready_at              TEXT,
  rules_ack_version     TEXT,
  -- um usuario representa exatamente uma equipe por sessao (FR-006)
  UNIQUE (match_id, user_id)
);

CREATE INDEX idx_match_participants_run ON match_participants(run_id);
CREATE INDEX idx_match_participants_user ON match_participants(user_id);
