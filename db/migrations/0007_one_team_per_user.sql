-- Um usuario integra NO MAXIMO UMA equipe ativa por vez.
--
-- O servico de equipes ja recusa a dupla pertenca (409 USER_ALREADY_IN_TEAM);
-- este gatilho e a rede de seguranca no banco. A regra considera so equipes
-- ATIVAS: uma equipe desativada nao impede o usuario de entrar em outra, e o
-- historico (`left_at`) continua preservado.

-- 1) Saneia bancos existentes: se um usuario tem varias associacoes vigentes em
--    equipes ativas, mantem a mais recente e ENCERRA (nao apaga) as demais.
UPDATE team_memberships
   SET left_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
 WHERE left_at IS NULL
   AND team_id IN (SELECT id FROM teams WHERE active = 1)
   AND EXISTS (
     SELECT 1
       FROM team_memberships o
       JOIN teams ot ON ot.id = o.team_id
      WHERE o.user_id = team_memberships.user_id
        AND o.left_at IS NULL
        AND ot.active = 1
        AND o.id <> team_memberships.id
        AND (o.joined_at > team_memberships.joined_at
             OR (o.joined_at = team_memberships.joined_at AND o.rowid > team_memberships.rowid))
   );

-- 2) A partir de agora o banco recusa a segunda associacao vigente.
CREATE TRIGGER trg_team_memberships_one_active_team
BEFORE INSERT ON team_memberships
WHEN NEW.left_at IS NULL
 AND (SELECT active FROM teams WHERE id = NEW.team_id) = 1
 AND EXISTS (
   SELECT 1
     FROM team_memberships tm
     JOIN teams t ON t.id = tm.team_id
    WHERE tm.user_id = NEW.user_id
      AND tm.left_at IS NULL
      AND t.active = 1
      AND tm.team_id <> NEW.team_id
 )
BEGIN
  SELECT RAISE(ABORT, 'USER_ALREADY_IN_TEAM');
END;
