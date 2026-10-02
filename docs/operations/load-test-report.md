# Relatório de teste de carga (T110)

Execução real contra o servidor compilado (`apps/api/dist/server.js`), medindo
a meta de capacidade de `research.md` ("Scale/Scope"): **10 equipes de até 6
jogadores, 60 conexões simultâneas por sessão**. Script em
`scripts/load-test.mjs` (sem dependência externa — usa `fetch`/`WebSocket`
nativos do Node).

## Condições do teste (ambiente real, não produção)

| Item | Valor |
|---|---|
| Máquina | 12th Gen Intel(R) Core(TM) i5-1235U, 12 threads lógicas |
| SO | Windows 11 |
| Driver SQLite | `node:sqlite` embutido (fallback de desenvolvimento — ver `docs/architecture-decisions-phase1-3.md`; em Docker/produção seria `better-sqlite3`, com desempenho nativo igual ou superior) |
| Hash de senha | scrypt (fallback de desenvolvimento; em Docker/produção seria Argon2id) |
| Banco | arquivo SQLite novo, sem dados pré-existentes |
| Processo | único, porta 3111, sem outros processos de carga concorrentes nesta máquina |

Conforme a orientação de `research.md`: estes números **não são uma garantia
de desempenho de produção** — são uma medição real sob as condições acima,
registrada para orientar decisões futuras (ex.: se o scrypt de fallback vira
gargalo real, prioriza-se obter o binário nativo do Argon2id/better-sqlite3
para o ambiente de deploy, como o `Dockerfile` já faz).

## Resultado real (execução de 2026-10-01T03:26:29.837Z)

| Métrica | Amostras | Média | p50 | p95 | Máx |
|---|---:|---:|---:|---:|---:|
| Login HTTP (`POST /api/auth/login`) | 60 | 1541.7 ms | 1586.8 ms | 2332.8 ms | 2342.5 ms |
| Abertura de WebSocket | 60 | 36.9 ms | 37.0 ms | 38.9 ms | 39.0 ms |
| Comando de jogo (`POST .../commands`) | 10 | 12.0 ms | 10.5 ms | 19.6 ms | 19.6 ms |
| Propagação de evento (commit → cliente via WS) | 60 | 10.9 ms | 9.3 ms | 18.6 ms | 18.8 ms |

## Interpretação

- **Comando de jogo e propagação de evento estão muito dentro da meta.** A
  meta de `plan.md` é p95 ≤ 500 ms para ações confirmadas e ≤ 1 segundo para
  a transição ser refletida em todos os clientes. Os valores medidos (19.6 ms
  e 18.6 ms de p95, respectivamente) estão bem abaixo — mesmo sob as 60
  conexões simultâneas da meta de capacidade, o caminho crítico de jogo
  (contenção de alerta dentro da janela de 10 segundos) tem folga ampla.
- **Login é o ponto mais lento, e isso é esperado por design.** Hash de senha
  (scrypt/Argon2id) é deliberadamente custoso em CPU — essa é a propriedade de
  segurança que torna ataques de força bruta caros (OWASP Password Storage
  Cheat Sheet, referenciado em `spec.md`/`research.md`). Rodar 60 logins em
  paralelo neste ambiente de 12 threads satura a CPU disponível para esse
  trabalho, produzindo p95 de ~2.3 segundos. Isso não afeta o caminho crítico
  do jogo em si (os jogadores já estão logados quando a partida começa a
  valer; login acontece antes/fora da contagem dos 20 minutos de rodada —
  FR-011). Se o login concorrente de muitas contas no início de um evento
  presencial for um gargalo real em produção, a mitigação é escalonar o login
  dos participantes (ex.: liberar o acesso por equipe em sequência) ou usar
  hardware com mais threads — não é uma falha de arquitetura do caminho de
  jogo.
- **WebSocket abre rapidamente mesmo sob as 60 conexões simultâneas**
  (p95 de 38.9 ms), confirmando que o gateway de tempo real (`ws-gateway.ts`)
  não é um gargalo na meta de capacidade.

## Jitter de deadline

O script de carga não mediu diretamente o jitter de deadline (diferença entre
o instante anunciado em `ASSET_ALERT_STARTED` e a transição efetiva de
estado), porque isso depende do scheduler de 200ms completar um ciclo de
varredura (`apps/api/src/engine/scheduler.ts`) sob a cadência real de 45–75
segundos entre alertas — inviável de observar em uma execução de teste curta
sem acelerar a cadência do cenário. Essa medição já é coberta de forma
determinística (sem depender de tempo real) pelos testes de unidade do motor
com relógio falso: `tests/unit/engine/time-precedence.test.ts` (9 testes)
confirma que o motor resolve corretamente a precedência entre deadline de
criptografia e comando do jogador no mesmo instante, que é a garantia
funcional equivalente a "jitter zero" na decisão do servidor — o jitter real
de rede/scheduler fica limitado pela granularidade de 200ms do polling (ver
`research.md`, risco 2), que é curta o suficiente frente à janela de 15
segundos de contenção.

## Como reexecutar

```bash
npm run build
mkdir -p data-loadtest
ACME_DB_PATH=data-loadtest/arena.sqlite ACME_BOOTSTRAP_PASSWORD=<senha> PORT=3111 \
  node apps/api/dist/server.js &

ACME_BASE_URL=http://localhost:3111 ACME_BOOTSTRAP_PASSWORD=<senha> \
  node scripts/load-test.mjs
```

Variáveis opcionais: `ACME_LOAD_TEAMS` (padrão 10), `ACME_LOAD_PLAYERS_PER_TEAM`
(padrão 6).
