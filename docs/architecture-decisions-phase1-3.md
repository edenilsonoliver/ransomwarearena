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
