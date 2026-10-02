# Phase 0 Research: ACME Ransomware Arena

Nenhum item do Technical Context ficou marcado como `NEEDS CLARIFICATION` — o documento fonte (`ACME_Ransomware_Arena_Especificacao.md`, seção 3) já fixou as escolhas técnicas com justificativa. Este documento consolida essas decisões no formato Decision/Rationale/Alternatives para rastreabilidade, e resolve os pontos de arquitetura que a especificação funcional deixa como responsabilidade de implementação.

## 1. Linguagem e arquitetura geral

**Decision**: TypeScript em modo `strict` em todo o stack (frontend, backend, contratos compartilhados), organizado como monólito modular em processo único.

**Rationale**: Contratos consistentes entre cliente, API e motor sem duplicar definições de tipos. Um único processo elimina a necessidade de coordenação distribuída (Redis, filas) para um domínio cujo volume-alvo (60 conexões simultâneas) não justifica a complexidade operacional de microserviços.

**Alternatives considered**: Microserviços por módulo (rejeitado: overhead operacional desproporcional ao escopo do MVP e à equipe de implementação); linguagens diferentes por camada (rejeitado: perderia o compartilhamento de tipos entre motor, API e frontend, aumentando risco de contrato divergente entre cliente e servidor).

## 2. Backend e tempo real

**Decision**: Fastify para HTTP + JSON Schema de validação; `@fastify/websocket` para difusão de eventos. Comandos de jogo via HTTP, eventos confirmados via WebSocket (nunca o inverso).

**Rationale**: Fastify tem suporte nativo a TypeScript e validação declarativa de schema, reduzindo superfície de erro de validação manual. Separar comando (HTTP, com idempotência e recibo) de evento (WebSocket, broadcast) simplifica autenticação, retry e auditoria — um comando sempre tem uma resposta HTTP determinística e rastreável, independente do estado da conexão de socket.

**Alternatives considered**: WebSocket bidirecional para tudo (rejeitado: dificulta idempotência/retry e auditoria de comandos, pois mensagens de socket não têm o mesmo modelo de request/response confiável que HTTP); GraphQL subscriptions (rejeitado: complexidade adicional não justificada pelo escopo, e o documento fonte já fixa REST/WebSocket).

## 3. Persistência

**Decision**: SQLite com WAL habilitado, `better-sqlite3` (acesso síncrono), foreign keys ativas, migrations SQL versionadas, `busy_timeout` configurado.

**Rationale**: WAL permite leitura concorrente durante escrita, adequado à razão leitura/escrita esperada (muitas consultas de estado/snapshot, poucas mutações por segundo). Evita a complexidade operacional de um banco externo para o volume-alvo do MVP. `score_events` como fonte contábil (log de eventos imutável) com `match_teams.score` como projeção garante auditabilidade e recomputabilidade do placar.

**Alternatives considered**: PostgreSQL desde o início (rejeitado para o MVP: exigiria infraestrutura adicional sem benefício comprovado no volume-alvo; documento fonte já prevê migração futura *se* necessário); armazenamento apenas em memória (rejeitado: viola FR-002/SC-002 de persistência através de reinícios).

**Nota de risco a monitorar em implementação**: SQLite tem um único escritor por vez — todas as transações de mutação devem ser curtas e sem I/O de rede dentro delas (ex.: nunca aguardar uma resposta de broadcast de socket dentro de uma transação de banco). Validar sob teste de carga (60 conexões) antes de assumir que a meta de capacidade está atendida.

## 4. Autenticação e sessão

**Decision**: Argon2id para hash de senha; sessão opaca no servidor com cookie `HttpOnly`, `Secure`, `SameSite`; sem token em `localStorage`.

**Rationale**: Argon2id é a recomendação atual para armazenamento de senha (OWASP Password Storage Cheat Sheet). Sessão opaca server-side evita exposição de claims decodificáveis no cliente e permite revogação imediata (logout, desativação de conta) sem esperar expiração de um JWT.

**Alternatives considered**: JWT stateless (rejeitado: dificulta revogação imediata exigida por FR-003/FR-013 — desativar conta ou pausar sessão deve ter efeito imediato); bcrypt (aceitável, mas Argon2id é a recomendação atual mais robusta contra hardware especializado).

## 5. Motor de jogo determinístico

**Decision**: Motor de jogo implementado como módulo puro (`apps/api/src/engine`), sem dependência de Fastify, socket ou relógio de parede real — recebe estado + comando + tempo de jogo + contexto autorizado, devolve novo estado + eventos.

**Rationale**: Testabilidade determinística é um requisito funcional explícito (FR-063 a FR-066, critérios AC-01 a AC-35 do documento fonte exigem testes de unidade sem esperas reais de 20 minutos). Isolar o motor permite testar a lógica de deadlines, transições e pontuação com relógio falso, sem subir servidor HTTP nem conexão de banco.

**Alternatives considered**: Lógica de jogo espalhada nos handlers de rota Fastify (rejeitado: acopla regras de negócio a I/O, dificultando testes determinísticos e aumentando risco de regressão ao alterar transporte).

## 6. Frontend

**Decision**: React + Vite para a SPA; CSS Modules + CSS Grid + sprites PNG para a estética pixel art; build do React servido pela mesma origem da API em produção (Vite é apenas ferramenta de dev/build).

**Rationale**: Vite oferece build rápido e HMR para iteração de UI; servir do mesmo processo evita problemas de CORS/CSRF entre origens distintas em produção, simplificando a política de cookies `SameSite`.

**Alternatives considered**: Framework com SSR (Next.js) (rejeitado: a aplicação é essencialmente um painel interativo autenticado sem necessidade de SEO ou renderização server-side, e adicionaria complexidade de infraestrutura não justificada); engine 3D/canvas para o mapa (rejeitado: documento fonte especifica pixel art 2D com CSS Grid e HTML semântico, suficiente para o formato de "painel clicável" sem movimentação de avatar).

## 7. Testes

**Decision**: Vitest para unidade e integração; Playwright para E2E multi-contexto de navegador.

**Rationale**: Vitest integra nativamente com o mesmo toolchain TypeScript/Vite do projeto. Playwright permite abrir múltiplos contextos de navegador na mesma execução de teste, necessário para validar cenários de concorrência entre jogadores da mesma equipe (FR-064) e isolamento entre equipes diferentes (FR-069) especificados na spec.

**Alternatives considered**: Jest (aceitável, mas Vitest tem melhor integração nativa com Vite e é mais rápido no mesmo ecossistema); Cypress para E2E (rejeitado: suporte a múltiplos contextos de navegador simultâneos é mais direto no Playwright, essencial para os cenários de concorrência multiusuário).

## 8. Distribuição

**Decision**: Docker com um único serviço de aplicação e volume persistente para o arquivo SQLite; versões fixadas em lockfile; mesma arquitetura de build e runtime (por causa de componentes nativos em `better-sqlite3` e Argon2).

**Rationale**: Implantação simples em uma VM ou servidor único é suficiente para o volume-alvo do MVP e evita a complexidade operacional de orquestração (Kubernetes) não justificada pela escala. Fixar versões evita quebras por atualização não controlada de dependências com binários nativos.

**Alternatives considered**: Kubernetes/orquestração multi-réplica (rejeitado para o MVP: SQLite com um único escritor não se beneficia de múltiplas réplicas de aplicação sem uma camada de coordenação adicional; documento fonte trata isso como evolução futura, não como requisito atual).

## 9. Scheduler e relógio autoritativo

**Decision**: Scheduler único por processo, examinando deadlines persistidos em polling (~200 ms) e também avançando deadlines ao processar cada comando recebido; âncora monotônica de tempo de jogo persistida com checkpoint a cada segundo e em toda transação de mutação.

**Rationale**: Evita depender de relógio de parede do processo (que pode sofrer ajuste de NTP) ou do relógio do navegador (não confiável, ver FR-063). Processar deadlines tanto por polling quanto ao lidar com comandos garante que uma ação de jogador não "ganhe" tempo adicional por chegar entre dois ciclos de polling.

**Alternatives considered**: Apenas relógio de parede sem checkpoint (rejeitado: não sobrevive a reinício sem perder ou ganhar tempo de forma inconsistente, violando FR-068/SC-011); múltiplos schedulers concorrentes (explicitamente proibido pelo documento fonte — exige lock de instância única no arquivo SQLite).

## Resumo de riscos técnicos a validar durante implementação

1. **Capacidade sob WAL**: validar com teste de carga que 60 conexões simultâneas com a granularidade de transação proposta atende à meta de 500 ms p95.
2. **Granularidade do scheduler**: 200 ms de polling deve ser suficiente para não atrasar perceptivelmente a expiração de um prazo de 10 segundos, mas precisa ser medido, não assumido.
3. **Isolamento de tipos privados**: garantir por convenção de projeto (e idealmente por lint/build) que `packages/contracts` nunca importe ou reexporte tipos de `apps/api/src/scenarios` (gabarito).
