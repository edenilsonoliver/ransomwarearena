# Implementation Plan: ACME Ransomware Arena

**Branch**: `001-acme-ransomware-arena` | **Date**: 2026-09-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/001-acme-ransomware-arena/spec.md`

## Summary

Aplicação web multiusuário e persistente de treinamento em resposta a incidentes de ransomware. Equipes competem em instâncias isoladas de um mesmo escritório fictício (10 PCs, 2 terminais de TI, 1 ERP), contendo alertas de criptografia simulada dentro de janelas de 10 segundos, investigando um SIEM sintético para diagnosticar paciente zero e vetor de ataque, e aplicando um marcador de proteção em todos os ativos de negócio para vencer. O servidor é a única autoridade de tempo, estado e pontuação; o cliente nunca decide resultado de jogo.

Abordagem técnica: monólito modular em TypeScript strict, com um motor de jogo determinístico e puro (sem I/O, sem relógio real, testável isoladamente) por trás de uma API HTTP para comandos e um canal WebSocket para difusão de eventos confirmados. Persistência em SQLite (WAL) com transações curtas. Frontend React/Vite consumindo apenas contratos públicos, sem acesso a segredos de cenário (gabarito, fila futura de eventos).

## Technical Context

**Language/Version**: TypeScript em modo `strict`, Node.js LTS suportado (runtime único para API e scheduler).

**Primary Dependencies**: Fastify (HTTP + JSON Schema de validação), `@fastify/websocket` (tempo real), React + Vite (SPA), `better-sqlite3` (acesso síncrono ao SQLite), Argon2id (hash de senha, biblioteca mantida), Vitest (unidade/integração), Playwright (E2E multi-navegador).

**Storage**: SQLite com WAL habilitado, chaves estrangeiras ativas, migrations SQL versionadas em `db/migrations/`. Volume local persistente (não filesystem de rede). `score_events` como fonte contábil do placar; `match_teams.score` como projeção.

**Testing**: Vitest para motor determinístico (relógio falso, transições, deadlines, pontuação) e testes de integração (transações SQLite, idempotência, auth, autorização entre equipes, scheduler, restauração). Playwright para E2E com múltiplos contextos de navegador simulando jogadores concorrentes na mesma equipe e em equipes diferentes.

**Target Platform**: Servidor Linux (container Docker) servindo a build estática do React e a API na mesma origem; navegadores modernos desktop e mobile (referência 1366×768 e 390×844) como clientes.

**Project Type**: Aplicação web (frontend SPA + backend API/WebSocket) — monólito modular em processo único, sem microserviços, sem Redis, sem banco externo no MVP.

**Performance Goals**: Ações confirmadas em até 500 ms (p95) sob capacidade-alvo de teste; transições visuais refletidas em até 1 segundo; latência de propagação de eventos de domínio a todos os clientes da equipe compatível com a janela de 10 segundos de contenção.

**Constraints**: Servidor é autoridade única de tempo/estado/pontuação; motor de jogo deve ser puro e testável sem React/socket/relógio real; nenhum segredo de cenário (paciente zero, vetor, fila de eventos, gabarito) pode ser serializado para o cliente em qualquer DTO, mensagem de socket, erro ou source map; toda mutação é idempotente via `commandId` único; SQLite tem um único escritor por vez — transações devem ser curtas e sem I/O de rede dentro delas.

**Scale/Scope**: Meta inicial de capacidade a validar: 10 equipes de até 6 jogadores, 60 conexões simultâneas por sessão. 13 ativos por rodada × N equipes por sessão. Escopo funcional definido pelas 5 User Stories e 70 Functional Requirements de `spec.md`; qualquer necessidade de volume substancialmente maior ou múltiplos processos é explicitamente fora do MVP (migração futura para PostgreSQL, não neste plano).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

O arquivo `.specify/memory/constitution.md` deste projeto ainda está no template padrão, sem princípios ratificados (placeholders não preenchidos). Não há, portanto, gates formais de constitution a verificar nesta iteração. Na ausência de princípios ratificados, este plano adota como guardrails não-negociáveis os invariantes já explícitos na especificação funcional (`spec.md`) e no documento fonte, que cumprem o mesmo papel de "constitution" técnica deste projeto:

- **Autoridade única do servidor**: nenhuma lógica de tempo, pontuação ou resultado de jogo roda no cliente de forma decisória (FR-063).
- **Motor puro e testável**: regras de jogo isoladas em uma biblioteca sem dependência de framework web, socket ou relógio de parede.
- **Sem vazamento de gabarito**: segredos de cenário nunca cruzam a fronteira servidor→cliente fora do necessário (FR-069, FR-070).
- **Idempotência de comandos**: toda mutação é segura para retry (FR-065).
- **Simplicidade**: monólito modular único processo; sem introduzir Redis, microserviços ou banco externo sem necessidade comprovada.

Nenhuma violação a justificar nesta fase. Recomenda-se rodar `/speckit-constitution` para ratificar esses princípios formalmente antes de expandir o projeto além do MVP, mas isso não bloqueia este plano.

## Project Structure

### Documentation (this feature)

```text
specs/001-acme-ransomware-arena/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output (/speckit-plan command)
├── data-model.md        # Phase 1 output (/speckit-plan command)
├── quickstart.md        # Phase 1 output (/speckit-plan command)
├── contracts/           # Phase 1 output (/speckit-plan command)
└── tasks.md             # Phase 2 output (/speckit-tasks command - NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
apps/
├── web/
│   └── src/
│       ├── features/       # Mapa, desktops, SIEM, firewall, administração, resultados
│       └── design/         # Tokens, componentes, sprites, som
└── api/
    └── src/
        ├── modules/         # identity, teams, matches, workstations, firewall, siem,
        │                    # investigation, realtime, results, audit
        ├── engine/          # Motor determinístico: estados, relógio, agendamento,
        │                    # condições terminais, pontuação (sem I/O, testável isolado)
        └── scenarios/       # Templates privados, geração de cenário, gabarito

packages/
└── contracts/               # Tipos e JSON Schemas públicos compartilhados
                              # (DTOs de comando/evento); nenhum segredo de cenário

db/
└── migrations/               # Migrations SQL versionadas

tests/
├── unit/                     # Motor: transições, deadlines, marcador, pontuação, rank
├── integration/               # Transações SQLite, idempotência, auth, autorização, scheduler
└── e2e/                       # Playwright: múltiplos navegadores/equipes, reconexão

docs/                          # Arquitetura, operação, regras, decisões
```

**Structure Decision**: Opção "Web application" (frontend `apps/web` + backend `apps/api`) dentro de um monorepo de monólito modular, conforme seção 3.2 do documento fonte. `packages/contracts` isola os tipos/schemas públicos compartilhados entre frontend e backend, garantindo que nenhum tipo privado do motor (`PrivateScenario`, gabarito) seja importável pelo bundle do frontend. O motor de jogo (`apps/api/src/engine`) é uma biblioteca interna sem dependência de Fastify/React/socket, para permitir testes de unidade com relógio falso sem subir servidor.

## Complexity Tracking

*Nenhuma violação de constitution a justificar — seção não aplicável nesta fase.*
