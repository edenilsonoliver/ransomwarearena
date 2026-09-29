# Decisoes de implementacao — Fases 1 a 3 (T001–T066)

Complementa `specs/001-acme-ransomware-arena/research.md` com as decisoes tomadas
durante a implementacao das Fases 1 (Setup), 2 (Foundational) e 3 (User Story 1).
Escopo entregue: T001–T066. T067 em diante (SIEM/diagnostico, administracao
completa, resultados/debriefing, acessibilidade/sons) ficou fora desta iteracao.

## Guardrails verificados (nao apenas declarados)

| Guardrail | Como foi verificado |
|---|---|
| Motor puro, sem Fastify/socket/`Date.now()` | `grep` em `apps/api/src/engine/*` (exceto `scheduler.ts`, que e o adaptador de tempo por design); 49 testes de unidade com relogio falso |
| Nenhum segredo de cenario cruza a fronteira | `tests/integration/authorization/run-isolation.test.ts` varre snapshots e `domain_events` contra `FORBIDDEN_PLAYER_FIELDS`; `grep -ric rafua/patientZero/truth_json` no bundle de producao de `apps/web` retorna 0 |
| Idempotencia por `commandId` | `tests/integration/commands/idempotency.test.ts` (retry identico, conflito 409, retry pos-encerramento) |
| Commit-then-publish | `EventPublisher.publishCommitted` e chamado somente fora da transacao, em `CommandDispatcher`/`MatchStartService` |
| SQLite WAL + FK + transacoes curtas | `tests/integration/db/migrations.test.ts` checa `PRAGMA journal_mode=wal` e `foreign_keys=1` |
| Argon2id, nunca texto claro | `password.ts`; `disableRequestLogging: true` no Fastify impede corpo de requisicao no log |
| Sessao opaca em cookie HttpOnly | `session-service.ts` (apenas SHA-256 do token e persistido); nenhum uso de `localStorage` no frontend |

## Desvios de ambiente (nao de arquitetura)

1. **Driver SQLite com fallback.** `better-sqlite3` e a escolha de `research.md` e
   permanece a dependencia do `Dockerfile`, mas nao possui binario pre-compilado
   para Node 24 no Windows e a maquina de desenvolvimento nao tem toolchain MSVC.
   `apps/api/src/db/driver.ts` tenta `better-sqlite3` e cai para o `node:sqlite`
   embutido, que e o mesmo engine SQLite com a mesma API sincrona. O codigo de
   aplicacao e identico nos dois casos. `better-sqlite3` e `@node-rs/argon2`
   foram movidos para `optionalDependencies` para nao bloquear a instalacao.
2. **Hash de senha com fallback.** Mesmo motivo: sem o binario do
   `@node-rs/argon2`, `password.ts` usa scrypt do `node:crypto` (memory-hard e
   aprovado pela OWASP). O prefixo do hash registra o algoritmo, permitindo
   rehash transparente ao migrar de ambiente. Em Docker o Argon2id e usado.
3. **`vite.config.ts` fora do typecheck de `apps/web`.** O Vitest da raiz traz
   Vite 5 e `apps/web` usa Vite 6; as duas copias de tipos conflitam apenas no
   `defineConfig`. O codigo da aplicacao e checado integralmente e o `vite build`
   resolve o Vite local correto.
4. **`packages/contracts` publica `dist`.** O `exports` aponta para o build,
   porque o Node em producao nao resolve `.js` dentro de `src/*.ts`. Vitest e
   Vite continuam resolvendo o pacote pelo alias para `src/index.ts`.

## Decisoes de design tomadas na ausencia de especificacao explicita

- **404 em vez de 403 para recurso de outra equipe.** `authorizeRun` devolve
  `NOT_FOUND` quando um jogador pede uma run que nao e a sua, para nao confirmar
  a existencia do recurso (decisao conservadora alinhada a FR-069/FR-070).
- **Autorizacao antes da validacao de schema.** As rotas de mutacao usam
  `preValidation`; sem isso um usuario sem permissao recebia `400` (entrada
  invalida) em vez de `403`, revelando que o corpo tinha sido inspecionado.
- **`protected: boolean` no `PublicAsset`.** O snapshot informa que um ativo esta
  protegido, mas nunca QUAL arquivo cumpre esse papel — o jogador ja pode deduzir
  a protecao pela supressao do ataque, e o nome do marcador continua secreto
  (FR-040).
- **Evento de alerta suprimido nao gera `ASSET_ALERT_STARTED`.** Um ativo ja
  protegido tem a execucao suprimida silenciosamente; publicar um evento de
  "ataque suprimido" revelaria que aquele host tem o marcador.
- **Lock de instancia rejeita tambem o proprio PID.** Um unico processo nao pode
  abrir dois schedulers autoritativos.
- **Timeout exige ativo sobrevivente sem marcador.** Consequencia das regras, nao
  uma decisao: com inacao total a rodada termina em `LOST_ERP` (~735s) e, se
  todos os sobreviventes tiverem o marcador, em `WON_PROTECTION`. O caminho de
  `TIMEOUT` so ocorre com ao menos um ativo de negocio vivo e desprotegido — isso
  esta documentado nas fixtures de `tests/unit/engine/timeout.test.ts`.

## Cobertura de `quickstart.md`

| Cenario | Status |
|---|---|
| 1 — criar sessao e iniciar rodada | Automatizado (`tests/integration/http/routes.test.ts`) |
| 2 — conter por firewall | Automatizado (`tests/integration/quickstart/scenarios.test.ts`) |
| 3 — perder ativo por inacao | Automatizado (idem) |
| 4 — vitoria por protecao | Automatizado (idem) |
| 5 — derrota por ERP | Automatizado (idem) |
| 6 — investigacao/diagnostico | Fora do escopo (User Story 2, T067+) |
| 7 — concorrencia na mesma equipe | Automatizado (`tests/integration/commands/concurrency.test.ts`) |
| 8 — reconexao | Cliente implementado (`realtime-client.ts`); E2E depende de servidor ativo |
| 9 — recuperacao pos-falha | `RecoveryService` implementado e chamado no boot; sem teste automatizado de kill -9 |

## Como executar

```bash
npm install                       # binarios nativos sao opcionais
npx tsc -p packages/contracts/tsconfig.json   # build dos contratos (necessario antes do server compilado)
npm test                          # 84 testes de unidade e integracao
npm run dev:api                   # API em http://localhost:3000
npm run dev:web                   # SPA em http://localhost:5173 (proxy para a API)
```

O E2E (`npm run test:e2e`) exige servidor ativo e contas semeadas; sem isso a
suite se auto-marca como skipped em vez de falhar.

---

# Fase 5 (User Story 3) — decisoes

## Bootstrap do primeiro administrador (decisao nova)

`FR-002` proibe autocadastro publico e todas as rotas `/admin/*` exigem sessao
ADMIN — em um banco vazio ninguem consegue entrar. Os documentos de design nao
definem como nasce a primeira conta. Opcao adotada (a mais conservadora):

- `apps/api/src/modules/identity/bootstrap-admin.ts`, chamado no boot do
  servidor. **Nao existe rota HTTP de bootstrap.**
- Roda **somente** quando `users` esta vazia; a partir da segunda conta, a
  criacao e exclusivamente por `POST /admin/users`.
- Login por `ACME_BOOTSTRAP_LOGIN` (padrao `admin`); senha por
  `ACME_BOOTSTRAP_PASSWORD` ou, se ausente, sorteada e impressa **uma unica
  vez** no log de inicializacao (nunca persistida em claro).
- `must_change_password = 1`: a senha de bootstrap so serve para o primeiro
  acesso; a SPA redireciona para a tela de troca obrigatoria.

```bash
ACME_BOOTSTRAP_PASSWORD=senha-de-bootstrap-123 node apps/api/dist/server.js
```

## Outras decisoes da Fase 5

| Tema | Decisao |
|---|---|
| T084 | Ja concluida na Fase 2. As quatro rotas `/auth/*` existiam completas; nesta fase apenas as rotas `/admin/*` minimas foram **extraidas** de `auth-routes.ts` para `admin-user-routes.ts` / `admin-team-routes.ts`, como exige `rest-api.md` ("rotas /admin/* fisicamente separadas das rotas de jogo"). |
| Exclusao fisica | Permitida **so** para cadastro sem historico (erro de digitacao recem-criado). Com historico: 409 `HISTORY_PRESERVED`, com desativacao/anonimizacao como alternativa (FR-003). |
| Anonimizacao | Pseudonimo derivado do id (`anon-...`), senha substituida por hash aleatorio descartado, conta desativada. O `user_id` e o `team_name_snapshot` de `match_teams` **nao** mudam: o resultado historico continua legivel. |
| Auto-bloqueio | `PATCH /admin/users/:id` responde 409 `SELF_LOCKOUT` se o admin tentar desativar, rebaixar ou anonimizar a propria conta — evita deixar o sistema sem administrador. |
| Composicao de equipe | `memberIds` em `PATCH /admin/teams/:id` substitui a composicao **vigente**; quem sai recebe `left_at`, nunca `DELETE`. |
| Visibilidade de lobby | `GET /matches` passou a incluir, para jogador, as sessoes em `DRAFT`/`LOBBY` alcancaveis pela **equipe vigente**: antes do start atomico `match_participants` esta vazio e o jogador nao conseguia ver o lobby para confirmar prontidao (FR-010). A autorizacao de rodada continua exigindo participacao real. |
| Monitor do facilitador | Resumo **agregado** por condicao de ativo. Nao expoe gabarito (paciente zero, vetor, ordem de alvos): leitura de gabarito em area privada e da Fase 6 (debriefing, US4). |
| CRUD administrativo | Operacoes REST comuns, fora do envelope de comando do motor (sem `commandId`), conforme `rest-api.md`. O motor (`apps/api/src/engine/`) nao foi tocado nesta fase. |

## Resolucao de `@acme/contracts` no runtime compilado

Rodar `node apps/api/dist/server.js` em um worktree **sem** `node_modules` faz o
Node resolver `@acme/contracts` no checkout principal (dist desatualizado), com
`SyntaxError: does not provide an export named ...`. Em um clone normal
(`npm install` na raiz) o workspace resolve corretamente; se o erro aparecer,
rode `npm install` na raiz.
