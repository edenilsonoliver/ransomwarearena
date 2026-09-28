-- 0001_init.sql — identidade, sessoes de auth, equipes e associacoes.
-- Tempos civis em UTC (texto ISO-8601); tempos de jogo em inteiros de ms.

CREATE TABLE users (
  id                   TEXT PRIMARY KEY,
  display_name         TEXT NOT NULL,
  -- login normalizado: minusculas, sem espacos nas extremidades (FR-001)
  login_normalized     TEXT NOT NULL UNIQUE,
  -- Argon2id; nunca texto claro, nunca nulo (FR-001, research.md secao 4)
  password_hash        TEXT NOT NULL,
  role                 TEXT NOT NULL CHECK (role IN ('ADMIN', 'FACILITATOR', 'PLAYER')),
  active               INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1)),
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);

CREATE TABLE auth_sessions (
  id         TEXT PRIMARY KEY,
  -- hash do token de sessao opaco; o token em claro nunca e persistido
  token_hash TEXT NOT NULL UNIQUE,
  user_id    TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX idx_auth_sessions_user ON auth_sessions(user_id);

CREATE TABLE teams (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  color      TEXT NOT NULL DEFAULT '#59DCE8',
  active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE team_memberships (
  id        TEXT PRIMARY KEY,
  team_id   TEXT NOT NULL REFERENCES teams(id),
  user_id   TEXT NOT NULL REFERENCES users(id),
  joined_at TEXT NOT NULL,
  -- apenas a associacao vigente (left_at NULL) e considerada ativa
  left_at   TEXT
);

CREATE INDEX idx_team_memberships_team ON team_memberships(team_id);
CREATE INDEX idx_team_memberships_user ON team_memberships(user_id);
-- Um usuario nao pode ter duas associacoes vigentes na mesma equipe.
CREATE UNIQUE INDEX uq_team_memberships_active
  ON team_memberships(team_id, user_id)
  WHERE left_at IS NULL;
