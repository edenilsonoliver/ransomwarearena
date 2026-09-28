# Quickstart: Validação end-to-end do ACME Ransomware Arena

Este guia descreve como validar que a fatia funcional principal (User Story 1 de `spec.md`) funciona de ponta a ponta, sem detalhar código de implementação. Serve como roteiro de aceitação manual e como referência para os testes automatizados descritos em `research.md`/`data-model.md`.

## Pré-requisitos

- Backend (`apps/api`) rodando localmente com banco SQLite em arquivo de desenvolvimento (migrations aplicadas a partir de `db/migrations/`).
- Frontend (`apps/web`) servido em modo build (ou dev server apontando para a API local) — não usar o servidor de dev do Vite em produção.
- Pelo menos 4 contas de teste já cadastradas (via rotas `/admin/users`, ver `contracts/rest-api.md`): 1 administrador/facilitador e pelo menos 2 jogadores por equipe, em 2 equipes distintas.
- Dois ou mais navegadores/contextos de navegador disponíveis para simular jogadores concorrentes (ex.: duas janelas anônimas, ou dois perfis Playwright).

## Cenário 1 — Criar sessão e iniciar rodada (cobre FR-006 a FR-013)

1. Autenticar como facilitador (`POST /auth/login`).
2. Criar uma sessão vinculando as duas equipes de teste (`POST /matches`).
3. Confirmar que tentar iniciar com apenas uma equipe é bloqueado (`POST /matches/:id/start` deve falhar até haver 2 equipes elegíveis).
4. Vincular a segunda equipe e confirmar prontidão de ao menos um jogador por equipe (`POST /matches/:id/ready`).
5. Iniciar a sessão (`POST /matches/:id/start`).
6. **Esperado**: cada equipe recebe um `run_id` próprio; `GET /runs/:runId/snapshot` mostra os 13 ativos em estado inicial (`NORMAL`, `CONNECTED`, sem arquivos além do marcador do paciente zero); o relógio de jogo começa a avançar somente a partir deste ponto.

## Cenário 2 — Conter um alerta pelo firewall (cobre FR-022 a FR-024, FR-034 a FR-036)

1. Aguardar (ou usar um ambiente de teste com cadência acelerada) até um ativo entrar em `ASSET_ALERT_STARTED`.
2. Autenticar como um jogador da equipe correspondente e abrir o console de firewall.
3. Enviar `POST /runs/:runId/commands` com `type: FIREWALL_BLOCK`, `assetId` do host em alerta e `targetIp` correto, antes do prazo de 15 segundos.
4. **Esperado**: resposta `accepted: true`, `result: CONTAINED`, `pointsAwarded: 10`; evento `ASSET_ISOLATED` chega via WebSocket a todos os clientes da equipe; `GET /runs/:runId/assets/:assetId` mostra `connectivity: ISOLATED_FW`.
5. Repetir o mesmo `commandId` com o mesmo payload — **esperado**: mesma resposta, sem pontuação adicional (verifica idempotência, FR-065).

## Cenário 3 — Perder um ativo por inação (cobre FR-026)

1. Deixar um alerta expirar sem qualquer ação de contenção ou criação de arquivo.
2. **Esperado**: evento `ASSET_ENCRYPTED`; `GET /runs/:runId/assets/:assetId/files` deixa de ser utilizável para ações normais — abrir o ativo mostra apenas a tela de resgate (validação manual na UI).

## Cenário 4 — Vitória por proteção (cobre FR-030, FR-033)

1. Para os ativos ainda não criptografados (incluindo os isolados), enviar `CREATE_FILE` com o nome do marcador de proteção correto (obtido do cenário de teste/seed conhecida em ambiente de QA).
2. Após o último ativo de negócio (incluindo o ERP) receber o marcador, com ao menos uma criação feita pela própria equipe.
3. **Esperado**: evento `RUN_ENDED` com `status: WON_PROTECTION`; `SCORE_CHANGED` com +500; nenhum novo `ASSET_ALERT_STARTED` é emitido após esse ponto; `GET /matches/:id/leaderboard` reflete a pontuação atualizada sem expor o gabarito.

## Cenário 5 — Derrota por ERP (cobre FR-029, FR-031)

1. Em uma rodada de teste separada, deixar os nove PCs de negócio diferentes do paciente zero serem todos criptografados (sem conter nenhum).
2. **Esperado**: evento de alerta final no ativo `role: ERP`; se não contido em 15s, evento `RUN_ENDED` com `status: LOST_ERP`.

## Cenário 6 — Investigação e diagnóstico (cobre FR-042 a FR-051)

1. Abrir `GET /runs/:runId/logs` e aplicar filtros por host/usuário/fonte.
2. Selecionar ao menos duas evidências de fontes diferentes que sustentem o paciente zero e o vetor.
3. Enviar `SUBMIT_DIAGNOSIS` com paciente zero e vetor corretos.
4. **Esperado**: `result: DIAGNOSIS_CORRECT`, +500 pontos, evento `DIAGNOSIS_RESULT` entregue apenas à equipe autora.
5. Repetir com dados incorretos em uma rodada de teste separada — **esperado**: `DIAGNOSIS_INCORRECT`, sem indicar qual campo está errado, cooldown de 60s aplicado antes de nova tentativa, bloqueio após a 3ª tentativa.

## Cenário 7 — Concorrência entre jogadores da mesma equipe (cobre FR-064, SC-004)

1. Com dois clientes autenticados como jogadores da mesma equipe, disparar simultaneamente `FIREWALL_BLOCK` e `DISABLE_NIC` para o mesmo `assetId` em alerta.
2. **Esperado**: apenas o primeiro comando confirmado pelo servidor produz efeito e pontuação; o segundo cliente recebe o estado já atualizado (ex.: `REJECTED` ou resultado idêntico sem pontos adicionais).

## Cenário 8 — Reconexão (cobre FR-067, SC-012)

1. Durante uma rodada em andamento, desconectar o WebSocket de um cliente (simular queda de rede) sem fechar a aba.
2. Realizar ações via outro cliente da mesma equipe enquanto o primeiro está desconectado.
3. Reconectar o primeiro cliente.
4. **Esperado**: cliente busca novo snapshot, converge para o estado correto em até 5 segundos, sem duplicar sons, pontos ou eventos já aplicados.

## Cenário 9 — Recuperação após falha do backend (cobre FR-068, SC-011)

1. Com um alerta ativo em uma rodada de teste, encerrar abruptamente o processo do backend.
2. Reiniciar o backend.
3. **Esperado**: a sessão volta como pausada para recuperação, no último tempo de jogo persistido; o tempo de indisponibilidade não é descontado do prazo de 15 segundos daquele alerta; o facilitador precisa retomar explicitamente a sessão para todas as equipes.

## Critérios de saída do quickstart

Todos os 9 cenários acima devem passar manualmente (ou via automação Playwright/Vitest equivalente) antes de considerar a fatia de User Story 1 pronta para revisão. Os cenários 2, 6, 7 e 8 devem também ser cobertos por testes automatizados de integração/E2E conforme a estratégia de verificação descrita em `spec.md` (Success Criteria) e no documento fonte (seção 18.1).
