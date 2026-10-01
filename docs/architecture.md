# Arquitetura — ACME Ransomware Arena (T109)

Visão consolidada da arquitetura do MVP completo (T001–T112). Este documento
referencia, em vez de duplicar, as fontes de verdade já existentes:

- `specs/001-acme-ransomware-arena/spec.md` — requisitos funcionais (FR-001 a
  FR-070) e critérios de sucesso (SC-001 a SC-015).
- `specs/001-acme-ransomware-arena/plan.md` — contexto técnico e estrutura de
  diretórios decidida na fase de planejamento.
- `specs/001-acme-ransomware-arena/research.md` — decisões técnicas com
  alternativas consideradas (linguagem, backend/tempo real, persistência,
  autenticação, motor de jogo, frontend, testes, distribuição, scheduler).
- `specs/001-acme-ransomware-arena/data-model.md` — as 17+ entidades/tabelas,
  a máquina de estados de um ativo e as condições terminais de uma rodada.
- `docs/architecture-decisions-phase1-3.md` — decisões tomadas durante a
  implementação real das Fases 1–3 (T001–T066) e da Fase 5/US3 (T077–T087),
  incluindo os desvios de ambiente (driver SQLite, hash de senha) e a
  cobertura real do `quickstart.md` naquele momento.

## Visão de módulos (estado final, T001–T112)

```
apps/api/src/
├── engine/          Motor puro: estados, transições, agendamento de alertas,
│                    condições terminais, precedência temporal. Sem Fastify,
│                    sem socket, sem Date.now() direto — recebe o tempo de
│                    jogo como parâmetro (research.md §5, §9).
├── scenarios/       Geração de cenário privado (paciente zero, vetor, seed),
│                    inventário dos 13 ativos, gerador de logs sintéticos do
│                    SIEM e os templates das 3 famílias de vetor. Fronteira
│                    de confidencialidade: nada daqui é importável por
│                    apps/web nem por packages/contracts.
├── modules/
│   ├── identity/     Auth (login/sessão opaca/CSRF/rate-limit), bootstrap do
│   │                 primeiro admin, rotas /admin/users, desativação/
│   │                 anonimização.
│   ├── teams/        CRUD de equipes, rotas /admin/teams.
│   ├── matches/      Ciclo de vida de sessão, início atômico, pausa/retomada,
│   │                 recuperação pós-falha, idempotência de comando,
│   │                 projeção de pontuação, monitor do facilitador.
│   ├── workstations/ Inicialização de ativos, rotas de snapshot/assets,
│   │                 handlers de FIREWALL_BLOCK/DISABLE_NIC/CREATE_FILE.
│   ├── firewall/      Handler de bloqueio de firewall.
│   ├── siem/           Rota de logs filtrados/paginados.
│   ├── investigation/  Rascunho compartilhado e handler de diagnóstico.
│   ├── results/        Ranking com desempate, portão anti-vazamento de
│   │                    gabarito, debriefing, histórico.
│   ├── realtime/        Publisher de eventos (commit-then-publish), gateway
│   │                    WebSocket, snapshot/replay para reconexão.
│   ├── audit/           Trilha administrativa real (T105), distinta do SIEM.
│   ├── security/         CSP e sanitização de saída (T106).
│   └── operations/       Health check técnico (T108).
└── db/               Conexão SQLite (WAL, FK, busy_timeout), runner de
                      migrations, lock de instância única.

apps/web/src/
├── app/              Shell de roteamento (login → troca de senha → admin |
│                     lobby → jogo) e layout responsivo (T104).
├── design/           Tokens visuais, preferência de redução de movimento
│                     (T102), sistema de som (T103).
└── features/         Um diretório por área de UI: map, workstation, firewall,
                      siem, investigation, admin, lobby, hud, results.

packages/contracts/   Tipos e JSON Schemas públicos compartilhados entre
                       apps/web e apps/api. Nunca contém PrivateScenario nem
                       qualquer campo de gabarito (FORBIDDEN_PLAYER_FIELDS
                       documenta e a auditoria de T112 verifica isso).

db/migrations/        5 migrations SQL versionadas, aplicadas em ordem e de
                       forma idempotente (schema_migrations).
```

## Guardrails de arquitetura (não-negociáveis, verificados por teste)

Os mesmos cinco guardrails adotados em `plan.md` desde a fase de planejamento,
agora com a evidência de verificação real de cada um:

| Guardrail | Evidência |
|---|---|
| Autoridade única do servidor sobre tempo/estado/pontuação | Nenhuma rota aceita `gameTimeMs`, `points` ou resultado vindo do cliente; `ClockService`/`GameScheduler` são a única fonte de tempo de jogo. |
| Motor puro e testável sem I/O | `apps/api/src/engine/*` não importa Fastify nem socket; 49+ testes de unidade com relógio falso (`tests/unit/engine/`). |
| Sem vazamento de gabarito | `assertNoForbiddenFields` roda em cada ponto de saída (snapshot, eventos, logs, investigação, resultados); auditoria de ponta a ponta via HTTP real em `tests/integration/security/no-secret-leak-audit.test.ts` (T112). |
| Idempotência de comando | `command_receipts` com `UNIQUE(run_id, command_id)`; testado em `tests/integration/commands/idempotency.test.ts`. |
| Simplicidade (monólito único processo) | Um único `Dockerfile`/serviço; SQLite em vez de banco externo; sem Redis nem microserviços. |

## Riscos técnicos identificados (de `research.md`) e seu estado no MVP

1. **Capacidade sob WAL** — validado parcialmente pelo teste de carga de T110
   (`docs/operations/load-test-report.md`); as condições exatas de teste e as
   limitações do ambiente estão documentadas ali, conforme a orientação de
   `research.md` de nunca prometer números sem medição.
2. **Granularidade do scheduler (~200ms de polling)** — o `GameScheduler`
   também avança deadlines ao processar cada comando recebido (não dependendo
   só do polling), conforme decidido em `research.md` §9. Medido junto ao
   teste de carga.
3. **Isolamento de tipos privados entre `apps/web` e `apps/api/src/scenarios`**
   — verificado estruturalmente (nenhum import cruzado possível, pois
   `apps/web` não tem acesso de workspace a `apps/api/src/scenarios`) e
   empiricamente pela auditoria de bundle em T112 (varre o JS de produção por
   qualquer chave de gabarito).

## Desvios de ambiente conhecidos (não afetam o comportamento em produção)

Documentados em detalhe em `docs/architecture-decisions-phase1-3.md`:
driver SQLite com fallback (`better-sqlite3` → `node:sqlite` quando o binário
nativo não compila no ambiente de desenvolvimento), hash de senha com fallback
(Argon2id → scrypt pelo mesmo motivo). Em Docker (`Dockerfile`), os pacotes
nativos originais (`better-sqlite3`, `@node-rs/argon2`) são usados normalmente,
conforme a stack decidida em `research.md`.

## Cobertura final de `quickstart.md`

Ver `docs/operations/quickstart-validation-report.md` (T111) para o resultado
da validação final dos 9 cenários contra o MVP completo (T001–T112) — a tabela
de `docs/architecture-decisions-phase1-3.md` reflete apenas o estado parcial
disponível após as Fases 1–3.
