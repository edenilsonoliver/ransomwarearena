---
description: "Task list template for feature implementation"
---

# Tasks: ACME Ransomware Arena

**Input**: Design documents from `/specs/001-acme-ransomware-arena/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md (todos presentes)

**Tests**: Incluídas. O motor de jogo tem requisitos explícitos de determinismo e teste sem esperas reais (FR-063–FR-070, seção 18.1 do documento fonte), então testes de unidade/integração do motor e testes de contrato/E2E dos fluxos críticos são tratados como não-opcionais nesta feature.

**Organization**: Tarefas agrupadas por user story (P1–P5 de `spec.md`) para permitir implementação e teste independentes de cada uma.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Pode rodar em paralelo (arquivos diferentes, sem dependência de tarefa incompleta)
- **[Story]**: US1–US5, mapeando para as user stories de `spec.md`
- Caminhos de arquivo exatos incluídos em cada descrição

## Path Conventions

Conforme `plan.md` (Web application / monólito modular):

- Backend: `apps/api/src/...`
- Frontend: `apps/web/src/...`
- Contratos compartilhados: `packages/contracts/src/...`
- Migrations: `db/migrations/...`
- Testes: `tests/unit/`, `tests/integration/`, `tests/e2e/`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Inicialização do repositório e ferramentas base.

- [X] T001 Criar estrutura de monorepo conforme `plan.md`: diretórios `apps/web/src`, `apps/api/src/{modules,engine,scenarios}`, `packages/contracts/src`, `db/migrations`, `tests/{unit,integration,e2e}`, `docs/`.
- [X] T002 Inicializar projeto raiz com TypeScript em modo `strict` (tsconfig base compartilhado) e workspaces (npm/pnpm) ligando `apps/web`, `apps/api`, `packages/contracts`.
- [X] T003 [P] Inicializar `apps/api` com Fastify, `@fastify/websocket`, `better-sqlite3`, biblioteca Argon2id mantida, e lockfile com versões fixadas (sem tags `latest`) em `apps/api/package.json`.
- [X] T004 [P] Inicializar `apps/web` com React + Vite em `apps/web/package.json`, configurado para consumir tipos de `packages/contracts`.
- [X] T005 [P] Configurar Vitest (`apps/api`, `packages/contracts`) e Playwright (`tests/e2e`) como dependências de desenvolvimento e scripts de execução.
- [X] T006 [P] Configurar linting/formatting (ESLint + Prettier em modo TypeScript strict) compartilhado entre `apps/web`, `apps/api`, `packages/contracts`.
- [X] T007 Criar `Dockerfile` de serviço único e `docker-compose` (ou equivalente) com volume persistente para o arquivo SQLite, garantindo mesma arquitetura de build/runtime para os componentes nativos (`better-sqlite3`, Argon2) — arquivo em `Dockerfile` e `docker-compose.yml` na raiz.

**Checkpoint**: Repositório inicializado, dependências instaláveis, containers buildáveis.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Infraestrutura central que TODA user story depende. Nenhuma user story pode começar antes desta fase estar completa.

**⚠️ CRÍTICO**: Bloqueia todas as fases seguintes.

### Contratos compartilhados

- [X] T008 [P] Definir tipos públicos base (`Condition`, `Connectivity`, `AssetRole`, `RunStatus`) em `packages/contracts/src/domain.ts`, conforme os enums de `spec.md`/`data-model.md`; **nunca** incluir `PrivateScenario` ou qualquer campo de gabarito neste pacote.
- [X] T009 [P] Definir o envelope de comando (`CommandEnvelope`, tipos `FIREWALL_BLOCK`, `DISABLE_NIC`, `CREATE_FILE`, `SAVE_INVESTIGATION_DRAFT`, `SUBMIT_DIAGNOSIS`) em `packages/contracts/src/commands.ts`, conforme `contracts/command-envelope.md`.
- [X] T010 [P] Definir o envelope de evento público (`DomainEventEnvelope`, tipos `RUN_STARTED`, `ASSET_ALERT_STARTED`, `ASSET_ISOLATED`, `ASSET_ENCRYPTED`, `FILE_CREATED`, `LOGS_AVAILABLE`, `SCORE_CHANGED`, `INVESTIGATION_UPDATED`, `DIAGNOSIS_RESULT`, `RUN_ENDED`, `MATCH_PAUSED`, `MATCH_RESUMED`, `CLOCK_SYNC`, `PRESENCE_CHANGED`) em `packages/contracts/src/events.ts`, conforme `contracts/realtime-events.md`.
- [X] T011 [P] Definir JSON Schemas Fastify para validação de entrada de todas as rotas de `contracts/rest-api.md` em `packages/contracts/src/schemas/`, com allowlist de campos de resposta por papel (Administrador/Facilitador/Jogador).

### Persistência

- [X] T012 Criar migration inicial em `db/migrations/0001_init.sql` com as tabelas `users`, `auth_sessions`, `teams`, `team_memberships` — `users.login_normalized` UNIQUE, `users.password_hash` nunca nulo, `auth_sessions.token_hash` UNIQUE.
- [X] T013 Criar migration `db/migrations/0002_matches.sql` com `matches`, `match_facilitators`, `match_teams`, `match_participants` — UNIQUE(match_id, team_id) em `match_teams`, UNIQUE(match_id, user_id) em `match_participants`.
- [X] T014 Criar migration `db/migrations/0003_runtime.sql` com `run_scenarios`, `assets`, `virtual_files`, `firewall_rules`, `scheduled_events` — UNIQUE(run_id, inventory_code) e UNIQUE(run_id, ip) em `assets`; UNIQUE(asset_id, virtual_directory, normalized_name) em `virtual_files`; UNIQUE(asset_id) em `firewall_rules`; índice (status, due_game_ms) em `scheduled_events`.
- [X] T015 Criar migration `db/migrations/0004_siem_investigation.sql` com `simulated_logs`, `investigation_drafts`, `investigation_attempts` — índices (run_id, timestamp_utc), (run_id, asset_id), (run_id, source) em `simulated_logs`; UNIQUE(run_id) em `investigation_drafts`.
- [X] T016 Criar migration `db/migrations/0005_scoring_audit.sql` com `score_events`, `command_receipts`, `domain_events`, `audit_events` — UNIQUE(dedup_key) em `score_events`; UNIQUE(run_id, command_id) em `command_receipts`; UNIQUE(run_id, sequence) em `domain_events`.
- [X] T017 Implementar módulo de conexão SQLite em `apps/api/src/db/connection.ts`: habilitar WAL, `PRAGMA foreign_keys = ON`, `busy_timeout` configurado, e runner de migrations que aplica os arquivos de `db/migrations/` em ordem.
- [X] T018 Implementar lock de instância única do processo (falhar na inicialização se já houver instância proprietária do arquivo SQLite) em `apps/api/src/db/instance-lock.ts`.

### Identidade e autorização (base)

- [X] T019 Implementar hashing de senha com Argon2id (parâmetros alinhados à orientação atual) em `apps/api/src/modules/identity/password.ts`; nunca logar ou persistir senha em texto claro.
- [X] T020 Implementar serviço de sessão opaca server-side em `apps/api/src/modules/identity/session-service.ts`: cookie `HttpOnly`, `Secure`, `SameSite`, rotação após login, revogação no logout/desativação de conta.
- [X] T021 Implementar middleware de autenticação/autorização por papel (Administrador/Facilitador/Jogador) em `apps/api/src/modules/identity/auth-middleware.ts`, aplicando allowlist de campos por DTO conforme T011.
- [X] T022 Implementar validação de CSRF e CORS restrito à origem do app em `apps/api/src/modules/identity/csrf-cors.ts`.
- [X] T023 Implementar rate limiting de login por conta/origem, considerando equipes atrás do mesmo NAT (não bloquear a turma inteira por um colega), em `apps/api/src/modules/identity/rate-limit.ts`.

### Motor de jogo (núcleo puro)

- [X] T024 Implementar o núcleo do motor determinístico em `apps/api/src/engine/engine.ts`: função pura que recebe `(state, command, gameTimeMs, authorizedContext)` e retorna `(newState, domainEvents[])`, sem dependência de Fastify, socket ou relógio real.
- [X] T025 [P] Implementar as transições de estado de ativo (`NORMAL → ALERT → ISOLATED_FW/NIC_DISABLED/ENCRYPTED`) em `apps/api/src/engine/asset-transitions.ts`, conforme a máquina de estados de `data-model.md`.
- [X] T026 [P] Implementar o agendador de janelas de alerta por rodada em `apps/api/src/engine/attack-schedule.ts`: ordem embaralhada persistida dos 9 PCs vulneráveis (exclui paciente zero), primeiro alerta em +45.000ms, intervalo de 75.000ms, um alerta simultâneo por equipe.
- [X] T027 [P] Implementar avaliação de condições terminais em `apps/api/src/engine/terminal-conditions.ts`: `WON_PROTECTION` (todos os ativos de negócio sobreviventes com marcador válido e ao menos uma criação pela equipe), `LOST_ERP` (ERP criptografado), `TIMEOUT` (1.200.000ms sem resultado prévio) — reavaliado após toda mutação e evento temporal.
- [X] T028 Implementar scheduler de processo único em `apps/api/src/engine/scheduler.ts`: varredura de `scheduled_events` pendentes a cada ~200ms, avanço de deadlines também ao processar comandos, âncora monotônica com checkpoint a cada segundo e em toda transação de mutação.
- [X] T029 Implementar resolução de precedência temporal em `apps/api/src/engine/time-authority.ts`: evento com deadline `<= agora` vence o comando recebido no mesmo instante; timeout global antes de ações de jogador; deadline de criptografia antes de comando recebido no mesmo instante.

### Comando idempotente e transporte

- [X] T030 Implementar validação e persistência de `command_receipts` (idempotência por `commandId` + hash de payload) em `apps/api/src/modules/matches/command-idempotency.ts`, incluindo rejeição de reuso de `commandId` com corpo diferente.
- [X] T031 Implementar publicação de `domain_events` dentro da mesma transação do comando/pontuação, com broadcast via WebSocket somente após commit, em `apps/api/src/modules/realtime/event-publisher.ts`.
- [X] T032 Implementar canal WebSocket autenticado (`GET /ws`) com revalidação de vínculo run/match a cada inscrição de canal em `apps/api/src/modules/realtime/ws-gateway.ts`.
- [X] T033 Implementar endpoint de snapshot com replay de eventos retidos (`GET /runs/:runId/snapshot`) em `apps/api/src/modules/realtime/snapshot-service.ts`, conforme `contracts/realtime-events.md`.

### Frontend (fundação)

- [X] T034 [P] Configurar cliente HTTP/WebSocket tipado em `apps/web/src/services/api-client.ts`, consumindo os tipos de `packages/contracts`.
- [X] T035 [P] Implementar shell de aplicação (roteamento entre lobby, mapa, admin) e tokens de design base (cores da seção 13.1 do documento fonte) em `apps/web/src/design/tokens.css` e `apps/web/src/app/AppShell.tsx`.

**Checkpoint**: Fundação pronta — autenticação, motor puro, persistência, transporte idempotente e shell de frontend funcionam de forma isolada e testável. As user stories podem começar.

---

## Phase 3: User Story 1 - Rodada jogável completa: conter, vencer ou perder (Priority: P1) 🎯 MVP

**Goal**: Facilitador cria sessão com 2+ equipes; jogadores contêm alertas de criptografia (firewall ou NIC) dentro de 10s; condições terminais (vitória por proteção, derrota por ERP, timeout) funcionam corretamente; pontuação idempotente e sincronizada em tempo real entre os clientes da equipe.

**Independent Test**: Duas equipes de dois jogadores cada iniciam uma sessão; um alerta expira sem ação (host perdido); outro é contido por firewall e outro por NIC; os ativos restantes recebem o arquivo de proteção; a equipe recebe a vitória, os pontos corretos, e a outra equipe continua jogando de forma independente (ver Cenários 1–5 e 7 de `quickstart.md`).

### Tests for User Story 1

- [X] T036 [P] [US1] Teste de unidade do motor com relógio falso para transições de ativo (`NORMAL→ALERT→ISOLATED_FW`, `NORMAL→ALERT→NIC_DISABLED`, `NORMAL→ALERT→ENCRYPTED`) em `tests/unit/engine/asset-transitions.test.ts`.
- [X] T037 [P] [US1] Teste de unidade do motor para a condição de alerta final do ERP (dispara somente quando os 9 PCs não-paciente-zero estão `ENCRYPTED`; não dispara se ao menos um foi isolado/protegido) em `tests/unit/engine/erp-condition.test.ts`.
- [X] T038 [P] [US1] Teste de unidade do motor para vitória por proteção (todos os ativos de negócio sobreviventes com marcador válido, TI excluído, ao menos uma criação pela equipe) em `tests/unit/engine/protection-win.test.ts`.
- [X] T039 [P] [US1] Teste de unidade do motor para timeout aos 1.200.000ms preservando pontuação sem convertê-la em vitória/derrota em `tests/unit/engine/timeout.test.ts`.
- [X] T040 [P] [US1] Teste de unidade para precedência temporal (comando exatamente no deadline perde para a criptografia; timeout global antes de ação de jogador) em `tests/unit/engine/time-precedence.test.ts`.
- [X] T041 [P] [US1] Teste de integração de idempotência de comando (retry do mesmo `commandId`/payload retorna o recibo original sem novo efeito, mesmo após encerramento da rodada) em `tests/integration/commands/idempotency.test.ts`.
- [X] T042 [P] [US1] Teste de integração de concorrência (duas ações simultâneas no mesmo ativo; apenas a primeira confirmada vale) em `tests/integration/commands/concurrency.test.ts`.
- [X] T043 [P] [US1] Teste de integração de isolamento entre equipes e rodadas (nenhuma consulta cruza `run_id` diferente) em `tests/integration/authorization/run-isolation.test.ts`.
- [X] T044 [P] [US1] Teste E2E Playwright com dois contextos de navegador na mesma equipe e um em equipe diferente, cobrindo início de sessão, contenção por firewall, contenção por NIC, perda de um host, vitória por proteção e continuidade independente da outra equipe (Cenários 1–5, 7 de `quickstart.md`) em `tests/e2e/round-lifecycle.spec.ts`.

### Implementation for User Story 1

- [X] T045 [P] [US1] Implementar módulo `teams`: CRUD de equipes e alocação de membros em `apps/api/src/modules/teams/teams-service.ts`, respeitando "uma equipe por sessão" (FR-006).
- [X] T046 [P] [US1] Implementar módulo `matches` (ciclo de vida): criação de sessão, transições `DRAFT→LOBBY→RUNNING↔PAUSED→FINISHED/CANCELLED` em `apps/api/src/modules/matches/match-lifecycle.ts`, bloqueando início com menos de duas equipes elegíveis (FR-008).
- [X] T047 [US1] Implementar início atômico de sessão (fixação de composição via `match_participants`, geração de cenário privado por equipe, definição do relógio, snapshot inicial) em `apps/api/src/modules/matches/match-start.ts` (depende de T045, T046, T024).
- [X] T048 [P] [US1] Implementar geração de cenário privado (sorteio de paciente zero entre os 10 PCs, sorteio de vetor, seed privada, ordem embaralhada dos 9 PCs vulneráveis) em `apps/api/src/scenarios/scenario-generator.ts` (usa T026).
- [X] T049 [P] [US1] Implementar inicialização dos 13 ativos por rodada (hostname, IP simulado, usuário fictício conforme a tabela da seção 5 do documento fonte; paciente zero com marcador de proteção pré-existente) em `apps/api/src/modules/workstations/asset-initializer.ts`.
- [X] T050 [US1] Implementar handler de comando `FIREWALL_BLOCK` (rejeita host saudável, criptografado, de outra equipe ou terminal de TI; concede 10 pontos uma vez por ativo) em `apps/api/src/modules/firewall/firewall-block-handler.ts` (depende de T024, T030).
- [X] T051 [US1] Implementar handler de comando `DISABLE_NIC` (concede 5 pontos uma vez por ativo, alternativa não cumulativa ao firewall) em `apps/api/src/modules/workstations/disable-nic-handler.ts` (depende de T024, T030).
- [X] T052 [US1] Implementar handler de comando `CREATE_FILE` com validação de nome (case-insensitive, sem extensão, sem espaços nas extremidades, sem ponto final, sem separadores de caminho/`..`/caracteres de controle, máx. 64 caracteres, máx. 50 arquivos por ativo, idempotente por nome normalizado) em `apps/api/src/modules/workstations/create-file-handler.ts` (depende de T024, T030).
- [X] T053 [US1] Implementar recomputação de condições terminais após cada mutação/evento temporal (aciona `WON_PROTECTION`, `LOST_ERP`, `TIMEOUT`) e congelamento de pontuação/eventos futuros ao atingir uma delas em `apps/api/src/modules/matches/terminal-resolver.ts` (depende de T027, T028).
- [X] T054 [US1] Implementar projeção de pontuação (`score_events` → `match_teams.score`) com chaves de deduplicação (`run:asset:containment`, `run:protection-win`) em `apps/api/src/modules/matches/scoring-projection.ts` (depende de T016).
- [X] T055 [US1] Implementar recuperação pós-falha (restaurar sessão como pausada no último tempo de jogo persistido consistente, sem descontar indisponibilidade do prazo de 10s) em `apps/api/src/modules/matches/recovery-service.ts` (depende de T028, T017).
- [X] T056 [US1] Implementar rotas HTTP `POST /matches`, `GET /matches`, `GET /matches/:id`, `POST /matches/:id/ready`, `POST /matches/:id/start`, `POST /matches/:id/pause`, `POST /matches/:id/resume`, `POST /matches/:id/cancel` em `apps/api/src/modules/matches/match-routes.ts` (depende de T046, T047).
- [X] T057 [US1] Implementar rotas HTTP `GET /runs/:runId/snapshot`, `GET /runs/:runId/assets/:assetId`, `GET /runs/:runId/assets/:assetId/files`, `POST /runs/:runId/commands` em `apps/api/src/modules/workstations/run-routes.ts` (depende de T050, T051, T052, T033).
- [X] T058 [P] [US1] Implementar UI do mapa do escritório com os 13 ativos clicáveis, popover de inspeção (hostname, IP, usuário fictício, situação) em `apps/web/src/features/map/OfficeMap.tsx` (FR-016, FR-018).
- [X] T059 [P] [US1] Implementar UI de desktop de ativo (barra de identidade, atalhos "Placa de rede"/"Arquivos"/"Criar arquivo", faixa "Console local — rede isolada" quando aplicável) em `apps/web/src/features/workstation/DesktopWindow.tsx`.
- [X] T060 [P] [US1] Implementar UI da tela de resgate para ativo criptografado (somente botão fechar, sem ações internas) em `apps/web/src/features/workstation/RansomScreen.tsx`.
- [X] T061 [P] [US1] Implementar UI do console de firewall (formulário "Nova regra": alvo, ação fixa `BLOCK`, direção fixa, botão "Criar e ativar regra", tabela de regras ativas) em `apps/web/src/features/firewall/FirewallConsole.tsx`.
- [X] T062 [P] [US1] Implementar UI de placa de rede (adaptador fictício, botão "Desativar placa" habilitado somente em `ALERT`) em `apps/web/src/features/workstation/NetworkAdapterPanel.tsx`.
- [X] T063 [P] [US1] Implementar UI de criação de arquivo virtual (campo de nome, caminho somente leitura `C:\`, feedback "Arquivo criado" sem indicar se é a solução) em `apps/web/src/features/workstation/CreateFileForm.tsx`.
- [X] T064 [US1] Implementar HUD persistente (equipe, tempo restante, pontos, colegas conectados, alertas, quantidades salvas/perdidas) sincronizado via `CLOCK_SYNC`/`SCORE_CHANGED`/`PRESENCE_CHANGED` em `apps/web/src/features/hud/GameHud.tsx` (depende de T034).
- [X] T065 [US1] Implementar cliente de reconexão (snapshot + replay de eventos, estado "Reconectando", deduplicação por `eventId`/`sequence`) em `apps/web/src/services/realtime-client.ts` (depende de T033, T034).
- [X] T066 [US1] Implementar tela de leaderboard em tempo real (nome, pontos, estado geral, sem gabarito) em `apps/web/src/features/results/Leaderboard.tsx` (depende de T054).

**Checkpoint**: User Story 1 completa e testável de forma independente — uma sessão pode ser criada, jogada e concluída de ponta a ponta.

---

## Phase 4: User Story 2 - Investigação no SIEM e diagnóstico do incidente (Priority: P2)

**Goal**: Jogadores filtram/correlacionam eventos sintéticos do SIEM, selecionam evidências e enviam um diagnóstico (paciente zero + vetor) para bônus de pontuação, com proteção contra tentativa por força bruta.

**Independent Test**: Abrir o SIEM de uma rodada em andamento, aplicar filtros, selecionar evidências de duas fontes diferentes, enviar diagnóstico correto e confirmar pontuação; enviar diagnóstico incorreto e confirmar cooldown/limite de tentativas (Cenário 6 de `quickstart.md`).

### Tests for User Story 2

- [X] T067 [P] [US2] Teste de unidade da geração de cadeia causal por vetor (phishing/pendrive/software pirata), garantindo pistas essenciais presentes e cadeia única sem segunda intrusão plausível, em `tests/unit/scenarios/causal-chain.test.ts`.
- [X] T068 [P] [US2] Teste de integração do formulário de diagnóstico: acerto concede 500 pontos uma vez; erro aplica cooldown de 60s e limite de 3 tentativas sem revelar campo errado, em `tests/integration/investigation/diagnosis.test.ts`.
- [X] T069 [P] [US2] Teste E2E Playwright cobrindo filtragem no SIEM, seleção de evidências e envio de diagnóstico correto e incorreto (Cenário 6 de `quickstart.md`) em `tests/e2e/siem-investigation.spec.ts`.

### Implementation for User Story 2

- [X] T070 [US2] Implementar gerador de eventos sintéticos do SIEM (250–400 eventos por rodada, ruído equilibrado nos três canais, cadeia causal obrigatória: ação inicial → execução de artefato → distribuição → consulta ao marcador → ausência de alteração de documentos no paciente zero → ausência do marcador nos demais hosts) em `apps/api/src/scenarios/siem-log-generator.ts` (depende de T048).
- [X] T071 [US2] Implementar as três famílias de cenário (phishing, pendrive, software pirata) com cadeia decisiva única e eventos benignos dos três canais em `apps/api/src/scenarios/vector-templates.ts` (depende de T070).
- [X] T072 [US2] Implementar rota `GET /runs/:runId/logs` com filtros (intervalo, host, usuário, IP, fonte, categoria, texto), busca textual parametrizada (sem SQL livre), ordenação temporal e paginação de 50 linhas em `apps/api/src/modules/siem/siem-routes.ts` (depende de T015).
- [X] T073 [US2] Implementar `investigation_drafts` compartilhado com debounce e revisão própria (`SAVE_INVESTIGATION_DRAFT`) em `apps/api/src/modules/investigation/draft-service.ts`.
- [X] T074 [US2] Implementar handler `SUBMIT_DIAGNOSIS`: validação de paciente zero + vetor contra o gabarito privado, verificação de pertencimento das evidências à rodada, cooldown de 60s entre erros, limite de 3 tentativas por equipe, concessão de 500 pontos uma única vez em `apps/api/src/modules/investigation/diagnosis-handler.ts` (depende de T024, T030).
- [X] T075 [P] [US2] Implementar UI do console de SIEM (tabela paginada, filtros, painel de detalhes, seleção de evidências por ID) em `apps/web/src/features/siem/SiemConsole.tsx`.
- [X] T076 [P] [US2] Implementar UI do formulário de diagnóstico (paciente zero, vetor, usuário fictício, evidências vinculadas, justificativa até 1.000 caracteres, feedback genérico de erro) em `apps/web/src/features/investigation/DiagnosisForm.tsx`.

**Checkpoint**: User Stories 1 e 2 funcionam de forma independente e combinada (bônus de diagnóstico + vitória por proteção somam corretamente).

---

## Phase 5: User Story 3 - Cadastro e administração controlados (Priority: P3)

**Goal**: Administrador cadastra usuários/equipes sem autorregistro público; facilitador cria/gerencia sessões; papéis e permissões aplicados corretamente.

**Independent Test**: Administrador cria usuários e equipes, aloca membros; facilitador cria sessão vinculando essas equipes; sistema bloqueia início com menos de duas equipes elegíveis e permite assim que a condição mínima é satisfeita — sem depender das mecânicas de jogo estarem prontas.

### Tests for User Story 3

- [X] T077 [P] [US3] Teste de integração de cadastro (login normalizado sem diferenciação de maiúsculas/espaços, impedimento de exclusão física que rompa histórico) em `tests/integration/identity/user-registration.test.ts`.
- [X] T078 [P] [US3] Teste de integração de permissões por papel (Administrador/Facilitador/Jogador) validando acesso negado fora do escopo em `tests/integration/authorization/role-permissions.test.ts`.
- [X] T079 [P] [US3] Teste E2E Playwright do fluxo administrativo completo (cadastro de usuários/equipes, criação de sessão, bloqueio de início com uma equipe, início com duas) em `tests/e2e/admin-session-setup.spec.ts`.

### Implementation for User Story 3

- [X] T080 [P] [US3] Implementar rotas `GET/POST /admin/users`, `PATCH /admin/users/:id`, `POST /admin/users/:id/reset-password` (emissão de senha temporária com troca obrigatória) em `apps/api/src/modules/identity/admin-user-routes.ts` (depende de T019, T021).
- [X] T081 [P] [US3] Implementar rotas `GET/POST /admin/teams`, `PATCH /admin/teams/:id` em `apps/api/src/modules/teams/admin-team-routes.ts` (depende de T045, T021).
- [X] T082 [US3] Implementar desativação/anonimização de usuário e equipe (impedir exclusão física que rompa resultados históricos) em `apps/api/src/modules/identity/deactivation-service.ts` (depende de T080, T081).
- [X] T083 [US3] Implementar rota `GET /admin/matches/:id/monitor` (acompanhamento privado do facilitador) em `apps/api/src/modules/matches/facilitator-monitor-routes.ts` (depende de T046).
- [X] T084 [US3] (JA CONCLUIDA NA FASE 2 — `auth-routes.ts` implementa as quatro rotas; nesta fase apenas as rotas `/admin/*` foram extraidas para modulos separados) Implementar rotas `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, `POST /auth/change-password` em `apps/api/src/modules/identity/auth-routes.ts` (depende de T019, T020, T022, T023).
- [X] T085 [P] [US3] Implementar UI de administração de usuários e equipes (listagem, criação, edição, desativação, emissão de senha temporária) em `apps/web/src/features/admin/UserAdminPanel.tsx` e `apps/web/src/features/admin/TeamAdminPanel.tsx`.
- [X] T086 [P] [US3] Implementar UI de criação/gestão de sessão pelo facilitador (vincular equipes, ver lobby, iniciar, pausar, retomar, cancelar) em `apps/web/src/features/admin/MatchManagementPanel.tsx`.
- [X] T087 [P] [US3] Implementar UI de lobby (lista de integrantes, estado de conexão, botão "Li as regras e estou pronto") em `apps/web/src/features/lobby/LobbyScreen.tsx`.

**Checkpoint**: User Stories 1, 2 e 3 funcionam de forma independente; o ciclo administrativo completo de uma sessão está coberto.

---

## Phase 6: User Story 4 - Resultados, ranking e debriefing (Priority: P4)

**Goal**: Classificação final por pontos com desempate definido; leaderboard sem vazamento de gabarito durante a sessão; debriefing completo e histórico após encerramento global.

**Independent Test**: Com um conjunto de rodadas já finalizadas (dados de teste), abrir o leaderboard durante uma sessão parcialmente concluída e confirmar ausência de vazamento; finalizar todas as equipes e confirmar classificação final e debriefing corretos.

### Tests for User Story 4

- [X] T088 [P] [US4] Teste de unidade de critérios de desempate (menor quantidade de ativos criptografados, depois menor tempo de conclusão apenas entre vencedoras por proteção, posição compartilhada em empate persistente) em `tests/unit/results/tiebreak.test.ts`.
- [X] T089 [P] [US4] Teste de integração garantindo que o gabarito de uma equipe finalizada não é exposto antes do encerramento global da sessão em `tests/integration/results/no-leak-before-global-end.test.ts`.
- [X] T090 [P] [US4] Teste E2E Playwright do fluxo de resultados (leaderboard durante a sessão, resultados/debriefing após encerramento global) em `tests/e2e/results-debriefing.spec.ts`.

### Implementation for User Story 4

- [X] T091 [US4] Implementar cálculo de classificação final com critérios de desempate (pontuação → ativos criptografados → tempo de conclusão entre vencedoras por proteção → posição compartilhada) em `apps/api/src/modules/results/ranking-service.ts` (depende de T054).
- [X] T092 [US4] Implementar bloqueio de publicação de resultados/gabarito até que todas as equipes da sessão atinjam resultado terminal ou o tempo comum expire em `apps/api/src/modules/results/results-gate.ts` (depende de T053).
- [X] T093 [US4] Implementar rota `GET /matches/:id/results` (resultado final e dados de debriefing: vetor, paciente zero, pistas, arquivos criados, contenções, máquinas perdidas, composição da pontuação) em `apps/api/src/modules/results/results-routes.ts` (depende de T091, T092).
- [X] T094 [US4] Implementar histórico por equipe/sessão (melhores pontuações, versão de cenário, parâmetros de dificuldade, sem somar rodadas distintas) em `apps/api/src/modules/results/history-service.ts`.
- [X] T095 [P] [US4] Implementar UI de tela de resultados finais e debriefing (linha do tempo por equipe) em `apps/web/src/features/results/DebriefingScreen.tsx` (depende de T093).
- [X] T096 [P] [US4] Implementar UI de histórico de sessões/equipes em `apps/web/src/features/results/HistoryPanel.tsx` (depende de T094).

**Checkpoint**: User Stories 1–4 funcionam de forma independente; o ciclo pedagógico completo (jogar → investigar → administrar → revisar) está coberto.

---

## Phase 7: User Story 5 - Modal de regras, acessibilidade e experiência retrô (Priority: P5)

**Goal**: Modal obrigatório de regras sem revelar solução; navegação completa por teclado; redução de movimento; sons com feedback visual equivalente; responsividade desktop/tablet/celular.

**Independent Test**: Abrir o lobby de uma sessão de teste, verificar que o modal aparece automaticamente e bloqueia o início do cronômetro até confirmação; navegar todo o fluxo do jogo apenas com teclado; ativar redução de movimento e confirmar substituição de animações pulsantes por contorno fixo.

### Tests for User Story 5

- [X] T097 [P] [US5] Teste E2E Playwright de navegação exclusiva por teclado cobrindo inspecionar ativo, abrir desktop, criar arquivo, acessar firewall/SIEM, enviar diagnóstico e reabrir ajuda em `tests/e2e/keyboard-navigation.spec.ts`.
- [X] T098 [P] [US5] Teste E2E Playwright confirmando que o modal inicial nunca expõe o nome do marcador de proteção, a identidade do paciente zero ou o vetor sorteado em `tests/e2e/rules-modal-no-leak.spec.ts`.

### Implementation for User Story 5

- [X] T099 [P] [US5] Implementar modal obrigatório de regras (texto da seção 9 do documento fonte, selo "EXERCÍCIO SIMULADO", checkbox de leitura, botão "Li as regras e estou pronto", opção "Ativar sons", ajuste de volume, "Reduzir animações", foco inicial no título) em `apps/web/src/features/lobby/RulesModal.tsx` (depende de T087).
- [X] T100 [US5] Implementar controle de ajuda para reabrir as regras durante o jogo sem pausar o cronômetro em `apps/web/src/features/hud/HelpButton.tsx` (depende de T099, T064).
- [X] T101 [US5] Implementar navegação por teclado completa (foco visível, retorno de foco ao fechar modais, `aria-live` para alertas importantes) nos componentes de `apps/web/src/features/{map,workstation,firewall,siem,investigation}` (ajustes cross-cutting, depende de T058–T063, T075, T076).
- [X] T102 [P] [US5] Implementar modo de redução de movimento (contorno fixo substitui pulsação) em `apps/web/src/design/motion-preferences.ts`.
- [X] T103 [P] [US5] Implementar sistema de som (efeitos da seção 13.4 do documento fonte, ativação apenas após gesto do usuário, deduplicação por ID de evento, volume/silêncio persistente por usuário/dispositivo) em `apps/web/src/design/sound-system.ts`.
- [X] T104 [P] [US5] Implementar layout responsivo (alternância mapa/painel em tela cheia no celular, zoom/arraste do mapa, alvos de toque 44×44px) validado nas resoluções de referência 1366×768 e 390×844 em `apps/web/src/app/ResponsiveLayout.tsx`.

**Checkpoint**: Todas as 5 user stories funcionam de forma independente e integrada — experiência completa do MVP.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Melhorias que afetam múltiplas user stories.

- [X] T105 [P] Implementar módulo `audit` (trilha administrativa real: pausa, cancelamento, criação de conta, reset de senha) em `apps/api/src/modules/audit/audit-log.ts`, garantindo que nunca contenha senhas ou tokens.
- [X] T106 [P] Implementar CSP compatível com assets locais e sanitização de saída (escape de HTML em logs, arquivos, justificativas) em `apps/api/src/modules/security/csp-sanitization.ts`.
- [X] T107 [P] Implementar backup/restore consistente do SQLite (mecanismo nativo ou parada controlada, nunca copiar apenas o arquivo principal com WAL ativo) e documentar teste de restauração em `docs/operations/backup-restore.md`.
- [X] T108 [P] Implementar health check técnico que não expõe estado de equipes em `apps/api/src/modules/operations/health-check.ts`.
- [X] T109 [P] Escrever documentação de arquitetura e decisões em `docs/architecture.md`, incluindo os riscos técnicos identificados em `research.md`.
- [X] T110 Executar teste de carga (60 conexões simultâneas, 10 equipes) medindo latência de ação/propagação, escrita e jitter de deadline; registrar resultados em `docs/operations/load-test-report.md`.
- [X] T111 Executar a validação completa de `quickstart.md` (todos os 9 cenários) como checklist final de aceitação manual antes do release do MVP.
- [X] T112 [P] Revisar todas as respostas de API/eventos de socket/bundle do frontend em busca de vazamento de campo privado, fila futura de eventos ou dado de outra equipe (equivalente ao critério AC-32 do documento fonte) em `tests/integration/security/no-secret-leak-audit.test.ts`.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: sem dependências — pode começar imediatamente.
- **Foundational (Phase 2)**: depende da conclusão do Setup — BLOQUEIA todas as user stories.
- **User Stories (Phase 3–7)**: todas dependem da conclusão da Fase Foundational.
  - US1 (P1) é o MVP e não depende de nenhuma outra user story.
  - US2 (P2) depende de T048 (geração de cenário, da Fase 2/US1) mas é testável de forma independente do restante de US1.
  - US3 (P3) é administrativamente independente das mecânicas de jogo; pode ser desenvolvida em paralelo a US1/US2 usando dados de teste.
  - US4 (P4) depende de dados gerados por US1 (pontuação) e US2 (diagnóstico) existirem, mas sua implementação (cálculo de ranking, telas de resultado) é isolada.
  - US5 (P5) é a camada mais desacoplada — pode ser refinada iterativamente sobre qualquer uma das demais já funcionando.
- **Polish (Phase 8)**: depende de todas as user stories desejadas estarem completas.

### Within Each User Story

- Testes (quando incluídos) devem ser escritos e falhar antes da implementação.
- Modelos/handlers do motor antes de rotas HTTP.
- Rotas HTTP antes de integração de UI.
- Story completa e verificada no Checkpoint antes de prosseguir à próxima prioridade.

### Parallel Opportunities

- Todas as tarefas [P] da Fase 1 podem rodar em paralelo.
- Dentro da Fase 2: contratos compartilhados (T008–T011), migrations (T012–T016) e fundação de frontend (T034–T035) podem progredir em paralelo; o motor (T024–T029) depende dos tipos de T008–T010.
- Após a Fase 2, US1, US3 podem iniciar em paralelo por equipes diferentes; US2 pode iniciar em paralelo assim que T048 (dentro de US1) estiver pronto; US4 pode iniciar sua camada de cálculo assim que T054 (US1) e a estrutura de T074 (US2) existirem; US5 pode ser desenvolvida incrementalmente sobre qualquer story já funcional.
- Todos os testes de uma mesma user story marcados [P] podem rodar em paralelo entre si.

---

## Parallel Example: User Story 1

```bash
# Testes de unidade do motor em paralelo:
Task: "Teste de unidade do motor com relógio falso para transições de ativo em tests/unit/engine/asset-transitions.test.ts"
Task: "Teste de unidade do motor para condição de alerta final do ERP em tests/unit/engine/erp-condition.test.ts"
Task: "Teste de unidade do motor para vitória por proteção em tests/unit/engine/protection-win.test.ts"
Task: "Teste de unidade do motor para timeout em tests/unit/engine/timeout.test.ts"

# Módulos de backend independentes em paralelo:
Task: "Implementar módulo teams em apps/api/src/modules/teams/teams-service.ts"
Task: "Implementar módulo matches (ciclo de vida) em apps/api/src/modules/matches/match-lifecycle.ts"
Task: "Implementar geração de cenário privado em apps/api/src/scenarios/scenario-generator.ts"

# Componentes de UI independentes em paralelo:
Task: "Implementar UI do mapa do escritório em apps/web/src/features/map/OfficeMap.tsx"
Task: "Implementar UI do console de firewall em apps/web/src/features/firewall/FirewallConsole.tsx"
Task: "Implementar UI de criação de arquivo virtual em apps/web/src/features/workstation/CreateFileForm.tsx"
```

---

## Implementation Strategy

### MVP First (User Story 1 apenas)

1. Completar Fase 1: Setup.
2. Completar Fase 2: Foundational (CRÍTICO — bloqueia todas as stories).
3. Completar Fase 3: User Story 1.
4. **PARAR e VALIDAR**: rodar os Cenários 1–5 e 7 de `quickstart.md` de forma independente.
5. Demonstrar/avaliar antes de prosseguir.

### Incremental Delivery

1. Setup + Foundational → fundação pronta.
2. US1 → testar independentemente → MVP jogável.
3. US2 → testar independentemente → investigação/diagnóstico agregados.
4. US3 → testar independentemente → operação administrativa completa.
5. US4 → testar independentemente → fechamento pedagógico (resultados/debriefing).
6. US5 → testar independentemente → qualidade de experiência e acessibilidade.
7. Polish → segurança, backup, carga, documentação, validação final de `quickstart.md`.

### Parallel Team Strategy

Com múltiplos desenvolvedores, conforme a divisão de trabalho da seção 19.2 do documento fonte:

1. Equipe completa Setup + Foundational em conjunto.
2. Após a Fundação pronta:
   - Backend/motor: US1 (núcleo do motor e rotas de jogo).
   - Cenários/SIEM: US2 (geração de logs, diagnóstico).
   - Líder técnico/identidade: US3 (administração).
   - Frontend: integra visualmente conforme US1/US2/US3 avançam.
   - Design separado: assets e componentes de US5, sem alterar motor ou pontos (conforme a fronteira de responsabilidade do documento fonte).
3. QA/segurança valida testes de deadline/concorrência, isolamento entre equipes e vazamento de gabarito continuamente, culminando na Fase 8.

---

## Notes

- [P] = arquivos diferentes, sem dependência entre si.
- [US1]–[US5] mapeiam cada tarefa à user story correspondente de `spec.md`, para rastreabilidade.
- Nenhum segredo de cenário (`PrivateScenario`, gabarito) deve ser importável por `apps/web` ou por `packages/contracts` — validar isso continuamente, não apenas na Fase 8.
- Commitar após cada tarefa ou grupo lógico de tarefas.
- Parar em qualquer Checkpoint para validar a story de forma independente antes de prosseguir.
- Evitar: tarefas vagas, conflitos de mesmo arquivo entre tarefas [P], dependências entre stories que quebrem a independência de teste.
